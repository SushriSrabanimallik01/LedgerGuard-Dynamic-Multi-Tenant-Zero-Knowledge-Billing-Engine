
import assert from "node:assert/strict";
import { resolveRedisUrl } from "../../backend/src/config/redisUrl";

test("Redis should use default URL when configuration is empty", () => {
    assert.equal(
        resolveRedisUrl(""),
        "redis://127.0.0.1:6379"
    );
});

test("Redis should accept a valid Redis URL", () => {
    assert.equal(
        resolveRedisUrl("redis://localhost:6379"),
        "redis://localhost:6379"
    );
});

test("Redis should accept a secure Redis URL", () => {
    assert.equal(
        resolveRedisUrl("rediss://localhost:6379"),
        "rediss://localhost:6379"
    );
});

test("Redis should reject an invalid URL", () => {
    assert.throws(
        () => resolveRedisUrl("invalid-url"),
        /Invalid REDIS_URL/
    );
});

test("Redis should reject unsupported protocols", () => {
    assert.throws(
        () => resolveRedisUrl("http://localhost:6379"),
        /only redis:\/\//
    );
});

test("Redis should remove unnecessary spaces", () => {
    assert.equal(
        resolveRedisUrl("  redis://localhost:6379  "),
        "redis://localhost:6379"
    );
});
