# Week 4 Progress Report

## Overview
This document outlines the final tasks completed for the LedgerGuard backend during Week 4.

## Redis Distributed Locking
- Integrated Purnima's Redis lock into the `idempotencyService`.
- Ensured that multiple servers cannot process the same payment simultaneously.

## Automated Testing
- Wrote Jest unit tests to verify the Billing Engine logic.
- Mocked the database to ensure tests run quickly without external dependencies.

## Load Testing
- Created a k6 load test script (`load-test.js`).
- Simulated 50 concurrent users hitting the `/api/pay` endpoint.
- Achieved a 100% success rate with over 2,500 requests processed.

## Future Work
- Integration with Srabani's JWT middleware.
- Deployment to Render/AWS.