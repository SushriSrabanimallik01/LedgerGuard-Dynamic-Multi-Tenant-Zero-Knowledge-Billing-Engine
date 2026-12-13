
import { Router } from "express";
import { getTenantLedger } from "../controllers/ledgerController";
import { analyticsSecurityPipeline } from "../middleware/tenantAccess";

const router = Router();

router.get("/:tenantId", ...analyticsSecurityPipeline, getTenantLedger);

export default router;
