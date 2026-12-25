import { createHash } from "node:crypto";
import { base64url, jwtVerify, SignJWT } from "jose";

export const DASHBOARD_SESSION_COOKIE = "w3b_billing_session";
export const SESSION_TTL_SECONDS = 24 * 60 * 60;
export const NONCE_TTL_SECONDS = 10 * 60;

const DASHBOARD_SESSION_PURPOSE = "dashboard_session";
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

export function normalizeWalletAddress(value: unknown): `0x${string}` | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!EVM_ADDRESS_RE.test(trimmed)) return null;
  return trimmed.toLowerCase() as `0x${string}`;
}

/**
 * Derive a cryptographically isolated key for dashboard cookies so a session
 * token can never verify against worker.js's x-api-key JWT_KEY check.
 */
function deriveSessionSecret(jwtKey: string): Uint8Array {
  return new Uint8Array(
    createHash("sha256")
      .update(`${jwtKey}:web3bio-dashboard-session-v1`)
      .digest(),
  );
}

export async function signDashboardSession(
  wallet: `0x${string}`,
  jwtKey: string,
): Promise<string> {
  return new SignJWT({ purpose: DASHBOARD_SESSION_PURPOSE })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(wallet)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(deriveSessionSecret(jwtKey));
}

export async function verifyDashboardSession(
  token: string | null | undefined,
  jwtKey: string | null,
): Promise<{ wallet: `0x${string}` } | null> {
  if (!token || !jwtKey) return null;
  try {
    const { payload } = await jwtVerify(token, deriveSessionSecret(jwtKey));
    if (payload.purpose !== DASHBOARD_SESSION_PURPOSE) return null;
    const wallet = normalizeWalletAddress(payload.sub);
    if (!wallet) return null;
    return { wallet };
  } catch {
    return null;
  }
}

export function hashCanonicalApiKey(token: string): string {
  const canonicalToken = token.replace(
    /\.([^.]+)$/,
    (_, signature) => `.${base64url.encode(base64url.decode(signature))}`,
  );
  return createHash("sha256").update(canonicalToken).digest("hex");
}

export async function mintApiKeyJwt(params: {
  wallet: `0x${string}`;
  role: number;
  planId?: string;
  rateLimit?: number | null;
  jwtKey: string;
}): Promise<{ token: string; keyHash: string; keyHint: string }> {
  const token = await new SignJWT({
    role: params.role,
    ...(params.planId ? { plan: params.planId } : {}),
    ...(params.rateLimit ? { rateLimit: params.rateLimit } : {}),
    sub: params.wallet,
    jti: crypto.randomUUID(),
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .sign(new TextEncoder().encode(params.jwtKey));

  const keyHash = hashCanonicalApiKey(token);
  const keyHint = `${token.slice(0, 10)}...${token.slice(-6)}`;
  return { token, keyHash, keyHint };
}

export function buildSiweMessage(params: {
  domain: string;
  wallet: `0x${string}`;
  nonce: string;
  chainId: number;
  issuedAt: string;
}): string {
  return [
    `${params.domain} wants you to sign in with your Ethereum account:`,
    params.wallet,
    "",
    "Sign in to Web3.bio Profile API Key Dashboard. This request is free and will not trigger a blockchain transaction.",
    "",
    `Chain ID: ${params.chainId}`,
    `Nonce: ${params.nonce}`,
    `Issued At: ${params.issuedAt}`,
  ].join("\n");
}

export function parseCookie(
  cookieHeader: string | null,
  name: string,
): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function buildSessionCookieHeader(
  value: string,
  secure: boolean,
  maxAge = SESSION_TTL_SECONDS,
): string {
  const parts = [
    `${DASHBOARD_SESSION_COOKIE}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (secure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}
