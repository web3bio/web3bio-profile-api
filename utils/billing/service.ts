import type { Hex } from "viem";
import type { ServerBillingConfig } from "./config";
import { getOpenBillingPlan, MAX_KEYS_PER_WALLET } from "./plans";
import {
  buildSiweMessage,
  mintApiKeyJwt,
  NONCE_TTL_SECONDS,
  normalizeWalletAddress,
} from "./session";
import {
  type UsdcTransferVerification,
  type VerifyUsdcTransferInput,
  verifyUsdcTransferOnchain,
} from "./chain";

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(column?: string): Promise<T | null>;
}

export interface D1DatabaseLike {
  prepare(sql: string): D1PreparedStatementLike;
  batch<T = Record<string, unknown>>(
    statements: D1PreparedStatementLike[],
  ): Promise<Array<{ results: T[] }>>;
}

export interface WalletKeyRecord {
  id: string;
  name: string;
  keyHint: string;
  role: number;
  planId: string;
  status: string;
  remaining: number;
  createdAt: number;
  updatedAt: number;
}

export interface BillingPaymentRecord {
  orderId: string;
  chainId: number;
  txHash: string;
  logIndex: number;
  keyId: string;
  keyName: string;
  action: "create" | "topup";
  planId: string;
  amountRaw: string;
  credits: number;
  createdAt: number;
}

export interface WalletDashboardPayload {
  wallet: `0x${string}`;
  maxKeys: number;
  activeKeyCount: number;
  totalRemaining: number;
  keys: WalletKeyRecord[];
  payments: BillingPaymentRecord[];
}

export class BillingServiceError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const TX_HASH_RE = /^0x[0-9a-fA-F]{64}$/;

function nowUnixSeconds(override?: number): number {
  return override ?? Math.floor(Date.now() / 1000);
}

export function sanitizeKeyName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/\s+/g, " ");
  if (trimmed.length < 1 || trimmed.length > 64) return null;
  return trimmed;
}

function mapKeyRow(row: Record<string, unknown>): WalletKeyRecord {
  return {
    id: String(row.id),
    name: String(row.name),
    keyHint: String(row.key_hint),
    role: Number(row.role),
    planId: String(row.plan_id),
    status: String(row.status),
    remaining: Number(row.remaining ?? 0),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function mapPaymentRow(row: Record<string, unknown>): BillingPaymentRecord {
  return {
    orderId: String(row.order_id),
    chainId: Number(row.chain_id),
    txHash: String(row.tx_hash),
    logIndex: Number(row.log_index),
    keyId: String(row.key_id),
    keyName: String(row.key_name || "API Key"),
    action: row.action === "topup" ? "topup" : "create",
    planId: String(row.plan_id),
    amountRaw: String(row.amount_raw),
    credits: Number(row.credits),
    createdAt: Number(row.created_at),
  };
}

export async function issueAuthNonce(params: {
  db: D1DatabaseLike;
  wallet: `0x${string}`;
  domain: string;
  chainId: number;
  nowSec?: number;
}): Promise<{ nonce: string; message: string; issuedAt: string; expiresAt: number }> {
  const now = nowUnixSeconds(params.nowSec);
  const expiresAt = now + NONCE_TTL_SECONDS;
  const nonce = crypto.randomUUID().replace(/-/g, "");
  const issuedAt = new Date(now * 1000).toISOString();
  const message = buildSiweMessage({
    domain: params.domain,
    wallet: params.wallet,
    nonce,
    chainId: params.chainId,
    issuedAt,
  });

  await params.db.batch([
    params.db
      .prepare(
        `DELETE FROM auth_nonces WHERE nonce IN (
          SELECT nonce FROM auth_nonces WHERE expires_at <= ?1 ORDER BY expires_at LIMIT 8
        )`,
      )
      .bind(now),
    params.db
      .prepare(
        `INSERT INTO auth_nonces (nonce, wallet, expires_at, used_at) VALUES (?1, ?2, ?3, NULL)`,
      )
      .bind(nonce, params.wallet, expiresAt),
  ]);

  return { nonce, message, issuedAt, expiresAt };
}

export async function hasActiveAuthNonce(params: {
  db: D1DatabaseLike;
  wallet: `0x${string}`;
  nonce: string;
  nowSec?: number;
}): Promise<boolean> {
  const now = nowUnixSeconds(params.nowSec);
  const row = await params.db
    .prepare(
      `SELECT nonce FROM auth_nonces
       WHERE nonce = ?1 AND wallet = ?2 AND used_at IS NULL AND expires_at > ?3
       LIMIT 1`,
    )
    .bind(params.nonce, params.wallet, now)
    .first<{ nonce: string }>();
  return Boolean(row?.nonce);
}

export async function consumeAuthNonce(params: {
  db: D1DatabaseLike;
  wallet: `0x${string}`;
  nonce: string;
  nowSec?: number;
}): Promise<boolean> {
  const now = nowUnixSeconds(params.nowSec);
  const [, selected] = await params.db.batch<{ nonce: string }>([
    params.db
      .prepare(
        `UPDATE auth_nonces SET used_at = ?1
         WHERE nonce = ?2 AND wallet = ?3 AND used_at IS NULL AND expires_at > ?1`,
      )
      .bind(now, params.nonce, params.wallet),
    params.db
      .prepare(
        `SELECT nonce FROM auth_nonces
         WHERE nonce = ?1 AND wallet = ?2 AND used_at = ?3`,
      )
      .bind(params.nonce, params.wallet, now),
  ]);
  return selected.results.length === 1;
}

export async function listWalletDashboard(
  db: D1DatabaseLike,
  wallet: `0x${string}`,
): Promise<WalletDashboardPayload> {
  const [keysRes, paymentsRes] = await db.batch([
    db
      .prepare(
        `SELECT k.id, k.name, k.key_hint, k.role, k.plan_id, k.status,
                k.created_at, k.updated_at, COALESCE(a.remaining, 0) AS remaining
         FROM wallet_keys k
         LEFT JOIN api_keys a ON a.key_hash = k.key_hash
         WHERE k.wallet = ?1 AND k.status = 'active'
         ORDER BY k.created_at DESC
         LIMIT 20`,
      )
      .bind(wallet),
    db
      .prepare(
        `SELECT p.order_id, p.chain_id, p.tx_hash, p.log_index, p.key_id,
                COALESCE(k.name, 'API Key') AS key_name, p.action, p.plan_id,
                p.amount_raw, p.credits, p.created_at
         FROM billing_payments p
         LEFT JOIN wallet_keys k ON k.id = p.key_id
         WHERE p.wallet = ?1
         ORDER BY p.created_at DESC, p.rowid DESC
         LIMIT 50`,
      )
      .bind(wallet),
  ]);

  const keys = keysRes.results.map(mapKeyRow);
  const payments = paymentsRes.results.map(mapPaymentRow);
  const totalRemaining = keys.reduce((sum, key) => sum + key.remaining, 0);

  return {
    wallet,
    maxKeys: MAX_KEYS_PER_WALLET,
    activeKeyCount: keys.length,
    totalRemaining,
    keys,
    payments,
  };
}

export type ClaimPaymentResult =
  | {
      status: "confirming";
      confirmations: number;
      required: number;
    }
  | {
      status: "claimed";
      action: "create";
      apiKey: string;
      key: WalletKeyRecord;
      payment: BillingPaymentRecord;
    }
  | {
      status: "claimed";
      action: "topup";
      key: WalletKeyRecord;
      payment: BillingPaymentRecord;
    };

export async function claimUsdcPayment(params: {
  db: D1DatabaseLike;
  config: ServerBillingConfig;
  wallet: `0x${string}`;
  txHash: string;
  planId: string;
  action: "create" | "topup";
  name?: string;
  keyId?: string;
  nowSec?: number;
  verifyTransfer?: (
    input: VerifyUsdcTransferInput,
  ) => Promise<UsdcTransferVerification>;
}): Promise<ClaimPaymentResult> {
  if (!params.config.treasuryAddress || !params.config.jwtKey) {
    throw new BillingServiceError(
      503,
      "BILLING_UNCONFIGURED",
      "Billing treasury or signing key is not configured on the server.",
    );
  }

  const plan = getOpenBillingPlan(params.planId);
  if (!plan || !plan.priceRaw || !plan.credits) {
    throw new BillingServiceError(
      400,
      "UNAVAILABLE_PLAN",
      "The selected plan is not currently available for self-serve checkout.",
    );
  }

  if (!TX_HASH_RE.test(params.txHash.trim())) {
    throw new BillingServiceError(
      400,
      "INVALID_TX_HASH",
      "Invalid transaction hash format.",
    );
  }
  const txHashLower = params.txHash.trim().toLowerCase() as Hex;

  let createKeyName: string | null = null;
  let targetKeyRow: {
    id: string;
    key_hash: string;
    key_hint: string;
    name: string;
    role: number;
    plan_id: string;
    status: string;
    created_at: number;
    updated_at: number;
  } | null = null;

  if (params.action === "create") {
    createKeyName = sanitizeKeyName(params.name);
    if (!createKeyName) {
      throw new BillingServiceError(
        400,
        "INVALID_KEY_NAME",
        "API key name must be between 1 and 64 characters.",
      );
    }
    const [existingTx, keyCount] = await params.db.batch([
      params.db
        .prepare(
          `SELECT order_id FROM billing_payments WHERE tx_hash = ?1 LIMIT 1`,
        )
        .bind(txHashLower),
      params.db
        .prepare(
          `SELECT COUNT(*) AS count FROM wallet_keys WHERE wallet = ?1 AND status = 'active'`,
        )
        .bind(params.wallet),
    ]);
    if (existingTx.results.length > 0) {
      throw new BillingServiceError(
        409,
        "TX_ALREADY_CLAIMED",
        "This transaction has already been claimed.",
      );
    }
    if (Number(keyCount.results[0]?.count ?? 0) >= params.config.maxKeysPerWallet) {
      throw new BillingServiceError(
        400,
        "MAX_KEYS_REACHED",
        `You can have at most ${params.config.maxKeysPerWallet} active API keys per wallet. Top up or rotate an existing key instead.`,
      );
    }
  } else {
    const targetId = typeof params.keyId === "string" ? params.keyId.trim() : "";
    if (!targetId) {
      throw new BillingServiceError(
        400,
        "MISSING_KEY_ID",
        "Select an existing API key to top up.",
      );
    }
    const [existingTx, keyRes] = await params.db.batch([
      params.db
        .prepare(
          `SELECT order_id FROM billing_payments WHERE tx_hash = ?1 LIMIT 1`,
        )
        .bind(txHashLower),
      params.db
        .prepare(
          `SELECT id, key_hash, key_hint, name, role, plan_id, status, created_at, updated_at
           FROM wallet_keys
           WHERE id = ?1 AND wallet = ?2 AND status = 'active'
           LIMIT 1`,
        )
        .bind(targetId, params.wallet),
    ]);
    if (existingTx.results.length > 0) {
      throw new BillingServiceError(
        409,
        "TX_ALREADY_CLAIMED",
        "This transaction has already been claimed.",
      );
    }
    if (keyRes.results.length === 0) {
      throw new BillingServiceError(
        404,
        "KEY_NOT_FOUND",
        "Target API key was not found for this wallet.",
      );
    }
    targetKeyRow = keyRes.results[0] as unknown as typeof targetKeyRow;
  }

  const verifyTransfer = params.verifyTransfer ?? verifyUsdcTransferOnchain;
  const verification = await verifyTransfer({
    txHash: txHashLower,
    expectedFrom: params.wallet,
    expectedTo: params.config.treasuryAddress,
    usdcAddress: params.config.usdcAddress,
    minAmountRaw: BigInt(plan.priceRaw),
    chainId: params.config.chainId,
    rpcUrl: params.config.rpcUrl,
    minConfirmations: params.config.minConfirmations,
  });

  if (verification.status === "confirming") {
    return verification;
  }
  if (verification.status === "invalid") {
    throw new BillingServiceError(400, "INVALID_TRANSFER", verification.reason);
  }

  const now = nowUnixSeconds(params.nowSec);
  const orderId = `chain:${params.config.chainId}:${txHashLower}:${verification.logIndex}`;

  if (params.action === "create") {
    const minted = await mintApiKeyJwt({
      wallet: params.wallet,
      role: plan.role,
      jwtKey: params.config.jwtKey,
    });
    const newKeyId = crypto.randomUUID();
    try {
      const [, , , balanceRes] = await params.db.batch<{ remaining: number }>([
        params.db
          .prepare(
            `INSERT INTO wallet_keys (
               id, wallet, key_hash, key_hint, name, role, plan_id, status, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'active', ?8, ?8)`,
          )
          .bind(
            newKeyId,
            params.wallet,
            minted.keyHash,
            minted.keyHint,
            createKeyName,
            plan.role,
            plan.id,
            now,
          ),
        params.db
          .prepare(
            `INSERT INTO billing_payments (
               order_id, chain_id, tx_hash, log_index, wallet, key_id, key_hash,
               action, plan_id, amount_raw, credits, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'create', ?8, ?9, ?10, ?11)`,
          )
          .bind(
            orderId,
            params.config.chainId,
            txHashLower,
            verification.logIndex,
            params.wallet,
            newKeyId,
            minted.keyHash,
            plan.id,
            verification.amountRaw,
            plan.credits,
            now,
          ),
        params.db
          .prepare(
            `INSERT INTO topups (order_id, key_hash, credits) VALUES (?1, ?2, ?3)`,
          )
          .bind(orderId, minted.keyHash, plan.credits),
        params.db
          .prepare(`SELECT remaining FROM api_keys WHERE key_hash = ?1`)
          .bind(minted.keyHash),
      ]);

      return {
        status: "claimed",
        action: "create",
        apiKey: minted.token,
        key: {
          id: newKeyId,
          name: createKeyName!,
          keyHint: minted.keyHint,
          role: plan.role,
          planId: plan.id,
          status: "active",
          remaining: Number(balanceRes.results[0]?.remaining ?? plan.credits),
          createdAt: now,
          updatedAt: now,
        },
        payment: {
          orderId,
          chainId: params.config.chainId,
          txHash: txHashLower,
          logIndex: verification.logIndex,
          keyId: newKeyId,
          keyName: createKeyName!,
          action: "create",
          planId: plan.id,
          amountRaw: verification.amountRaw,
          credits: plan.credits,
          createdAt: now,
        },
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (/unique|already recorded|constraint/i.test(msg)) {
        throw new BillingServiceError(
          409,
          "TX_ALREADY_CLAIMED",
          "This transaction has already been claimed.",
        );
      }
      throw error;
    }
  }

  // Top-up existing key
  const existing = targetKeyRow!;
  try {
    const [, , , balanceRes] = await params.db.batch<{ remaining: number }>([
      params.db
        .prepare(
          `INSERT INTO billing_payments (
             order_id, chain_id, tx_hash, log_index, wallet, key_id, key_hash,
             action, plan_id, amount_raw, credits, created_at
           ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'topup', ?8, ?9, ?10, ?11)`,
        )
        .bind(
          orderId,
          params.config.chainId,
          txHashLower,
          verification.logIndex,
          params.wallet,
          existing.id,
          existing.key_hash,
          plan.id,
          verification.amountRaw,
          plan.credits,
          now,
        ),
      params.db
        .prepare(
          `INSERT INTO topups (order_id, key_hash, credits) VALUES (?1, ?2, ?3)`,
        )
        .bind(orderId, existing.key_hash, plan.credits),
      params.db
        .prepare(`UPDATE wallet_keys SET updated_at = ?1 WHERE id = ?2`)
        .bind(now, existing.id),
      params.db
        .prepare(`SELECT remaining FROM api_keys WHERE key_hash = ?1`)
        .bind(existing.key_hash),
    ]);

    return {
      status: "claimed",
      action: "topup",
      key: {
        id: existing.id,
        name: existing.name,
        keyHint: existing.key_hint,
        role: Number(existing.role),
        planId: existing.plan_id,
        status: existing.status,
        remaining: Number(balanceRes.results[0]?.remaining ?? plan.credits),
        createdAt: Number(existing.created_at),
        updatedAt: now,
      },
      payment: {
        orderId,
        chainId: params.config.chainId,
        txHash: txHashLower,
        logIndex: verification.logIndex,
        keyId: existing.id,
        keyName: existing.name,
        action: "topup",
        planId: plan.id,
        amountRaw: verification.amountRaw,
        credits: plan.credits,
        createdAt: now,
      },
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (/unique|already recorded|constraint/i.test(msg)) {
      throw new BillingServiceError(
        409,
        "TX_ALREADY_CLAIMED",
        "This transaction has already been claimed.",
      );
    }
    throw error;
  }
}

export async function renameWalletKey(params: {
  db: D1DatabaseLike;
  wallet: `0x${string}`;
  keyId: string;
  name: unknown;
  nowSec?: number;
}): Promise<WalletKeyRecord> {
  const cleanName = sanitizeKeyName(params.name);
  if (!cleanName) {
    throw new BillingServiceError(
      400,
      "INVALID_KEY_NAME",
      "API key name must be between 1 and 64 characters.",
    );
  }
  const now = nowUnixSeconds(params.nowSec);
  const [, selected] = await params.db.batch([
    params.db
      .prepare(
        `UPDATE wallet_keys SET name = ?1, updated_at = ?2
         WHERE id = ?3 AND wallet = ?4 AND status = 'active'`,
      )
      .bind(cleanName, now, params.keyId, params.wallet),
    params.db
      .prepare(
        `SELECT k.id, k.name, k.key_hint, k.role, k.plan_id, k.status,
                k.created_at, k.updated_at, COALESCE(a.remaining, 0) AS remaining
         FROM wallet_keys k
         LEFT JOIN api_keys a ON a.key_hash = k.key_hash
         WHERE k.id = ?1 AND k.wallet = ?2 AND k.status = 'active'`,
      )
      .bind(params.keyId, params.wallet),
  ]);

  if (selected.results.length === 0) {
    throw new BillingServiceError(
      404,
      "KEY_NOT_FOUND",
      "API key was not found for this wallet.",
    );
  }
  return mapKeyRow(selected.results[0]);
}

export async function rotateWalletKey(params: {
  db: D1DatabaseLike;
  config: ServerBillingConfig;
  wallet: `0x${string}`;
  keyId: string;
  nowSec?: number;
}): Promise<{ apiKey: string; key: WalletKeyRecord }> {
  if (!params.config.jwtKey) {
    throw new BillingServiceError(
      503,
      "BILLING_UNCONFIGURED",
      "Signing key is not configured on the server.",
    );
  }

  const current = await params.db
    .prepare(
      `SELECT id, key_hash, role FROM wallet_keys
       WHERE id = ?1 AND wallet = ?2 AND status = 'active'
       LIMIT 1`,
    )
    .bind(params.keyId, params.wallet)
    .first<{ id: string; key_hash: string; role: number }>();

  if (!current) {
    throw new BillingServiceError(
      404,
      "KEY_NOT_FOUND",
      "API key was not found for this wallet.",
    );
  }

  const minted = await mintApiKeyJwt({
    wallet: params.wallet,
    role: Number(current.role),
    jwtKey: params.config.jwtKey,
  });
  const now = nowUnixSeconds(params.nowSec);

  const [, , , selected] = await params.db.batch([
    params.db
      .prepare(
        `INSERT INTO api_keys (key_hash, remaining)
         SELECT ?1, COALESCE((SELECT remaining FROM api_keys WHERE key_hash = ?2), 0)
         WHERE EXISTS (
           SELECT 1 FROM wallet_keys
           WHERE id = ?3 AND wallet = ?4 AND status = 'active' AND key_hash = ?2
         )`,
      )
      .bind(minted.keyHash, current.key_hash, params.keyId, params.wallet),
    params.db
      .prepare(
        `UPDATE api_keys SET remaining = 0
         WHERE key_hash = ?1
           AND EXISTS (
             SELECT 1 FROM wallet_keys
             WHERE id = ?2 AND wallet = ?3 AND status = 'active' AND key_hash = ?1
           )`,
      )
      .bind(current.key_hash, params.keyId, params.wallet),
    params.db
      .prepare(
        `UPDATE wallet_keys SET key_hash = ?1, key_hint = ?2, updated_at = ?3
         WHERE id = ?4 AND wallet = ?5 AND status = 'active' AND key_hash = ?6`,
      )
      .bind(
        minted.keyHash,
        minted.keyHint,
        now,
        params.keyId,
        params.wallet,
        current.key_hash,
      ),
    params.db
      .prepare(
        `SELECT k.id, k.name, k.key_hint, k.role, k.plan_id, k.status,
                k.created_at, k.updated_at, COALESCE(a.remaining, 0) AS remaining
         FROM wallet_keys k
         LEFT JOIN api_keys a ON a.key_hash = k.key_hash
         WHERE k.id = ?1 AND k.wallet = ?2 AND k.key_hash = ?3`,
      )
      .bind(params.keyId, params.wallet, minted.keyHash),
  ]);

  if (selected.results.length === 0) {
    throw new BillingServiceError(
      409,
      "ROTATE_CONFLICT",
      "This API key was rotated concurrently. Refresh and try again.",
    );
  }

  return {
    apiKey: minted.token,
    key: mapKeyRow(selected.results[0]),
  };
}

export function requireValidWallet(raw: unknown): `0x${string}` {
  const wallet = normalizeWalletAddress(raw);
  if (!wallet) {
    throw new BillingServiceError(
      400,
      "INVALID_WALLET",
      "A valid EVM wallet address is required.",
    );
  }
  return wallet;
}
