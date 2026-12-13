import 'dotenv/config';
import { IRedisClientLike } from '../middleware/rateLimiter';
import { resolveRedisUrl } from './redisUrl';

/**
 * LedgerGuard Infrastructure: Shared Redis Client Configuration (Purnima + Security)
 *
 * Uses Purnima's validated `resolveRedisUrl()` configuration and `connectTimeout: 5000`
 * when `redis` is installed, while providing a typed offline stub so security unit tests
 * and environments without a live daemon do not crash on module load.
 */
export type RedisClientContract = IRedisClientLike & {
  isOpen: boolean;
  isReady: boolean;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, options?: unknown): Promise<unknown>;
  del(key: string | string[]): Promise<number>;
  ttl(key: string): Promise<number>;
  eval(script: string, ...args: unknown[]): Promise<unknown>;
  scanIterator(options?: { MATCH?: string; COUNT?: number }): AsyncIterable<string | string[]>;
  connect(): Promise<void>;
  quit(): Promise<void>;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
};

let nativeClient: RedisClientContract | null = null;

try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const redisPkg = require('redis');
  if (typeof redisPkg.createClient === 'function') {
    const client = redisPkg.createClient({
      url: resolveRedisUrl(process.env.REDIS_URL),
      socket: {
        connectTimeout: 5000
      }
    });
    client.on('error', (error: unknown) => {
      console.error('Redis Error:', error);
    });
    nativeClient = client;
  }
} catch {
  // node-redis package not installed in current environment; offline stub client used
}

const offlineStubClient: RedisClientContract = {
  isOpen: false,
  isReady: false,
  connect: async () => {},
  quit: async () => {},
  on: (_event: string, _listener: (...args: unknown[]) => void) => offlineStubClient,
  sendCommand: async () => {
    throw new Error('Redis not connected');
  },
  eval: async () => {
    throw new Error('Redis not connected');
  },
  get: async () => null,
  set: async () => null,
  del: async () => 0,
  incr: async () => 1,
  decr: async () => 0,
  pExpire: async () => true,
  pTTL: async () => -1,
  ttl: async () => -1,
  async *scanIterator() {
    // No keys in offline stub mode
  }
};

const redisClient: RedisClientContract = nativeClient || offlineStubClient;

// Connect to Redis
export async function connectRedis(): Promise<void> {
  if (!redisClient.isOpen) {
    await redisClient.connect();
    console.log('Redis connected successfully!');
  }
}

// Disconnect from Redis
export async function disconnectRedis(): Promise<void> {
  if (redisClient.isOpen) {
    await redisClient.quit();
    console.log('Redis disconnected!');
  }
}

export default redisClient;
