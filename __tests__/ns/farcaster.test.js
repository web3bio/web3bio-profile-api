import { expectJsonCase } from "../helpers/api-assertions";

describe("Test For Farcaster NS API", () => {
  const cases = [
    {
      name: "suji",
      path: "/ns/farcaster/suji",
      assertJson: (json) => {
        expect(json.identity).toBe("suji");
      },
    },
    {
      name: "0xde0c0ac846a80e52a7825ed4b304ef3283a36b1a",
      path: "/ns/farcaster/0xde0c0ac846a80e52a7825ed4b304ef3283a36b1a",
      assertJson: (json) => {
        expect(json.identity).toBe("suji");
        expect(json.address).toBeTruthy();
      },
    },
    {
      name: "dwr",
      path: "/ns/farcaster/dwr",
      assertJson: (json) => {
        expect(json.displayName).toBe("Dan Romero");
        expect(json.address).toBeTruthy();
      },
    },
    {
      name: "dwr.eth",
      path: "/ns/farcaster/dwr.eth",
      assertJson: (json) => {
        expect(json.address).toBeTruthy();
      },
    },
  ];

  it.each(cases)("$name", async ({ path, assertJson }) => {
    await expectJsonCase({ path, assertJson });
  });
});
