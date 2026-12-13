
import { Router } from "express";
import { handlePayment } from "../controllers/BillingController";
import { billingSecurityPipeline } from "../middleware/tenantAccess";
import { signedBillingSecurityPipeline } from "../adapters/billingAnalyticsAdapter";

const router = Router();

// Process a new payment (protected by JWT auth -> Tenant Isolation -> RBAC)
router.post("/payment", ...billingSecurityPipeline, handlePayment);

// Compatibility alias matching docs/Main API contract (/pay)
router.post("/pay", ...billingSecurityPipeline, handlePayment);

// Stage 3 RSA-PSS signed payment endpoint for high-assurance client integrations
router.post("/payment/signed", ...signedBillingSecurityPipeline, handlePayment);

export default router;
