import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { jwtVerify } from "jose";
import { NextRequest } from "next/server";
import { POST as verify } from "@/app/api/billing/auth/verify/route";
import { GET as getKeys } from "@/app/api/billing/keys/route";
import { verifyWalletSignature } from "@/utils/billing/chain";
import { GET as getQuota } from "@/app/api/quota/route";
import { enforceSameOrigin } from "@/utils/billing/runtime";

jest.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: jest.fn() }));
jest.mock("../utils/billing/chain", () => ({
  ...jest.requireActual("../utils/billing/chain"),
  verifyWalletSignature: jest.fn(),
}));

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
  issueAuthNonce,
  listWalletDashboard,
  renameWalletKey,
  rotateWalletKey,
} from "@/utils/billing/service";
import {
  DASHBOARD_SESSION_COOKIE,
  hashCanonicalApiKey,
  mintApiKeyJwt,
  parseCookie,
  signDashboardSession,
  verifyDashboardSession,
} from "@/utils/billing/session";
import {
  detectInjectedWalletName,
  ensureWalletAuthorized,
  ensureWalletChain,
  formatWalletError,
  isUnauthorizedWalletError,
} from "@/utils/billing/walletChain";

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

  it("defaults to native USDC on Base mainnet", () => {
    expect(resolveBillingConfig({ BILLING_CHAIN_ID: "8453" }).usdcAddress).toBe(
      "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    );
  });

  it("ignores malformed percent encoding in the session cookie", () => {
    expect(parseCookie("other=x; session=%E0%A4%A", "session")).toBeNull();
  });

  it("accepts same-origin billing mutations, using the request host", () => {
    const origin = "https://api.web3.bio";
    enforceSameOrigin(new NextRequest(origin, { headers: { origin } }));
    enforceSameOrigin(new NextRequest("http://localhost:3000", {
      headers: { origin, host: "API.WEB3.BIO", "sec-fetch-site": "same-origin" },
    }));
  });

  it.each<Record<string, string>>([
    { origin: "https://other.example" },
    { origin: "invalid" },
    { origin: "https://other.example", host: "api.web3.bio", "x-forwarded-host": "other.example" },
    { "sec-fetch-site": "same-site" },
    { origin: "https://api.web3.bio", "sec-fetch-site": "cross-site" },
  ])("rejects cross-origin billing mutations with %j", (headers) => {
    const req = new NextRequest("https://api.web3.bio", { headers });
    expect(() => enforceSameOrigin(req)).toThrow(
      expect.objectContaining({ status: 403, code: "CROSS_ORIGIN_FORBIDDEN" }),
    );
  });

  it("consumes the challenge before a failed signature can be retried", async () => {
    const domain = "api.web3.bio";
    const { nonce, issuedAt } = await issueAuthNonce({
      db, wallet: walletA, domain, chainId: config.chainId,
    });
    const context = { env: { QUOTA_DB: db, JWT_KEY: jwtKey } };
    (getCloudflareContext as jest.Mock).mockResolvedValueOnce(context).mockResolvedValueOnce(context);
    jest.mocked(verifyWalletSignature).mockResolvedValue(false);
    const attempt = () => verify(new NextRequest(`https://${domain}/api/billing/auth/verify`, {
      method: "POST",
      body: JSON.stringify({ wallet: walletA, nonce, issuedAt, signature: "0xab" }),
    }));

    expect(await (await attempt()).json()).toMatchObject({ code: "INVALID_SIGNATURE" });
    expect(await (await attempt()).json()).toMatchObject({ code: "INVALID_NONCE" });
    expect(verifyWalletSignature).toHaveBeenCalledTimes(1);
  });

  it("rate-limits key reads after session validation and before D1", async () => {
    const limit = jest.fn().mockResolvedValue({ success: false });
    const batch = jest.spyOn(db, "batch");
    const context = { env: { QUOTA_DB: db, JWT_KEY: jwtKey, API_RATE_LIMIT: { limit } } };
    (getCloudflareContext as jest.Mock).mockResolvedValueOnce(context).mockResolvedValueOnce(context);
    const url = "https://api.web3.bio/api/billing/keys";
    expect((await getKeys(new NextRequest(url))).status).toBe(401);
    expect(limit).not.toHaveBeenCalled();

    const cookie = `${DASHBOARD_SESSION_COOKIE}=${await signDashboardSession(walletA, jwtKey)}`;
    const response = await getKeys(new NextRequest(url, {
      headers: { cookie, "cf-connecting-ip": "192.0.2.1" },
    }));
    expect(response.status).toBe(429);
    expect(limit).toHaveBeenCalledWith({ key: "billing-read:192.0.2.1" });
    expect(batch).not.toHaveBeenCalled();
  });

  it("returns the signed key’s balance from the dev quota route without charging it", async () => {
    (getCloudflareContext as jest.Mock).mockResolvedValueOnce({
      env: { QUOTA_DB: db, JWT_KEY: jwtKey },
    });
    const { token, keyHash } = await mintApiKeyJwt({ wallet: walletA, role: 6, jwtKey });
    sqlite.prepare("INSERT INTO api_keys (key_hash, remaining) VALUES (?, 42)").run(keyHash);

    const response = await getQuota(new NextRequest("http://localhost:3000/quota", {
      headers: { "x-api-key": `Bearer ${token}` },
    }));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("X-Quota-Remaining")).toBe("42");
    expect(await response.json()).toEqual({ remaining: 42 });
    expect(
      sqlite.prepare("SELECT remaining FROM api_keys WHERE key_hash = ?").get(keyHash),
    ).toEqual({ remaining: 42 });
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

    // Replay is rejected even within the same second
    expect(
      await consumeAuthNonce({
        db,
        wallet: walletA,
        nonce: issued.nonce,
        nowSec: now + 10,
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

  it("credits the active hash when a key rotates during top-up verification", async () => {
    const confirmed = {
      status: "confirmed" as const,
      logIndex: 0,
      amountRaw: "100000",
      blockNumber: "300",
      confirmations: 2,
    };
    const params = { db, config, wallet: walletA, planId: "plus" };
    const created = await claimUsdcPayment({
      ...params,
      txHash: makeTxHash(3),
      action: "create",
      name: "Original",
      verifyTransfer: async () => confirmed,
    });
    if (created.status !== "claimed" || created.action !== "create") {
      throw new Error("Expected create");
    }

    const keyId = created.key.id;
    let rotated!: Awaited<ReturnType<typeof rotateWalletKey>>;
    const toppedUp = await claimUsdcPayment({
      ...params,
      txHash: makeTxHash(4),
      action: "topup",
      keyId,
      verifyTransfer: async () => {
        await renameWalletKey({ db, wallet: walletA, keyId, name: "Renamed" });
        rotated = await rotateWalletKey({ db, config, wallet: walletA, keyId });
        return confirmed;
      },
    });

    expect(toppedUp).toMatchObject({
      status: "claimed",
      key: { keyHint: rotated.key.keyHint, remaining: 400_000 },
      payment: { keyName: "Renamed" },
    });
    const balance = sqlite.prepare("SELECT remaining FROM api_keys WHERE key_hash = ?");
    expect(balance.get(hashCanonicalApiKey(created.apiKey))).toEqual({ remaining: 0 });
    const activeHash = hashCanonicalApiKey(rotated.apiKey);
    expect(balance.get(activeHash)).toEqual({ remaining: 400_000 });
    expect(
      sqlite
        .prepare("SELECT key_hash FROM billing_payments WHERE tx_hash = ?")
        .get(makeTxHash(4)),
    ).toEqual({ key_hash: activeHash });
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

    // Simulate 1234 consumed credits on old key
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
    for (const token of [created.apiKey, rotated.apiKey]) {
      const { payload } = await jwtVerify(token, new TextEncoder().encode(jwtKey));
      expect(payload).toMatchObject({ plan: "plus", rateLimit: 20 });
    }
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

describe("Wallet authorization", () => {
  const expectedAddress = "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const other = "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const request = jest.fn();
  const connector = { getProvider: async () => ({ request }) };

  beforeEach(() => {
    request.mockReset();
  });

  it.each([
    { code: 4100 },
    { cause: { code: 4100 } },
    { message: "The requested method and/or account has not been authorized by the user." },
  ])("explains how to restore wallet access for %j", (error) => {
    expect(isUnauthorizedWalletError(error)).toBe(true);
    expect(formatWalletError(error, "Failed")).toBe(
      "Wallet account is not authorized for this site. Please unlock your wallet or click Connect Wallet to reconnect.",
    );
  });

  it("uses the expected account regardless of case or position without prompting", async () => {
    const authorized = "0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    request.mockResolvedValueOnce([other, authorized]);
    await expect(ensureWalletAuthorized({ connector, expectedAddress })).resolves.toBe(authorized);
    expect(request.mock.calls).toEqual([[{ method: "eth_accounts" }]]);
  });

  it.each([{ current: [] }, { current: [other] }])(
    "requests access when the expected account is absent from $current",
    async ({ current }) => {
      request.mockResolvedValueOnce(current).mockResolvedValueOnce([other, expectedAddress]);
      await expect(ensureWalletAuthorized({ connector, expectedAddress })).resolves.toBe(expectedAddress);
      expect(request.mock.calls).toEqual([
        [{ method: "eth_accounts" }],
        [{ method: "eth_requestAccounts" }],
      ]);
    },
  );

  it("forces reauthorization and returns the newly selected account", async () => {
    request.mockResolvedValueOnce([other]);
    await expect(ensureWalletAuthorized({ connector, expectedAddress, forceRequest: true }))
      .resolves.toBe(other);
    expect(request.mock.calls).toEqual([[{ method: "eth_requestAccounts" }]]);
  });

  it("stops when the wallet returns no valid accounts", async () => {
    request.mockResolvedValueOnce([]).mockResolvedValueOnce([null, "0x"]);
    await expect(ensureWalletAuthorized({ connector, expectedAddress }))
      .rejects.toThrow("No authorized wallet account found");
  });
});

describe("Payment wallet network", () => {
  const target = {
    chainId: 84532,
    chainName: "Base Sepolia",
    explorerUrl: "https://sepolia.basescan.org",
    pollAttempts: 3,
    pollIntervalMs: 0,
  };
  const switchRequest = {
    method: "wallet_switchEthereumChain",
    params: [{ chainId: "0x14a34" }],
  };

  it.each(["0x14a34", "84532", 84532])("keeps the active network %s", async (id) => {
    const request = jest.fn().mockResolvedValue(id);
    const setDefaultChain = jest.fn();
    const connector = { getProvider: async () => ({ request, setDefaultChain }) };
    await ensureWalletChain({ ...target, connector });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith({ method: "eth_chainId" });
    expect(setDefaultChain).toHaveBeenCalledWith("eip155:84532");
  });

  it.each([
    { code: 4902 },
    { code: -32603, data: { originalError: { code: 4902 } } },
  ])("adds Base Sepolia with public RPC details on %j", async (error) => {
    const request = jest.fn()
      .mockResolvedValueOnce("0x1")
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce(null)
      .mockResolvedValue("0x14a34");
    const connector = { getProvider: async () => ({ request }) };
    const onAddingChain = jest.fn();
    await ensureWalletChain({ ...target, connector, onAddingChain });
    expect(onAddingChain).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenNthCalledWith(2, switchRequest);
    expect(request).toHaveBeenNthCalledWith(3, {
      method: "wallet_addEthereumChain",
      params: [{
        chainId: "0x14a34",
        chainName: "Base Sepolia",
        nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
        rpcUrls: ["https://sepolia.base.org"],
        blockExplorerUrls: ["https://sepolia.basescan.org"],
      }],
    });
    expect(request).toHaveBeenCalledTimes(5);
  });

  it("switches after add and waits for a delayed chain ID without chainChanged", async () => {
    const request = jest.fn()
      .mockResolvedValueOnce("0x1")
      .mockRejectedValueOnce({ code: -32603, message: "Unrecognized chain ID" })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce("0x1")
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce("0x1")
      .mockResolvedValueOnce("0x14a34");
    const setDefaultChain = jest.fn().mockRejectedValue(new Error("Unsupported"));
    const connector = { getProvider: async () => ({ request, setDefaultChain }) };
    await ensureWalletChain({ ...target, connector });
    expect(request.mock.calls.map(([rpc]) => rpc.method)).toEqual([
      "eth_chainId", "wallet_switchEthereumChain", "wallet_addEthereumChain",
      "eth_chainId", "wallet_switchEthereumChain", "eth_chainId", "eth_chainId",
    ]);
    expect(setDefaultChain).toHaveBeenCalledWith("eip155:84532");
  });

  it.each([
    { code: 4001 },
    { message: "User denied" },
    { code: -32002 },
    { data: { originalError: { code: 4001 } } },
    { cause: { message: "Request already pending" } },
  ])("stops without an add prompt on %j", async (error) => {
    const request = jest.fn().mockResolvedValueOnce(1).mockRejectedValue(error);
    const connector = { getProvider: async () => ({ request }) };
    await expect(ensureWalletChain({ ...target, connector })).rejects.toBe(error);
    expect(request).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenLastCalledWith(switchRequest);
  });

  it("stops polling a wallet that never switches", async () => {
    const request = jest.fn().mockResolvedValue("0x1");
    const getProvider = jest.fn().mockRejectedValueOnce(new Error()).mockResolvedValue({ request });
    await expect(ensureWalletChain({ ...target, connector: { getProvider } }))
      .rejects.toThrow("Please add or enable Base Sepolia (Chain ID 84532)");
    expect(getProvider).toHaveBeenLastCalledWith();
    expect(request).toHaveBeenCalledTimes(2 + target.pollAttempts);
  });

  it("passes Base mainnet metadata to wagmi without a request provider", async () => {
    const switchChainAsync = jest.fn();
    await ensureWalletChain({ chainId: 8453, chainName: "", explorerUrl: "", switchChainAsync });
    expect(switchChainAsync).toHaveBeenCalledWith({
      chainId: 8453,
      addEthereumChainParameter: {
        chainName: "Base",
        nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
        rpcUrls: ["https://mainnet.base.org"],
        blockExplorerUrls: ["https://basescan.org"],
      },
    });
  });
});

describe("Mobile wallet display", () => {
  it.each([
    ["isMetaMask", "MetaMask"],
    ["isOkxWallet", "OKX Wallet"],
    ["isOKExWallet", "OKX Wallet"],
    ["isTrust", "Trust Wallet"],
    ["isTrustWallet", "Trust Wallet"],
    ["isTokenPocket", "TokenPocket"],
    ["isImToken", "imToken"],
    ["isCoinbaseWallet", "Coinbase Wallet"],
    ["isRabby", "Rabby Wallet"],
    ["isBitKeep", "Bitget Wallet"],
    ["isBitget", "Bitget Wallet"],
    ["isPhantom", "Phantom"],
  ])("recognizes %s even with MetaMask compatibility", (flag, name) => {
    expect(detectInjectedWalletName({ [flag]: true, isMetaMask: true })).toBe(name);
  });

  it("uses concise wallet errors and fallback labels", () => {
    expect(detectInjectedWalletName(undefined)).toBe("Browser Wallet");
    expect(formatWalletError({ cause: { code: "ACTION_REJECTED" } }, "Failed"))
      .toBe("Request was rejected in your wallet.");
    expect(formatWalletError({ data: { originalError: { code: -32002 } } }, "Failed"))
      .toBe("A request is already pending in your wallet app. Open your wallet to approve or cancel it.");
    expect(formatWalletError({ shortMessage: "Short", message: "Raw\nRPC" }, "Failed")).toBe("Short");
    expect(formatWalletError(new Error("Offline"), "Failed")).toBe("Offline");
    expect(formatWalletError(null, "Failed")).toBe("Failed");
  });
});
