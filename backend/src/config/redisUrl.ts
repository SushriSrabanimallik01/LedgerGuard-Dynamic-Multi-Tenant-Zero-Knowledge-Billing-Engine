
const DEFAULT_REDIS_URL = "redis://127.0.0.1:6379";

export function resolveRedisUrl(configuredUrl?: string): string {
    const redisUrl = configuredUrl?.trim() || DEFAULT_REDIS_URL;

    let parsedUrl: URL;

    try {
        parsedUrl = new URL(redisUrl);
    } catch {
        throw new Error(
            "Invalid REDIS_URL: provide a valid Redis connection URL"
        );
    }

    if (
        !["redis:", "rediss:"].includes(parsedUrl.protocol) ||
        !parsedUrl.hostname
    ) {
        throw new Error(
            "Invalid REDIS_URL: only redis:// and rediss:// URLs are supported"
        );
    }

    return redisUrl;
}
