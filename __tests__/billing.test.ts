import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { jwtVerify } from "jose";

interface SqliteStatementLike {
  columns(): unknown[];
  all(...args: unknown[]): Record<string, unknown>[];
  get(...args: unknown[]): Record<string, unknown> | undefined;
  run(...args: unknown[]): unknown;
}

interface DatabaseSyncLike {
  exec(sql: string): void;
  close(): void;
  function(
    name: string,
    options: { varargs?: boolean },
    fn: (...args: unknown[]) => unknown,
  ): void;
  prepare(sql: string): SqliteStatementLike;
}

const { DatabaseSync } = require("node:sqlite") as {
  DatabaseSync: new (location: string) => DatabaseSyncLike;
};
import { resolveBillingConfig } from "@/utils/billing/config";
import {
  BillingServiceError,
  claimUsdcPayment,
  consumeAuthNonce,
  type D1DatabaseLike,
  hasActiveAuthNonce,
  issueAuthNonce,
  listWalletDashboard,
  renameWalletKey,
  rotateWalletKey,
} from "@/utils/billing/service";
import {
  hashCanonicalApiKey,
  mintApiKeyJwt,
  signDashboardSession,
  verifyDashboardSession,
} from "@/utils/billing/session";

const migrationDir = join(__dirname, "../migrations");
const migrations = readdirSync(migrationDir)
  .filter((name) => name.endsWith(".sql"))
  .sort()
  .map((name) => readFileSync(join(migrationDir, name), "utf8"))
  .join("\n");

function createLocalD1(db: DatabaseSyncLike): D1DatabaseLike {
  const makeStatement = (sql: string, args: unknown[] = []) => ({
    sql,
    args,
    bind: (...nextArgs: unknown[]) => makeStatement(sql, nextArgs),
    first: async <T = Record<string, unknown>>(column?: string) => {
      const row = db.prepare(sql).get(...(args as never[])) as
        | Record<string, unknown>
        | undefined;
      if (!row) return null;
      return (column ? row[column] : row) as T;
    },
  });

  return {
    prepare: (sql: string) => makeStatement(sql),
    batch: async <T = Record<string, unknown>>(statements: unknown[]) => {
      db.exec("BEGIN");
      try {
        const results = statements.map((stmt) => {
          const { sql, args = [] } = stmt as { sql: string; args?: unknown[] };
          const prepared = db.prepare(sql);
          if (prepared.columns().length > 0) {
            return { results: prepared.all(...(args as never[])) as T[] };
          }
          prepared.run(...(args as never[]));
          return { results: [] as T[] };
        });
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

describe("Billing D1 service & auth isolation", () => {
  const walletA =
    "0x1111111111111111111111111111111111111111" as `0x${string}`;
  const walletB =
    "0x2222222222222222222222222222222222222222" as `0x${string}`;
  const treasury =
    "0x3333333333333333333333333333333333333333" as `0x${string}`;
  const jwtKey = "test-billing-jwt-secret-value";

  let sqlite: DatabaseSyncLike;
  let db: D1DatabaseLike;
  const config = resolveBillingConfig({
    JWT_KEY: jwtKey,
    BILLING_TREASURY_ADDRESS: treasury,
    BILLING_CHAIN_ID: "84532",
    BILLING_MIN_CONFIRMATIONS: "2",
  });

  const makeTxHash = (seed: number) =>
    `0x${seed.toString(16).padStart(64, "0")}`;

  beforeEach(() => {
    sqlite = new DatabaseSync(":memory:");
    sqlite.function("unixepoch", { varargs: true }, () => Date.now() / 1000);
    sqlite.exec(migrations);
    db = createLocalD1(sqlite);
  });

  afterEach(() => {
    sqlite.close();
  });

  it("cryptographically isolates dashboard session cookies from API key JWT verification", async () => {
    const sessionToken = await signDashboardSession(walletA, jwtKey);
    expect(await verifyDashboardSession(sessionToken, jwtKey)).toEqual({
      wallet: walletA,
    });

    // Session cookie MUST NOT verify against worker.js JWT_KEY check.
    await expect(
      jwtVerify(sessionToken, new TextEncoder().encode(jwtKey)),
    ).rejects.toThrow();

    // API key JWT MUST NOT verify as a dashboard session cookie.
    const apiKey = await mintApiKeyJwt({ wallet: walletA, role: 6, jwtKey });
    expect(await verifyDashboardSession(apiKey.token, jwtKey)).toBeNull();

    const { payload } = await jwtVerify(
      apiKey.token,
      new TextEncoder().encode(jwtKey),
    );
    expect(payload.role).toBe(6);
    expect(payload.exp).toBeUndefined();
    expect(hashCanonicalApiKey(apiKey.token)).toBe(apiKey.keyHash);
  });

  it("issues single-use SIWE nonces and rejects replay or expired nonces", async () => {
    const now = 1_700_000_000;
    const issued = await issueAuthNonce({
      db,
      wallet: walletA,
      domain: "api.web3.bio",
      chainId: 84532,
      nowSec: now,
    });

    expect(issued.message).toContain(walletA);
    expect(issued.message).toContain(issued.nonce);
    expect(
      await hasActiveAuthNonce({
        db,
        wallet: walletA,
        nonce: issued.nonce,
        nowSec: now + 10,
      }),
    ).toBe(true);

    // Wrong wallet cannot consume
    expect(
      await consumeAuthNonce({
        db,
        wallet: walletB,
        nonce: issued.nonce,
        nowSec: now + 10,
      }),
    ).toBe(false);

    // First valid consumption succeeds
    expect(
      await consumeAuthNonce({
        db,
        wallet: walletA,
        nonce: issued.nonce,
        nowSec: now + 10,
      }),
    ).toBe(true);

    // Replay is rejected
    expect(
      await consumeAuthNonce({
        db,
        wallet: walletA,
        nonce: issued.nonce,
        nowSec: now + 11,
      }),
    ).toBe(false);

    // Expired nonce is rejected
    const expired = await issueAuthNonce({
      db,
      wallet: walletA,
      domain: "api.web3.bio",
      chainId: 84532,
      nowSec: now,
    });
    expect(
      await consumeAuthNonce({
        db,
        wallet: walletA,
        nonce: expired.nonce,
        nowSec: now + 1000,
      }),
    ).toBe(false);
  });

  it("creates a Role 6 key with 200,000 credits via existing topups trigger, supports topup, and blocks txHash replay before RPC", async () => {
    const tx1 = makeTxHash(1);
    const verifyTransfer = jest.fn().mockResolvedValue({
      status: "confirmed" as const,
      logIndex: 4,
      amountRaw: "100000",
      blockNumber: "100",
      confirmations: 3,
    });

    const created = await claimUsdcPayment({
      db,
      config,
      wallet: walletA,
      txHash: tx1,
      planId: "plus",
      action: "create",
      name: "Production Key",
      nowSec: 1_700_000_000,
      verifyTransfer,
    });

    expect(created.status).toBe("claimed");
    if (created.status !== "claimed" || created.action !== "create") {
      throw new Error("Expected create result");
    }
    expect(created.apiKey).toBeTruthy();
    expect(created.key.role).toBe(6);
    expect(created.key.remaining).toBe(200_000);
    expect(verifyTransfer).toHaveBeenCalledTimes(1);

    // Replay MUST fail before hitting RPC again
    verifyTransfer.mockClear();
    await expect(
      claimUsdcPayment({
        db,
        config,
        wallet: walletA,
        txHash: tx1.toUpperCase().replace("0X", "0x"),
        planId: "plus",
        action: "create",
        name: "Duplicate",
        verifyTransfer,
      }),
    ).rejects.toMatchObject({ status: 409, code: "TX_ALREADY_CLAIMED" });
    expect(verifyTransfer).not.toHaveBeenCalled();

    // Top-up adds +200,000 to the exact same key_hash without rotating
    const tx2 = makeTxHash(2);
    verifyTransfer.mockResolvedValueOnce({
      status: "confirmed" as const,
      logIndex: 1,
      amountRaw: "100000",
      blockNumber: "105",
      confirmations: 2,
    });
    const toppedUp = await claimUsdcPayment({
      db,
      config,
      wallet: walletA,
      txHash: tx2,
      planId: "plus",
      action: "topup",
      keyId: created.key.id,
      nowSec: 1_700_000_005,
      verifyTransfer,
    });
    expect(toppedUp.status).toBe("claimed");
    if (toppedUp.status !== "claimed" || toppedUp.action !== "topup") {
      throw new Error("Expected topup result");
    }
    expect(toppedUp.key.remaining).toBe(400_000);

    const dashboard = await listWalletDashboard(db, walletA);
    expect(dashboard.activeKeyCount).toBe(1);
    expect(dashboard.totalRemaining).toBe(400_000);
    expect(dashboard.payments).toHaveLength(2);
    expect(dashboard.payments[0].action).toBe("topup");
  });

  it("returns confirming without writing D1 and rejects invalid transfers or locked plans", async () => {
    const confirming = await claimUsdcPayment({
      db,
      config,
      wallet: walletA,
      txHash: makeTxHash(10),
      planId: "plus",
      action: "create",
      name: "Pending Key",
      verifyTransfer: async () => ({
        status: "confirming",
        confirmations: 1,
        required: 2,
      }),
    });
    expect(confirming).toEqual({
      status: "confirming",
      confirmations: 1,
      required: 2,
    });
    expect((await listWalletDashboard(db, walletA)).activeKeyCount).toBe(0);

    await expect(
      claimUsdcPayment({
        db,
        config,
        wallet: walletA,
        txHash: makeTxHash(11),
        planId: "pro",
        action: "create",
        name: "Locked Plan",
      }),
    ).rejects.toMatchObject({ status: 400, code: "UNAVAILABLE_PLAN" });

    await expect(
      claimUsdcPayment({
        db,
        config,
        wallet: walletA,
        txHash: makeTxHash(12),
        planId: "plus",
        action: "create",
        name: "Bad Transfer",
        verifyTransfer: async () => ({
          status: "invalid",
          reason: "USDC transfer amount is lower than the selected plan price.",
        }),
      }),
    ).rejects.toBeInstanceOf(BillingServiceError);
  });

  it("enforces max 5 active keys per wallet before hitting RPC", async () => {
    const verifyTransfer = jest.fn().mockResolvedValue({
      status: "confirmed" as const,
      logIndex: 0,
      amountRaw: "100000",
      blockNumber: "200",
      confirmations: 2,
    });

    for (let i = 1; i <= 5; i++) {
      await claimUsdcPayment({
        db,
        config,
        wallet: walletA,
        txHash: makeTxHash(100 + i),
        planId: "plus",
        action: "create",
        name: `Key ${i}`,
        verifyTransfer,
      });
    }

    verifyTransfer.mockClear();
    await expect(
      claimUsdcPayment({
        db,
        config,
        wallet: walletA,
        txHash: makeTxHash(106),
        planId: "plus",
        action: "create",
        name: "Key 6",
        verifyTransfer,
      }),
    ).rejects.toMatchObject({ status: 400, code: "MAX_KEYS_REACHED" });
    expect(verifyTransfer).not.toHaveBeenCalled();
  });

  it("renames and atomically rotates a key while transferring exact balance and zeroing old key_hash", async () => {
    const created = await claimUsdcPayment({
      db,
      config,
      wallet: walletA,
      txHash: makeTxHash(200),
      planId: "plus",
      action: "create",
      name: "Initial Name",
      verifyTransfer: async () => ({
        status: "confirmed",
        logIndex: 0,
        amountRaw: "100000",
        blockNumber: "300",
        confirmations: 2,
      }),
    });
    if (created.status !== "claimed" || created.action !== "create") {
      throw new Error("Expected create");
    }

    const oldHash = hashCanonicalApiKey(created.apiKey);

    // Simulate 1234 consumed requests on old key
    sqlite
      .prepare("UPDATE api_keys SET remaining = remaining - 1234 WHERE key_hash = ?")
      .run(oldHash);

    // Rename succeeds for owner, 404 for another wallet
    const renamed = await renameWalletKey({
      db,
      wallet: walletA,
      keyId: created.key.id,
      name: "Renamed Prod Key",
    });
    expect(renamed.name).toBe("Renamed Prod Key");
    expect(renamed.remaining).toBe(198_766);

    await expect(
      renameWalletKey({
        db,
        wallet: walletB,
        keyId: created.key.id,
        name: "Hijack",
      }),
    ).rejects.toMatchObject({ status: 404 });

    // Rotate moves exact 198,766 credits to new key and zeroes old key
    const rotated = await rotateWalletKey({
      db,
      config,
      wallet: walletA,
      keyId: created.key.id,
    });
    const newHash = hashCanonicalApiKey(rotated.apiKey);
    expect(newHash).not.toBe(oldHash);
    expect(rotated.key.remaining).toBe(198_766);

    const oldRow = sqlite
      .prepare("SELECT remaining FROM api_keys WHERE key_hash = ?")
      .get(oldHash) as { remaining: number };
    const newRow = sqlite
      .prepare("SELECT remaining FROM api_keys WHERE key_hash = ?")
      .get(newHash) as { remaining: number };
    expect(oldRow.remaining).toBe(0);
    expect(newRow.remaining).toBe(198_766);

    // Another wallet cannot rotate walletA's key
    await expect(
      rotateWalletKey({
        db,
        config,
        wallet: walletB,
        keyId: created.key.id,
      }),
    ).rejects.toMatchObject({ status: 404 });
  });
});
