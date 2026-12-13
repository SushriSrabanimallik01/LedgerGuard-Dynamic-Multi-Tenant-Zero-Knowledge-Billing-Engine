import request from 'supertest';
import realGatewayApp from '../../backend/src/app';
import BillingRecord from '../../backend/src/models/BillingRecord';
import LedgerEntry from '../../backend/src/models/LedgerEntry';
import { acquireLock, releaseLock } from '../../backend/src/redis/redisLock';
import { validatePaymentData } from '../../backend/src/validators/billingvalidator';
import { checkIdempotency } from '../../backend/src/services/idempotencyService';
import { getTenantUsage } from '../../backend/src/services/analyticsService';
import { generateAccessToken } from '../../backend/src/security/jwt';
import {
  generateRsaKeyPair,
  computeBodyHash,
  buildCanonicalPayload,
  signPayload,
  InMemoryNonceStore
} from '../../backend/src/security/rsa';
import {
  registerDevTenantKey,
  tenantKeyStore,
  defaultDevKeyStore,
  defaultRedisNonceStore
} from '../../backend/src/middleware/verifySignature';
import { UserRole } from '../../shared/types/auth.types';
import { ErrorCode } from '../../shared/types/api.types';
import { SecurityHeaders } from '../../shared/types/tenant.types';

jest.mock('../../backend/src/models/BillingRecord', () => ({
  __esModule: true,
  default: {
    findOne: jest.fn(),
    create: jest.fn(),
    deleteOne: jest.fn(),
    aggregate: jest.fn()
  }
}));

jest.mock('../../backend/src/models/LedgerEntry', () => ({
  __esModule: true,
  default: {
    create: jest.fn(),
    find: jest.fn()
  }
}));

jest.mock('../../backend/src/redis/redisLock', () => ({
  acquireLock: jest.fn(),
  releaseLock: jest.fn()
}));

describe('Billing, Ledger & Analytics API Integration Tests', () => {
  const tenantAToken = generateAccessToken({
    userId: 'usr_a_admin',
    email: 'admin@alpha.com',
    role: UserRole.ORG_ADMIN,
    organizationId: 'org_alpha'
  });

  const superAdminToken = generateAccessToken({
    userId: 'usr_super',
    email: 'super@ledgerguard.io',
    role: UserRole.SUPER_ADMIN,
    organizationId: 'org_system'
  });

  beforeEach(() => {
    jest.clearAllMocks();
    (acquireLock as jest.Mock).mockResolvedValue(true);
    (releaseLock as jest.Mock).mockResolvedValue(true);
  });

  describe('Payment Input Validator (billingvalidator.ts)', () => {
    it('should reject invalid, missing, non-numeric, and non-positive amounts', () => {
      expect(validatePaymentData(null)).toMatch(/Invalid payment data/i);
      expect(validatePaymentData({ tenantId: 'org_a', amount: 100 })).toMatch(/Missing required/i);
      expect(validatePaymentData({ tenantId: '   ', amount: 100, transactionId: 'tx_1' })).toMatch(
        /non-empty strings/i
      );
      expect(
        validatePaymentData({ tenantId: 'org_a', amount: '100', transactionId: 'tx_1' })
      ).toMatch(/valid number/i);
      expect(validatePaymentData({ tenantId: 'org_a', amount: -25, transactionId: 'tx_1' })).toMatch(
        /greater than zero/i
      );
      expect(validatePaymentData({ tenantId: 'org_a', amount: 25, transactionId: 'tx_1' })).toBeNull();
    });
  });

  describe('Idempotency & Analytics Services', () => {
    it('should return existing BillingRecord when transactionId already exists', async () => {
      const existing = { tenantId: 'org_alpha', amount: 100, transactionId: 'tx_dup', status: 'paid' };
      (BillingRecord.findOne as jest.Mock).mockResolvedValueOnce(existing);
      expect(await checkIdempotency('tx_dup')).toEqual(existing);

      (BillingRecord.findOne as jest.Mock).mockResolvedValueOnce(null);
      expect(await checkIdempotency('tx_new')).toBeNull();
    });

    it('should aggregate tenant usage or return zero summary when empty', async () => {
      (BillingRecord.aggregate as jest.Mock).mockResolvedValueOnce([
        { _id: 'org_alpha', totalSpent: 1500, totalTransactions: 3 }
      ]);
      expect(await getTenantUsage('org_alpha')).toEqual({
        tenantId: 'org_alpha',
        totalSpent: 1500,
        totalTransactions: 3
      });

      (BillingRecord.aggregate as jest.Mock).mockResolvedValueOnce([]);
      expect(await getTenantUsage('org_empty')).toEqual({
        tenantId: 'org_empty',
        totalSpent: 0,
        totalTransactions: 0
      });
    });
  });

  describe('End-to-End Authenticated Billing, Analytics & Ledger Routes', () => {
    it('should inject JWT tenantId when omitted in POST /api/v1/billing/payment and succeed (200)', async () => {
      const createdBilling = {
        tenantId: 'org_alpha',
        amount: 450,
        transactionId: 'tx_e2e_1',
        status: 'paid'
      };
      (BillingRecord.findOne as jest.Mock).mockResolvedValue(null);
      (BillingRecord.create as jest.Mock).mockResolvedValue(createdBilling);
      (LedgerEntry.create as jest.Mock).mockResolvedValue({});

      const res = await request(realGatewayApp)
        .post('/api/v1/billing/payment')
        .set('Authorization', `Bearer ${tenantAToken}`)
        .send({ amount: 450, transactionId: 'tx_e2e_1' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(BillingRecord.create).toHaveBeenCalledWith(
        expect.objectContaining({ tenantId: 'org_alpha', amount: 450, transactionId: 'tx_e2e_1' })
      );
      expect(LedgerEntry.create).toHaveBeenCalledWith(
        expect.objectContaining({ tenantId: 'org_alpha', amount: 450, type: 'CREDIT' })
      );
    });

    it('should return 409 Conflict when concurrent Redis lock is busy', async () => {
      (acquireLock as jest.Mock).mockResolvedValueOnce(false);

      const res = await request(realGatewayApp)
        .post('/api/v1/billing/payment')
        .set('Authorization', `Bearer ${tenantAToken}`)
        .send({ amount: 120, transactionId: 'tx_busy_lock' });

      expect(res.status).toBe(409);
      expect(res.body.success).toBe(false);
    });

    it('should allow valid RSA-PSS signed payment on POST /api/v1/billing/payment/signed (200)', async () => {
      const kp = generateRsaKeyPair();
      registerDevTenantKey({
        keyId: 'key_alpha_e2e',
        publicKey: kp.publicKey,
        organizationId: 'org_alpha',
        isActive: true
      });

      const createdBilling = {
        tenantId: 'org_alpha',
        amount: 750,
        transactionId: 'tx_signed_e2e',
        status: 'paid'
      };
      (BillingRecord.findOne as jest.Mock).mockResolvedValue(null);
      (BillingRecord.create as jest.Mock).mockResolvedValue(createdBilling);
      (LedgerEntry.create as jest.Mock).mockResolvedValue({});

      const body = { amount: 750, transactionId: 'tx_signed_e2e' };
      const timestamp = Math.floor(Date.now() / 1000);
      const nonce = `nonce_signed_e2e_${Date.now()}`;
      const canonical = buildCanonicalPayload({
        method: 'POST',
        path: '/api/v1/billing/payment/signed',
        timestamp,
        nonce,
        bodyHash: computeBodyHash(body)
      });

      try {
        const res = await request(realGatewayApp)
          .post('/api/v1/billing/payment/signed')
          .set('Authorization', `Bearer ${tenantAToken}`)
          .set({
            [SecurityHeaders.KEY_ID]: 'key_alpha_e2e',
            [SecurityHeaders.TIMESTAMP]: String(timestamp),
            [SecurityHeaders.NONCE]: nonce,
            [SecurityHeaders.SIGNATURE]: signPayload(canonical, kp.privateKey)
          })
          .send(body);

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
      } finally {
        tenantKeyStore.delete('key_alpha_e2e');
        defaultDevKeyStore.delete('key_alpha_e2e');
        expect(defaultRedisNonceStore).toBeDefined();
        expect(InMemoryNonceStore).toBeDefined();
      }
    });

    it('should return tenant analytics on GET /api/v1/analytics/:tenantId (200) and allow SUPER_ADMIN audit', async () => {
      (BillingRecord.aggregate as jest.Mock).mockResolvedValue([
        { _id: 'org_alpha', totalSpent: 2000, totalTransactions: 4 }
      ]);

      const ownRes = await request(realGatewayApp)
        .get('/api/v1/analytics/org_alpha')
        .set('Authorization', `Bearer ${tenantAToken}`);
      expect(ownRes.status).toBe(200);
      expect(ownRes.body.data.totalSpent).toBe(2000);

      const superReadRes = await request(realGatewayApp)
        .get('/api/v1/analytics/org_alpha')
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(superReadRes.status).toBe(200);

      // SUPER_ADMIN must still be blocked from cross-tenant billing mutations
      const superMutateRes = await request(realGatewayApp)
        .post('/api/v1/billing/payment')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ tenantId: 'org_alpha', amount: 999, transactionId: 'tx_super_block' });
      expect(superMutateRes.status).toBe(403);
      expect(superMutateRes.body.error.code).toBe(ErrorCode.FORBIDDEN_TENANT_ACCESS);
    });

    it('should return sorted ledger entries on GET /api/v1/ledger/:tenantId (200)', async () => {
      const entries = [{ tenantId: 'org_alpha', amount: 450, type: 'CREDIT', transactionId: 'tx_1' }];
      (LedgerEntry.find as jest.Mock).mockReturnValue({
        sort: jest.fn().mockResolvedValue(entries)
      });

      const res = await request(realGatewayApp)
        .get('/api/v1/ledger/org_alpha')
        .set('Authorization', `Bearer ${tenantAToken}`);

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.data).toEqual(entries);
    });
  });
});
