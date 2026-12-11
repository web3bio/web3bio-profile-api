import { expectJsonCase } from "./helpers/api-assertions";

describe("Test For Domain API", () => {
  const cases = [
    {
      name: "ens,sujiyan.eth",
      path: "/domain/ens,sujiyan.eth",
      assertJson: (json) => {
        expect(json.identity).toBe("sujiyan.eth");
        expect(json.firstTxAt).toBe("2025-02-23T01:10:23.000Z");
      },
    },
    {
      name: "bonfida.sns",
      path: "/domain/bonfida.sns",
      assertJson: (json) => {
        expect(json.resolvedAddress).toBe(
          "Fw1ETanDZafof7xEULsnq9UY6o71Tpds89tNwPkWLb1v",
        );
      },
    },
    {
      name: "dwr.farcaster not found",
      path: "/domain/dwr.farcaster",
      expectedStatus: 404,
      assertJson: () => {},
    },
    {
      name: "linea,184.linea.eth",
      path: "/domain/linea,184.linea.eth",
      assertJson: (json) => {
        expect(json.addresses.dogecoin).toBe("D8ehuDjCuZkWLGQoaqbghFd9fJ4a72PKTh");
      },
    },
    {
      name: "0xc28de09ad1a20737b92834943558ddfcc88d020d",
      path: "/domain/0xc28de09ad1a20737b92834943558ddfcc88d020d",
      assertJson: (json) => {
        expect(json.domains.some((x) => x.identity === "danny.box")).toBeTruthy();
      },
    },
    {
      name: "ens,aussie.eth",
      path: "/domain/ens,aussie.eth",
      assertJson: (json) => {
        expect(json.identity).toBe("aussie.eth");
        expect(json.resolvedAddress).toBe(
          "0xc28de09ad1a20737b92834943558ddfcc88d020d",
        );
        expect(json.createdAt).toBe("2019-10-19T18:31:58.000Z");
      },
    },
  ];

  it.each(cases)("$name", async ({ path, expectedStatus, assertJson }) => {
    await expectJsonCase({ path, expectedStatus, assertJson });
  });
});
