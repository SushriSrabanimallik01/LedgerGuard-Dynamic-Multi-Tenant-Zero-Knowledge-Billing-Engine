# LedgerGuard: Billing & Ledger Flow Documentation

## Overview
This document outlines the backend architecture for the Billing and Ledger modules, built by Bhaskar.

## The Billing Flow
1. **API Request:** The frontend sends a `POST` request to `/api/pay` with `tenantId`, `amount`, and `transactionId`.
2. **Validation:** The `billingValidator` checks if the amount is a positive number and all fields are present.
3. **Idempotency Check:** The `idempotencyService` queries MongoDB to see if the `transactionId` already exists. If it does, it returns the existing receipt immediately to prevent double-charging.
4. **Payment Processing:** If the transaction is unique, the `billingService` creates a new `BillingRecord` in MongoDB with a status of "paid".
5. **Ledger Entry:** Immediately after a successful payment, the `ledgerService` creates an immutable `LedgerEntry` (type: CREDIT) to record the movement of money permanently.
6. **Response:** The API returns a `200 OK` with the billing data.

## Data Models
### BillingRecord
- `tenantId` (String): The company making the payment.
- `amount` (Number): The transaction amount.
- `status` (String): pending, paid, or failed.
- `transactionId` (String): A unique ID used for idempotency.

### LedgerEntry
- `tenantId` (String): The company.
- `amount` (Number): The amount moved.
- `type` (String): CREDIT or DEBIT.
- `description` (String): Details of the transaction.

## Performance & Testing
- **Automated Testing:** The `billing.test.ts` uses Jest and Mocking to ensure the idempotency and payment math work flawlessly.
- **Load Testing:** The `load-test.js` uses k6 to simulate 50 concurrent users, proving the server handles 2,500+ requests without dropping a single packet.


## Week 3 & 4: Redis Distributed Locking Integration
To prevent race conditions when multiple servers process the same payment simultaneously, we integrated a Redis Distributed Lock.

### How the Lock Works:
1. **Acquire Lock:** Before checking the database for a duplicate, the `idempotencyService` calls `acquireLock(lockKey, lockValue)`.
2. **Redis NX Flag:** Redis uses the `NX` (Not Exists) flag. If the lock key doesn't exist, it sets it and returns `OK`.
3. **Execute Logic:** If the lock is acquired, the service safely checks MongoDB and processes the billing record.
4. **Release Lock:** Using a Lua script, Redis safely releases the lock only if the `lockValue` matches, preventing a server from accidentally deleting another server's lock.

## Automated Testing & Load Testing
- **Jest:** We wrote unit tests using mocking to ensure the billing logic and idempotency checks work flawlessly without needing a live database.
- **k6 Load Testing:** We simulated 50 concurrent users hitting the server for 10 seconds. The server handled over 2,500 requests with a 100% success rate, proving the backend is production-ready.

## Future Enhancements
- Integration with Srabani's JWT middleware to extract the `tenantId` securely from the token instead of the request body.
- Deployment to Render/AWS using Purnima's Docker configuration.