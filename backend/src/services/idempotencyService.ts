import BillingRecord from "../models/BillingRecord";
import { IBillingRecord } from "../shared/types/billing.types";
import { acquireLock, releaseLock } from "../redis/redisLock";
import { randomUUID } from "crypto";

export async function checkIdempotency(transactionId: string): Promise<IBillingRecord | null> {
  const lockKey = `lock:txn:${transactionId}`;
  const lockValue = randomUUID(); // Unique value for this specific request

  // 1. Try to acquire the lock
  const isLocked = await acquireLock(lockKey, lockValue, 30);
  
  if (!isLocked) {
    console.log("⚠️ Transaction is currently locked by another process.");
    throw new Error("Transaction is already being processed. Please wait.");
  }

  try {
    // 2. Check the database (This is safe because we hold the lock)
    const existingRecord = await BillingRecord.findOne({ transactionId });
    
    if (existingRecord) {
      console.log("⚠️ Duplicate transaction detected. Preventing double charge.");
      return existingRecord; 
    }

    return null; // Safe to proceed
  } finally {
    // 3. Always release the lock, even if an error occurs
    await releaseLock(lockKey, lockValue);
  }
}