# Database Schema

## BillingRecord
Stores the details of a payment.
- `tenantId` (String): The company making the payment.
- `amount` (Number): The payment amount.
- `status` (String): pending, paid, or failed.
- `transactionId` (String): Unique ID for idempotency.

## LedgerEntry
Stores a permanent, unchangeable record of money moving.
- `tenantId` (String): The company.
- `amount` (Number): The amount moved.
- `type` (String): CREDIT or DEBIT.
- `description` (String): Reason for the transaction.
- `transactionId` (String): Links to the BillingRecord.