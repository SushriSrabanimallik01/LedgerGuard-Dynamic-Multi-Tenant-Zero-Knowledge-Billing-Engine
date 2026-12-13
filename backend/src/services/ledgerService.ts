import { ClientSession } from "mongoose";
import LedgerEntry, { ILedgerEntry } from "../models/LedgerEntry";

export async function recordTransaction(
  tenantId: string,
  amount: number,
  type: "CREDIT" | "DEBIT",
  description: string,
  transactionId: string,
  session?: ClientSession
): Promise<ILedgerEntry> {
  const payload = {
    tenantId,
    amount,
    type,
    description,
    transactionId
  };

  if (session) {
    const docs = await LedgerEntry.create([payload], { session });
    return docs[0];
  }

  return await LedgerEntry.create(payload);
}
