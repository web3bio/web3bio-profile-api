import { jwtVerify } from "jose";
import openNextHandler from "./.open-next/worker.js";
import {
  getBearerToken,
  hasApiKey,
  isTrustedOrigin,
  requiresProfileNsApiKey,
  stripOptionalApiPrefix,
} from "./utils/auth";
import { withLogging } from "./utils/logger";
import { extractClientIp } from "./utils/ip";
import { workerCacheKey } from "./utils/cloudflare-cache";

const CACHEABLE_API_PATHS = new Set([
  "/avatar",
  "/domain",
  "/ns",
  "/profile",
  "/credential",
  "/badge",
  "/search",
  "/social",
  "/wallet",
  "/partner",
  "/refresh",
]);

const DEFAULT_SWR = 86400; // 24h
const MIN_ROLE_RESTRICTED = 6;
const PATH_MIN_ROLE = {
  "/wallet": MIN_ROLE_RESTRICTED,
};
const RATE_LIMIT_ERROR =
  "429 Too Many Requests. Please refer to the rate limit guidelines at https://api.web3.bio/#api-key.";
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS, HEAD",
  "Access-Control-Allow-Headers": "Content-Type, X-Api-Key",
  "Access-Control-Expose-Headers": "Retry-After, X-Request-Platform",
};

function isCacheableApiPath(pathname) {
  const secondSlash = pathname.indexOf("/", 1);
  const topLevelPath =
    secondSlash === -1 ? pathname : pathname.slice(0, secondSlash);
  return CACHEABLE_API_PATHS.has(topLevelPath);
}

async function verifyAuth(token, env) {
  try {
    const { payload } = await jwtVerify(
      token,
      new TextEncoder().encode(env.JWT_KEY),
    );
    return payload;
  } catch {
    return null;
  }
}

function jsonResponse(status, payload, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

function unauthorized(message) {
  return jsonResponse(
    401,
    { error: "Unauthorized", message },
    { "Cache-Control": "no-store" },
  );
}

function forbidden(message) {
  return jsonResponse(
    403,
    { error: "Forbidden", message },
    { "Cache-Control": "no-store" },
  );
}

async function verifyApiToken(userToken, env) {
  if (!userToken) {
    return null;
  }
  return verifyAuth(getBearerToken(userToken), env);
}

function withClientIpHeader(request, clientIp) {
  if (!clientIp || clientIp === "unknown") {
    return request;
  }
  const existing = request.headers.get("x-client-ip");
  if (existing === clientIp) {
    return request;
  }

  const headers = new Headers(request.headers);
  headers.set("x-client-ip", clientIp);
  return new Request(request, { headers });
}

function setCacheHeaders(response, ttl, isRestricted = false) {
  if (ttl > 0) {
    response.headers.set(
      "Cache-Control",
      isRestricted
        ? `private, max-age=${ttl}, stale-while-revalidate=${DEFAULT_SWR}`
        : `public, max-age=${ttl}, s-maxage=${ttl}, stale-while-revalidate=${DEFAULT_SWR}`,
    );
  }
  const vary = response.headers.get("Vary");
  if (!vary) {
    response.headers.set("Vary", "Accept-Encoding");
  } else if (
    vary !== "*" &&
    !vary
      .split(",")
      .some((value) => value.trim().toLowerCase() === "accept-encoding")
  ) {
    response.headers.append("Vary", "Accept-Encoding");
  }
}

function isCacheableResponse(response, pathname) {
  if (
    /(?:^|,)\s*(?:private|no-store|no-cache)(?:\s*(?:=|,|$))/i.test(
      response.headers.get("Cache-Control") || "",
    ) ||
    response.headers.has("Set-Cookie") ||
    response.headers.get("Vary") === "*"
  ) {
    return false;
  }

  return (
    (response.status === 200 && response.headers.get("content-length") !== "0") ||
    (pathname.startsWith("/avatar/") &&
      response.status === 307 &&
      response.headers.has("Location"))
  );
}

function getTTL(pathname) {
  if (pathname.startsWith("/social/")) return 2592000;
  if (pathname.startsWith("/avatar/svg/")) return 2592000; // 30d
  if (pathname.startsWith("/avatar/")) return 86400; // 24h
  if (pathname.startsWith("/domain/")) return 900; // 15m
  return 7200; // 2h
}

function getRequiredRole(pathname) {
  const normalized = stripOptionalApiPrefix(pathname).replace(/\/+$/, "");
  if (/^\/profile\/web2(?:\/|$)/i.test(normalized)) {
    return MIN_ROLE_RESTRICTED;
  }
  for (const [path, minRole] of Object.entries(PATH_MIN_ROLE)) {
    if (normalized.startsWith(path)) return minRole;
  }
  return null;
}

function withCacheMetadata(
  response,
  cacheHit,
  fullPath,
  ttl,
  isRestricted = false,
) {
  response.headers.set("X-CACHE-HIT", cacheHit);
  response.headers.set("X-MATCH-PATH", fullPath);
  setCacheHeaders(response, ttl, isRestricted);
  return response;
}

function isRefreshPath(pathname) {
  return pathname === "/refresh" || pathname.startsWith("/refresh/");
}

function responseWithNoStore(response) {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

const handler = {
  async fetch(request, env, ctx) {
    const clientIp = extractClientIp(request);
    const requestWithClientIp = withClientIpHeader(request, clientIp);
    const url = new URL(request.url);
    const pathname = url.pathname;
    const fullPath = pathname + url.search;
    const trustedOrigin = isTrustedOrigin(request);
    const cacheablePath = isCacheableApiPath(pathname);
    const requiresKey = requiresProfileNsApiKey(pathname);

    // Bypass caching for non-cacheable paths that do not require API key checks
    if (!cacheablePath && !requiresKey) {
      return openNextHandler.fetch(requestWithClientIp, env, ctx);
    }

    // Preflight carries header names, not the API key itself.
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: { ...CORS_HEADERS, "Cache-Control": "no-store" },
      });
    }

    const rawUserToken = request.headers.get("x-api-key")?.trim() || "";
    const hasKey = hasApiKey(request.headers);

    if (requiresKey && !trustedOrigin && !hasKey) {
      return unauthorized("API key required");
    }

    const userToken = rawUserToken || null;
    const requiredRole = getRequiredRole(pathname);
    const verifiedToken = userToken ? await verifyApiToken(userToken, env) : null;

    if (userToken && !verifiedToken) {
      return forbidden("Invalid API token");
    }

    if (isRefreshPath(pathname)) {
      if (!verifiedToken) {
        return forbidden("API key required");
      }
    } else if (requiredRole !== null && !trustedOrigin) {
      if (!userToken) {
        return forbidden("API key required");
      }
      const role = Number(verifiedToken?.role);
      if (!Number.isFinite(role) || role <= requiredRole) {
        return forbidden("Insufficient permissions");
      }
    } else if (
      !userToken &&
      !trustedOrigin &&
      !pathname.startsWith("/avatar/") &&
      env?.API_RATE_LIMIT
    ) {
      const { success } = await env.API_RATE_LIMIT.limit({
        key: clientIp,
      });
      if (!success) {
        return jsonResponse(
          429,
          { error: RATE_LIMIT_ERROR },
          { "Cache-Control": "no-store", "Retry-After": "10" },
        );
      }
    }

    if (
      !cacheablePath ||
      isRefreshPath(pathname) ||
      !["GET", "HEAD"].includes(request.method)
    ) {
      return responseWithNoStore(
        await openNextHandler.fetch(requestWithClientIp, env, ctx),
      );
    }

    const isRestricted = requiresKey || requiredRole !== null;
    const cacheKey = workerCacheKey(url);
    let cached = null;
    try {
      cached = await caches.default.match(cacheKey);
    } catch (err) {
      console.error("[Cache]", err);
    }

    // Return cached response if available and valid
    if (cached) {
      return withCacheMetadata(
        new Response(request.method === "HEAD" ? null : cached.body, {
          status: cached.status,
          statusText: cached.statusText,
          headers: cached.headers,
        }),
        "HIT",
        fullPath,
        getTTL(pathname),
        isRestricted,
      );
    }

    // Fetch from origin
    let response = await openNextHandler.fetch(requestWithClientIp, env, ctx);

    if (!isCacheableResponse(response, pathname)) {
      return withCacheMetadata(responseWithNoStore(response), "MISS", fullPath, 0);
    }

    response = new Response(response.body, response);
    const ttl = getTTL(pathname);
    withCacheMetadata(response, "MISS", fullPath, ttl);

    if (request.method === "GET") {
      const cacheResponse = response.clone();
      ctx.waitUntil(
        caches.default
          .put(cacheKey, cacheResponse)
          .catch((err) => console.error("[Cache]", err)),
      );
    }
    if (isRestricted) {
      setCacheHeaders(response, ttl, true);
    }
    return response;
  },
};

export default withLogging(handler);
