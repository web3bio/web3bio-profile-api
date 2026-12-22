import {
  BILLING_PLANS,
  type BillingPlan,
  CIRCLE_FAUCET_URL,
  DEFAULT_CHAIN_ID,
  DEFAULT_EXPLORER_URL,
  DEFAULT_MIN_CONFIRMATIONS,
  DEFAULT_RPC_URL,
  DEFAULT_USDC_ADDRESS,
  MAX_KEYS_PER_WALLET,
} from "./plans";

export interface BillingEnvLike {
  JWT_KEY?: string;
  BILLING_CHAIN_ID?: string | number;
  BILLING_USDC_ADDRESS?: string;
  BILLING_TREASURY_ADDRESS?: string;
  NEXT_PUBLIC_BILLING_TREASURY_ADDRESS?: string;
  BILLING_RPC_URL?: string;
  BILLING_EXPLORER_URL?: string;
  BILLING_MIN_CONFIRMATIONS?: string | number;
  NEXT_PUBLIC_REOWN_PROJECT_ID?: string;
}

export interface ServerBillingConfig {
  chainId: number;
  chainName: string;
  isTestnet: boolean;
  usdcAddress: `0x${string}`;
  treasuryAddress: `0x${string}` | null;
  rpcUrl: string;
  explorerUrl: string;
  faucetUrl: string | null;
  minConfirmations: number;
  jwtKey: string | null;
  maxKeysPerWallet: number;
  plans: readonly BillingPlan[];
}

export interface PublicBillingConfig {
  chainId: number;
  chainName: string;
  isTestnet: boolean;
  usdcAddress: `0x${string}`;
  treasuryAddress: `0x${string}` | null;
  explorerUrl: string;
  faucetUrl: string | null;
  minConfirmations: number;
  maxKeysPerWallet: number;
  billingReady: boolean;
  plans: readonly BillingPlan[];
}

const BASE_MAINNET_USDC_ADDRESS = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

function normalizeAddress(value?: string | null): `0x${string}` | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!EVM_ADDRESS_RE.test(trimmed)) return null;
  return trimmed.toLowerCase() as `0x${string}`;
}

function parsePositiveInt(
  value: string | number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    return fallback;
  }
  return parsed;
}

export function resolveBillingConfig(
  env: BillingEnvLike = {},
): ServerBillingConfig {
  const read = (key: keyof BillingEnvLike): string | number | undefined =>
    env[key] ?? process.env[key];

  const chainId = parsePositiveInt(
    read("BILLING_CHAIN_ID"),
    DEFAULT_CHAIN_ID,
    1,
    100_000_000,
  );
  const isTestnet = chainId !== 8453;
  const usdcAddress =
    normalizeAddress(String(read("BILLING_USDC_ADDRESS") || "")) ??
    normalizeAddress(isTestnet ? DEFAULT_USDC_ADDRESS : BASE_MAINNET_USDC_ADDRESS)!;
  const treasuryAddress =
    normalizeAddress(String(read("BILLING_TREASURY_ADDRESS") || "")) ??
    normalizeAddress(
      String(read("NEXT_PUBLIC_BILLING_TREASURY_ADDRESS") || ""),
    );
  const rpcUrl =
    String(read("BILLING_RPC_URL") || "").trim() ||
    (isTestnet ? DEFAULT_RPC_URL : "https://mainnet.base.org");
  const explorerUrl =
    String(read("BILLING_EXPLORER_URL") || "").trim() ||
    (isTestnet ? DEFAULT_EXPLORER_URL : "https://basescan.org");
  const minConfirmations = parsePositiveInt(
    read("BILLING_MIN_CONFIRMATIONS"),
    DEFAULT_MIN_CONFIRMATIONS,
    1,
    20,
  );
  const jwtKey = String(read("JWT_KEY") || "").trim() || null;

  return {
    chainId,
    chainName: isTestnet ? "Base Sepolia" : "Base",
    isTestnet,
    usdcAddress,
    treasuryAddress,
    rpcUrl,
    explorerUrl,
    faucetUrl: isTestnet ? CIRCLE_FAUCET_URL : null,
    minConfirmations,
    jwtKey,
    maxKeysPerWallet: MAX_KEYS_PER_WALLET,
    plans: BILLING_PLANS,
  };
}

export function toPublicBillingConfig(
  config: ServerBillingConfig,
): PublicBillingConfig {
  return {
    chainId: config.chainId,
    chainName: config.chainName,
    isTestnet: config.isTestnet,
    usdcAddress: config.usdcAddress,
    treasuryAddress: config.treasuryAddress,
    explorerUrl: config.explorerUrl,
    faucetUrl: config.faucetUrl,
    minConfirmations: config.minConfirmations,
    maxKeysPerWallet: config.maxKeysPerWallet,
    billingReady: Boolean(config.treasuryAddress && config.jwtKey),
    plans: config.plans,
  };
}
