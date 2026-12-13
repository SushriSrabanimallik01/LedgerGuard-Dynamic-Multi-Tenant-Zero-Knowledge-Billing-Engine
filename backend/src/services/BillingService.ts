import { randomUUID } from "crypto";
import mongoose from "mongoose";
import BillingRecord, { IBillingRecord } from "../models/BillingRecord";
import { recordTransaction } from "./ledgerService";
import { checkIdempotency } from "./idempotencyService";
import { acquireLock, releaseLock } from "../redis/redisLock";
import { logger } from "../utils/logger";

// Error when another request is already processing this payment
export class PaymentInProgressError extends Error {
  constructor() {
    super("This payment is already being processed. Please try again.");
    this.name = "PaymentInProgressError";
  }
}

function isReplicaSetUnsupportedError(err: unknown): boolean {
  const msg = (err as Error)?.message ?? "";
  return (
    msg.includes("Transaction numbers are only allowed on a replica set") ||
    msg.includes("Sessions are not supported")
  );
}

async function executeWithoutSessionTransaction(
  tenantId: string,
  amount: number,
  transactionId: string
): Promise<IBillingRecord> {
  const newRecord = await BillingRecord.create({
    tenantId,
    amount,
    transactionId,
    status: "paid",
  });

  try {
    await recordTransaction(
      tenantId,
      amount,
      "CREDIT",
      "Payment for services",
      transactionId
    );
    return newRecord;
  } catch (ledgerErr) {
    // Compensating rollback when running outside a MongoDB replica-set transaction
    if (typeof BillingRecord.deleteOne === "function" && newRecord?._id) {
      await BillingRecord.deleteOne({ _id: newRecord._id }).catch((rollbackErr) => {
        logger.error("Billing compensating rollback failed", rollbackErr);
      });
    }
    throw ledgerErr;
  }
}

export async function processPayment(
  tenantId: string,
  amount: number,
  transactionId: string
): Promise<IBillingRecord> {
  // 1. Create a unique lock for this transaction
  const lockKey = `billing:lock:${transactionId}`;
  const lockValue = randomUUID();

  // 2. Acquire Redis lock (maximum 30 seconds)
  const lockAcquired = await acquireLock(lockKey, lockValue, 30);

  if (!lockAcquired) {
    throw new PaymentInProgressError();
  }

  try {
    // 3. Check whether this transaction was already processed
    const existingRecord = await checkIdempotency(transactionId);

    if (existingRecord) {
      return existingRecord;
    }

    // 4. Execute payment + immutable double-entry ledger write atomically.
    // Use a real MongoDB ACID ClientSession transaction when connected to a replica set,
    // and fall back cleanly to compensating rollback in standalone/mocked environments.
    if (mongoose.connection?.readyState === 1 && typeof mongoose.startSession === "function") {
      const session = await mongoose.startSession();
      try {
        session.startTransaction();
        const createdDocs = await BillingRecord.create(
          [{ tenantId, amount, transactionId, status: "paid" }],
          { session }
        );
        const newRecord = createdDocs[0];

        await recordTransaction(
          tenantId,
          amount,
          "CREDIT",
          "Payment for services",
          transactionId,
          session
        );

        await session.commitTransaction();
        return newRecord;
      } catch (txErr) {
        await session.abortTransaction().catch(() => {});
        if (isReplicaSetUnsupportedError(txErr)) {
          return await executeWithoutSessionTransaction(tenantId, amount, transactionId);
        }
        throw txErr;
      } finally {
        await session.endSession().catch(() => {});
      }
    }

    return await executeWithoutSessionTransaction(tenantId, amount, transactionId);
  } finally {
    // 5. Release the lock, even if payment processing fails
    try {
      await releaseLock(lockKey, lockValue);
    } catch (error) {
      logger.error("Redis lock release failed", error);
    }
  }
}
