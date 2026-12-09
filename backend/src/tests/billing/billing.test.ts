import { processPayment } from "../../services/BillingService";
import BillingRecord from "../../models/BillingRecord";
import { recordTransaction } from "../../services/ledgerService";
import { checkIdempotency } from "../../services/idempotencyService";

jest.mock("../../models/BillingRecord");
jest.mock("../../services/ledgerService");
jest.mock("../../services/idempotencyService");

describe("Billing Engine Tests", () => {
  it("should process a valid payment", async () => {
    const testTenant = "test_company";
    const testAmount = 500;
    const testTxnId = "test_txn_123";

    (checkIdempotency as unknown as jest.Mock).mockResolvedValue(null);

    (BillingRecord.create as unknown as jest.Mock).mockResolvedValue({
      tenantId: testTenant,
      amount: testAmount,
      transactionId: testTxnId,
      status: "paid",
    });

    (recordTransaction as unknown as jest.Mock).mockResolvedValue({});

    const result = await processPayment(testTenant, testAmount, testTxnId);
    
    expect(result).toBeDefined();
    expect(result.status).toBe("paid");
  });
});