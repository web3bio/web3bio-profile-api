import { jwtVerify } from "jose";
import type { NextRequest } from "next/server";
import { getBearerToken } from "@/utils/auth";
import {
  billingJson,
  getBillingRuntime,
  handleBillingError,
} from "@/utils/billing/runtime";
import { hashCanonicalApiKey } from "@/utils/billing/session";

// In production worker.js handles /quota before OpenNext.
export async function GET(req: NextRequest) {
  const token = getBearerToken(req.headers.get("x-api-key")?.trim()).trim();
  if (!token) {
    return billingJson({ error: "Forbidden", message: "API key required" }, 403);
  }

  try {
    const { db, config } = await getBillingRuntime();
    const verified =
      config.jwtKey &&
      (await jwtVerify(token, new TextEncoder().encode(config.jwtKey)).catch(
        () => null,
      ));
    if (!verified) {
      return billingJson({ error: "Forbidden", message: "Invalid API token" }, 403);
    }

    const remaining =
      (await db
        .prepare("SELECT remaining FROM api_keys WHERE key_hash = ?1")
        .bind(hashCanonicalApiKey(token))
        .first<number>("remaining")) ?? 0;
    return billingJson({ remaining }, 200, {
      "X-Quota-Remaining": String(remaining),
    });
  } catch (error) {
    return handleBillingError(error);
  }
}
