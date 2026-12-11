import { expectJsonCase } from "../helpers/api-assertions";

describe("Test For ENS NS API", () => {
  const cases = [
    {
      name: "brantly.eth",
      path: "/ns/ens/brantly.eth",
      assertJson: (json) => {
        expect(json.address).toBeTruthy();
        expect(json).toHaveProperty("status");
        expect(json).toHaveProperty("header");
      },
    },
    {
      name: "mcdonalds.eth",
      path: "/ns/ens/mcdonalds.eth",
      assertJson: () => {},
    },
    {
      name: "sujiyan.eth",
      path: "/ns/ens/sujiyan.eth",
      assertJson: (json) => {
        expect(json.platform).toBe("ens");
      },
    },
    {
      name: "vitalik.eth",
      path: "/ns/ens/vitalik.eth",
      assertJson: (json) => {
        expect(json.platform).toBe("ens");
      },
    },
    {
      name: "0xhelena.eth",
      path: "/ns/ens/0xhelena.eth",
      assertJson: (json) => {
        expect(json.avatar).toBeTruthy();
      },
    },
    {
      name: "0xc0074d4f69f4281d7a8eb4d266348ba9f7599e0a",
      path: "/ns/ens/0xc0074d4f69f4281d7a8eb4d266348ba9f7599e0a",
      assertJson: (json) => {
        expect(json.platform).toBe("ethereum");
      },
    },
  ];

  it.each(cases)("$name", async ({ path, assertJson }) => {
    await expectJsonCase({ path, assertJson });
  });
});

describe("Test For ENS Search API", () => {
  const cases = [
    {
      name: "0.coa.eth primary subdomain search",
      path: "/search?platform=ens&identity=0.coa.eth",
      assertJson: (json) => {
        const identity = json.data?.identity;
        expect(identity?.identity).toBe("0.coa.eth");
        expect(identity?.isPrimary).toBe(true);
        expect(identity?.profile?.address).toBe(
          "0x000066b5a8e1e35b7e2f64e24715829647f80000",
        );
        expect(identity?.identityGraph?.vertices?.[0]?.identity).toBe(
          "0.coa.eth",
        );
      },
    },
    {
      name: "limo.eth non-primary search",
      path: "/search?platform=ens&identity=limo.eth",
      assertJson: (json) => {
        const identity = json.data?.identity;
        expect(identity?.identity).toBe("limo.eth");
        expect(identity?.isPrimary).toBe(false);
        expect(identity?.profile?.address).toBe(
          "0xb352bb4e2a4f27683435f153a259f1b207218b1b",
        );
      },
    },
    {
      name: "justghadi.yodl.eth offchain subname search",
      path: "/search?platform=ens&identity=justghadi.yodl.eth",
      assertJson: (json) => {
        const identity = json.data?.identity;
        expect(identity?.identity).toBe("justghadi.yodl.eth");
        expect(identity?.profile?.address).toBe(
          "0xcb84b2a0fba2449a6837a8bc3c2173222df41785",
        );
        expect(identity?.identityGraph?.vertices?.length).toBeGreaterThan(1);
      },
    },
    {
      name: "khori.io DNS-imported primary search",
      path: "/search?platform=ens&identity=khori.io",
      assertJson: (json) => {
        const identity = json.data?.identity;
        expect(identity?.identity).toBe("khori.io");
        expect(identity?.isPrimary).toBe(true);
        expect(identity?.profile?.address).toBe(
          "0x9eddfe3a95aa77e4f6509927de67bb1eaae3b382",
        );
      },
    },
  ];

  it.each(cases)("$name", async ({ path, assertJson }) => {
    await expectJsonCase({ path, assertJson });
  });
});
