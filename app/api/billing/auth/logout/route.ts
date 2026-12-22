import type { NextRequest } from "next/server";
import { billingJson, isSecureRequest } from "@/utils/billing/runtime";
import { buildSessionCookieHeader } from "@/utils/billing/session";

export async function POST(req: NextRequest) {
  return billingJson(
    { authenticated: false },
    200,
    { "Set-Cookie": buildSessionCookieHeader("", isSecureRequest(req), 0) },
  );
}
