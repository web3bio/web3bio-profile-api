export const DEFAULT_CHAIN_ID = 84532; // Base Sepolia
export const DEFAULT_USDC_ADDRESS =
  "0x036CbD53842c5426634e7929541eC2318f3dCF7e";
export const DEFAULT_RPC_URL = "https://sepolia.base.org";
export const DEFAULT_EXPLORER_URL = "https://sepolia.basescan.org";
export const DEFAULT_MIN_CONFIRMATIONS = 2;
export const CIRCLE_FAUCET_URL = "https://faucet.circle.com/";
export const CONTACT_SALES_URL = "https://t.me/web3dotbio";

export const USDC_DECIMALS = 6;
export const MAX_KEYS_PER_WALLET = 5;
export const SELF_SERVE_KEY_ROLE = 6;
export const PAID_RATE_LIMIT_LABEL = "20 req / 10s";

export interface BillingPlan {
  id: "plus" | "pro" | "enterprise";
  name: string;
  available: boolean;
  displayPriceUsd: string;
  displayUnit: string;
  subline: string;
  testnetPriceUsdc: string | null;
  priceRaw: string | null;
  credits: number | null;
  rateLimit: string;
  rateLimitPer10s: number | null;
  role: number;
  scopeLabel: string;
  contactUrl?: string;
  features: string[];
}

export const BILLING_PLANS: readonly BillingPlan[] = [
  {
    id: "plus",
    name: "Plus",
    available: true,
    displayPriceUsd: "$20",
    displayUnit: "/ 200k credits",
    subline: "Testnet: 0.1 USDC · Base Sepolia",
    testnetPriceUsdc: "0.1",
    priceRaw: "100000", // 0.1 USDC (6 decimals)
    credits: 200_000,
    rateLimit: PAID_RATE_LIMIT_LABEL,
    rateLimitPer10s: 20,
    role: SELF_SERVE_KEY_ROLE,
    scopeLabel: "Role 6 · Standard API",
    features: [
      "200,000 prepaid credits",
      "20 req / 10s rate limit",
      "1 credit standard · 3 Twitter · 5 batch",
      "No expiry · Instant top-up",
    ],
  },
  {
    id: "pro",
    name: "Pro",
    available: false,
    displayPriceUsd: "$99",
    displayUnit: "/ 1.2M credits",
    subline: "Coming soon",
    testnetPriceUsdc: null,
    priceRaw: null,
    credits: 1_200_000,
    rateLimit: "80 req / 10s",
    rateLimitPer10s: 80,
    role: SELF_SERVE_KEY_ROLE,
    scopeLabel: "Role 6 · Standard API",
    features: [
      "1,200,000 prepaid credits",
      "80 req / 10s rate limit",
      "1 credit standard · 3 Twitter · 5 batch",
      "Priority edge routing",
    ],
  },
  {
    id: "enterprise",
    name: "Enterprise",
    available: false,
    displayPriceUsd: "Custom",
    displayUnit: "",
    subline: "Full API access",
    testnetPriceUsdc: null,
    priceRaw: null,
    credits: null,
    rateLimit: "Custom SLA",
    rateLimitPer10s: null,
    role: 8,
    scopeLabel: "Full Access",
    contactUrl: CONTACT_SALES_URL,
    features: [
      "Custom credit volume",
      "Dedicated rate limits",
      "Unlocks /wallet (3 credits) & /profile/web2",
      "Direct Telegram support",
    ],
  },
] as const;

export function getBillingPlan(planId: string): BillingPlan | null {
  return BILLING_PLANS.find((item) => item.id === planId) ?? null;
}

export function getOpenBillingPlan(planId: string): BillingPlan | null {
  const plan = getBillingPlan(planId);
  if (!plan || !plan.available || !plan.priceRaw || !plan.credits) {
    return null;
  }
  return plan;
}

export function formatUsdcRaw(amountRaw: string): string {
  try {
    const value = BigInt(amountRaw);
    const divisor = BigInt(10 ** USDC_DECIMALS);
    const whole = value / divisor;
    const fraction = (value % divisor)
      .toString()
      .padStart(USDC_DECIMALS, "0")
      .replace(/0+$/, "");
    return fraction ? `${whole}.${fraction}` : whole.toString();
  } catch {
    return "0";
  }
}

const CREDITS_FORMATTER = new Intl.NumberFormat("en-US");

export function formatCredits(credits: number): string {
  return CREDITS_FORMATTER.format(credits);
}
