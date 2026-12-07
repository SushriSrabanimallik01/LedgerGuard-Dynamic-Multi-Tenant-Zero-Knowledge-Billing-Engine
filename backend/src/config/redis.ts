
import "dotenv/config";
import { createClient } from "redis";
import { resolveRedisUrl } from "./redisUrl";

// Create Redis client with validated configuration
const redisClient = createClient({
    url: resolveRedisUrl(process.env.REDIS_URL),
    socket: {
        connectTimeout: 5000,
    },
});

// Handle Redis errors
redisClient.on("error", (error) => {
    console.error("Redis Error:", error);
});

// Connect to Redis
export async function connectRedis(): Promise<void> {
    if (!redisClient.isOpen) {
        await redisClient.connect();
        console.log("Redis connected successfully!");
    }
}

// Disconnect from Redis
export async function disconnectRedis(): Promise<void> {
    if (redisClient.isOpen) {
        await redisClient.quit();
        console.log("Redis disconnected!");
    }
}

export default redisClient;
