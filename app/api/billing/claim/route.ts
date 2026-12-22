import type { NextRequest } from "next/server";
import {
  billingJson,
  enforceBillingRateLimit,
  enforceSameOrigin,
  getBillingRuntime,
  handleBillingError,
  readBoundedJson,
  requireDashboardSession,
} from "@/utils/billing/runtime";
import {
  BillingServiceError,
  claimUsdcPayment,
} from "@/utils/billing/service";

export async function POST(req: NextRequest) {
  try {
    enforceSameOrigin(req);
    const { db, config, rateLimit } = await getBillingRuntime();
    await enforceBillingRateLimit(req, rateLimit, "billing-claim");
    const { wallet } = await requireDashboardSession(req, config);

    const body = await readBoundedJson<{
      txHash?: unknown;
      planId?: unknown;
      action?: unknown;
      name?: unknown;
      keyId?: unknown;
    }>(req);

    const txHash = typeof body.txHash === "string" ? body.txHash : "";
    const planId = typeof body.planId === "string" ? body.planId : "plus";
    const action = body.action === "topup" ? "topup" : body.action === "create" ? "create" : null;
    if (!action) {
      throw new BillingServiceError(
        400,
        "INVALID_ACTION",
        "Action must be either 'create' or 'topup'.",
      );
    }

    const result = await claimUsdcPayment({
      db,
      config,
      wallet,
      txHash,
      planId,
      action,
      name: typeof body.name === "string" ? body.name : undefined,
      keyId: typeof body.keyId === "string" ? body.keyId : undefined,
    });

    if (result.status === "confirming") {
      return billingJson(result, 202);
    }
    return billingJson(result, 200);
  } catch (error) {
    return handleBillingError(error);
  }
}
