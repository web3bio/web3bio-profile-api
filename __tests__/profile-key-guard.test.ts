import { NextRequest } from "next/server";
import { middleware } from "@/middleware";
import {
  getBearerToken,
  hasApiKey,
  isAvatarPath,
  isSocialPath,
  isTrustedOrigin,
  isTwitterProfileNsRoute,
  PUBLIC_PROFILE_NS_PLATFORMS,
  requiresProfileNsApiKey,
  stripOptionalApiPrefix,
} from "@/utils/auth";
import { expectPaidJsonCase } from "./helpers/api-assertions";

describe("Profile & NS API key guard helpers", () => {
  it("exposes the exact 8 public allowlisted platforms", () => {
    expect([...PUBLIC_PROFILE_NS_PLATFORMS].sort()).toEqual([
      "basenames",
      "ens",
      "ethereum",
      "farcaster",
      "lens",
      "linea",
      "sns",
      "solana",
    ]);
  });

  it("parses Bearer tokens and rejects empty or whitespace x-api-key values", () => {
    expect(getBearerToken("Bearer my-token")).toBe("my-token");
    expect(getBearerToken("bearer my-token")).toBe("my-token");
    expect(getBearerToken("Bearer   ")).toBe("");
    expect(getBearerToken("Bearer")).toBe("");
    expect(getBearerToken("BearerToken123")).toBe("BearerToken123");
    expect(getBearerToken("raw-token")).toBe("raw-token");
    expect(getBearerToken(null)).toBe("");

    expect(hasApiKey(new Headers())).toBe(false);
    expect(hasApiKey(new Headers({ "x-api-key": "" }))).toBe(false);
    expect(hasApiKey(new Headers({ "x-api-key": "   " }))).toBe(false);
    expect(hasApiKey(new Headers({ "x-api-key": "Bearer" }))).toBe(false);
    expect(hasApiKey(new Headers({ "x-api-key": "Bearer   " }))).toBe(false);
    expect(hasApiKey(new Headers({ "x-api-key": "Bearer abc" }))).toBe(true);
    expect(hasApiKey(new Headers({ "x-api-key": "abc" }))).toBe(true);
  });

  it("validates trusted web3.bio origins and rejects lookalike hosts", () => {
    expect(
      isTrustedOrigin({ headers: new Headers({ origin: "https://web3.bio" }) }),
    ).toBe(true);
    expect(
      isTrustedOrigin({
        headers: new Headers({ origin: "https://app.web3.bio" }),
      }),
    ).toBe(true);
    expect(
      isTrustedOrigin({
        headers: new Headers({
          origin: "null",
          referer: "https://staging.web3.bio/vitalik.eth",
        }),
      }),
    ).toBe(true);

    expect(isTrustedOrigin({ headers: new Headers() })).toBe(false);
    expect(
      isTrustedOrigin({
        headers: new Headers({ origin: "https://evilweb3.bio" }),
      }),
    ).toBe(false);
    expect(
      isTrustedOrigin({
        headers: new Headers({ origin: "https://web3.bio.evil.com" }),
      }),
    ).toBe(false);
    expect(
      isTrustedOrigin({
        headers: new Headers({ origin: "https://web3.bio:3000" }),
      }),
    ).toBe(false);
    expect(
      isTrustedOrigin({ headers: new Headers({ origin: "not-a-url" }) }),
    ).toBe(false);
  });

  it.each(["//profile/twitter,suji_yan", "/api//profile/twitter,suji_yan"])(
    "normalizes duplicate slashes for Twitter pricing on %s",
    (path) => {
      expect(stripOptionalApiPrefix(path)).toBe("/profile/twitter,suji_yan");
      expect(isTwitterProfileNsRoute(path)).toBe(true);
    },
  );

  it("strips optional /api prefix only before /profile and /ns", () => {
    expect(stripOptionalApiPrefix("/api/profile/twitter,suji_yan")).toBe(
      "/profile/twitter,suji_yan",
    );
    expect(stripOptionalApiPrefix("/api/ns/batch/%5B%5D")).toBe(
      "/ns/batch/%5B%5D",
    );
    expect(stripOptionalApiPrefix("/api/domain/vitalik.eth")).toBe(
      "/api/domain/vitalik.eth",
    );
  });

  it.each([
    "/profile/twitter,suji_yan",
    "/profile/twitter%2Csuji_yan",
    "/profile//twitter,suji_yan",
    "/profile/suji_yan.twitter",
    "/profile/twitter/suji_yan",
    "/ns/twitter,suji_yan",
    "/ns/dwr.twitter",
    "/ns/twitter/suji_yan",
    "/profile/web2/twitter,suji_yan",
    "/profile/web2/suji_yan.twitter",
    "/api/profile/twitter,suji_yan",
  ])("recognizes %s as a Twitter lookup", (path) => {
    expect(isTwitterProfileNsRoute(path)).toBe(true);
  });

  it.each([
    "/profile/vitalik.eth",
    "/profile/brad.crypto",
    "/ns/unstoppabledomains/brad.crypto",
    "/ns/tedko.github",
    "/ns/sujiyan.discord",
    "/ns/0xhelena.bluesky",
    "/profile/sujiyan.bnb",
    "/profile/web2/vitalik.eth",
    "/profile/batch/%5B%22twitter%2Csuji_yan%22%5D",
    "/search?platform=twitter&identity=suji_yan",
  ])("excludes %s from Twitter pricing", (path) => {
    expect(isTwitterProfileNsRoute(path)).toBe(false);
  });

  it.each([
    "/profile/0x9a96f14e39fe946014ff1a11540c4d4f7b441006",
    "/profile/ethereum/0x9a96f14e39fe946014ff1a11540c4d4f7b441006",
    "/ns/0x9a96f14e39fe946014ff1a11540c4d4f7b441006",
    "/ns/ethereum/0x9a96f14e39fe946014ff1a11540c4d4f7b441006",
    "/profile/4JBz4tAKgAmxjDPHHi9HRLj14RsCQJyuCkCFKnpz7B9s",
    "/profile/solana/4JBz4tAKgAmxjDPHHi9HRLj14RsCQJyuCkCFKnpz7B9s",
    "/ns/4JBz4tAKgAmxjDPHHi9HRLj14RsCQJyuCkCFKnpz7B9s",
    "/ns/solana/4JBz4tAKgAmxjDPHHi9HRLj14RsCQJyuCkCFKnpz7B9s",
    "/profile/bonfida.sol",
    "/profile/sns/bonfida.sns",
    "/ns/bonfida.sol",
    "/ns/sns/bonfida.sns",
    "/profile/vitalik.eth",
    "/profile/ens/vitalik.eth",
    "/profile/josh.box",
    "/profile/khori.io",
    `/profile/${encodeURIComponent("🐈‍⬛.eth")}`,
    "/ns/vitalik.eth",
    "/ns/ens/vitalik.eth",
    "/profile/sujiyan.base.eth",
    "/profile/alice.base",
    "/ns/basenames/sujiyan.base.eth",
    "/profile/184.linea.eth",
    "/profile/alice.linea",
    "/ns/linea/184.linea.eth",
    "/profile/dwr",
    "/profile/alice.fcast.id",
    "/profile/alice.farcaster.eth",
    "/profile/farcaster/dwr",
    "/ns/farcaster/dwr",
    "/profile/sujiyan.lens",
    "/profile/lens/sujiyan.lens",
    "/ns/lens/sujiyan.lens",
    "/profile/unknownplatform,alice",
    "/ns/unknownplatform,alice",
    "/domain/brad.crypto",
    "/avatar/twitter,suji_yan",
    "/credential/vitalik.eth",
    "/search?platform=twitter&identity=suji_yan",
  ])("does not require x-api-key for %s", (path) => {
    expect(requiresProfileNsApiKey(path)).toBe(false);
  });

  it.each([
    "/profile/twitter,suji_yan",
    "/profile/twitter%2Csuji_yan",
    "/profile//twitter,suji_yan",
    "/profile/twitter,suji_yan/",
    "/ns/dwr.twitter",
    "/profile/brad.crypto",
    "/profile/unstoppabledomains/brad.crypto",
    "/ns/unstoppabledomains/brad.crypto",
    "/profile/sujiyan.bnb",
    "/profile/alice.arb",
    "/profile/nextid,0x027e55e1b78e873c6f7d585064b41cd2735000bacc0092fe947c11ab7742ed351f",
    "/ns/0xhelena.bluesky",
    "/ns/tedko.github",
    "/ns/sujiyan.discord",
    "/ns/wgmeets.instagram",
    "/ns/jktedko.reddit",
    "/ns/benzweerachat.linkedin",
    "/ns/igorls.facebook",
    "/ns/nostr,yuopu6",
    "/profile/fomo,suji_yan",
    "/profile/zora,sujiyan",
    "/profile/keybase,sujiyan",
    "/profile/web2/vitalik.eth",
    "/profile/web2/vitalik.eth/",
    "/profile/batch/%5B%22ens%2Cvitalik.eth%22%5D",
    "/profile/batch/not-json",
    "/ns/batch/%5B%22ens%2Cvitalik.eth%22%5D",
    "/ns/batch/universal/%5B%22ens%2Cvitalik.eth%22%5D",
    "/api/profile/twitter,suji_yan",
    "/api/profile/web2/vitalik.eth",
    "/api/profile/batch/%5B%22ens%2Cvitalik.eth%22%5D",
    "/api/ns/batch/%5B%22ens%2Cvitalik.eth%22%5D",
  ])("requires x-api-key for %s", (path) => {
    expect(requiresProfileNsApiKey(path)).toBe(true);
  });
});

describe("middleware x-api-key guard priority over default key fill", () => {
  const originalDefaultKey = process.env.GENERAL_IDENTITY_GRAPH_API_KEY;

  beforeEach(() => {
    process.env.GENERAL_IDENTITY_GRAPH_API_KEY = "default-general-key";
  });

  afterAll(() => {
    if (originalDefaultKey === undefined) {
      delete process.env.GENERAL_IDENTITY_GRAPH_API_KEY;
    } else {
      process.env.GENERAL_IDENTITY_GRAPH_API_KEY = originalDefaultKey;
    }
  });

  it("recognizes avatar and social paths only at route boundaries", () => {
    expect(isAvatarPath("/api//AVATAR/vitalik.eth")).toBe(true);
    expect(isAvatarPath("/avatars")).toBe(false);
    expect(isSocialPath("/api//SocialGraph/identities")).toBe(true);
    expect(isSocialPath("/socials")).toBe(false);
  });

  it.each([
    "/profile/vitalik.eth",
    "/ns/bonfida.sol",
    "/domain/vitalik.eth",
    "/search",
    "/api/search",
    "/social/vitalik.eth",
    "/credential/vitalik.eth",
    "/badge/vitalik.eth",
    "/wallet/vitalik.eth",
    "/partner/etherscan/vitalik.eth",
    "/refresh/vitalik.eth",
    "/profile/twitter,suji_yan",
    "/ns/dwr.twitter",
    "/profile/unstoppabledomains/brad.crypto",
    "/ns/unstoppabledomains/brad.crypto",
    "/profile/sujiyan.bnb",
    "/profile/web2/vitalik.eth",
    "/profile/batch/%5B%22ens%2Cvitalik.eth%22%5D",
    "/ns/batch/%5B%22ens%2Cvitalik.eth%22%5D",
    "/ns/batch/universal/%5B%22ens%2Cvitalik.eth%22%5D",
    "/api/profile/twitter,suji_yan",
    "/api/ns/batch/%5B%22ens%2Cvitalik.eth%22%5D",
  ])("returns 401 before filling default key for %s", async (path) => {
    const headerCases: Array<HeadersInit | undefined> = [
      undefined,
      { "x-api-key": "" },
      { "x-api-key": "   " },
      { "x-api-key": "Bearer" },
      { "x-api-key": "Bearer   " },
      { origin: "https://evilweb3.bio" },
    ];
    for (const headers of headerCases) {
      const response = middleware(
        new NextRequest(`https://api.web3.bio${path}`, { headers }),
      );
      expect(response.status).toBe(401);
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("x-middleware-request-x-api-key")).toBeNull();
      expect(await response.json()).toEqual({
        error: "Unauthorized",
        message: "API key required",
      });
    }
  });

  it.each([
    ["/avatar/vitalik.eth", undefined],
    ["/api/avatar/vitalik.eth", "Bearer caller-token"],
    ["/social/vitalik.eth", "Bearer caller-token"],
    ["/api/social/identities", "Bearer caller-token"],
  ])("uses the general graph key for %s", (path, key) => {
    const response = middleware(
      new NextRequest(`https://api.web3.bio${path}`, {
        headers: key ? { "x-api-key": key } : {},
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-request-x-api-key")).toBe(
      "default-general-key",
    );
  });

  it.each([
    "/profile/vitalik.eth",
    "/profile/twitter,suji_yan",
    "/api/ns/bonfida.sol",
    "/wallet/vitalik.eth",
    "/search",
  ])("preserves the caller key for %s", (path) => {
    const response = middleware(
      new NextRequest(`https://api.web3.bio${path}`, {
        headers: { "x-api-key": "Bearer caller-token", "cf-connecting-ip": "192.0.2.1" },
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-request-x-api-key")).toBe("Bearer caller-token");
    if (path.endsWith(".sol")) {
      expect(response.headers.get("x-middleware-rewrite")).toContain("/bonfida.sns");
    }
  });

  it.each(["/refresh/vitalik.eth", "/api//refresh/vitalik.eth"])(
    "requires a caller key on %s even for trusted origins",
    (path) => {
      const response = middleware(
        new NextRequest("https://api.web3.bio" + path, {
          headers: { origin: "https://web3.bio" },
        }),
      );
      expect(response.status).toBe(401);
      expect(response.headers.get("x-middleware-request-x-api-key")).toBeNull();
    },
  );

  it("exempts trustedOrigin and fills default key for gated routes", () => {
    const response = middleware(
      new NextRequest(
        "https://api.web3.bio/profile/batch/%5B%22ens%2Cvitalik.eth%22%5D",
        {
          headers: { origin: "https://web3.bio" },
        },
      ),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-request-x-api-key")).toBe(
      "default-general-key",
    );
  });

  it("does not block OPTIONS preflight requests with 401", () => {
    const response = middleware(
      new NextRequest("https://api.web3.bio/profile/twitter,suji_yan", {
        method: "OPTIONS",
      }),
    );
    expect(response.status).toBe(200);
  });
});

describe("Profile & NS API key guard E2E", () => {
  const apiBase = process.env.BASE_URL || "http://localhost:3000";
  const fetchRaw = async (path: string, headers: HeadersInit = {}) => {
    const send = () => fetch(apiBase + path, { headers });
    let res = await send();
    for (let retry = 0; res.status === 429 && retry < 2; retry++) {
      const seconds = Number(res.headers.get("Retry-After"));
      if (!Number.isInteger(seconds) || seconds < 1 || seconds > 10) break;
      await res.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
      res = await send();
    }
    return res;
  };

  it.each([
    "/profile/vitalik.eth",
    "/ns/bonfida.sol",
    "/profile/sujiyan.lens",
    "/profile/unknownplatform,alice",
    "/search",
    "/api/search",
    "/api/refresh/vitalik.eth",
    "/profile/twitter,suji_yan",
    "/ns/dwr.twitter",
    "/profile/unstoppabledomains/brad.crypto",
    "/ns/unstoppabledomains/brad.crypto",
    "/profile/sujiyan.bnb",
    "/profile/web2/sujiyan.base.eth",
    "/profile/batch/%5B%22ens%2Cvitalik.eth%22%5D",
    "/ns/batch/%5B%22ens%2Cvitalik.eth%22%5D",
    "/ns/batch/universal/%5B%22ens%2Cvitalik.eth%22%5D",
    "/api/profile/twitter,suji_yan",
  ])("returns 401 without x-api-key for %s", async (path) => {
    const res = await fetchRaw(path);
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.json()).toEqual({
      error: "Unauthorized",
      message: "API key required",
    });
  });

  it.each<HeadersInit>([
    { "x-api-key": "   " },
    { "x-api-key": "Bearer   " },
  ])("returns 401 for blank x-api-key header %j", async (headers) => {
    const res = await fetchRaw("/profile/twitter,suji_yan", headers);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      error: "Unauthorized",
      message: "API key required",
    });
  });

  it.each(["/avatar/vitalik.eth", "/vitalik.eth"])(
    "keeps %s public without an API key",
    async (path) => {
      const res = await fetch(apiBase + path, { redirect: "manual" });
      expect(path.startsWith("/avatar/") ? [200, 307] : [200]).toContain(res.status);
    },
  );

  it.each([
    "/profile/twitter,suji_yan",
    "/profile/batch/%5B%22ens%2Cvitalik.eth%22%5D",
  ])("allows keyless trustedOrigin requests for %s", async (path) => {
    const res = await fetchRaw(path, { origin: "https://web3.bio" });
    expect(res.status).toBe(200);
  });

  it.each([
    "/profile/twitter,suji_yan",
    "/ns/dwr.twitter",
    "/profile/batch/%5B%22ens%2Cvitalik.eth%22%5D",
    "/profile/web2/sujiyan.base.eth",
  ])("allows authenticated x-api-key requests for %s", async (path) => {
    await expectPaidJsonCase({ path });
  });
});
