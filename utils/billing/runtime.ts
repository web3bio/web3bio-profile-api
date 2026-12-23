import { getCloudflareContext } from "@opennextjs/cloudflare";
import { NextResponse, type NextRequest } from "next/server";
import { extractClientIp } from "@/utils/ip";
import {
  type BillingEnvLike,
  resolveBillingConfig,
  type ServerBillingConfig,
} from "./config";
import {
  BillingServiceError,
  type D1DatabaseLike,
} from "./service";
import {
  DASHBOARD_SESSION_COOKIE,
  parseCookie,
  verifyDashboardSession,
} from "./session";

const MAX_JSON_BODY_BYTES = 4096;

interface RateLimitBinding {
  limit(input: { key: string }): Promise<{ success: boolean }>;
}

interface BillingCloudflareEnv extends BillingEnvLike {
  QUOTA_DB?: D1DatabaseLike;
  API_RATE_LIMIT?: RateLimitBinding;
}

export interface BillingRuntime {
  db: D1DatabaseLike;
  config: ServerBillingConfig;
  rateLimit?: RateLimitBinding;
}

export function billingJson(
  payload: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): NextResponse {
  return NextResponse.json(payload, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

export async function getBillingEnv(): Promise<BillingCloudflareEnv> {
  try {
    const context = await getCloudflareContext({ async: true });
    return (context?.env ?? {}) as unknown as BillingCloudflareEnv;
  } catch {
    return {};
  }
}

export async function getBillingRuntime(): Promise<BillingRuntime> {
  const env = await getBillingEnv();
  const config = resolveBillingConfig(env);
  if (!env.QUOTA_DB) {
    throw new BillingServiceError(
      503,
      "DB_UNAVAILABLE",
      "Quota database binding (QUOTA_DB) is unavailable in this environment.",
    );
  }
  return {
    db: env.QUOTA_DB,
    config,
    rateLimit: env.API_RATE_LIMIT,
  };
}

export function enforceSameOrigin(req: NextRequest): void {
  const site = req.headers.get("sec-fetch-site")?.toLowerCase();
  if (site === undefined || site === "same-origin") {
    const origin = req.headers.get("origin");
    if (origin === null) return;
    const host = (req.headers.get("host") || req.nextUrl.host).toLowerCase();
    try {
      if (new URL(origin).host.toLowerCase() === host) return;
    } catch {
      // Malformed origins are forbidden too.
    }
  }
  throw new BillingServiceError(
    403,
    "CROSS_ORIGIN_FORBIDDEN",
    "Cross-origin billing mutation rejected.",
  );
}

export async function enforceBillingRateLimit(
  req: NextRequest,
  rateLimit?: RateLimitBinding,
  scope = "billing",
): Promise<void> {
  if (!rateLimit) return;
  const ip = extractClientIp(req);
  const { success } = await rateLimit.limit({ key: `${scope}:${ip}` });
  if (!success) {
    throw new BillingServiceError(
      429,
      "RATE_LIMITED",
      "Too many requests. Please wait a few seconds and try again.",
    );
  }
}

export async function readBoundedJson<T = Record<string, unknown>>(
  req: NextRequest,
): Promise<T> {
  const contentLength = Number(req.headers.get("content-length") || "0");
  if (Number.isFinite(contentLength) && contentLength > MAX_JSON_BODY_BYTES) {
    throw new BillingServiceError(
      413,
      "PAYLOAD_TOO_LARGE",
      "Request payload exceeds the maximum allowed size.",
    );
  }
  const raw = await req.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_JSON_BODY_BYTES) {
    throw new BillingServiceError(
      413,
      "PAYLOAD_TOO_LARGE",
      "Request payload exceeds the maximum allowed size.",
    );
  }
  try {
    const parsed: unknown = JSON.parse(raw || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Expected JSON object");
    }
    return parsed as T;
  } catch {
    throw new BillingServiceError(
      400,
      "INVALID_JSON",
      "Request body must be a valid JSON object.",
    );
  }
}

export async function requireDashboardSession(
  req: NextRequest,
  config: ServerBillingConfig,
): Promise<{ wallet: `0x${string}` }> {
  const token = parseCookie(
    req.headers.get("cookie"),
    DASHBOARD_SESSION_COOKIE,
  );
  const session = await verifyDashboardSession(token, config.jwtKey);
  if (!session) {
    throw new BillingServiceError(
      401,
      "UNAUTHORIZED",
      "Sign in with your connected wallet to continue.",
    );
  }
  return session;
}

export function isSecureRequest(req: NextRequest): boolean {
  const proto = req.headers.get("x-forwarded-proto");
  if (proto) return proto.split(",")[0].trim() === "https";
  return req.nextUrl.protocol === "https:";
}

export function handleBillingError(error: unknown): NextResponse {
  if (error instanceof BillingServiceError) {
    const extraHeaders: Record<string, string> =
      error.status === 429 ? { "Retry-After": "10" } : {};
    return billingJson(
      { error: error.message, code: error.code },
      error.status,
      extraHeaders,
    );
  }
  console.error("[Billing]", error);
  return billingJson(
    { error: "Billing request failed. Please try again.", code: "INTERNAL_ERROR" },
    500,
  );
}
