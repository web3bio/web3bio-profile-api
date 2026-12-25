import { Platform } from "web3bio-profile-kit/types";
import { resolveIdentity } from "web3bio-profile-kit/utils";

type HeaderReader = {
  get(name: string): string | null;
};

type RequestLike = {
  headers: HeaderReader;
};

const TRUSTED_HOST = "web3.bio";

export const PUBLIC_PROFILE_NS_PLATFORMS = new Set<string>([
  Platform.ethereum,
  Platform.solana,
  Platform.sns,
  Platform.ens,
  Platform.basenames,
  Platform.linea,
  Platform.farcaster,
  Platform.lens,
]);

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseUrlHost(rawUrl: string | null): string | null {
  if (!rawUrl) return null;
  try {
    return new URL(rawUrl).host.toLowerCase();
  } catch {
    return null;
  }
}

function isHostTrusted(host: string | null): boolean {
  if (!host) return false;
  return host === TRUSTED_HOST || host.endsWith(`.${TRUSTED_HOST}`);
}

export function isTrustedOrigin(request: RequestLike): boolean {
  const originHost = parseUrlHost(request.headers.get("origin"));
  const refererHost = parseUrlHost(request.headers.get("referer"));
  return isHostTrusted(originHost) || isHostTrusted(refererHost);
}

export function getBearerToken(value?: string | null): string {
  if (!value) return "";
  return /^bearer(?:\s+|$)/i.test(value)
    ? value.replace(/^bearer\s*/i, "")
    : value;
}

export function hasApiKey(headers: HeaderReader): boolean {
  const raw = headers.get("x-api-key")?.trim() || "";
  if (!raw) return false;
  return getBearerToken(raw).trim().length > 0;
}

export function stripOptionalApiPrefix(pathname: string): string {
  return pathname.replace(/\/+/g, "/").replace(/^\/api(?=\/(?:profile|ns)(?:\/|$))/i, "");
}

export function isAvatarPath(pathname: string): boolean {
  const normalized = pathname.replace(/\/+/g, "/").replace(/^\/api(?=\/)/i, "");
  return /^\/avatar(?:\/|$)/i.test(normalized);
}

export function isSocialPath(pathname: string): boolean {
  const normalized = pathname.replace(/\/+/g, "/").replace(/^\/api(?=\/)/i, "");
  return /^\/(?:social|socialgraph)(?:\/|$)/i.test(normalized);
}

export function isTwitterProfileNsRoute(pathname: string): boolean {
  const normalized = stripOptionalApiPrefix(pathname);
  const match = /^\/(profile|ns)\/(.+)$/i.exec(normalized);
  if (!match) return false;

  const root = match[1].toLowerCase();
  const segments = match[2]
    .replace(/\/+$/, "")
    .split("/")
    .filter(Boolean);
  if (segments.length === 0) return false;

  const first = safeDecode(segments[0]).trim().toLowerCase();
  if (first === "batch") return false;

  const rest =
    root === "profile" && first === "web2" ? segments.slice(1) : segments;
  if (rest.length === 0) return false;

  const head = safeDecode(rest[0]).trim().toLowerCase();
  if (rest.length >= 2) {
    return head === Platform.twitter;
  }

  const handle = safeDecode(rest[0]).trim();
  if (!handle) return false;

  const resolved = resolveIdentity(handle);
  if (!resolved) return false;

  const commaIndex = resolved.indexOf(",");
  if (commaIndex <= 0) return false;

  return resolved.slice(0, commaIndex).toLowerCase() === Platform.twitter;
}

export function requiresProfileNsApiKey(pathname: string): boolean {
  const normalized = stripOptionalApiPrefix(pathname);
  const match = /^\/(profile|ns)\/(.+)$/i.exec(normalized);
  if (!match) return false;

  const root = match[1].toLowerCase();
  const segments = match[2]
    .replace(/\/+$/, "")
    .split("/")
    .filter(Boolean);
  if (segments.length === 0) return false;

  const first = safeDecode(segments[0]).trim().toLowerCase();
  if (first === "batch") return true;
  if (root === "profile" && first === "web2") return true;

  if (segments.length >= 2) {
    return !PUBLIC_PROFILE_NS_PLATFORMS.has(first);
  }

  const handle = safeDecode(segments[0])
    .trim()
    .replace(/^((?:sns,)?[^,]+)\.sol$/i, "$1.sns");
  if (!handle) return false;

  const resolved = resolveIdentity(handle);
  if (!resolved) return false;

  const commaIndex = resolved.indexOf(",");
  if (commaIndex <= 0) return false;

  const platform = resolved.slice(0, commaIndex).toLowerCase();
  return !PUBLIC_PROFILE_NS_PLATFORMS.has(platform);
}
