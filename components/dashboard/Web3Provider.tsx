"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createAppKit, type AppKit } from "@reown/appkit/react";
import { WagmiAdapter } from "@reown/appkit-adapter-wagmi";
import { baseSepolia } from "@reown/appkit/networks";
import {
  createConfig,
  http,
  injected,
  useAccount,
  useConnect,
  useDisconnect,
  WagmiProvider,
  type Config,
  type Connector,
} from "wagmi";
import { AlertIcon, CloseIcon, ExternalLinkIcon, WalletIcon } from "./Icons";

interface WalletModalContextValue {
  hasReownProjectId: boolean;
  openWalletModal: () => void;
}

const WalletModalContext = createContext<WalletModalContextValue>({
  hasReownProjectId: false,
  openWalletModal: () => {},
});

export function useWalletModal() {
  return useContext(WalletModalContext);
}

const REOWN_PROJECT_ID = (
  process.env.NEXT_PUBLIC_REOWN_PROJECT_ID || ""
).trim();

let cachedConfig: Config | null = null;
let cachedAppKit: AppKit | null = null;

function getClientWeb3Setup(): {
  wagmiConfig: Config;
  appKit: AppKit | null;
  hasReownProjectId: boolean;
} {
  if (cachedConfig) {
    return {
      wagmiConfig: cachedConfig,
      appKit: cachedAppKit,
      hasReownProjectId: Boolean(REOWN_PROJECT_ID),
    };
  }

  if (REOWN_PROJECT_ID) {
    const adapter = new WagmiAdapter({
      projectId: REOWN_PROJECT_ID,
      networks: [baseSepolia],
    });
    const origin =
      typeof window !== "undefined"
        ? window.location.origin
        : "https://api.web3.bio";
    cachedAppKit = createAppKit({
      adapters: [adapter],
      networks: [baseSepolia],
      defaultNetwork: baseSepolia,
      projectId: REOWN_PROJECT_ID,
      metadata: {
        name: "Web3.bio Profile API",
        description: "Self-serve API Key & Prepaid Quota Dashboard",
        url: origin,
        icons: [`${origin}/favicon.svg`],
      },
      features: {
        analytics: false,
        email: false,
        socials: false,
        swaps: false,
        onramp: false,
      },
      themeMode: "light",
      themeVariables: {
        "--w3m-accent": "#121212",
        "--w3m-font-family":
          'Inter, -apple-system, system-ui, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        "--w3m-border-radius-master": "2px",
      },
    });
    cachedConfig = adapter.wagmiConfig;
    return {
      wagmiConfig: cachedConfig,
      appKit: cachedAppKit,
      hasReownProjectId: true,
    };
  }

  // Fallback with EIP-6963 multi-wallet discovery so users can pick MetaMask,
  // Rabby, Coinbase Wallet, etc. even before NEXT_PUBLIC_REOWN_PROJECT_ID is set.
  cachedConfig = createConfig({
    chains: [baseSepolia],
    multiInjectedProviderDiscovery: true,
    connectors: [injected()],
    transports: {
      [baseSepolia.id]: http("https://sepolia.base.org"),
    },
  });
  return {
    wagmiConfig: cachedConfig,
    appKit: null,
    hasReownProjectId: false,
  };
}

function WalletPickerModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { connector: activeConnector, isConnected } = useAccount();
  const { connectAsync, connectors, isPending } = useConnect();
  const { disconnectAsync } = useDisconnect();
  const [connectingUid, setConnectingUid] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setConnectingUid(null);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !isPending) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, isPending, onClose]);

  const walletChoices = useMemo(() => {
    const discovered = connectors.filter((c) => c.id !== "injected");
    const list = discovered.length > 0 ? discovered : [...connectors];
    // Put MetaMask first if installed.
    return list.sort((a, b) => {
      const aMeta = a.name.toLowerCase().includes("metamask") ? 0 : 1;
      const bMeta = b.name.toLowerCase().includes("metamask") ? 0 : 1;
      return aMeta - bMeta;
    });
  }, [connectors]);

  if (!open) return null;

  async function handleSelect(connector: Connector) {
    setError(null);
    setConnectingUid(connector.uid);
    try {
      if (isConnected && activeConnector && activeConnector.uid !== connector.uid) {
        await disconnectAsync();
      }
      await connectAsync({ connector, chainId: baseSepolia.id });
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to connect wallet.";
      setError(
        msg.includes("User rejected")
          ? "Connection request was rejected in your wallet."
          : msg,
      );
    } finally {
      setConnectingUid(null);
    }
  }

  return (
    <div
      className="dash-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isPending) onClose();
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
              Connect Wallet
            </h2>
            <p className="dash-modal-subtitle">
              Choose a browser wallet on Base Sepolia
            </p>
          </div>
          <button
            type="button"
            className="dash-icon-btn"
            onClick={onClose}
            disabled={isPending}
            aria-label="Close wallet picker"
          >
            <CloseIcon size={16} />
          </button>
        </div>

        <div className="dash-modal-body">
          {walletChoices.length === 0 ? (
            <div className="dash-wallet-empty">
              <p>No browser wallet detected.</p>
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
                    disabled={isPending}
                    onClick={() => void handleSelect(connector)}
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
                        {connector.name}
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
      </div>
    </div>
  );
}

function WalletModalBridge({
  appKit,
  hasReownProjectId,
  children,
}: {
  appKit: AppKit | null;
  hasReownProjectId: boolean;
  children: ReactNode;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);

  const openWalletModal = useCallback(() => {
    if (appKit) {
      void appKit.open();
      return;
    }
    setPickerOpen(true);
  }, [appKit]);

  const value = useMemo(
    () => ({ hasReownProjectId, openWalletModal }),
    [hasReownProjectId, openWalletModal],
  );

  return (
    <WalletModalContext.Provider value={value}>
      {children}
      {!appKit && (
        <WalletPickerModal
          open={pickerOpen}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </WalletModalContext.Provider>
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
  const setup = useMemo(() => getClientWeb3Setup(), []);

  return (
    <WagmiProvider config={setup.wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <WalletModalBridge
          appKit={setup.appKit}
          hasReownProjectId={setup.hasReownProjectId}
        >
          {children}
        </WalletModalBridge>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
