"use client";

import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { base, baseSepolia } from "viem/chains";
import {
  createConfig,
  http,
  injected,
  useAccount,
  useConnect,
  useDisconnect,
  WagmiProvider,
  type Connector,
} from "wagmi";
import { detectInjectedWalletName, formatWalletError } from "@/utils/billing/walletChain";
import { AlertIcon, CloseIcon, ExternalLinkIcon, WalletIcon } from "./Icons";

interface WalletModalContextValue {
  hasReownProjectId: boolean;
  openWalletModal: () => void;
}

export const WalletModalContext = createContext<WalletModalContextValue>({
  hasReownProjectId: false,
  openWalletModal: () => {},
});

export function useWalletModal() {
  return useContext(WalletModalContext);
}

const REOWN_PROJECT_ID = (
  process.env.NEXT_PUBLIC_REOWN_PROJECT_ID || ""
).trim();

const ReownProvider = dynamic(() => import("./ReownProvider"), { ssr: false });

const injectedConfig = REOWN_PROJECT_ID
  ? null
  : createConfig({
      chains: [baseSepolia, base],
      multiInjectedProviderDiscovery: true,
      connectors: [injected()],
      transports: {
        [baseSepolia.id]: http(),
        [base.id]: http(),
      },
    });

function WalletPickerModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { address, connector: activeConnector, isConnected } = useAccount();
  const { connectAsync, connectors, isPending } = useConnect();
  const { disconnectAsync } = useDisconnect();
  const [connectingUid, setConnectingUid] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busy = isPending || signingOut;

  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  useEffect(() => {
    if (!open || busy) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onClose]);

  const ethereum = typeof window !== "undefined"
    ? (window as { ethereum?: Record<string, unknown> }).ethereum
    : undefined;
  const walletChoices = useMemo(() => {
    const discovered = connectors.filter((c) => c.id !== "injected");
    const list = discovered.length > 0 || !ethereum ? discovered : [...connectors];
    // Put MetaMask first if installed.
    return list.sort((a, b) => {
      const aMeta = a.name.toLowerCase().includes("metamask") ? 0 : 1;
      const bMeta = b.name.toLowerCase().includes("metamask") ? 0 : 1;
      return aMeta - bMeta;
    });
  }, [connectors, ethereum]);

  if (!open) return null;

  async function handleSelect(connector: Connector) {
    setError(null);
    setConnectingUid(connector.uid);
    try {
      if (isConnected) {
        await disconnectAsync();
      }
      await connectAsync({ connector });
      onClose();
    } catch (err) {
      setError(formatWalletError(err, "Failed to connect wallet."));
    } finally {
      setConnectingUid(null);
    }
  }

  async function handleSignOut() {
    setError(null);
    setSigningOut(true);
    try {
      await fetch("/api/billing/auth/logout", { method: "POST" }).catch(() => {});
      await disconnectAsync();
      onClose();
    } catch (err) {
      setError(formatWalletError(err, "Failed to sign out."));
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div
      className="dash-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div
        className="dash-modal dash-wallet-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wallet-picker-title"
      >
        <div className="dash-modal-header">
          <div>
            <h2 id="wallet-picker-title" className="dash-modal-title">
              {isConnected ? "Wallet" : "Connect Wallet"}
            </h2>
            <p className="dash-modal-subtitle">
              {isConnected && address
                ? `${address.slice(0, 6)}...${address.slice(-4)} · Switch or sign out`
                : "Choose a browser wallet"}
            </p>
          </div>
          <button
            type="button"
            className="dash-icon-btn"
            onClick={onClose}
            disabled={busy}
            aria-label="Close wallet picker"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        <div className="dash-modal-body">
          {walletChoices.length === 0 ? (
            <div className="dash-wallet-empty">
              <p>
                No browser wallet detected. Open this page in the built-in
                browser of MetaMask, OKX, Trust Wallet, or Coinbase Wallet,
                or install a wallet extension.
              </p>
              <a
                href="https://metamask.io/download/"
                target="_blank"
                rel="noopener noreferrer"
                className="dash-btn dash-btn-secondary dash-btn-sm"
              >
                Install MetaMask <ExternalLinkIcon size={13} />
              </a>
            </div>
          ) : (
            <div className="dash-wallet-list">
              {walletChoices.map((connector) => {
                const isActive =
                  isConnected && activeConnector?.uid === connector.uid;
                const isConnecting = connectingUid === connector.uid;
                return (
                  <button
                    key={connector.uid}
                    type="button"
                    className={`dash-wallet-option ${isActive ? "is-active" : ""}`}
                    disabled={busy}
                    onClick={isActive ? onClose : () => void handleSelect(connector)}
                  >
                    <span className="dash-wallet-option-left">
                      {connector.icon ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={connector.icon}
                          alt=""
                          width={24}
                          height={24}
                          className="dash-wallet-option-icon"
                        />
                      ) : (
                        <span className="dash-wallet-option-fallback">
                          <WalletIcon size={15} />
                        </span>
                      )}
                      <span className="dash-wallet-option-name">
                        {connector.id === "injected"
                          ? detectInjectedWalletName(ethereum)
                          : connector.name}
                      </span>
                    </span>
                    <span className="dash-wallet-option-tag">
                      {isConnecting
                        ? "Connecting..."
                        : isActive
                          ? "Connected"
                          : "Installed"}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {error && (
            <div className="dash-notice dash-notice-error" role="alert">
              <AlertIcon size={16} className="dash-notice-icon" />
              <div>{error}</div>
            </div>
          )}
        </div>

        {isConnected && (
          <div className="dash-wallet-footer">
            <button
              type="button"
              className="dash-btn dash-btn-danger-text dash-btn-block"
              disabled={busy}
              onClick={() => void handleSignOut()}
            >
              {signingOut ? "Signing out..." : "Sign Out"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function Web3Provider({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            refetchOnWindowFocus: false,
            retry: 1,
          },
        },
      }),
  );
  const [pickerOpen, setPickerOpen] = useState(false);
  const walletModal = useMemo(() => ({
    hasReownProjectId: false,
    openWalletModal: () => setPickerOpen(true),
  }), []);

  return (
    <QueryClientProvider client={queryClient}>
      {injectedConfig ? (
        <WagmiProvider config={injectedConfig}>
          <WalletModalContext.Provider value={walletModal}>
            {children}
            <WalletPickerModal
              open={pickerOpen}
              onClose={() => setPickerOpen(false)}
            />
          </WalletModalContext.Provider>
        </WagmiProvider>
      ) : (
        <ReownProvider>{children}</ReownProvider>
      )}
    </QueryClientProvider>
  );
}
