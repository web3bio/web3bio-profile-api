import type { NextRequest } from "next/server";
import {
  billingJson,
  enforceBillingRateLimit,
  enforceSameOrigin,
  getBillingRuntime,
  handleBillingError,
  requireDashboardSession,
} from "@/utils/billing/runtime";
import { rotateWalletKey } from "@/utils/billing/service";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    enforceSameOrigin(req);
    const { db, config, rateLimit } = await getBillingRuntime();
    await enforceBillingRateLimit(req, rateLimit, "billing-write");
    const { wallet } = await requireDashboardSession(req, config);
    const { id } = await params;

    const result = await rotateWalletKey({
      db,
      config,
      wallet,
      keyId: id,
    });

    return billingJson(result);
  } catch (error) {
    return handleBillingError(error);
  }
}
