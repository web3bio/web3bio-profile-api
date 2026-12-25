import { type NextRequest, NextResponse } from "next/server";
import { hasApiKey, isAvatarPath, isSocialPath, isTrustedOrigin } from "@/utils/auth";
import { extractClientIp } from "@/utils/ip";

export const config = {
  matcher: [
    "/search",
    "/api/search",
    "/(avatar|domain|ns|profile|credential|badge|search|social|wallet|partner|refresh)/:path*",
    "/api/(avatar|domain|ns|profile|credential|badge|search|social|wallet|partner|refresh)/:path*",
  ],
};

export function middleware(req: NextRequest) {
  const url = req.nextUrl.clone();
  const toSns = (value: string) =>
    value.replace(/^((?:sns,)?[^,]+)\.sol$/i, "$1.sns");
  const separator = url.pathname.lastIndexOf("/");
  try {
    const handle = decodeURIComponent(url.pathname.slice(separator + 1));
    const normalized = url.pathname.includes("/batch/")
      ? JSON.stringify(JSON.parse(handle).map(toSns))
      : toSns(handle);
    if (normalized !== handle) {
      url.pathname =
        url.pathname.slice(0, separator + 1) + encodeURIComponent(normalized);
    }
  } catch {}

  const headers = req.headers;
  const avatarPath = isAvatarPath(url.pathname);
  const socialPath = isSocialPath(url.pathname);
  const requiresKey = !avatarPath;
  const refreshPath = /^\/(?:api\/)?refresh(?:\/|$)/i.test(url.pathname.replace(/\/+/g, "/"));
  const trustedOrigin = !refreshPath && isTrustedOrigin(req);
  const hasKey = hasApiKey(headers);

  if (req.method !== "OPTIONS" && requiresKey && !hasKey && !trustedOrigin) {
    return NextResponse.json(
      { error: "Unauthorized", message: "API key required" },
      {
        status: 401,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "no-store",
        },
      },
    );
  }

  const shouldRewrite = url.href !== req.nextUrl.href;
  const clientIp = extractClientIp(req);
  const shouldSetClientIp =
    clientIp !== "unknown" && headers.get("x-client-ip") !== clientIp;
  const generalKey = process.env.GENERAL_IDENTITY_GRAPH_API_KEY || "";
  const shouldSetApiKey =
    generalKey !== "" &&
    (socialPath || avatarPath || (!hasKey && trustedOrigin));

  if (!(shouldSetClientIp || shouldSetApiKey || shouldRewrite)) {
    return NextResponse.next();
  }

  const userHeaders = new Headers(headers);
  if (shouldSetClientIp) {
    userHeaders.set("x-client-ip", clientIp);
  }
  if (shouldSetApiKey) {
    userHeaders.set("x-api-key", generalKey);
  }

  if (shouldRewrite) {
    return NextResponse.rewrite(url, { request: { headers: userHeaders } });
  }
  return NextResponse.next({ request: { headers: userHeaders } });
}
