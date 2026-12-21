import { ErrorMessages, Platform } from "web3bio-profile-kit/types";
import { shouldFilterAssociatedLensProfile } from "@/utils/profile-filter";
import { errorHandle, respondJson } from "@/utils/utils";
import { resolveVerifiedLink } from "@/utils/base";

it("attributes a social link to the distinct sources of its matching graph edges", () => {
  const edge = { source: "farcaster,suji", target: "twitter,suji_yan", dataSource: "farcaster", edgeType: "proof" };
  expect(resolveVerifiedLink(edge.target, [
    edge, { ...edge, dataSource: "keybase" }, edge,
    { ...edge, target: "twitter,another", dataSource: "ens" },
  ])).toEqual(["farcaster", "keybase"]);
});

describe("x-request-platform header", () => {
  it("sets a known platform and ignores unsafe values", () => {
    const ok = errorHandle({
      identity: "vitalik.eth",
      path: "/profile/ens/vitalik.eth",
      platform: Platform.ens,
      code: 404,
      message: ErrorMessages.INVALID_IDENTITY,
    });
    expect(ok.headers.get("x-request-platform")).toBe("ens");

    const unsafe = errorHandle({
      identity: "vitalik.eth",
      path: "/profile/ens/vitalik.eth",
      platform: "ens\r\nX-Injected: 1" as Platform,
      code: 404,
      message: ErrorMessages.INVALID_IDENTITY,
    });
    expect(unsafe.status).toBe(404);
    expect(unsafe.headers.get("x-request-platform")).toBeNull();

    const unknown = respondJson({ identity: "dwr" }, "not-a-platform" as Platform);
    expect(unknown.status).toBe(200);
    expect(unknown.headers.get("x-request-platform")).toBeNull();
  });
});

describe("shouldFilterAssociatedLensProfile", () => {
  it.each([
    ["ff-1350655610.lens", { platform: Platform.lens, identity: "web3bio.lens" }],
    ["ff1-1315716245.lens", { platform: Platform.lens, identity: "web3bio.lens" }],
    ["FF1-1315716245.LENS", { platform: Platform.ethereum, identity: "0x5c51b52694719931919aebb2dccf7ca3447d0608" }],
  ])("filters associated generated Lens handle %s", (identity, directTarget) => {
    expect(
      shouldFilterAssociatedLensProfile(
        { platform: Platform.lens, identity },
        directTarget,
      ),
    ).toBe(true);
  });

  it("keeps a generated ff1- handle when queried directly on Lens", () => {
    expect(
      shouldFilterAssociatedLensProfile(
        { platform: Platform.lens, identity: "FF1-1315716245.LENS" },
        { platform: Platform.lens, identity: "ff1-1315716245.lens" },
      ),
    ).toBe(false);
  });

  it.each([
    [Platform.lens, "web3bio.lens"],
    [Platform.lens, "ff2-1315716245.lens"],
    [Platform.lens, "ff11-1315716245.lens"],
    [Platform.lens, "ff1-12345.lens"],
    [Platform.ens, "ff1-1315716245.lens"],
  ])("does not filter %s handle %s", (platform, identity) => {
    expect(
      shouldFilterAssociatedLensProfile(
        { platform, identity },
        { platform: Platform.lens, identity: "web3bio.lens" },
      ),
    ).toBe(false);
  });
});
