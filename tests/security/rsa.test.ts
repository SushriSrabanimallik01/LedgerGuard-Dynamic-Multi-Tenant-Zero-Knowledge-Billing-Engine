import express, { Request, Response } from 'express';
import request from 'supertest';
import {
  generateRsaKeyPair,
  computeBodyHash,
  buildCanonicalPayload,
  signPayload,
  verifyRsaSignature,
  isTimestampValid,
  InMemoryNonceStore,
  RedisNonceStore
} from '../../backend/src/security/rsa';
import {
  verifySignature,
  defaultDevKeyStore,
  rawBodyVerify,
  registerDevTenantKey,
  tenantKeyStore,
  MongoPublicKeyRepository,
  setPublicKeyRepository
} from '../../backend/src/middleware/verifySignature';
import { IRedisClientLike } from '../../backend/src/middleware/rateLimiter';
import { generateAccessToken } from '../../backend/src/security/jwt';
import { createSecureBillingRouter } from '../../backend/src/adapters/billingAnalyticsAdapter';
import { UserRole } from '../../shared/types/auth.types';
import { ErrorCode } from '../../shared/types/api.types';
import { SecurityHeaders } from '../../shared/types/tenant.types';

describe('Security Module: RSA Request Verification (rsa.ts & verifySignature.ts)', () => {
  let keyPairA: { publicKey: string; privateKey: string };
  let keyPairB: { publicKey: string; privateKey: string };

  beforeAll(() => {
    // Generate test RSA 2048-bit key pairs
    keyPairA = generateRsaKeyPair();
    keyPairB = generateRsaKeyPair();

    // Register in dev key store
    defaultDevKeyStore.set('key_tenant_alpha', keyPairA.publicKey);
    defaultDevKeyStore.set('key_tenant_beta', keyPairB.publicKey);
  });

  describe('Cryptographic Primitives (rsa.ts)', () => {
    it('should generate valid 2048-bit RSA PEM key pairs', () => {
      expect(keyPairA.publicKey).toContain('BEGIN PUBLIC KEY');
      expect(keyPairA.privateKey).toContain('BEGIN PRIVATE KEY');
    });

    it('should compute consistent SHA-256 body hash', () => {
      const payload1 = { amount: 100, currency: 'USD' };
      const payload2 = { amount: 100, currency: 'USD' };
      const hash1 = computeBodyHash(payload1);
      const hash2 = computeBodyHash(payload2);

      expect(hash1).toBe(hash2);
      expect(hash1).toHaveLength(64); // 64 hex characters
    });

    it('should produce different hashes for different body payloads', () => {
      const hashOriginal = computeBodyHash({ amount: 100, currency: 'USD' });
      const hashTampered = computeBodyHash({ amount: 9999, currency: 'USD' });

      expect(hashOriginal).not.toBe(hashTampered);
    });

    it('should correctly sign and verify canonical string with RSA-PSS', () => {
      const canonical = buildCanonicalPayload({
        method: 'POST',
        path: '/api/v1/billing/charges',
        timestamp: Math.floor(Date.now() / 1000),
        nonce: 'nonce_random_123',
        bodyHash: computeBodyHash({ amount: 50 })
      });

      const signature = signPayload(canonical, keyPairA.privateKey);
      expect(typeof signature).toBe('string');

      const isValid = verifyRsaSignature(canonical, signature, keyPairA.publicKey);
      expect(isValid).toBe(true);
    });

    it('should reject signature when payload is modified (tamper test)', () => {
      const originalCanonical = buildCanonicalPayload({
        method: 'POST',
        path: '/api/v1/billing/charges',
        timestamp: Math.floor(Date.now() / 1000),
        nonce: 'nonce_orig',
        bodyHash: computeBodyHash({ amount: 50 })
      });

      const signature = signPayload(originalCanonical, keyPairA.privateKey);

      // Attacker changes the amount in canonical string
      const tamperedCanonical = buildCanonicalPayload({
        method: 'POST',
        path: '/api/v1/billing/charges',
        timestamp: Math.floor(Date.now() / 1000),
        nonce: 'nonce_orig',
        bodyHash: computeBodyHash({ amount: 5000 })
      });

      const isValid = verifyRsaSignature(tamperedCanonical, signature, keyPairA.publicKey);
      expect(isValid).toBe(false);
    });

    it('should reject signature when verified against wrong public key', () => {
      const canonical = buildCanonicalPayload({
        method: 'POST',
        path: '/api/v1/billing/charges',
        timestamp: Math.floor(Date.now() / 1000),
        nonce: 'nonce_1',
        bodyHash: computeBodyHash({})
      });

      // Signed with Tenant A's private key
      const signature = signPayload(canonical, keyPairA.privateKey);

      // Attempt verification with Tenant B's public key
      const isValid = verifyRsaSignature(canonical, signature, keyPairB.publicKey);
      expect(isValid).toBe(false);
    });

    it('should validate timestamp within 300s tolerance window', () => {
      const nowSeconds = Math.floor(Date.now() / 1000);
      expect(isTimestampValid(nowSeconds, 300)).toBe(true);
      expect(isTimestampValid(nowSeconds - 100, 300)).toBe(true);
      expect(isTimestampValid(nowSeconds + 100, 300)).toBe(true);

      // Expired: older than 300 seconds
      expect(isTimestampValid(nowSeconds - 301, 300)).toBe(false);
      // Future drift: more than 300 seconds ahead
      expect(isTimestampValid(nowSeconds + 301, 300)).toBe(false);
      // Malformed timestamp
      expect(isTimestampValid('invalid_time', 300)).toBe(false);
    });
  });

  describe('Signature Verification Middleware (verifySignature.ts)', () => {
    let app: express.Application;
    let testNonceStore: InMemoryNonceStore;

    beforeEach(() => {
      testNonceStore = new InMemoryNonceStore();
      app = express();
      app.use(express.json());

      app.post(
        '/api/v1/billing/charge',
        verifySignature({
          nonceStore: testNonceStore,
          toleranceSeconds: 300
        }),
        (req: Request, res: Response) => {
          res.json({ success: true, message: 'Billing charge processed', data: req.body });
        }
      );
    });

    const createSignedHeaders = (params: {
      method: string;
      path: string;
      body: unknown;
      keyId: string;
      privateKey: string;
      timestamp?: number;
      nonce?: string;
    }) => {
      const timestamp = params.timestamp ?? Math.floor(Date.now() / 1000);
      const nonce = params.nonce ?? `nonce_${Math.random().toString(36).substring(2)}`;
      const bodyHash = computeBodyHash(params.body);

      const canonical = buildCanonicalPayload({
        method: params.method,
        path: params.path,
        timestamp,
        nonce,
        bodyHash
      });

      const signature = signPayload(canonical, params.privateKey);

      return {
        [SecurityHeaders.KEY_ID]: params.keyId,
        [SecurityHeaders.TIMESTAMP]: String(timestamp),
        [SecurityHeaders.NONCE]: nonce,
        [SecurityHeaders.SIGNATURE]: signature
      };
    };

    it('should accept a legitimately signed request', async () => {
      const body = { amount: 250, currency: 'USD', customerId: 'cust_99' };
      const headers = createSignedHeaders({
        method: 'POST',
        path: '/api/v1/billing/charge',
        body,
        keyId: 'key_tenant_alpha',
        privateKey: keyPairA.privateKey
      });

      const res = await request(app)
        .post('/api/v1/billing/charge')
        .set(headers)
        .send(body);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data.amount).toBe(250);
    });

    it('should reject request when required signature headers are missing', async () => {
      const res = await request(app)
        .post('/api/v1/billing/charge')
        .send({ amount: 100 });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe(ErrorCode.SIGNATURE_HEADER_MISSING);
      expect(res.body.error.details.missingHeaders).toContain(SecurityHeaders.KEY_ID);
      expect(res.body.error.details.missingHeaders).toContain(SecurityHeaders.SIGNATURE);
    });

    it('should reject request with expired timestamp (>300 seconds old)', async () => {
      const body = { amount: 100 };
      const staleTimestamp = Math.floor(Date.now() / 1000) - 400; // 400s in the past

      const headers = createSignedHeaders({
        method: 'POST',
        path: '/api/v1/billing/charge',
        body,
        keyId: 'key_tenant_alpha',
        privateKey: keyPairA.privateKey,
        timestamp: staleTimestamp
      });

      const res = await request(app)
        .post('/api/v1/billing/charge')
        .set(headers)
        .send(body);

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe(ErrorCode.SIGNATURE_TIMESTAMP_EXPIRED);
    });

    it('should reject replay attack (same nonce submitted twice)', async () => {
      const body = { amount: 50 };
      const fixedNonce = 'unique_nonce_abc123';

      const headers = createSignedHeaders({
        method: 'POST',
        path: '/api/v1/billing/charge',
        body,
        keyId: 'key_tenant_alpha',
        privateKey: keyPairA.privateKey,
        nonce: fixedNonce
      });

      // First execution: should succeed
      const firstRes = await request(app)
        .post('/api/v1/billing/charge')
        .set(headers)
        .send(body);
      expect(firstRes.status).toBe(200);

      // Replay execution: exact duplicate request re-sent by attacker
      const secondRes = await request(app)
        .post('/api/v1/billing/charge')
        .set(headers)
        .send(body);

      expect(secondRes.status).toBe(401);
      expect(secondRes.body.error.code).toBe(ErrorCode.SIGNATURE_NONCE_REPLAYED);
      expect(secondRes.body.message).toMatch(/replay attack detected/i);
    });

    it('should reject request if unknown keyId is provided', async () => {
      const body = { amount: 100 };
      const headers = createSignedHeaders({
        method: 'POST',
        path: '/api/v1/billing/charge',
        body,
        keyId: 'key_non_existent',
        privateKey: keyPairA.privateKey
      });

      const res = await request(app)
        .post('/api/v1/billing/charge')
        .set(headers)
        .send(body);

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe(ErrorCode.SIGNATURE_KEY_NOT_FOUND);
    });

    it('should reject request when body payload is modified in transit (data tampering)', async () => {
      const originalBody = { amount: 100, recipient: 'vendor_a' };
      // Headers signed for amount 100
      const headers = createSignedHeaders({
        method: 'POST',
        path: '/api/v1/billing/charge',
        body: originalBody,
        keyId: 'key_tenant_alpha',
        privateKey: keyPairA.privateKey
      });

      // Attacker intercepts and modifies body to amount 100000
      const tamperedBody = { amount: 100000, recipient: 'attacker_account' };

      const res = await request(app)
        .post('/api/v1/billing/charge')
        .set(headers)
        .send(tamperedBody);

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe(ErrorCode.SIGNATURE_INVALID);
      expect(res.body.message).toMatch(/invalid signature or payload modified/i);
    });

    it('should reject whitespace-only signature headers', async () => {
      const res = await request(app)
        .post('/api/v1/billing/charge')
        .set({
          [SecurityHeaders.KEY_ID]: 'key_tenant_alpha',
          [SecurityHeaders.TIMESTAMP]: String(Math.floor(Date.now() / 1000)),
          [SecurityHeaders.NONCE]: 'valid_nonce_1',
          [SecurityHeaders.SIGNATURE]: '   '
        })
        .send({ amount: 100 });

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe(ErrorCode.SIGNATURE_HEADER_MISSING);
    });

    it('should protect query parameters against in-transit tampering', async () => {
      const body = { amount: 100 };
      const signedHeaders = createSignedHeaders({
        method: 'POST',
        path: '/api/v1/billing/charge?tier=standard&dryRun=true',
        body,
        keyId: 'key_tenant_alpha',
        privateKey: keyPairA.privateKey
      });

      // Attacker modifies query parameter from dryRun=true to dryRun=false
      const res = await request(app)
        .post('/api/v1/billing/charge?tier=standard&dryRun=false')
        .set(signedHeaders)
        .send(body);

      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe(ErrorCode.SIGNATURE_INVALID);
    });

    it('should accept legitimately signed request with query parameters', async () => {
      const body = { amount: 100 };
      const signedHeaders = createSignedHeaders({
        method: 'POST',
        path: '/api/v1/billing/charge?tier=enterprise',
        body,
        keyId: 'key_tenant_alpha',
        privateKey: keyPairA.privateKey
      });

      const res = await request(app)
        .post('/api/v1/billing/charge?tier=enterprise')
        .set(signedHeaders)
        .send(body);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    });

    it('should prevent concurrent TOCTOU replay attacks when same signed request arrives simultaneously', async () => {
      const body = { amount: 500 };
      const headers = createSignedHeaders({
        method: 'POST',
        path: '/api/v1/billing/charge',
        body,
        keyId: 'key_tenant_alpha',
        privateKey: keyPairA.privateKey,
        nonce: 'concurrent_nonce_race_test'
      });

      const [res1, res2] = await Promise.all([
        request(app).post('/api/v1/billing/charge').set(headers).send(body),
        request(app).post('/api/v1/billing/charge').set(headers).send(body)
      ]);

      const statuses = [res1.status, res2.status].sort();
      expect(statuses).toEqual([200, 401]);
    });
  });

  describe('Stage 3 Hardening: Raw Body, Redis Nonce Store & Tenant-Bound Keys', () => {
    it('should verify exact raw wire body bytes via rawBodyVerify even with non-canonical JSON formatting', async () => {
      const nonceStore = new InMemoryNonceStore();
      const rawApp = express();
      rawApp.use(express.json({ verify: rawBodyVerify }));
      rawApp.post(
        '/api/v1/billing/raw',
        verifySignature({ nonceStore, toleranceSeconds: 300 }),
        (req: Request, res: Response) => {
          res.status(200).json({ success: true, rawCaptured: Buffer.isBuffer(req.rawBody), data: req.body });
        }
      );

      // Client sends non-compact JSON string on the wire and signs the exact wire bytes
      const rawJsonPayload = '{ "currency" : "USD",  "amount" : 450 }';
      const timestamp = Math.floor(Date.now() / 1000);
      const nonce = 'nonce_raw_bytes_1';
      const canonical = buildCanonicalPayload({
        method: 'POST',
        path: '/api/v1/billing/raw',
        timestamp,
        nonce,
        bodyHash: computeBodyHash(rawJsonPayload)
      });
      const signature = signPayload(canonical, keyPairA.privateKey);

      const res = await request(rawApp)
        .post('/api/v1/billing/raw')
        .set('Content-Type', 'application/json')
        .set({
          [SecurityHeaders.KEY_ID]: 'key_tenant_alpha',
          [SecurityHeaders.TIMESTAMP]: String(timestamp),
          [SecurityHeaders.NONCE]: nonce,
          [SecurityHeaders.SIGNATURE]: signature
        })
        .send(rawJsonPayload);

      expect(res.status).toBe(200);
      expect(res.body.rawCaptured).toBe(true);
      expect(res.body.data.amount).toBe(450);
    });

    it('should enforce distributed anti-replay across instances via RedisNonceStore and fall back safely on outage', async () => {
      const storeMap = new Map<string, { val: string; expiresAt: number }>();
      let simulateRedisDown = false;

      const simulatedRedis: IRedisClientLike = {
        isOpen: true,
        isReady: true,
        async get(key: string): Promise<string | null> {
          if (simulateRedisDown) throw new Error('ECONNREFUSED');
          const entry = storeMap.get(key);
          if (!entry || entry.expiresAt <= Date.now()) {
            storeMap.delete(key);
            return null;
          }
          return entry.val;
        },
        async set(key: string, value: string, opts?: unknown): Promise<unknown> {
          if (simulateRedisDown) throw new Error('ECONNREFUSED');
          const options = opts as { EX?: number; NX?: boolean } | undefined;
          const existing = storeMap.get(key);
          const isAlive = existing && existing.expiresAt > Date.now();
          if (options?.NX && isAlive) {
            return null;
          }
          const ttlSec = options?.EX ?? 300;
          storeMap.set(key, { val: value, expiresAt: Date.now() + ttlSec * 1000 });
          return 'OK';
        }
      };

      // Two independent backend instances sharing one Redis client
      const redisNonceStore1 = new RedisNonceStore({ client: simulatedRedis, prefix: 'rsa:test_nonce:' });
      const redisNonceStore2 = new RedisNonceStore({ client: simulatedRedis, prefix: 'rsa:test_nonce:' });

      const app1 = express();
      app1.use(express.json({ verify: rawBodyVerify }));
      app1.post('/pay', verifySignature({ nonceStore: redisNonceStore1 }), (_req, res) =>
        res.status(200).json({ instance: 1 })
      );

      const app2 = express();
      app2.use(express.json({ verify: rawBodyVerify }));
      app2.post('/pay', verifySignature({ nonceStore: redisNonceStore2 }), (_req, res) =>
        res.status(200).json({ instance: 2 })
      );

      const payload = { amount: 99 };
      const ts = Math.floor(Date.now() / 1000);
      const nonce = 'shared_redis_nonce_1';
      const canonical = buildCanonicalPayload({
        method: 'POST',
        path: '/pay',
        timestamp: ts,
        nonce,
        bodyHash: computeBodyHash(payload)
      });
      const sig = signPayload(canonical, keyPairA.privateKey);
      const headers = {
        [SecurityHeaders.KEY_ID]: 'key_tenant_alpha',
        [SecurityHeaders.TIMESTAMP]: String(ts),
        [SecurityHeaders.NONCE]: nonce,
        [SecurityHeaders.SIGNATURE]: sig
      };

      const resInstance1 = await request(app1).post('/pay').set(headers).send(payload);
      expect(resInstance1.status).toBe(200);

      // Replaying the identical request against Instance 2 must be blocked by Redis SET NX
      const replayInstance2 = await request(app2).post('/pay').set(headers).send(payload);
      expect(replayInstance2.status).toBe(401);
      expect(replayInstance2.body.error.code).toBe(ErrorCode.SIGNATURE_NONCE_REPLAYED);

      // Simulate Redis outage -> bounded local fallback still prevents replay on Instance 1
      simulateRedisDown = true;
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      const fallbackNonce = 'fallback_only_nonce_1';
      const fallbackCanonical = buildCanonicalPayload({
        method: 'POST',
        path: '/pay',
        timestamp: ts,
        nonce: fallbackNonce,
        bodyHash: computeBodyHash(payload)
      });
      const fallbackHeaders = {
        [SecurityHeaders.KEY_ID]: 'key_tenant_alpha',
        [SecurityHeaders.TIMESTAMP]: String(ts),
        [SecurityHeaders.NONCE]: fallbackNonce,
        [SecurityHeaders.SIGNATURE]: signPayload(fallbackCanonical, keyPairA.privateKey)
      };

      expect((await request(app1).post('/pay').set(fallbackHeaders).send(payload)).status).toBe(200);
      const fallbackReplay = await request(app1).post('/pay').set(fallbackHeaders).send(payload);
      expect(fallbackReplay.status).toBe(401);
      expect(fallbackReplay.body.error.code).toBe(ErrorCode.SIGNATURE_NONCE_REPLAYED);
      warnSpy.mockRestore();
    });

    it('should enforce tenant key ownership on full JWT + Tenant + RBAC + RSA billing adapter pipeline', async () => {
      registerDevTenantKey({
        keyId: 'org_alpha_bound_key',
        publicKey: keyPairA.publicKey,
        organizationId: 'org_alpha',
        isActive: true
      });
      registerDevTenantKey({
        keyId: 'org_beta_bound_key',
        publicKey: keyPairB.publicKey,
        organizationId: 'org_beta',
        isActive: true
      });

      const nonceStore = new InMemoryNonceStore();
      const secureApp = express();
      secureApp.use(express.json({ verify: rawBodyVerify }));
      secureApp.use(
        '/api/v1/billing',
        createSecureBillingRouter((_req, res) => res.status(201).json({ success: true }), {
          requireSignature: true,
          signatureOptions: { nonceStore, toleranceSeconds: 300 }
        })
      );

      const betaJwt = generateAccessToken({
        userId: 'usr_beta',
        email: 'billing@beta.com',
        role: UserRole.BILLING_MANAGER,
        organizationId: 'org_beta'
      });

      const body = { amount: 200 };
      const ts = Math.floor(Date.now() / 1000);

      // Tenant Beta signs with Tenant Alpha's keyId + Alpha's key while presenting Beta's JWT -> 403
      const crossKeyCanonical = buildCanonicalPayload({
        method: 'POST',
        path: '/api/v1/billing/pay',
        timestamp: ts,
        nonce: 'cross_tenant_key_nonce',
        bodyHash: computeBodyHash(body)
      });
      const crossKeyRes = await request(secureApp)
        .post('/api/v1/billing/pay')
        .set('Authorization', `Bearer ${betaJwt}`)
        .set({
          [SecurityHeaders.KEY_ID]: 'org_alpha_bound_key',
          [SecurityHeaders.TIMESTAMP]: String(ts),
          [SecurityHeaders.NONCE]: 'cross_tenant_key_nonce',
          [SecurityHeaders.SIGNATURE]: signPayload(crossKeyCanonical, keyPairA.privateKey)
        })
        .send(body);

      expect(crossKeyRes.status).toBe(403);
      expect(crossKeyRes.body.error.code).toBe(ErrorCode.FORBIDDEN_TENANT_ACCESS);

      // Tenant Beta signs with Tenant Beta's own bound key + Beta's JWT -> 201
      const validCanonical = buildCanonicalPayload({
        method: 'POST',
        path: '/api/v1/billing/pay',
        timestamp: ts,
        nonce: 'valid_beta_key_nonce',
        bodyHash: computeBodyHash(body)
      });
      const validRes = await request(secureApp)
        .post('/api/v1/billing/pay')
        .set('Authorization', `Bearer ${betaJwt}`)
        .set({
          [SecurityHeaders.KEY_ID]: 'org_beta_bound_key',
          [SecurityHeaders.TIMESTAMP]: String(ts),
          [SecurityHeaders.NONCE]: 'valid_beta_key_nonce',
          [SecurityHeaders.SIGNATURE]: signPayload(validCanonical, keyPairB.privateKey)
        })
        .send(body);

      expect(validRes.status).toBe(201);
      expect(validRes.body.success).toBe(true);

      tenantKeyStore.delete('org_alpha_bound_key');
      tenantKeyStore.delete('org_beta_bound_key');
      defaultDevKeyStore.delete('org_alpha_bound_key');
      defaultDevKeyStore.delete('org_beta_bound_key');
    });

    it('should resolve organization public keys via MongoPublicKeyRepository contract', async () => {
      const mockOrgModel = {
        async findOne(query: { keyId: string }) {
          if (query.keyId === 'key_mongo_org') {
            return {
              _id: { toString: () => 'org_mongo_1' },
              keyId: 'key_mongo_org',
              publicKey: keyPairA.publicKey,
              status: 'active'
            };
          }
          return null;
        }
      };

      const repo = new MongoPublicKeyRepository(mockOrgModel);
      setPublicKeyRepository(repo);

      try {
        const found = await repo.findByKeyId('key_mongo_org');
        expect(found).toEqual({
          keyId: 'key_mongo_org',
          publicKey: keyPairA.publicKey,
          organizationId: 'org_mongo_1',
          isActive: true
        });
        expect(await repo.findByKeyId('missing')).toBeNull();
      } finally {
        setPublicKeyRepository(null);
      }
    });
  });
});
