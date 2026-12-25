"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAccount, useSignMessage } from "wagmi";
import {
  ensureWalletAuthorized,
  formatWalletError,
  isUnauthorizedWalletError,
} from "@/utils/billing/walletChain";
import type { PublicBillingConfig } from "@/utils/billing/config";
import {
  BILLING_PLANS,
  DEFAULT_CHAIN_ID,
  DEFAULT_EXPLORER_URL,
  DEFAULT_MIN_CONFIRMATIONS,
  DEFAULT_USDC_ADDRESS,
  formatCredits,
  formatUsdcRaw,
  MAX_KEYS_PER_WALLET,
} from "@/utils/billing/plans";
import type {
  BillingPaymentRecord,
  WalletDashboardPayload,
  WalletKeyRecord,
} from "@/utils/billing/service";
import {
  AlertIcon,
  BaseChainIcon,
  CheckIcon,
  CopyIcon,
  EditIcon,
  ExternalLinkIcon,
  KeyIcon,
  MoreHorizontalIcon,
  PlusIcon,
  RotateIcon,
  SearchIcon,
  TerminalIcon,
  WalletIcon,
} from "./Icons";
import PaymentModal, { type PaymentModalMode, type PendingTx } from "./PaymentModal";
import PlansModal from "./PlansModal";
import RotateKeyModal from "./RotateKeyModal";
import { useWalletModal } from "./Web3Provider";

const FALLBACK_CONFIG: PublicBillingConfig = {
  chainId: DEFAULT_CHAIN_ID,
  chainName: "Base Sepolia",
  isTestnet: true,
  usdcAddress: DEFAULT_USDC_ADDRESS.toLowerCase() as `0x${string}`,
  treasuryAddress: null,
  explorerUrl: DEFAULT_EXPLORER_URL,
  faucetUrl: "https://faucet.circle.com/",
  minConfirmations: DEFAULT_MIN_CONFIRMATIONS,
  maxKeysPerWallet: MAX_KEYS_PER_WALLET,
  billingReady: false,
  plans: BILLING_PLANS,
};

const PENDING_TX_STORAGE = "w3b_pending_billing_tx";

const JWT_TOKEN_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

function readPendingTransactions(): Record<string, PendingTx> {
  try {
    const value = JSON.parse(sessionStorage.getItem(PENDING_TX_STORAGE) ?? "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

interface Checkout {
  mode: PaymentModalMode;
  keyId?: string | null;
}

function shortAddress(address: string) {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

const DATE_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});
const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function formatDate(unixSeconds: number) {
  return DATE_FORMATTER.format(unixSeconds * 1000);
}

function formatDateTime(unixSeconds: number) {
  return DATE_TIME_FORMATTER.format(unixSeconds * 1000);
}

async function requestSignInNonce(wallet: `0x${string}`) {
  const res = await fetch("/api/billing/auth/nonce", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ wallet }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Could not initialize sign-in.");
  return data;
}

export default function DashboardClient() {
  const { address, isConnected, connector } = useAccount();
  const loadSeqRef = useRef(0);
  const wasConnectedRef = useRef(false);
  const { signMessageAsync } = useSignMessage();
  const { openWalletModal } = useWalletModal();

  const [config, setConfig] = useState<PublicBillingConfig>(FALLBACK_CONFIG);
  const [dashboard, setDashboard] = useState<WalletDashboardPayload | null>(
    null,
  );
  const [loadingDashboard, setLoadingDashboard] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<"keys" | "history">("keys");
  const [searchQuery, setSearchQuery] = useState("");
  const [quotaLookup, setQuotaLookup] = useState<{
    loading: boolean;
    remaining?: number;
    error?: string;
  }>({ loading: false });

  const [plansOpen, setPlansOpen] = useState(false);
  const [pendingCheckout, setPendingCheckout] = useState<Checkout | null>(null);
  const [paymentModal, setPaymentModal] = useState<
    (Checkout & { pendingTx?: PendingTx }) | null
  >(null);
  const [pendingByWallet, setPendingByWallet] = useState<Record<string, PendingTx>>(
    readPendingTransactions,
  );
  const [rotateTarget, setRotateTarget] = useState<WalletKeyRecord | null>(
    null,
  );

  const [editingKeyId, setEditingKeyId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [savingRename, setSavingRename] = useState(false);

  const [expandedCurlKeyId, setExpandedCurlKeyId] = useState<string | null>(
    null,
  );
  const [copiedCurlId, setCopiedCurlId] = useState<string | null>(null);

  const [openMenu, setOpenMenu] = useState<{
    keyId: string;
    top: number;
    right: number;
    openUp: boolean;
  } | null>(null);
  const actionsRef = useRef<HTMLDivElement>(null);

  function toggleMenu(keyId: string, trigger: HTMLButtonElement) {
    if (openMenu?.keyId === keyId) {
      setOpenMenu(null);
      return;
    }
    const rect = trigger.getBoundingClientRect();
    const openUp = window.innerHeight - rect.bottom < 176 && rect.top > 176;
    setOpenMenu({
      keyId,
      top: openUp ? rect.top - 6 : rect.bottom + 6,
      right: Math.max(12, window.innerWidth - rect.right),
      openUp,
    });
  }

  useEffect(() => {
    if (!openMenu) return;
    const close = () => setOpenMenu(null);
    const closeOutside = (event: Event) => {
      if (!actionsRef.current?.contains(event.target as Node)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
        actionsRef.current?.querySelector("button")?.focus();
      }
    };
    document.addEventListener("mousedown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [openMenu]);

  const apiBaseUrl =
    typeof window !== "undefined"
      ? window.location.origin
      : "https://api.web3.bio";

  const connectedWallet = isConnected && address ? address.toLowerCase() : null;
  const isAuthenticated = dashboard !== null && dashboard.wallet === connectedWallet;

  const pendingTx = connectedWallet ? pendingByWallet[connectedWallet] : undefined;

  function updatePendingTx(tx: PendingTx | null) {
    if (!connectedWallet) return;
    setPendingByWallet((prev) => {
      const next = { ...prev };
      if (tx) next[connectedWallet] = tx;
      else delete next[connectedWallet];
      return next;
    });
  }

  useEffect(() => {
    try {
      if (Object.keys(pendingByWallet).length) {
        sessionStorage.setItem(PENDING_TX_STORAGE, JSON.stringify(pendingByWallet));
      } else {
        sessionStorage.removeItem(PENDING_TX_STORAGE);
      }
    } catch {
      // Keep pending transfers in memory when storage is unavailable.
    }
  }, [pendingByWallet]);

  useEffect(() => {
    if (isAuthenticated && pendingCheckout) {
      setPaymentModal(pendingCheckout);
      setPendingCheckout(null);
    }
  }, [isAuthenticated, pendingCheckout]);

  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("plans") === "1"
    ) {
      setPlansOpen(true);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/billing/config", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) setConfig(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const loadDashboard = useCallback(async (expectedWallet: string | null) => {
    const seq = ++loadSeqRef.current;
    if (!expectedWallet) {
      setLoadingDashboard(false);
      setDashboard(null);
      return;
    }
    setLoadingDashboard(true);
    setBannerError(null);
    try {
      const res = await fetch("/api/billing/keys", { cache: "no-store" });
      if (seq !== loadSeqRef.current) return;
      if (res.status === 401) {
        setDashboard(null);
        return;
      }
      const data = await res.json();
      if (seq !== loadSeqRef.current) return;
      if (!res.ok) {
        setDashboard(null);
        setBannerError(data.error || "Unable to load API keys.");
        return;
      }
      if (
        typeof data.wallet === "string" &&
        data.wallet.toLowerCase() !== expectedWallet
      ) {
        await fetch("/api/billing/auth/logout", { method: "POST" });
        if (seq !== loadSeqRef.current) return;
        setDashboard(null);
        return;
      }
      setDashboard(data);
    } catch {
      if (seq !== loadSeqRef.current) return;
      setBannerError("Network error while loading API keys.");
    } finally {
      if (seq === loadSeqRef.current) setLoadingDashboard(false);
    }
  }, []);

  useEffect(() => {
    void loadDashboard(connectedWallet);
  }, [connectedWallet, loadDashboard]);

  useEffect(() => {
    if (wasConnectedRef.current && !isConnected) {
      setPendingCheckout(null);
      setBannerError(null);
      setDashboard(null);
      void fetch("/api/billing/auth/logout", { method: "POST" }).catch(() => {});
    }
    wasConnectedRef.current = isConnected;
  }, [isConnected]);

  function closePlansModal() {
    setPlansOpen(false);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (url.searchParams.has("plans")) {
        url.searchParams.delete("plans");
        window.history.replaceState({}, "", url.pathname + url.search);
      }
    }
  }

  async function handleSignIn() {
    if (!address || signingIn) return;
    setSigningIn(true);
    setBannerError(null);
    try {
      let signingWallet = await ensureWalletAuthorized({ connector, expectedAddress: address });
      let nonceData = await requestSignInNonce(signingWallet);
      const sign = () => signMessageAsync({
        account: signingWallet,
        connector,
        message: nonceData.message,
      });
      let signature;
      try {
        signature = await sign();
      } catch (err) {
        if (!isUnauthorizedWalletError(err)) throw err;
        const reauthorized = await ensureWalletAuthorized({
          connector,
          expectedAddress: signingWallet,
          forceRequest: true,
        });
        if (reauthorized.toLowerCase() !== signingWallet.toLowerCase()) {
          signingWallet = reauthorized;
          nonceData = await requestSignInNonce(signingWallet);
        }
        signature = await sign();
      }

      const verifyRes = await fetch("/api/billing/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          wallet: signingWallet,
          nonce: nonceData.nonce,
          issuedAt: nonceData.issuedAt,
          signature,
        }),
      });
      const verifyData = await verifyRes.json();
      if (!verifyRes.ok) {
        throw new Error(verifyData.error || "Signature verification failed.");
      }

      await loadDashboard(signingWallet.toLowerCase());
    } catch (err) {
      setBannerError(formatWalletError(err, "Wallet sign-in failed."));
    } finally {
      setSigningIn(false);
    }
  }

  function openCheckout(mode: PaymentModalMode, keyId?: string | null) {
    closePlansModal();
    if (isAuthenticated) {
      setPaymentModal({ mode, keyId });
      return;
    }
    setPendingCheckout({ mode, keyId });
    if (isConnected) void handleSignIn();
    else openWalletModal();
  }

  async function handleQuotaLookup(e: React.FormEvent) {
    e.preventDefault();
    const raw = searchQuery.trim();
    if (!raw) {
      setQuotaLookup({ loading: false });
      return;
    }
    const token = raw.replace(/^bearer\s+/i, "").trim();
    if (!JWT_TOKEN_RE.test(token) || matchesName) {
      setQuotaLookup({ loading: false });
      return;
    }

    setQuotaLookup({ loading: true });
    try {
      const res = await fetch("/quota", {
        headers: { "X-API-KEY": `Bearer ${token}` },
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) {
        setQuotaLookup({
          loading: false,
          error: data.message || data.error || "Invalid API key.",
        });
        return;
      }
      setQuotaLookup({
        loading: false,
        remaining: Number(data.remaining ?? 0),
      });
    } catch {
      setQuotaLookup({
        loading: false,
        error: "Unable to reach /quota endpoint.",
      });
    }
  }

  async function handleSaveRename(keyId: string) {
    const trimmed = editingName.trim();
    if (!trimmed || savingRename) return;
    setSavingRename(true);
    setBannerError(null);
    try {
      const res = await fetch(
        `/api/billing/keys/${encodeURIComponent(keyId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: trimmed }),
        },
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Could not rename API key.");
      }
      setDashboard((prev) =>
        prev
          ? {
              ...prev,
              keys: prev.keys.map((k) => (k.id === keyId ? data.key : k)),
            }
          : prev,
      );
      setEditingKeyId(null);
    } catch (err) {
      setBannerError(
        err instanceof Error ? err.message : "Could not rename API key.",
      );
    } finally {
      setSavingRename(false);
    }
  }

  function handlePaymentSuccess(payload: {
    action: "create" | "topup";
    key: WalletKeyRecord;
    payment: BillingPaymentRecord;
  }) {
    setDashboard((prev) => {
      if (!prev) return prev;
      const nextKeys =
        payload.action === "create"
          ? [payload.key, ...prev.keys]
          : prev.keys.map((k) => (k.id === payload.key.id ? payload.key : k));
      return {
        ...prev,
        activeKeyCount: nextKeys.length,
        totalRemaining: nextKeys.reduce((sum, item) => sum + item.remaining, 0),
        keys: nextKeys,
        payments: [payload.payment, ...prev.payments],
      };
    });
  }

  function handleKeyRotated(updated: WalletKeyRecord) {
    setDashboard((prev) => {
      if (!prev) return prev;
      const nextKeys = prev.keys.map((k) => (k.id === updated.id ? updated : k));
      return {
        ...prev,
        totalRemaining: nextKeys.reduce((sum, item) => sum + item.remaining, 0),
        keys: nextKeys,
      };
    });
  }

  async function handleCopyCurl(keyId: string, snippet: string) {
    try {
      await navigator.clipboard.writeText(snippet);
      setCopiedCurlId(keyId);
      window.setTimeout(() => setCopiedCurlId(null), 2000);
    } catch {
      setBannerError("Clipboard access denied.");
    }
  }

  const plus = config.plans.find((plan) => plan.id === "plus")!;
  const keys = isAuthenticated ? dashboard.keys : [];
  const payments = isAuthenticated ? dashboard.payments : [];
  const canCreateMore = keys.length < config.maxKeysPerWallet;

  const trimmedQuery = searchQuery.trim().toLowerCase();
  // Three-part names such as api.web3.bio also match the token pattern.
  const tokenLike = JWT_TOKEN_RE.test(trimmedQuery.replace(/^bearer\s+/i, ""));
  const matchesName = tokenLike && (activeTab === "history"
    ? payments.some((payment) => payment.keyName.toLowerCase().includes(trimmedQuery))
    : keys.some((key) => key.name.toLowerCase().includes(trimmedQuery)));
  const isJwtQuery = tokenLike && !matchesName;
  const filteredKeys =
    trimmedQuery && !isJwtQuery
      ? keys.filter(
          (k) =>
            k.name.toLowerCase().includes(trimmedQuery) ||
            k.keyHint.toLowerCase().includes(trimmedQuery),
        )
      : keys;
  const filteredPayments =
    activeTab === "history" && trimmedQuery && !isJwtQuery
      ? payments.filter(
          (payment) =>
            payment.keyName.toLowerCase().includes(trimmedQuery) ||
            payment.txHash.toLowerCase().includes(trimmedQuery),
        )
      : payments;

  return (
    <div className="dash-root">
      <header className="dash-topbar">
        <div className="dash-topbar-inner">
          <nav className="dash-nav" aria-label="Primary navigation">
            <Link href="/" className="dash-nav-link">
              Docs
            </Link>
            <Link
              href="/dashboard"
              className="dash-nav-link is-active"
              aria-current="page"
            >
              API Keys
            </Link>
          </nav>

          <div className="dash-topbar-actions">
            <span
              className="dash-chain-icon-badge"
              role="img"
              title={config.chainName}
              aria-label={`Network: ${config.chainName}`}
            >
              <BaseChainIcon size={16} />
              {config.isTestnet && (
                <span className="dash-chain-testnet-dot" aria-hidden="true" />
              )}
            </span>

            {isConnected && address ? (
              <button
                type="button"
                className="dash-btn dash-btn-secondary dash-btn-sm dash-mono"
                onClick={openWalletModal}
              >
                <WalletIcon size={14} />
                {shortAddress(address)}
              </button>
            ) : (
              <button
                type="button"
                className="dash-btn dash-btn-primary dash-btn-sm"
                onClick={openWalletModal}
              >
                <WalletIcon size={14} />
                Connect Wallet
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="dash-main">
        <div className="dash-page-header">
          <div>
            <h1 className="dash-page-title">API Keys</h1>
            <p className="dash-page-desc">
              {isAuthenticated
                ? `${formatCredits(dashboard.totalRemaining)} credits · ${dashboard.activeKeyCount}/${config.maxKeysPerWallet} keys · ${plus.rateLimit}`
                : `${config.chainName} USDC · ${plus.rateLimit} · Role ${plus.role}`}
            </p>
          </div>

          <div className="dash-header-actions">
            <button
              type="button"
              className="dash-btn dash-btn-secondary"
              onClick={() => setPlansOpen(true)}
            >
              Plans
            </button>
            {isAuthenticated && (
              <button
                type="button"
                className="dash-btn dash-btn-primary"
                onClick={() => openCheckout("create")}
                disabled={!canCreateMore}
              >
                <PlusIcon size={15} />
                New Key
              </button>
            )}
          </div>
        </div>

        {bannerError && (
          <div className="dash-notice dash-notice-error" role="alert">
            <AlertIcon size={16} className="dash-notice-icon" />
            <div>{bannerError}</div>
          </div>
        )}

        {isAuthenticated && pendingTx && !paymentModal && (
          <div className="dash-notice dash-notice-warning dash-pending-payment">
            <span>
              Unclaimed payment{" "}
              <span className="dash-mono">{shortAddress(pendingTx.txHash)}</span>
            </span>
            <button
              type="button"
              className="dash-btn dash-btn-secondary dash-btn-sm"
              onClick={() => setPaymentModal({ mode: pendingTx.action, pendingTx })}
            >
              Resume Verification
            </button>
            <button
              type="button"
              className="dash-btn dash-btn-ghost dash-btn-sm"
              onClick={() => updatePendingTx(null)}
            >
              Dismiss
            </button>
          </div>
        )}

        <div className="dash-toolbar">
          <div className="dash-tabs" role="tablist" aria-label="Dashboard view">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "keys"}
              className={`dash-tab ${activeTab === "keys" ? "is-active" : ""}`}
              onClick={() => setActiveTab("keys")}
            >
              Keys {isAuthenticated ? `(${keys.length})` : ""}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "history"}
              className={`dash-tab ${activeTab === "history" ? "is-active" : ""}`}
              onClick={() => setActiveTab("history")}
            >
              History {isAuthenticated ? `(${payments.length})` : ""}
            </button>
          </div>

          {isAuthenticated && (
            <button
              type="button"
              className="dash-btn dash-btn-ghost dash-btn-sm"
              onClick={() => void loadDashboard(connectedWallet)}
              disabled={loadingDashboard}
            >
              <RotateIcon size={13} /> Refresh
            </button>
          )}

          <form className="dash-search-form" onSubmit={handleQuotaLookup}>
            <div className="dash-search-box">
              <SearchIcon size={14} className="dash-search-icon" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (quotaLookup.remaining !== undefined || quotaLookup.error) {
                    setQuotaLookup({ loading: false });
                  }
                }}
                placeholder={activeTab === "history"
                  ? "Filter by key name or transaction hash"
                  : "Filter keys or paste API key to check /quota"}
                className="dash-search-input"
                aria-label="Filter keys or history, or check API key quota"
              />
            </div>
            {isJwtQuery && (
              <button
                type="submit"
                className="dash-btn dash-btn-secondary dash-btn-sm"
                disabled={quotaLookup.loading}
              >
                {quotaLookup.loading ? "Checking..." : "Check Quota"}
              </button>
            )}
          </form>
        </div>

        {(quotaLookup.remaining !== undefined || quotaLookup.error) && (
          <div
            className={`dash-notice ${quotaLookup.error ? "dash-notice-error" : "dash-notice-success"}`}
          >
            {quotaLookup.error ? (
              <>
                <AlertIcon size={16} className="dash-notice-icon" />
                <div>{quotaLookup.error}</div>
              </>
            ) : (
              <>
                <CheckIcon size={16} className="dash-notice-icon" />
                <div>
                  Live quota:{" "}
                  <strong className="dash-mono">
                    {formatCredits(quotaLookup.remaining ?? 0)}
                  </strong>{" "}
                  credits remaining.
                </div>
              </>
            )}
          </div>
        )}

        {activeTab === "keys" || !isAuthenticated ? (
          <div className="dash-table-wrap">
            {!isConnected ? (
              <div className="dash-table-empty">
                <p>
                  {activeTab === "history"
                    ? "Connect your wallet to view your payments."
                    : "Connect your wallet to view and manage your API keys."}
                </p>
                <div className="dash-empty-actions">
                  <button
                    type="button"
                    className="dash-btn dash-btn-primary dash-btn-sm"
                    onClick={openWalletModal}
                  >
                    <WalletIcon size={14} />
                    Connect Wallet
                  </button>
                </div>
              </div>
            ) : !isAuthenticated ? (
              <div className="dash-table-empty">
                <p>
                  Sign in with{" "}
                  <code className="dash-inline-code">
                    {shortAddress(address!)}
                  </code>{" "}
                  to load your {activeTab === "history" ? "payments" : "keys"}.
                </p>
                <div className="dash-empty-actions">
                  <button
                    type="button"
                    className="dash-btn dash-btn-primary dash-btn-sm"
                    onClick={handleSignIn}
                    disabled={signingIn || loadingDashboard}
                  >
                    <KeyIcon size={14} />
                    {signingIn ? "Waiting for signature..." : "Sign in"}
                  </button>
                </div>
              </div>
            ) : loadingDashboard ? (
              <div className="dash-skeleton-rows">
                <div className="dash-skeleton-line" />
                <div className="dash-skeleton-line" />
              </div>
            ) : filteredKeys.length === 0 ? (
              <div className="dash-table-empty">
                <p>
                  {keys.length === 0
                    ? `No API keys yet. Get ${plus.name} (${formatUsdcRaw(plus.priceRaw!)} USDC) for ${formatCredits(plus.credits!)} credits.`
                    : "No keys match your filter."}
                </p>
                {keys.length === 0 && (
                  <div className="dash-empty-actions">
                    <button
                      type="button"
                      className="dash-btn dash-btn-primary dash-btn-sm"
                      onClick={() => openCheckout("create")}
                    >
                      <PlusIcon size={14} />
                      Get {plus.name} Key
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <table className="dash-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Key</th>
                    <th>Credits</th>
                    <th>Created</th>
                    <th className="dash-align-right">Actions</th>
                  </tr>
                </thead>
                {filteredKeys.map((item) => {
                  const pct = Math.min(
                    100,
                    Math.round((item.remaining / plus.credits!) * 100),
                  );
                  const isLow = item.remaining < 10_000;
                  const menu = openMenu?.keyId === item.id ? openMenu : null;
                  const isEditing = editingKeyId === item.id;
                  const isCurlOpen = expandedCurlKeyId === item.id;
                  const curlCmd = `curl -H "X-API-KEY: Bearer YOUR_API_KEY" ${apiBaseUrl}/profile/twitter,suji_yan`;

                  return (
                    <tbody key={item.id}>
                      <tr>
                        <td data-label="Name">
                          {isEditing ? (
                            <form
                              className="dash-rename-form"
                              onSubmit={(e) => {
                                e.preventDefault();
                                void handleSaveRename(item.id);
                              }}
                            >
                              <input
                                type="text"
                                value={editingName}
                                maxLength={64}
                                autoFocus
                                onChange={(e) => setEditingName(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === "Escape") setEditingKeyId(null);
                                }}
                                className="dash-input dash-input-sm"
                                aria-label="Edit key name"
                              />
                              <button
                                type="submit"
                                className="dash-btn dash-btn-primary dash-btn-xs"
                                disabled={savingRename || !editingName.trim()}
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                className="dash-btn dash-btn-ghost dash-btn-xs"
                                onClick={() => setEditingKeyId(null)}
                              >
                                Cancel
                              </button>
                            </form>
                          ) : (
                            <strong className="dash-key-name" title={item.name}>
                              {item.name}
                            </strong>
                          )}
                        </td>
                        <td data-label="Key">
                          <div className="dash-key-meta">
                            <code className="dash-inline-code">
                              {item.keyHint}
                            </code>
                            <span className="dash-badge">Role {item.role}</span>
                          </div>
                        </td>
                        <td data-label="Credits">
                          <div className="dash-balance-cell">
                            <span
                              className={`dash-mono dash-balance-num ${isLow ? "dash-text-warning" : ""}`}
                            >
                              {formatCredits(item.remaining)}
                            </span>
                            <div className="dash-progress" aria-hidden="true">
                              <div
                                className={`dash-progress-fill ${isLow ? "is-low" : ""}`}
                                style={{ width: `${item.remaining > 0 ? Math.max(2, pct) : 0}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td data-label="Created" className="dash-muted">
                          {formatDate(item.createdAt)}
                        </td>
                        <td data-label="Actions" className="dash-align-right">
                          <div ref={menu ? actionsRef : null}>
                            <button
                              type="button"
                              className="dash-icon-btn"
                              aria-label={`Actions for ${item.name}`}
                              aria-expanded={!!menu}
                              onClick={(e) => toggleMenu(item.id, e.currentTarget)}
                            >
                              <MoreHorizontalIcon size={15} />
                            </button>
                            {menu && (
                              <div
                                className="dash-action-menu"
                                style={{
                                  top: menu.top,
                                  right: menu.right,
                                  transform: menu.openUp ? "translateY(-100%)" : undefined,
                                }}
                                onClick={() => setOpenMenu(null)}
                              >
                                <button type="button" onClick={() => openCheckout("topup", item.id)}>
                                  <PlusIcon size={15} /> Top Up
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingKeyId(item.id);
                                    setEditingName(item.name);
                                  }}
                                >
                                  <EditIcon size={15} /> Rename
                                </button>
                                <button type="button" onClick={() => setRotateTarget(item)}>
                                  <RotateIcon size={15} /> Rotate Key
                                </button>
                                <button
                                  type="button"
                                  aria-expanded={isCurlOpen}
                                  onClick={() => setExpandedCurlKeyId(isCurlOpen ? null : item.id)}
                                >
                                  <TerminalIcon size={15} /> Test cURL
                                </button>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                      {isCurlOpen && (
                        <tr className="dash-curl-row">
                          <td colSpan={5}>
                            <div className="dash-inline-curl">
                              <code>{curlCmd}</code>
                              <button
                                type="button"
                                className="dash-btn dash-btn-ghost dash-btn-xs"
                                onClick={() => handleCopyCurl(item.id, curlCmd)}
                              >
                                {copiedCurlId === item.id ? (
                                  <>
                                    <CheckIcon size={12} /> Copied
                                  </>
                                ) : (
                                  <>
                                    <CopyIcon size={12} /> Copy
                                  </>
                                )}
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  );
                })}
              </table>
            )}
          </div>
        ) : (
          <div className="dash-table-wrap">
            {filteredPayments.length === 0 ? (
              <div className="dash-table-empty">
                <p>{payments.length ? "No payments match your filter." : "No payments yet."}</p>
              </div>
            ) : (
              <table className="dash-table">
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Type</th>
                    <th>Key</th>
                    <th>Amount</th>
                    <th>Credits</th>
                    <th className="dash-align-right">Tx</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPayments.map((payment) => (
                    <tr key={payment.orderId}>
                      <td data-label="Time" className="dash-muted">
                        {formatDateTime(payment.createdAt)}
                      </td>
                      <td data-label="Type">
                        <span className="dash-badge">
                          {payment.action === "create" ? "New Key" : "Top Up"}
                        </span>
                      </td>
                      <td data-label="Key">
                        <strong className="dash-key-name" title={payment.keyName}>
                          {payment.keyName}
                        </strong>
                      </td>
                      <td data-label="Amount" className="dash-mono">
                        {formatUsdcRaw(payment.amountRaw)} USDC
                      </td>
                      <td
                        data-label="Credits"
                        className="dash-mono dash-text-success"
                      >
                        +{formatCredits(payment.credits)}
                      </td>
                      <td data-label="Tx" className="dash-align-right">
                        <a
                          href={`${config.explorerUrl}/tx/${payment.txHash}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="dash-link dash-mono"
                        >
                          {shortAddress(payment.txHash)}{" "}
                          <ExternalLinkIcon size={12} />
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </main>

      <PlansModal
        open={plansOpen}
        config={config}
        isConnected={isConnected}
        isAuthenticated={isAuthenticated}
        canCreateMore={canCreateMore}
        hasExistingKeys={keys.length > 0}
        onClose={closePlansModal}
        onSelectCreate={() => openCheckout("create")}
        onSelectTopUp={() => openCheckout("topup", keys[0]?.id)}
      />

      {paymentModal && (
        <PaymentModal
          open
          isAuthenticated={isAuthenticated}
          initialMode={paymentModal.mode}
          initialKeyId={paymentModal.keyId}
          pendingTx={paymentModal.pendingTx}
          onPendingTxChange={updatePendingTx}
          onRefreshDashboard={() => void loadDashboard(connectedWallet)}
          config={config}
          keys={keys}
          apiBaseUrl={apiBaseUrl}
          onClose={() => setPaymentModal(null)}
          onSuccess={handlePaymentSuccess}
        />
      )}

      {rotateTarget && (
        <RotateKeyModal
          targetKey={rotateTarget}
          isAuthenticated={isAuthenticated}
          apiBaseUrl={apiBaseUrl}
          onClose={() => setRotateTarget(null)}
          onRotated={handleKeyRotated}
        />
      )}
    </div>
  );
}
