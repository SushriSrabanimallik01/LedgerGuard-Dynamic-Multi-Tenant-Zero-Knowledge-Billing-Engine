import redisClient from '../../backend/src/config/redis';
import {
  acquireLock,
  releaseLock
} from '../../backend/src/redis/redisLock';
import {
  setCache,
  getCache,
  deleteCache,
  clearCache
} from '../../backend/src/redis/cacheManager';
import {
  isRedisConnected,
  getRedisValue,
  setRedisValue,
  removeRedisValue
} from '../../backend/src/redis/redisHelpers';

describe('Infrastructure: Redis Lock, Cache & Helper Unit Tests (Mocked Client)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('Distributed Locking (redisLock.ts)', () => {
    it('should validate positive integer expirySeconds', async () => {
      await expect(acquireLock('lock:k', 'v', 0)).rejects.toThrow(/positive integer/i);
      await expect(acquireLock('lock:k', 'v', -5)).rejects.toThrow(/positive integer/i);
      await expect(acquireLock('lock:k', 'v', 1.5)).rejects.toThrow(/positive integer/i);
    });

    it('should acquire lock when Redis SET NX returns OK and reject when already held', async () => {
      const setSpy = jest
        .spyOn(redisClient, 'set')
        .mockResolvedValueOnce('OK')
        .mockResolvedValueOnce(null);

      expect(await acquireLock('lock:tx_1', 'owner_1', 30)).toBe(true);
      expect(await acquireLock('lock:tx_1', 'owner_2', 30)).toBe(false);
      expect(setSpy).toHaveBeenCalledWith('lock:tx_1', 'owner_1', { NX: true, EX: 30 });
    });

    it('should release lock via Lua script only when owner matches', async () => {
      const evalSpy = jest
        .spyOn(redisClient, 'eval')
        .mockResolvedValueOnce(1)
        .mockResolvedValueOnce(0);

      expect(await releaseLock('lock:tx_1', 'owner_1')).toBe(true);
      expect(await releaseLock('lock:tx_1', 'wrong_owner')).toBe(false);
      expect(evalSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('Cache Manager (cacheManager.ts)', () => {
    it('should serialize/deserialize JSON values, delete keys, and scan-clear matching patterns', async () => {
      const setSpy = jest.spyOn(redisClient, 'set').mockResolvedValue('OK');
      const getSpy = jest.spyOn(redisClient, 'get').mockResolvedValueOnce(JSON.stringify({ ok: true })).mockResolvedValueOnce(null);
      const delSpy = jest.spyOn(redisClient, 'del').mockResolvedValue(1);
      jest.spyOn(redisClient, 'scanIterator').mockImplementation(async function* () {
        yield 'cache:a';
        yield 'cache:b';
      });

      await setCache('cache:a', { ok: true }, 60);
      expect(setSpy).toHaveBeenCalledWith('cache:a', '{"ok":true}', { EX: 60 });

      expect(await getCache<{ ok: boolean }>('cache:a')).toEqual({ ok: true });
      expect(await getCache('cache:missing')).toBeNull();
      expect(getSpy).toHaveBeenCalledTimes(2);

      await deleteCache('cache:a');
      expect(delSpy).toHaveBeenCalledWith('cache:a');

      await clearCache('cache:*');
      expect(delSpy).toHaveBeenCalledWith('cache:a');
      expect(delSpy).toHaveBeenCalledWith('cache:b');
    });
  });

  describe('Redis Helpers (redisHelpers.ts)', () => {
    it('should reject invalid expirySeconds and support CRUD helpers', async () => {
      await expect(setRedisValue('k', 'v', 0)).rejects.toThrow(/positive integer/i);
      await expect(setRedisValue('k', 'v', -1)).rejects.toThrow(/positive integer/i);

      const setSpy = jest.spyOn(redisClient, 'set').mockResolvedValue('OK');
      const getSpy = jest.spyOn(redisClient, 'get').mockResolvedValue('hello');
      const delSpy = jest.spyOn(redisClient, 'del').mockResolvedValue(1);

      await setRedisValue('k1', 'hello', 120);
      expect(setSpy).toHaveBeenCalledWith('k1', 'hello', { EX: 120 });

      await setRedisValue('k2', 'plain');
      expect(setSpy).toHaveBeenCalledWith('k2', 'plain');

      expect(await getRedisValue('k1')).toBe('hello');
      expect(getSpy).toHaveBeenCalledWith('k1');

      await removeRedisValue('k1');
      expect(delSpy).toHaveBeenCalledWith('k1');

      expect(typeof (await isRedisConnected())).toBe('boolean');
    });
  });
});
