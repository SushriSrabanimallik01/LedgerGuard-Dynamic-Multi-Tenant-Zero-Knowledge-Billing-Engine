import crypto from 'crypto';
import redisClient from '../config/redis';
import { IRedisClientLike } from '../middleware/rateLimiter';

/**
 * Interface for revoking compromised or logged-out refresh tokens.
 */
export interface ITokenBlacklistStore {
  revoke(tokenKey: string, ttlSeconds: number): Promise<void>;
  isRevoked(tokenKey: string): Promise<boolean>;
}

/**
 * In-memory token revocation store used in development, testing,
 * and as a bounded fallback if Redis is unavailable.
 */
export class InMemoryTokenBlacklistStore implements ITokenBlacklistStore {
  private revoked = new Map<string, number>();

  async revoke(tokenKey: string, ttlSeconds: number): Promise<void> {
    if (ttlSeconds <= 0) return;
    this.revoked.set(tokenKey, Date.now() + ttlSeconds * 1000);
  }

  async isRevoked(tokenKey: string): Promise<boolean> {
    const expiresAt = this.revoked.get(tokenKey);
    if (!expiresAt) return false;
    if (Date.now() > expiresAt) {
      this.revoked.delete(tokenKey);
      return false;
    }
    return true;
  }

  clear(): void {
    this.revoked.clear();
  }
}

/**
 * Redis-backed token blacklist store using Purnima's shared redisClient.
 * Uses `SET key 1 EX <ttl>` so revoked entries expire automatically when the JWT expires.
 */
export class RedisTokenBlacklistStore implements ITokenBlacklistStore {
  private readonly client: IRedisClientLike;
  private readonly prefix: string;
  private readonly fallback = new InMemoryTokenBlacklistStore();
  private lastWarnAt = 0;
  private static readonly WARN_THROTTLE_MS = 60_000;

  constructor(options?: { client?: IRedisClientLike; prefix?: string }) {
    this.client = options?.client ?? redisClient;
    this.prefix = options?.prefix ?? 'auth:revoked:';
  }

  private warnFallback(err: unknown): void {
    const now = Date.now();
    if (now - this.lastWarnAt > RedisTokenBlacklistStore.WARN_THROTTLE_MS) {
      this.lastWarnAt = now;
      console.warn(
        `[LedgerGuard] Redis token blacklist unavailable (${(err as Error)?.message ?? 'offline'}). Using in-memory fallback.`
      );
    }
  }

  async revoke(tokenKey: string, ttlSeconds: number): Promise<void> {
    if (ttlSeconds <= 0) return;
    const ttl = Math.ceil(ttlSeconds);
    const fullKey = `${this.prefix}${tokenKey}`;

    // Always record locally as well so revocation holds even if Redis later blips
    await this.fallback.revoke(tokenKey, ttl);

    if (this.client.isReady || this.client.isOpen) {
      try {
        if (typeof this.client.set === 'function') {
          await this.client.set(fullKey, '1', { EX: ttl });
          return;
        }
        if (typeof this.client.sendCommand === 'function') {
          await this.client.sendCommand(['SET', fullKey, '1', 'EX', String(ttl)]);
          return;
        }
      } catch (err) {
        this.warnFallback(err);
      }
    }
  }

  async isRevoked(tokenKey: string): Promise<boolean> {
    if (await this.fallback.isRevoked(tokenKey)) {
      return true;
    }

    const fullKey = `${this.prefix}${tokenKey}`;
    if (this.client.isReady || this.client.isOpen) {
      try {
        if (typeof this.client.get === 'function') {
          const val = await this.client.get(fullKey);
          return val !== null;
        }
        if (typeof this.client.sendCommand === 'function') {
          const val = await this.client.sendCommand(['GET', fullKey]);
          return val !== null && val !== undefined;
        }
      } catch (err) {
        this.warnFallback(err);
      }
    }

    return false;
  }
}

/**
 * Derives a compact deterministic revocation key from `jti` or a SHA-256 digest of the raw JWT.
 */
export function buildRevocationKey(rawToken: string, jti?: string): string {
  if (jti && jti.trim() !== '') {
    return jti.trim();
  }
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

let activeBlacklistStore: ITokenBlacklistStore = new RedisTokenBlacklistStore();

export function setTokenBlacklistStore(store: ITokenBlacklistStore): void {
  activeBlacklistStore = store;
}

export function getTokenBlacklistStore(): ITokenBlacklistStore {
  return activeBlacklistStore;
}
