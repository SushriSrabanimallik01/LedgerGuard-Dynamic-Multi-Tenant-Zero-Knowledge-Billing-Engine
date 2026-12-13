
import { recordTransaction } from "../../backend/src/services/ledgerService";
import LedgerEntry from "../../backend/src/models/LedgerEntry";

jest.mock("../../backend/src/models/LedgerEntry", () => ({
    __esModule: true,
    default: {
        create: jest.fn(),
    },
}));

describe("Ledger Service Tests", () => {
    const tenantId = "test_company";
    const amount = 500;
    const transactionId = "test_txn_123";
    const description = "Payment for services";

    beforeEach(() => {
        jest.clearAllMocks();
    });

    it("should create a valid CREDIT ledger entry", async () => {
        const mockEntry = {
            tenantId,
            amount,
            type: "CREDIT",
            description,
            transactionId,
        };

        (LedgerEntry.create as jest.Mock).mockResolvedValue(mockEntry);

        const result = await recordTransaction(
            tenantId,
            amount,
            "CREDIT",
            description,
            transactionId
        );

        expect(result).toEqual(mockEntry);
        expect(LedgerEntry.create).toHaveBeenCalledWith(mockEntry);
    });

    it("should create a valid DEBIT ledger entry", async () => {
        const mockEntry = {
            tenantId,
            amount,
            type: "DEBIT",
            description,
            transactionId,
        };

        (LedgerEntry.create as jest.Mock).mockResolvedValue(mockEntry);

        const result = await recordTransaction(
            tenantId,
            amount,
            "DEBIT",
            description,
            transactionId
        );

        expect(result).toEqual(mockEntry);
        expect(LedgerEntry.create).toHaveBeenCalledWith(mockEntry);
    });

    it("should preserve tenant and transaction details", async () => {
        const mockEntry = {
            tenantId,
            amount,
            type: "CREDIT",
            description,
            transactionId,
        };

        (LedgerEntry.create as jest.Mock).mockResolvedValue(mockEntry);

        await recordTransaction(
            tenantId,
            amount,
            "CREDIT",
            description,
            transactionId
        );

        expect(LedgerEntry.create).toHaveBeenCalledWith(
            expect.objectContaining({
                tenantId: "test_company",
                transactionId: "test_txn_123",
                amount: 500,
            })
        );
    });

    it("should propagate database errors", async () => {
        (LedgerEntry.create as jest.Mock).mockRejectedValue(
            new Error("Database error")
        );

        await expect(
            recordTransaction(
                tenantId,
                amount,
                "CREDIT",
                description,
                transactionId
            )
        ).rejects.toThrow("Database error");
    });
});
