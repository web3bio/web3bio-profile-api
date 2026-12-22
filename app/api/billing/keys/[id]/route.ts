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
import { renameWalletKey } from "@/utils/billing/service";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    enforceSameOrigin(req);
    const { db, config, rateLimit } = await getBillingRuntime();
    await enforceBillingRateLimit(req, rateLimit, "billing-write");
    const { wallet } = await requireDashboardSession(req, config);
    const { id } = await params;
    const body = await readBoundedJson<{ name?: unknown }>(req);

    const key = await renameWalletKey({
      db,
      wallet,
      keyId: id,
      name: body.name,
    });

    return billingJson({ key });
  } catch (error) {
    return handleBillingError(error);
  }
}
