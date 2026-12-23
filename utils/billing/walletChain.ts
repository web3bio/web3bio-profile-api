import { type AddEthereumChainParameter, type EIP1193Provider, isAddress, numberToHex } from "viem";
import { base, baseSepolia } from "viem/chains";
import type { Connector } from "wagmi";

type WalletError = {
  code?: number | string;
  shortMessage?: string;
  message?: string;
  cause?: unknown;
  data?: { originalError?: unknown };
};

function matchesError(
  error: unknown,
  matches: (err: WalletError) => boolean,
  depth = 0,
): boolean {
  if (!error || depth > 4) return false;
  const err = typeof error === "string" ? { message: error } : (error as WalletError);
  return (
    matches(err) ||
    matchesError(err.cause, matches, depth + 1) ||
    matchesError(err.data?.originalError, matches, depth + 1)
  );
}

export function isUserRejectedError(error: unknown): boolean {
  return matchesError(error, ({ code, message }) =>
    code === 4001 || code === "ACTION_REJECTED" ||
    /user rejected|user denied|user cancelled|user canceled|user disapproved|request rejected/i.test(message || ""),
  );
}

export function isPendingWalletRequestError(error: unknown): boolean {
  return matchesError(error, ({ code, message }) =>
    code === -32002 || /already pending/i.test(message || ""),
  );
}

export function isUnauthorizedWalletError(error: unknown): boolean {
  return matchesError(error, ({ code, message }) =>
    code === 4100 || /not been authorized|unauthorized/i.test(message || ""),
  );
}

export function formatWalletError(error: unknown, fallback: string): string {
  if (isUserRejectedError(error)) return "Request was rejected in your wallet.";
  if (isPendingWalletRequestError(error)) {
    return "A request is already pending in your wallet app. Open your wallet to approve or cancel it.";
  }
  if (isUnauthorizedWalletError(error)) {
    return "Wallet account is not authorized for this site. Please unlock your wallet or click Connect Wallet to reconnect.";
  }
  const err = error as WalletError | undefined;
  return err?.shortMessage || err?.message || fallback;
}

export function detectInjectedWalletName(ethereum: Record<string, unknown> | undefined): string {
  if (ethereum?.isRabby) return "Rabby Wallet";
  if (ethereum?.isOkxWallet || ethereum?.isOKExWallet) return "OKX Wallet";
  if (ethereum?.isTrust || ethereum?.isTrustWallet) return "Trust Wallet";
  if (ethereum?.isTokenPocket) return "TokenPocket";
  if (ethereum?.isImToken) return "imToken";
  if (ethereum?.isCoinbaseWallet) return "Coinbase Wallet";
  if (ethereum?.isBitKeep || ethereum?.isBitget) return "Bitget Wallet";
  if (ethereum?.isPhantom) return "Phantom";
  if (ethereum?.isMetaMask) return "MetaMask";
  return "Browser Wallet";
}

type WalletProvider = Pick<EIP1193Provider, "request"> & {
  setDefaultChain?: (chain: string) => void | Promise<void>;
};

export async function ensureWalletAuthorized({
  connector,
  expectedAddress,
  forceRequest = false,
}: {
  connector?: Pick<Connector, "getProvider">;
  expectedAddress?: `0x${string}`;
  forceRequest?: boolean;
}): Promise<`0x${string}`> {
  const provider = await connector?.getProvider?.() as WalletProvider | undefined;
  if (!provider?.request) {
    if (expectedAddress) return expectedAddress;
    throw new Error("Connect your wallet and try again.");
  }

  const expected = expectedAddress?.toLowerCase();
  function pickAccount(accounts: unknown) {
    if (!Array.isArray(accounts)) return null;
    const valid = accounts.filter((account): account is `0x${string}` =>
      typeof account === "string" && isAddress(account, { strict: false }),
    );
    return valid.find((account) => account.toLowerCase() === expected) ?? valid[0] ?? null;
  }

  if (!forceRequest) {
    const current = pickAccount(await provider.request({ method: "eth_accounts" }));
    if (current && (!expected || current.toLowerCase() === expected)) return current;
  }

  const requested = pickAccount(await provider.request({ method: "eth_requestAccounts" }));
  if (!requested) {
    throw new Error("No authorized wallet account found. Please unlock your wallet and try again.");
  }
  return requested;
}

export async function ensureWalletChain({
  connector,
  chainId,
  chainName,
  explorerUrl,
  switchChainAsync,
  onAddingChain,
  pollIntervalMs = 250,
  pollAttempts = 12,
}: {
  connector?: Pick<Connector, "getProvider">;
  chainId: number;
  chainName: string;
  explorerUrl: string;
  switchChainAsync?: (args: {
    chainId: number;
    addEthereumChainParameter?: Partial<Omit<AddEthereumChainParameter, "chainId">>;
  }) => Promise<unknown>;
  onAddingChain?: () => void;
  pollIntervalMs?: number;
  pollAttempts?: number;
}) {
  const chain = chainId === base.id ? base : baseSepolia;
  const chainIdHex = numberToHex(chainId);
  const addEthereumChainParameter = {
    chainName: chainName || chain.name,
    nativeCurrency: chain.nativeCurrency,
    rpcUrls: [...chain.rpcUrls.default.http],
    blockExplorerUrls: [explorerUrl || chain.blockExplorers.default.url],
  };

  let resolved;
  try {
    resolved = await connector?.getProvider?.({ chainId });
  } catch {
    resolved = await connector?.getProvider?.();
  }
  const provider = resolved as WalletProvider | undefined;
  if (!provider?.request) {
    if (!switchChainAsync) throw new Error("Connect your wallet and try again.");
    await switchChainAsync({ chainId, addEthereumChainParameter });
    return;
  }

  const readChainId = async () =>
    Number(await provider.request({ method: "eth_chainId" }));
  const trySwitchChain = async () => {
    try {
      await provider.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: chainIdHex }],
      });
      return true;
    } catch (err) {
      if (isUserRejectedError(err) || isPendingWalletRequestError(err)) throw err;
      return false;
    }
  };

  const alreadyOnChain = (await readChainId()) === chainId;
  if (!alreadyOnChain && !(await trySwitchChain())) {
    onAddingChain?.();
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [{ chainId: chainIdHex, ...addEthereumChainParameter }],
    });
    // Some mobile wallets add the network without selecting it.
    if ((await readChainId()) !== chainId) await trySwitchChain();
  }

  try {
    await provider.setDefaultChain?.(`eip155:${chainId}`);
  } catch {
    // WalletConnect may not expose this chain in the current session.
  }
  if (alreadyOnChain) return;

  // Mobile providers can omit chainChanged or update eth_chainId asynchronously.
  for (let attempt = 0; attempt < pollAttempts; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    if (await readChainId() === chainId) return;
  }
  const name = addEthereumChainParameter.chainName;
  throw new Error(
    `Could not switch to ${name} automatically. Please add or enable ${name} (Chain ID ${chainId}) in your wallet app and try again.`,
  );
}
