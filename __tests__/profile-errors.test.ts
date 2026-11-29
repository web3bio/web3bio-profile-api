import { NextRequest } from "next/server";
import { GET as universalNs } from "@/app/api/ns/[handle]/route";
import { GET as universalProfile } from "@/app/api/profile/[handle]/route";
import { GET as ensProfile } from "@/app/api/profile/ens/[handle]/route";
import { GET as search } from "@/app/api/search/route";
import { GET as availability } from "@/app/api/search/availability/[handle]/route";
import { GET as socialGraph } from "@/app/api/social/[handle]/route";

describe.each([
  ["/profile/pugson.eth", universalProfile],
  ["/profile/ens/pugson.eth", ensProfile],
] as const)("Profile upstream errors: %s", (path, getProfile) => {
  let fetchMock: jest.SpyInstance;

  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, "fetch");
  });

  afterEach(() => jest.restoreAllMocks());

  it.each([
    ["network error", () => Promise.reject(new TypeError("fetch failed")), 502],
    ["timeout", () => Promise.reject(new DOMException("Timed out", "TimeoutError")), 504],
    ["invalid JSON", async () => new Response("<html>upstream error</html>"), 502],
    ["null body", async () => Response.json(null), 502],
    ["invalid envelope", async () => Response.json({}), 502],
    ["empty data", async () => Response.json({ data: {} }), 502],
    ["null data", async () => Response.json({ data: null }), 502],
    ["null errors", async () => Response.json({ errors: null }), 502],
    ["empty message", async () => Response.json({ msg: "" }), 502],
    ["missing identity field", async () => Response.json({ data: { other: null } }), 502],
    ["invalid identity type", async () => Response.json({ data: { identity: false } }), 502],
    ["invalid identity array", async () => Response.json({ data: { identity: [] } }), 502],
    ["upstream unavailable", async () => new Response("Unavailable", { status: 503 }), 503],
  ] as const)("returns uncached JSON for %s", async (_, fetchResult, status) => {
    fetchMock.mockImplementation(fetchResult);
    const response = await getProfile(
      new NextRequest(`https://api.web3.bio${path}`),
      { params: Promise.resolve({ handle: "pugson.eth" }) },
    );
    expect(response.status).toBe(status);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      identity: "pugson.eth",
      platform: "ens",
      error: expect.any(String),
    });
  });

  it("preserves a real not-found response", async () => {
    fetchMock.mockResolvedValue(Response.json({ data: { identity: null } }));
    const response = await getProfile(
      new NextRequest(`https://api.web3.bio${path}`),
      { params: Promise.resolve({ handle: "pugson.eth" }) },
    );
    expect(response.status).toBe(404);
  });

  it("does not swallow a timeout while reading the JSON body", async () => {
    const controller = new AbortController();
    jest.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    const response = Response.json({});
    jest.spyOn(response, "json").mockImplementation(async () => {
      controller.abort(new DOMException("Timed out", "TimeoutError"));
      throw controller.signal.reason;
    });
    fetchMock.mockResolvedValue(response);
    const result = await getProfile(
      new NextRequest(`https://api.web3.bio${path}`),
      { params: Promise.resolve({ handle: "pugson.eth" }) },
    );
    expect(result.status).toBe(504);
    expect(await result.json()).toMatchObject({ error: "Identity Graph request timed out" });
  });
});

describe("Shared Identity Graph response errors", () => {
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ["/profile", universalProfile], ["/ns", universalNs],
  ] as const)("%s returns the wallet when its only associated Lens profile is hidden", async (path, get) => {
    const address = "0xe86ede9e1887ffa9e91a43f0c33b55e423e43939";
    const wallet = { platform: "ethereum", identity: address, address };
    const lens = { platform: "lens", identity: "ff-1350655610.lens", address };
    const linkedLens = { ...lens, isPrimary: true, resolvedAddress: [{ address }], profile: lens };
    const identity = {
      ...wallet, isPrimary: false, profile: wallet,
      identityGraph: { vertices: [linkedLens], edges: [] },
    };
    jest.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ data: { identity } }));

    const response = await get(new NextRequest(`https://api.web3.bio${path}/${address}`), {
      params: Promise.resolve({ handle: address }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject([wallet]);
  });

  it.each([
    ["/search?platform=ens&identity=pugson.eth", search],
    ["/search/availability/pugson", availability],
    ["/social/lens,pugson", socialGraph],
  ] as const)("preserves 502 for %s", async (path, getResponse) => {
    jest.spyOn(globalThis, "fetch").mockResolvedValue(new Response("<html>upstream error</html>"));
    const response = await getResponse(
      new NextRequest(`https://api.web3.bio${path}`),
      { params: Promise.resolve({ handle: path.split("/").pop()! }) },
    );
    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({ error: "Invalid Identity Graph response" });
  });
});
