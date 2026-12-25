import type { NextRequest } from "next/server";
import {
  billingJson,
  enforceBillingRateLimit,
  enforceSameOrigin,
  getBillingRuntime,
  handleBillingError,
  readBoundedJson,
} from "@/utils/billing/runtime";
import {
  BillingServiceError,
  issueAuthNonce,
  requireValidWallet,
} from "@/utils/billing/service";

export async function POST(req: NextRequest) {
  try {
    enforceSameOrigin(req);
    const { db, config, rateLimit } = await getBillingRuntime();
    await enforceBillingRateLimit(req, rateLimit, "billing-auth");
    if (!config.jwtKey) {
      throw new BillingServiceError(
        503,
        "BILLING_UNCONFIGURED",
        "Server signing key is not configured.",
      );
    }

    const body = await readBoundedJson<{ wallet?: unknown }>(req);
    const wallet = requireValidWallet(body.wallet);
    const domain = req.headers.get("host") || "api.web3.bio";

    const issued = await issueAuthNonce({
      db,
      wallet,
      domain,
      chainId: config.chainId,
    });

    return billingJson(issued);
  } catch (error) {
    return handleBillingError(error);
  }
}
