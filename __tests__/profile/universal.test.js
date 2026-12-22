import {
  expectJsonCase,
  expectPaidJsonCase,
  findByPlatform,
} from "../helpers/api-assertions";

describe("Test For Universal Profile API", () => {
  const cases = [
    {
      name: "0x9a9... profile identity",
      path: "/profile/0x9a96f14e39fe946014ff1a11540c4d4f7b441006",
      assertJson: (json) => {
        expect(json[0].address).toBe(
          "0x9a96f14e39fe946014ff1a11540c4d4f7b441006",
        );
        expect(json[0].identity).toBe("sujiyan.lens");
        expect(json.some((x) => x.identity === "ff-2296550846.lens")).toBe(
          false,
        );
      },
    },
    {
      name: "lilgho.lens profile entries",
      path: "/profile/lilgho.lens",
      assertJson: (json) => {
        expect(json[0].identity).toBe("lilgho.lens");
        expect(json[0].createdAt).toBe("2023-02-10T19:45:20.000Z");
        expect(json[1].platform).toBe("lens");
        expect(json.length).toBe(11);
      },
    },
    {
      name: "0x724... includes stani.lens",
      path: "/profile/0x7241dddec3a6af367882eaf9651b87e1c7549dff",
      assertJson: (json) => {
        expect(json.some((x) => x.identity === "stani.lens")).toBe(true);
      },
    },
    {
      name: "noun124.eth",
      path: "/profile/noun124.eth",
      assertJson: (json) => {
        expect(json[0].identity).toBe("noun124.eth");
      },
    },
    {
      name: "0x3dd... single result",
      path: "/profile/0x3ddfa8ec3052539b6c9549f12cea2c295cff5296",
      assertJson: (json) => {
        expect(json[0].address).toBe(
          "0x3ddfa8ec3052539b6c9549f12cea2c295cff5296",
        );
        expect(json.length).toBe(1);
      },
    },
    {
      name: "sujiyan.lens cross-platform coherence",
      path: "/profile/sujiyan.lens",
      assertJson: (json) => {
        expect(findByPlatform(json, "lens")?.address).toBe(
          "0x9a96f14e39fe946014ff1a11540c4d4f7b441006",
        );
        expect(findByPlatform(json, "basenames")?.address).toBeTruthy();
        expect(
          findByPlatform(json, "farcaster")?.social?.follower,
        ).toBeTruthy();
        expect(json.some((x) => x.identity === "ff-2296550846.lens")).toBe(
          false,
        );
      },
    },
    {
      name: "mcdonalds.eth",
      path: "/profile/mcdonalds.eth",
      assertJson: (json) => {
        expect(json[0].address).toBe(
          "0x782cf6b6e735496f7e608489b0c57ee27f407e7d",
        );
      },
    },
    {
      name: "stani.lens social following",
      path: "/profile/stani.lens",
      assertJson: (json) => {
        expect(json[0].identity).toBe("stani.lens");
        expect(findByPlatform(json, "lens")?.social?.following).toBeTruthy();
      },
    },
    {
      name: "brantly.eth links normalization",
      path: "/profile/brantly.eth",
      assertJson: (json) => {
        const linksObj = findByPlatform(json, "ens").links;
        const hasAtPrefix = Object.values(linksObj).some((link) =>
          link?.handle?.includes("@"),
        );
        expect(hasAtPrefix).toBe(false);
        expect(Object.keys(linksObj).length).toBe(4);
      },
    },
    {
      name: "0x934... starts with lens",
      path: "/profile/0x934b510d4c9103e6a87aef13b816fb080286d649",
      assertJson: (json) => {
        expect(json[0].platform).toBe("lens");
        expect(json.find((x) => x.platform === "lens")).toBeTruthy();
      },
    },
    {
      name: "0xE0b... has multiple lens records",
      path: "/profile/0xE0b3Ef5A61324acceE3798B6D9Da5B47b0312b7c",
      assertJson: (json) => {
        expect(
          json.filter((x) => x.platform === "lens").length,
        ).toBeGreaterThan(1);
      },
    },
    {
      name: "0x638... contains ens",
      path: "/profile/0x638b1350920333d23a7a7472c00aa5c38c278b90",
      assertJson: (json) => {
        expect(findByPlatform(json, "ens")).toBeTruthy();
      },
    },
    {
      name: "gamedb.eth ens identity",
      path: "/profile/gamedb.eth",
      assertJson: (json) => {
        expect(findByPlatform(json, "ens").identity).toBe("gamedb.eth");
      },
    },
    {
      name: "livid.farcaster profile mapping",
      path: "/profile/livid.farcaster",
      assertJson: (json) => {
        expect(findByPlatform(json, "farcaster").identity).toBe("livid");
        expect(findByPlatform(json, "farcaster").links.twitter.handle).toBe(
          "livid",
        );
      },
    },
    {
      name: "griff.eth.farcaster",
      path: "/profile/griff.eth.farcaster",
      assertJson: (json) => {
        expect(json[0].platform).toBe("farcaster");
      },
    },
    {
      name: "123- farcaster identity",
      path: "/profile/123-",
      assertJson: (json) => {
        expect(findByPlatform(json, "farcaster").identity).toBe("123-");
      },
    },
    {
      name: "sujiyan.bnb invalid identity",
      path: "/profile/sujiyan.bnb",
      paid: true,
      expectedStatus: 404,
      assertJson: (json) => {
        expect(json.error).toBe("Not Found");
      },
    },
    {
      name: "shoni.eth",
      path: "/profile/shoni.eth",
      assertJson: (json) => {
        expect(json[0].identity).toBe("shoni.eth");
      },
    },
    {
      name: "twitter,suji_yan resolves basenames",
      path: "/profile/twitter,suji_yan",
      paid: true,
      assertJson: (json) => {
        expect(json[0].platform).toBe("basenames");
        expect(json[0].identity).toBe("sujiyan.base.eth");
      },
    },
    {
      name: "nextid hash resolves without nextid profile",
      path: "/profile/nextid,0x027e55e1b78e873c6f7d585064b41cd2735000bacc0092fe947c11ab7742ed351f",
      paid: true,
      assertJson: (json) => {
        expect(json[0].platform).toBe("ens");
        expect(json.some((x) => x.platform === "nextid")).toBe(false);
      },
    },
    {
      name: "solana address direct resolve",
      path: "/profile/8iK1d14zA54SR6bWuzAwbRTcUpMLQCHyN5zv7rWo5ZFL",
      assertJson: (json) => {
        expect(json[0].address).toBe(
          "8iK1d14zA54SR6bWuzAwbRTcUpMLQCHyN5zv7rWo5ZFL",
        );
      },
    },
    {
      name: "farcaster,address resolves suji",
      path: "/profile/farcaster,0xc648dbbe0a20f850ff5ef2aa73ffb5a149befca2",
      assertJson: (json) => {
        expect(json[0].platform).toBe("farcaster");
        expect(json[0].identity).toBe("suji");
      },
    },
    {
      name: "jango.eth farcaster handle",
      path: "/profile/jango.eth",
      assertJson: (json) => {
        const farcasterItem = findByPlatform(json, "farcaster");
        expect(farcasterItem.links.farcaster.handle).toBe("jango.eth");
      },
    },
    {
      name: "limo.eth non-primary resolves same-address primary ens",
      path: "/profile/limo.eth",
      assertJson: (json) => {
        expect(json[0].identity).toBe("limo.eth");
        expect(json[0].address).toBe(
          "0xb352bb4e2a4f27683435f153a259f1b207218b1b",
        );
        expect(
          json.some(
            (x) => x.platform === "ens" && x.identity === "ethdotlimo.eth",
          ),
        ).toBe(true);
      },
    },
    {
      name: "pedrovilela.eth cross-chain ens and sns",
      path: "/profile/pedrovilela.eth",
      assertJson: (json) => {
        expect(json[0].identity).toBe("pedrovilela.eth");
        expect(findByPlatform(json, "ens")?.createdAt).toBe(
          "2021-05-01T10:50:30.000Z",
        );
        expect(findByPlatform(json, "basenames")?.identity).toBe(
          "pedrovilela.base.eth",
        );
        expect(findByPlatform(json, "sns")?.identity).toBe("pedrovilela.sns");
      },
    },
    {
      name: "khori.eth includes primary DNS ENS khori.io",
      path: "/profile/khori.eth",
      assertJson: (json) => {
        expect(json[0].identity).toBe("khori.eth");
        expect(
          json.some((x) => x.platform === "ens" && x.identity === "khori.io"),
        ).toBe(true);
      },
    },
    {
      name: "web3bio.lens hides generated ff and ff1 lens handles",
      path: "/profile/web3bio.lens",
      assertJson: (json) => {
        expect(json[0].identity).toBe("web3bio.lens");
        expect(json.some((x) => x.identity === "ff-1315716245.lens")).toBe(
          false,
        );
        expect(json.some((x) => x.identity === "ff1-1315716245.lens")).toBe(
          false,
        );
      },
    },
  ];

  it.each(cases)("$name", async ({ path, expectedStatus, paid, assertJson }) => {
    const run = paid ? expectPaidJsonCase : expectJsonCase;
    await run({ path, expectedStatus, assertJson });
  });
});
