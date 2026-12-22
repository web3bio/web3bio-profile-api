import type { NextRequest } from "next/server";
import type { Hex } from "viem";
import { verifyWalletSignature } from "@/utils/billing/chain";
import {
  billingJson,
  enforceBillingRateLimit,
  getBillingRuntime,
  handleBillingError,
  isSecureRequest,
  readBoundedJson,
} from "@/utils/billing/runtime";
import {
  BillingServiceError,
  consumeAuthNonce,
  hasActiveAuthNonce,
  requireValidWallet,
} from "@/utils/billing/service";
import {
  buildSessionCookieHeader,
  buildSiweMessage,
  signDashboardSession,
} from "@/utils/billing/session";

const HEX_SIGNATURE_RE = /^0x[0-9a-fA-F]+$/;

export async function POST(req: NextRequest) {
  try {
    const { db, config, rateLimit } = await getBillingRuntime();
    await enforceBillingRateLimit(req, rateLimit, "billing-auth");

    if (!config.jwtKey) {
      throw new BillingServiceError(
        503,
        "BILLING_UNCONFIGURED",
        "Server signing key is not configured.",
      );
    }

    const body = await readBoundedJson<{
      wallet?: unknown;
      nonce?: unknown;
      issuedAt?: unknown;
      signature?: unknown;
    }>(req);

    const wallet = requireValidWallet(body.wallet);
    const nonce = typeof body.nonce === "string" ? body.nonce.trim() : "";
    const issuedAt =
      typeof body.issuedAt === "string" ? body.issuedAt.trim() : "";
    const signature =
      typeof body.signature === "string" ? body.signature.trim() : "";

    if (!nonce || !issuedAt || !HEX_SIGNATURE_RE.test(signature)) {
      throw new BillingServiceError(
        400,
        "INVALID_SIGNATURE_PAYLOAD",
        "Wallet address, nonce, issuedAt, and signature are required.",
      );
    }

    const nonceActive = await hasActiveAuthNonce({ db, wallet, nonce });
    if (!nonceActive) {
      throw new BillingServiceError(
        401,
        "INVALID_NONCE",
        "Sign-in challenge expired or already used. Please try signing in again.",
      );
    }

    const domain = req.headers.get("host") || "api.web3.bio";
    const expectedMessage = buildSiweMessage({
      domain,
      wallet,
      nonce,
      chainId: config.chainId,
      issuedAt,
    });

    // Verify signature first (zero-RPC CPU path for EOA) before consuming nonce.
    const validSignature = await verifyWalletSignature({
      address: wallet,
      message: expectedMessage,
      signature: signature as Hex,
      chainId: config.chainId,
      rpcUrl: config.rpcUrl,
    });

    if (!validSignature) {
      throw new BillingServiceError(
        401,
        "INVALID_SIGNATURE",
        "Wallet signature verification failed. Please sign the login prompt again.",
      );
    }

    const consumed = await consumeAuthNonce({ db, wallet, nonce });
    if (!consumed) {
      throw new BillingServiceError(
        401,
        "INVALID_NONCE",
        "Sign-in challenge expired or already used. Please try signing in again.",
      );
    }

    const sessionToken = await signDashboardSession(wallet, config.jwtKey);
    const cookieHeader = buildSessionCookieHeader(
      sessionToken,
      isSecureRequest(req),
    );

    return billingJson(
      { authenticated: true, wallet },
      200,
      { "Set-Cookie": cookieHeader },
    );
  } catch (error) {
    return handleBillingError(error);
  }
}
