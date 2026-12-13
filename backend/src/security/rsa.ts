import crypto from 'crypto';
import { securityConfig } from './securityConfig';
import redisClient from '../config/redis';
import { IRedisClientLike } from '../middleware/rateLimiter';

/**
 * Components required to formulate the canonical signature string
 */
export interface CanonicalPayloadInput {
  method: string;
  path: string;
  timestamp: string | number;
  nonce: string;
  bodyHash: string;
}

/**
 * Nonce tracker interface to prevent replay attacks within timestamp tolerance window.
 * Supports atomic `consume` (e.g. Redis SET NX EX) to eliminate concurrent TOCTOU races.
 */
export interface INonceStore {
  has(nonce: string): Promise<boolean> | boolean;
  add(nonce: string, ttlSeconds: number): Promise<void> | void;
  consume?(nonce: string, ttlSeconds: number): Promise<boolean> | boolean;
}

/**
 * In-memory Nonce Store for development, testing, and bounded outage fallback.
 * Clears expired nonces lazily on lookup.
 */
export class InMemoryNonceStore implements INonceStore {
  private nonces = new Map<string, number>();

  public has(nonce: string): boolean {
    const expiresAt = this.nonces.get(nonce);
    if (!expiresAt) return false;
    if (Date.now() > expiresAt) {
      this.nonces.delete(nonce);
      return false;
    }
    return true;
  }

  public add(nonce: string, ttlSeconds: number): void {
    const expiresAt = Date.now() + ttlSeconds * 1000;
    this.nonces.set(nonce, expiresAt);
  }

  public consume(nonce: string, ttlSeconds: number): boolean {
    if (this.has(nonce)) {
      return false;
    }
    this.add(nonce, ttlSeconds);
    return true;
  }

  public clear(): void {
    this.nonces.clear();
  }
}

/**
 * Distributed Redis-backed Nonce Store coordinated with Purnima's Redis infrastructure.
 * Uses atomic `SET <prefix><nonce> 1 EX <ttl> NX` to prevent replay attacks across
 * horizontally scaled backend instances, falling back to a bounded in-memory store
 * if Redis is disconnected or unreachable.
 */
export class RedisNonceStore implements INonceStore {
  private client: IRedisClientLike;
  public readonly prefix: string;
  private readonly fallbackStore = new InMemoryNonceStore();
  private lastWarningTimestamp = 0;
  private static readonly WARNING_THROTTLE_MS = 60_000;

  constructor(options?: { client?: IRedisClientLike; prefix?: string }) {
    this.client = options?.client ?? redisClient;
    this.prefix = options?.prefix ?? 'rsa:nonce:';
  }

  public getClient(): IRedisClientLike {
    return this.client;
  }

  public setClient(client: IRedisClientLike): void {
    this.client = client;
  }

  private logOutageWarning(err: unknown): void {
    const now = Date.now();
    if (now - this.lastWarningTimestamp > RedisNonceStore.WARNING_THROTTLE_MS) {
      this.lastWarningTimestamp = now;
      console.warn(
        `[LedgerGuard] Redis nonce store offline/error: ${(err as Error)?.message ?? 'unknown'}. Falling back to bounded in-memory nonce tracking.`
      );
    }
  }

  public async has(nonce: string): Promise<boolean> {
    if (this.fallbackStore.has(nonce)) {
      return true;
    }

    const prefixedKey = `${this.prefix}${nonce}`;
    if (this.client.isReady || this.client.isOpen) {
      try {
        if (typeof this.client.get === 'function') {
          const existing = await this.client.get(prefixedKey);
          return existing !== null;
        }
        if (typeof this.client.sendCommand === 'function') {
          const exists = await this.client.sendCommand(['EXISTS', prefixedKey]);
          return Number(exists) > 0;
        }
      } catch (err: unknown) {
        this.logOutageWarning(err);
      }
    }

    return false;
  }

  public async add(nonce: string, ttlSeconds: number): Promise<void> {
    await this.consume(nonce, ttlSeconds);
  }

  public async consume(nonce: string, ttlSeconds: number): Promise<boolean> {
    const ttl = Math.max(1, Math.ceil(ttlSeconds));
    const prefixedKey = `${this.prefix}${nonce}`;

    if (this.client.isReady || this.client.isOpen) {
      try {
        if (typeof this.client.set === 'function') {
          const result = await this.client.set(prefixedKey, '1', { EX: ttl, NX: true });
          return result === 'OK' || result === true;
        }
        if (typeof this.client.sendCommand === 'function') {
          const result = await this.client.sendCommand(['SET', prefixedKey, '1', 'EX', String(ttl), 'NX']);
          return result === 'OK' || result === true;
        }
      } catch (err: unknown) {
        this.logOutageWarning(err);
      }
    }

    // Bounded in-memory fallback when Redis is unavailable
    return this.fallbackStore.consume(nonce, ttl);
  }
}

/**
 * Generate a new 2048-bit RSA key pair in PEM format.
 * - Private key: PKCS#8 PEM
 * - Public key: SPKI PEM
 */
export function generateRsaKeyPair(): { publicKey: string; privateKey: string } {
  return crypto.generateKeyPairSync('rsa', {
    modulusLength: securityConfig.rsa.keySize,
    publicKeyEncoding: {
      type: 'spki',
      format: 'pem'
    },
    privateKeyEncoding: {
      type: 'pkcs8',
      format: 'pem'
    }
  });
}

/**
 * Compute SHA-256 hash of request body in hex encoding.
 * Ensures consistent canonical hashing for JSON objects, strings, or empty payloads.
 *
 * @param body - Request body (string, Buffer, object, or undefined)
 * @returns Hex-encoded SHA-256 hash
 */
export function computeBodyHash(body: unknown): string {
  const hash = crypto.createHash(securityConfig.rsa.hashAlgorithm);

  if (body === undefined || body === null) {
    hash.update('');
  } else if (Buffer.isBuffer(body)) {
    hash.update(body);
  } else if (typeof body === 'string') {
    hash.update(body);
  } else {
    // If it's an object, stringify with consistent key order if needed or standard JSON
    hash.update(JSON.stringify(body));
  }

  return hash.digest('hex');
}

/**
 * Construct the canonical payload string for RSA signature.
 *
 * Format:
 * METHOD\nPATH\nTIMESTAMP\nNONCE\nBODY_HASH
 */
export function buildCanonicalPayload(input: CanonicalPayloadInput): string {
  const normalizedMethod = input.method.toUpperCase();
  const normalizedPath = input.path;
  const timestampStr = String(input.timestamp);
  const nonce = input.nonce;
  const bodyHash = input.bodyHash;

  return [normalizedMethod, normalizedPath, timestampStr, nonce, bodyHash].join('\n');
}

/**
 * Sign a canonical string using RSA-PSS with SHA-256.
 *
 * @param canonicalPayload - The string constructed via buildCanonicalPayload
 * @param privateKeyPem - RSA private key in PEM format
 * @returns Base64-encoded signature
 */
export function signPayload(canonicalPayload: string, privateKeyPem: string): string {
  const signer = crypto.createSign(securityConfig.rsa.hashAlgorithm);
  signer.update(canonicalPayload);

  return signer.sign(
    {
      key: privateKeyPem,
      padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
      saltLength: securityConfig.rsa.saltLength
    },
    'base64'
  );
}

/**
 * Verify an RSA-PSS signature against a canonical payload.
 *
 * @param canonicalPayload - The constructed canonical string
 * @param signatureBase64 - The client's Base64 signature
 * @param publicKeyPem - Organization's public key in PEM format
 * @returns boolean true if signature is valid, false otherwise
 */
export function verifyRsaSignature(
  canonicalPayload: string,
  signatureBase64: string,
  publicKeyPem: string
): boolean {
  if (!canonicalPayload || !signatureBase64 || !publicKeyPem) {
    return false;
  }

  try {
    const verifier = crypto.createVerify(securityConfig.rsa.hashAlgorithm);
    verifier.update(canonicalPayload);

    return verifier.verify(
      {
        key: publicKeyPem,
        padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
        saltLength: securityConfig.rsa.saltLength
      },
      signatureBase64,
      'base64'
    );
  } catch {
    // Catch invalid PEM formatting or crypto parse exceptions safely
    return false;
  }
}

/**
 * Validate that the request timestamp is within the allowed replay window (default 300 seconds).
 * Protects against replay attacks with delayed packets.
 *
 * @param timestamp - Client timestamp in seconds or milliseconds
 * @param toleranceSeconds - Maximum allowed drift (default 300s)
 * @returns boolean
 */
export function isTimestampValid(
  timestamp: string | number,
  toleranceSeconds: number = securityConfig.rsa.timestampToleranceSeconds
): boolean {
  const parsed = Number(timestamp);
  if (isNaN(parsed) || parsed <= 0) {
    return false;
  }

  // Handle both seconds (10 digits) and milliseconds (13 digits)
  const reqTimeMs = parsed < 10000000000 ? parsed * 1000 : parsed;
  const nowMs = Date.now();
  const diffSeconds = Math.abs(nowMs - reqTimeMs) / 1000;

  return diffSeconds <= toleranceSeconds;
}
