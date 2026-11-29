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
      name: "0xc648dbbe0a20f850ff5ef2aa73ffb5a149befca2",
      path: "/ns/farcaster/0xc648dbbe0a20f850ff5ef2aa73ffb5a149befca2",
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
