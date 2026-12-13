
import { Router } from "express";
import { getUsageAnalytics } from "../controllers/analyticsController";
import { analyticsSecurityPipeline } from "../middleware/tenantAccess";

const router = Router();

router.get("/:tenantId", ...analyticsSecurityPipeline, getUsageAnalytics);

export default router;
