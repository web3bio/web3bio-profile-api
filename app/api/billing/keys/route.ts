import type { NextRequest } from "next/server";
import {
  billingJson,
  enforceBillingRateLimit,
  getBillingRuntime,
  handleBillingError,
  requireDashboardSession,
} from "@/utils/billing/runtime";
import { listWalletDashboard } from "@/utils/billing/service";

export async function GET(req: NextRequest) {
  try {
    const { db, config, rateLimit } = await getBillingRuntime();
    const { wallet } = await requireDashboardSession(req, config);
    await enforceBillingRateLimit(req, rateLimit, "billing-read");
    const dashboard = await listWalletDashboard(db, wallet);
    return billingJson(dashboard);
  } catch (error) {
    return handleBillingError(error);
  }
}
