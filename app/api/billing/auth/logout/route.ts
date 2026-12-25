import type { NextRequest } from "next/server";
import {
  billingJson,
  enforceSameOrigin,
  handleBillingError,
  isSecureRequest,
} from "@/utils/billing/runtime";
import { buildSessionCookieHeader } from "@/utils/billing/session";

export async function POST(req: NextRequest) {
  try {
    enforceSameOrigin(req);
    return billingJson(
      { authenticated: false },
      200,
      { "Set-Cookie": buildSessionCookieHeader("", isSecureRequest(req), 0) },
    );
  } catch (error) {
    return handleBillingError(error);
  }
}
