
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

import redisClient, {
    connectRedis,
    disconnectRedis
} from "../../backend/src/config/redis";

import {
    setCache,
    getCache,
    deleteCache
} from "../../backend/src/redis/cacheManager";

import {
    acquireLock,
    releaseLock
} from "../../backend/src/redis/redisLock";

import {
    setRedisValue,
    getRedisValue,
    removeRedisValue
} from "../../backend/src/redis/redisHelpers";

// Connect Redis before all tests
beforeAll(async () => {
    await connectRedis();
});

// Disconnect Redis after all tests
afterAll(async () => {
    await disconnectRedis();
});

// Test 1: Store and retrieve cache
test("Redis cache should store and retrieve data", async () => {
    const key = `test:cache:${randomUUID()}`;

    await setCache(key, { name: "LedgerGuard" });

    const result = await getCache<{ name: string }>(key);

    assert.deepEqual(result, { name: "LedgerGuard" });

    await deleteCache(key);
});

// Test 2: Distributed lock
test("Redis lock should prevent duplicate access", async () => {
    const key = `test:lock:${randomUUID()}`;

    const first = await acquireLock(key, "user-1");
    const second = await acquireLock(key, "user-2");

    assert.equal(first, true);
    assert.equal(second, false);

    const released = await releaseLock(key, "user-1");

    assert.equal(released, true);

    const third = await acquireLock(key, "user-2");

    assert.equal(third, true);

    await releaseLock(key, "user-2");
});

// Test 3: Delete cache
test("Redis cache should delete stored data", async () => {
    const key = `test:delete:${randomUUID()}`;

    await setCache(key, { name: "LedgerGuard" });

    await deleteCache(key);

    const result = await getCache(key);

    assert.equal(result, null);
});

// Test 4: Lock should not be released by another owner
test("Redis lock should not be released by a different owner", async () => {
    const key = `test:lock-owner:${randomUUID()}`;

    const acquired = await acquireLock(key, "owner-1");

    assert.equal(acquired, true);

    const released = await releaseLock(key, "owner-2");

    assert.equal(released, false);

    // Original owner should still hold the lock
    const secondAttempt = await acquireLock(key, "owner-2");

    assert.equal(secondAttempt, false);

    await releaseLock(key, "owner-1");
});

// Test 5: Redis lock should expire automatically
test("Redis lock should expire after its TTL", async () => {
    const key = `test:lock-expiry:${randomUUID()}`;

    const first = await acquireLock(key, "owner-1", 2);

    assert.equal(first, true);

    // Wait for the 2-second lock expiry
    await new Promise(resolve => setTimeout(resolve, 2500));

    const second = await acquireLock(key, "owner-2");

    assert.equal(second, true);

    await releaseLock(key, "owner-2");
});

// Test 6: Store Redis value with expiry
test("Redis helper should store a value with expiry", async () => {
    const key = `test:helper:${randomUUID()}`;

    await setRedisValue(key, "LedgerGuard", 60);

    const result = await getRedisValue(key);
    const ttl = await redisClient.ttl(key);

    assert.equal(result, "LedgerGuard");
    assert.ok(ttl > 0 && ttl <= 60);

    await removeRedisValue(key);
});

// Test 7: Reject invalid expiry values
test("Redis helper should reject invalid expiry values", async () => {
    const key = `test:invalid-expiry:${randomUUID()}`;

    await assert.rejects(
        () => setRedisValue(key, "LedgerGuard", 0),
        /Expiry must be a positive integer/
    );

    await assert.rejects(
        () => setRedisValue(key, "LedgerGuard", -10),
        /Expiry must be a positive integer/
    );

    await assert.rejects(
        () => setRedisValue(key, "LedgerGuard", 1.5),
        /Expiry must be a positive integer/
    );
});

// Test 8: Remove Redis value using helper
test("Redis helper should remove a stored value", async () => {
    const key = `test:helper-delete:${randomUUID()}`;

    await setRedisValue(key, "LedgerGuard");

    await removeRedisValue(key);

    const result = await getRedisValue(key);

    assert.equal(result, null);
});


// Test 9: Reject invalid Redis lock expiry values
test("Redis lock should reject invalid expiry values", async () => {
    const key = `test:invalid-lock:${randomUUID()}`;

    await assert.rejects(
        () => acquireLock(key, "owner-1", 0),
        /Lock expiry must be a positive integer/
    );

    await assert.rejects(
        () => acquireLock(key, "owner-1", -10),
        /Lock expiry must be a positive integer/
    );

    await assert.rejects(
        () => acquireLock(key, "owner-1", 1.5),
        /Lock expiry must be a positive integer/
    );
});
