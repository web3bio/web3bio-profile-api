import { NextRequest } from "next/server";
import {
  CredentialCategory,
  CredentialSource,
  Platform,
} from "web3bio-profile-kit/types";
import { GET as getCredential } from "@/app/api/credential/[handle]/route";
import {
  evaluateCategory,
  processCredentials,
} from "@/app/api/credential/[handle]/utils";
import { CREDENTIAL_INFO } from "@/utils/credential";
import type { CredentialRecord } from "@/utils/types";

const createRecord = (
  overrides: Partial<CredentialRecord> = {},
): CredentialRecord => ({
  id: "ethereum,0x7cbba07e31dc7b12bb69a1209c5b11a8ac50acf5",
  platform: Platform.ethereum,
  category: CredentialCategory.isRisky,
  dataSource: "hacked",
  type: "boolean",
  value: "true",
  link: null,
  updatedAt: 1795787779,
  expiredAt: null,
  ...overrides,
});

describe("Credential isRisky processing", () => {
  it.each([
    [CredentialSource.hacked, "Compromised"],
    [CredentialSource.hacker, "Flagged for Hacking"],
    [CredentialSource.dmca, "Copyright Violation"],
  ] as const)(
    "supports legacy boolean isRisky format for %s",
    (source, expectedLabel) => {
      const record = createRecord({
        dataSource: source,
        type: "boolean",
        value: "true",
      });

      expect(evaluateCategory(CredentialCategory.isRisky, record)).toBe(true);
      const result = processCredentials([record]);
      expect(result.isRisky).toEqual([
        {
          id: record.id,
          platform: Platform.ethereum,
          category: CredentialCategory.isRisky,
          credentialSource: source,
          type: "boolean",
          value: "true",
          label: expectedLabel,
          description: CREDENTIAL_INFO[source].description,
          link: null,
          updatedAt: record.updatedAt,
          expiredAt: null,
        },
      ]);
    },
  );

  it.each([
    ["hacked", CredentialSource.hacked, "Compromised"],
    ["hacker", CredentialSource.hacker, "Flagged for Hacking"],
    ["dmca", CredentialSource.dmca, "Copyright Violation"],
    ["Hacked", CredentialSource.hacked, "Compromised"],
  ] as const)(
    "supports category isRisky format for value %s",
    (value, metadataKey, expectedLabel) => {
      const record = createRecord({
        dataSource: "slowmist",
        type: "category",
        value,
      });

      expect(evaluateCategory(CredentialCategory.isRisky, record)).toBe(true);
      const result = processCredentials([record]);
      expect(result.isRisky).toEqual([
        {
          id: record.id,
          platform: Platform.ethereum,
          category: CredentialCategory.isRisky,
          credentialSource: "slowmist",
          type: "category",
          value,
          label: expectedLabel,
          description: CREDENTIAL_INFO[metadataKey].description,
          link: null,
          updatedAt: record.updatedAt,
          expiredAt: null,
        },
      ]);
    },
  );

  it("retains both legacy and category isRisky formats together", () => {
    const legacy = createRecord({
      dataSource: CredentialSource.hacker,
      type: "boolean",
      value: "true",
    });
    const slowmist = createRecord({
      dataSource: "slowmist",
      type: "category",
      value: "hacked",
    });

    const result = processCredentials([legacy, slowmist]);
    expect(result.isRisky).toHaveLength(2);
    expect(result.isRisky).toEqual([
      expect.objectContaining({
        credentialSource: CredentialSource.hacker,
        type: "boolean",
        value: "true",
        label: CREDENTIAL_INFO[CredentialSource.hacker].label,
      }),
      expect.objectContaining({
        credentialSource: "slowmist",
        type: "category",
        value: "hacked",
        label: CREDENTIAL_INFO[CredentialSource.hacked].label,
      }),
    ]);
  });

  it.each([
    ["legacy value false", { dataSource: "hacked", type: "boolean", value: "false" }],
    ["non-risky dataSource with true", { dataSource: "coinbase", type: "boolean", value: "true" }],
    ["unknown dataSource with true", { dataSource: "slowmist", type: "boolean", value: "true" }],
    ["category with safe value", { dataSource: "slowmist", type: "category", value: "safe" }],
    ["category with empty value", { dataSource: "slowmist", type: "category", value: "" }],
    ["category with blank dataSource", { dataSource: "   ", type: "category", value: "hacked" }],
  ] as const)("rejects invalid or non-risky record (%s)", (_, overrides) => {
    const record = createRecord(overrides);
    expect(evaluateCategory(CredentialCategory.isRisky, record)).toBe(false);
    expect(processCredentials([record]).isRisky).toEqual([]);
  });
});

describe("Credential API route handler", () => {
  const targetAddress = "0x7cbba07e31dc7b12bb69a1209c5b11a8ac50acf5";
  const targetVertex = {
    id: `ethereum,${targetAddress}`,
    platform: Platform.ethereum,
    credentials: [
      {
        category: CredentialCategory.isHuman,
        type: "boolean",
        value: "true",
        dataSource: CredentialSource.coinbase,
        link: "https://help.coinbase.com/en/coinbase/getting-started/verify-my-account/onchain-verification",
        updatedAt: 1777380129,
        expiredAt: null,
      },
      {
        category: CredentialCategory.isRisky,
        type: "category",
        value: "hacked",
        dataSource: "slowmist",
        link: null,
        updatedAt: 1795787779,
        expiredAt: null,
      },
    ],
  };
  const unrelatedVertex = {
    id: "ethereum,0x934b510d4c9103e6a87aef13b816fb080286d649",
    platform: Platform.ethereum,
    credentials: [
      {
        category: CredentialCategory.isRisky,
        type: "boolean",
        value: "true",
        dataSource: CredentialSource.hacked,
        link: null,
        updatedAt: 1744387605,
        expiredAt: null,
      },
    ],
  };

  afterEach(() => jest.restoreAllMocks());

  it.each([
    [
      targetAddress,
      [targetVertex, unrelatedVertex],
    ],
    [
      "lens,newtest.lens",
      [
        {
          id: "lens,newtest.lens",
          platform: Platform.lens,
          credentials: null,
        },
        targetVertex,
        unrelatedVertex,
      ],
    ],
  ] as const)(
    "returns slowmist hacked risk and coinbase human credential for %s while excluding unrelated vertices",
    async (handle, vertices) => {
      jest.spyOn(globalThis, "fetch").mockResolvedValue(
        Response.json({
          data: {
            identity: {
              profile: {
                address: targetAddress,
              },
              identityGraph: {
                vertices,
              },
            },
          },
        }),
      );

      const response = await getCredential(
        new NextRequest(`https://api.web3.bio/credential/${handle}`),
        { params: Promise.resolve({ handle }) },
      );

      expect(response.status).toBe(200);
      const json = await response.json();

      expect(json.isHuman).toEqual([
        expect.objectContaining({
          id: `ethereum,${targetAddress}`,
          platform: Platform.coinbase,
          credentialSource: CredentialSource.coinbase,
          value: "true",
        }),
      ]);

      expect(json.isRisky).toEqual([
        {
          id: `ethereum,${targetAddress}`,
          platform: Platform.ethereum,
          category: CredentialCategory.isRisky,
          credentialSource: "slowmist",
          type: "category",
          value: "hacked",
          label: "Compromised",
          description: CREDENTIAL_INFO[CredentialSource.hacked].description,
          link: null,
          updatedAt: 1795787779,
          expiredAt: null,
        },
      ]);

      expect(json.isSpam).toEqual([]);
    },
  );
});
