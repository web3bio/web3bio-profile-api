import type { NextRequest } from "next/server";
import {
  billingJson,
  getBillingRuntime,
  handleBillingError,
  requireDashboardSession,
} from "@/utils/billing/runtime";
import { listWalletDashboard } from "@/utils/billing/service";

export async function GET(req: NextRequest) {
  try {
    const { db, config } = await getBillingRuntime();
    const { wallet } = await requireDashboardSession(req, config);
    const dashboard = await listWalletDashboard(db, wallet);
    return billingJson(dashboard);
  } catch (error) {
    return handleBillingError(error);
  }
}
