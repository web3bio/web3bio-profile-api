import { resolveBillingConfig, toPublicBillingConfig } from "@/utils/billing/config";
import { billingJson, getBillingEnv, handleBillingError } from "@/utils/billing/runtime";

export async function GET() {
  try {
    const env = await getBillingEnv();
    const config = resolveBillingConfig(env);
    return billingJson(toPublicBillingConfig(config));
  } catch (error) {
    return handleBillingError(error);
  }
}
