import { Request, Response, NextFunction } from 'express';
import {
  computeBodyHash,
  buildCanonicalPayload,
  verifyRsaSignature,
  isTimestampValid,
  INonceStore,
  RedisNonceStore
} from '../security/rsa';
import redisClient from '../config/redis';
import { securityConfig } from '../security/securityConfig';
import { ApiResponseError, ErrorCode, HttpStatus } from '@shared/types/api.types';
import { SecurityHeaders, TenantStatus } from '@shared/types/tenant.types';

export interface PublicKeyRecord {
  keyId: string;
  publicKey: string;
  organizationId?: string;
  isActive?: boolean;
}

export type PublicKeyResolver = (
  keyId: string,
  req: Request
) => Promise<string | PublicKeyRecord | null> | string | PublicKeyRecord | null;

/**
 * Repository abstraction for Organization RSA public key resolution.
 * Bridges API Gateway verification to Aniket's MongoDB Organization collection
 * without coupling security middleware directly to Mongoose.
 */
export interface IPublicKeyRepository {
  findByKeyId(keyId: string): Promise<PublicKeyRecord | null>;
}

export interface ITenantKeyDocumentLike {
  _id?: { toString(): string } | string;
  id?: string;
  keyId?: string;
  publicKey?: string;
  status?: TenantStatus | string;
}

export interface IMongooseOrganizationModel {
  findOne(query: { keyId: string }): Promise<ITenantKeyDocumentLike | null>;
}

/**
 * MongoDB-backed implementation of IPublicKeyRepository consuming Aniket's Organization model.
 */
export class MongoPublicKeyRepository implements IPublicKeyRepository {
  constructor(private readonly organizationModel: IMongooseOrganizationModel) {}

  async findByKeyId(keyId: string): Promise<PublicKeyRecord | null> {
    const doc = await this.organizationModel.findOne({ keyId });
    if (!doc || !doc.publicKey || !doc.keyId) {
      return null;
    }
    const organizationId = doc.id ?? (typeof doc._id === 'string' ? doc._id : doc._id?.toString());
    return {
      keyId: doc.keyId,
      publicKey: doc.publicKey,
      organizationId,
      isActive: doc.status ? doc.status !== 'suspended' : true
    };
  }
}

/**
 * Express `json({ verify })` hook preserving the exact incoming raw Buffer in `req.rawBody`.
 * Ensures cryptographic body integrity without JSON.stringify key-order fragility.
 */
export function rawBodyVerify(req: Request, _res: Response, buf: Buffer): void {
  req.rawBody = buf;
}

/**
 * In-memory registry for development and test public keys (`keyId -> PEM`).
 * Preserved alongside tenant-aware `tenantKeyStore` for backward compatibility.
 */
export const defaultDevKeyStore = new Map<string, string>();
export const tenantKeyStore = new Map<string, PublicKeyRecord>();

export function registerDevTenantKey(record: PublicKeyRecord): void {
  tenantKeyStore.set(record.keyId, {
    ...record,
    isActive: record.isActive ?? true
  });
  defaultDevKeyStore.set(record.keyId, record.publicKey);
}

let activePublicKeyRepository: IPublicKeyRepository | null = null;

export function setPublicKeyRepository(repo: IPublicKeyRepository | null): void {
  activePublicKeyRepository = repo;
}

export function getPublicKeyRepository(): IPublicKeyRepository | null {
  return activePublicKeyRepository;
}

export const defaultRedisNonceStore = new RedisNonceStore({ client: redisClient });

async function resolveKeyRecord(
  keyId: string,
  req: Request,
  customResolver?: PublicKeyResolver
): Promise<PublicKeyRecord | null> {
  if (customResolver) {
    const res = await customResolver(keyId, req);
    if (!res) return null;
    return typeof res === 'string' ? { keyId, publicKey: res, isActive: true } : res;
  }

  if (activePublicKeyRepository) {
    const repoRecord = await activePublicKeyRepository.findByKeyId(keyId);
    if (repoRecord) return repoRecord;
  }

  const tenantRecord = tenantKeyStore.get(keyId);
  if (tenantRecord) return tenantRecord;

  const pem = defaultDevKeyStore.get(keyId);
  return pem ? { keyId, publicKey: pem, isActive: true } : null;
}

export interface VerifySignatureOptions {
  publicKeyResolver?: PublicKeyResolver;
  nonceStore?: INonceStore;
  toleranceSeconds?: number;
}

/**
 * RSA Request Verification Middleware
 *
 * Implements RSA-PSS with SHA-256 digital signature verification:
 * 1. Validates existence and non-empty format of x-key-id, x-timestamp, x-nonce, x-signature headers.
 * 2. Enforces timestamp validity within replay tolerance window (default 300s).
 * 3. Checks replay nonce uniqueness (distributed Redis `SET EX NX` with bounded fallback).
 * 4. Resolves the tenant's RSA public key and verifies tenant ownership if authenticated.
 * 5. Reconstructs the canonical string: METHOD\nPATH_AND_QUERY\nTIMESTAMP\nNONCE\nRAW_BODY_HASH.
 * 6. Cryptographically verifies signature and atomically consumes the nonce.
 */
export function verifySignature(options?: VerifySignatureOptions) {
  const nonceStore = options?.nonceStore ?? defaultRedisNonceStore;
  const customResolver = options?.publicKeyResolver;
  const toleranceSeconds = options?.toleranceSeconds ?? securityConfig.rsa.timestampToleranceSeconds;

  return async (req: Request, res: Response<ApiResponseError>, next: NextFunction): Promise<void> => {
    const rawKeyId = req.headers[SecurityHeaders.KEY_ID];
    const rawTimestamp = req.headers[SecurityHeaders.TIMESTAMP];
    const rawNonce = req.headers[SecurityHeaders.NONCE];
    const rawSignature = req.headers[SecurityHeaders.SIGNATURE];

    const keyId = typeof rawKeyId === 'string' ? rawKeyId.trim() : '';
    const timestamp = typeof rawTimestamp === 'string' ? rawTimestamp.trim() : '';
    const nonce = typeof rawNonce === 'string' ? rawNonce.trim() : '';
    const signature = typeof rawSignature === 'string' ? rawSignature.trim() : '';

    // 1. Check all required signature headers
    if (!keyId || !timestamp || !nonce || !signature) {
      const missingHeaders: string[] = [];
      if (!keyId) missingHeaders.push(SecurityHeaders.KEY_ID);
      if (!timestamp) missingHeaders.push(SecurityHeaders.TIMESTAMP);
      if (!nonce) missingHeaders.push(SecurityHeaders.NONCE);
      if (!signature) missingHeaders.push(SecurityHeaders.SIGNATURE);

      res.status(HttpStatus.UNAUTHORIZED).json({
        success: false,
        message: `Missing required signature headers: ${missingHeaders.join(', ')}`,
        error: {
          code: ErrorCode.SIGNATURE_HEADER_MISSING,
          details: { missingHeaders }
        }
      });
      return;
    }

    // 2. Validate timestamp replay window
    if (!isTimestampValid(timestamp, toleranceSeconds)) {
      res.status(HttpStatus.UNAUTHORIZED).json({
        success: false,
        message: `Request timestamp is outside the allowed tolerance window of ${toleranceSeconds} seconds`,
        error: {
          code: ErrorCode.SIGNATURE_TIMESTAMP_EXPIRED
        }
      });
      return;
    }

    // 3. Fast pre-check against already-used nonces
    const isNonceReplayed = await nonceStore.has(nonce);
    if (isNonceReplayed) {
      res.status(HttpStatus.UNAUTHORIZED).json({
        success: false,
        message: 'Replay attack detected: nonce has already been processed',
        error: {
          code: ErrorCode.SIGNATURE_NONCE_REPLAYED
        }
      });
      return;
    }

    // 4. Resolve organization public key and verify key ownership
    const keyRecord = await resolveKeyRecord(keyId, req, customResolver);
    if (!keyRecord || !keyRecord.publicKey || keyRecord.isActive === false) {
      res.status(HttpStatus.UNAUTHORIZED).json({
        success: false,
        message: `Public key not found for keyId: '${keyId}'`,
        error: {
          code: ErrorCode.SIGNATURE_KEY_NOT_FOUND
        }
      });
      return;
    }

    const authenticatedTenantId = req.tenant?.tenantId || req.user?.organizationId;
    if (authenticatedTenantId && keyRecord.organizationId && keyRecord.organizationId !== authenticatedTenantId) {
      res.status(HttpStatus.FORBIDDEN).json({
        success: false,
        message: `Forbidden: signing key '${keyId}' does not belong to authenticated organization`,
        error: {
          code: ErrorCode.FORBIDDEN_TENANT_ACCESS
        }
      });
      return;
    }

    // 5. Construct canonical payload preserving full path + query string and raw body bytes
    const urlPath = req.originalUrl || (req.baseUrl ? `${req.baseUrl}${req.path}` : req.path);
    const hasIncomingBody =
      req.rawBody !== undefined ||
      Boolean(req.headers['content-length'] && req.headers['content-length'] !== '0') ||
      Boolean(req.headers['transfer-encoding']);
    const bodyPayload = req.rawBody !== undefined ? req.rawBody : hasIncomingBody ? req.body : undefined;
    const bodyHash = computeBodyHash(bodyPayload);

    const canonicalString = buildCanonicalPayload({
      method: req.method,
      path: urlPath,
      timestamp,
      nonce,
      bodyHash
    });

    // 6. Verify signature
    const isValid = verifyRsaSignature(canonicalString, signature, keyRecord.publicKey);

    if (!isValid) {
      res.status(HttpStatus.UNAUTHORIZED).json({
        success: false,
        message: 'RSA signature verification failed: invalid signature or payload modified',
        error: {
          code: ErrorCode.SIGNATURE_INVALID
        }
      });
      return;
    }

    // 7. Atomically consume nonce to eliminate concurrent TOCTOU replay races
    if (typeof nonceStore.consume === 'function') {
      const accepted = await nonceStore.consume(nonce, toleranceSeconds);
      if (!accepted) {
        res.status(HttpStatus.UNAUTHORIZED).json({
          success: false,
          message: 'Replay attack detected: nonce has already been processed',
          error: {
            code: ErrorCode.SIGNATURE_NONCE_REPLAYED
          }
        });
        return;
      }
    } else {
      await nonceStore.add(nonce, toleranceSeconds);
    }

    next();
  };
}
