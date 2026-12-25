"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { erc20Abi, formatUnits } from "viem";
import {
  useAccount,
  usePublicClient,
  useReadContract,
  useSwitchChain,
  useWriteContract,
} from "wagmi";
import { ensureWalletAuthorized, ensureWalletChain, formatWalletError } from "@/utils/billing/walletChain";
import type { PublicBillingConfig } from "@/utils/billing/config";
import {
  formatCredits,
  formatUsdcRaw,
  USDC_DECIMALS,
} from "@/utils/billing/plans";
import type {
  BillingPaymentRecord,
  WalletKeyRecord,
} from "@/utils/billing/service";
import {
  AlertIcon,
  BaseChainIcon,
  CheckIcon,
  CloseIcon,
  CopyIcon,
  ExternalLinkIcon,
} from "./Icons";

export type PaymentModalMode = "create" | "topup";

export interface PendingTx {
  txHash: `0x${string}`;
  planId: string;
  action: PaymentModalMode;
  name?: string;
  keyId?: string;
}

interface PaymentModalProps {
  pendingTx?: PendingTx;
  onPendingTxChange: (tx: PendingTx | null) => void;
  onRefreshDashboard: () => void;
  isAuthenticated: boolean;
  open: boolean;
  initialMode: PaymentModalMode;
  initialKeyId?: string | null;
  config: PublicBillingConfig;
  keys: WalletKeyRecord[];
  apiBaseUrl: string;
  onClose: () => void;
  onSuccess: (payload: {
    action: "create" | "topup";
    key: WalletKeyRecord;
    payment: BillingPaymentRecord;
  }) => void;
}

type CheckoutStage =
  | "idle"
  | "switching_network"
  | "signing_tx"
  | "confirming"
  | "error"
  | "completed";

const MAX_POLL_ATTEMPTS = 24;

function shortAddress(address: string) {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

async function waitWithHiddenPause(ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });
  if (typeof document !== "undefined" && document.visibilityState === "hidden") {
    await new Promise<void>((resolve) => {
      const handler = () => {
        if (document.visibilityState === "visible") {
          document.removeEventListener("visibilitychange", handler);
          resolve();
        }
      };
      document.addEventListener("visibilitychange", handler);
    });
  }
}

export default function PaymentModal({
  open,
  pendingTx,
  onPendingTxChange,
  onRefreshDashboard,
  isAuthenticated,
  initialMode,
  initialKeyId,
  config,
  keys,
  apiBaseUrl,
  onClose,
  onSuccess,
}: PaymentModalProps) {
  const { address, chainId: activeChainId, connector } = useAccount();
  const publicClient = usePublicClient({ chainId: config.chainId });
  const { switchChainAsync } = useSwitchChain();
  const { writeContractAsync } = useWriteContract();

  const plan = config.plans.find((item) => item.id === "plus")!;
  const canCreate = keys.length < config.maxKeysPerWallet;
  const canTopUp = keys.length > 0;

  const [mode, setMode] = useState<PaymentModalMode>(initialMode);
  const [keyName, setKeyName] = useState("");
  const [selectedKeyId, setSelectedKeyId] = useState("");
  const [stage, setStage] = useState<CheckoutStage>("idle");
  const [addingChain, setAddingChain] = useState(false);
  const [transaction, setTransaction] = useState<PendingTx | null>(null);
  const txHash = transaction?.txHash;
  const [confirmations, setConfirmations] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [completedSummary, setCompletedSummary] = useState<{
    keyName: string;
    remaining: number;
  } | null>(null);
  const [savedConfirmed, setSavedConfirmed] = useState(false);
  const [copiedField, setCopiedField] = useState<
    "key" | "curl" | "treasury" | null
  >(null);

  const wasOpenRef = useRef(false);
  const cancelledRef = useRef(false);

  const { data: rawBalance, refetch: refetchBalance } = useReadContract({
    address: config.usdcAddress,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: address ? [address] : undefined,
    chainId: config.chainId,
    query: {
      enabled: open && Boolean(address),
    },
  });

  const claimTransaction = useCallback(async (tx: PendingTx) => {
    if (cancelledRef.current) return;
    let networkErrors = 0;
    setStage("confirming");
    setError(null);

    for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt++) {
      if (cancelledRef.current) return;
      try {
        const res = await fetch("/api/billing/claim", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(tx),
        });
        networkErrors = 0;
        if (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) {
          const seconds =
            Number(res.headers.get("Retry-After")) || (res.status === 429 ? 5 : 4);
          await waitWithHiddenPause(seconds * 1000);
          continue;
        }
        const data = await res.json().catch(() => ({}));
        if (cancelledRef.current) return;

        if (res.status === 202) {
          setConfirmations(data.confirmations);
          await waitWithHiddenPause(4000);
          continue;
        }
        if (res.status === 409 && data.code === "TX_ALREADY_CLAIMED") {
          onPendingTxChange(null);
          setStage("completed");
          onRefreshDashboard();
          return;
        }
        if (
          res.status === 400 &&
          ["INVALID_TRANSFER", "INVALID_TX_HASH", "UNAVAILABLE_PLAN"].includes(data.code)
        ) {
          onPendingTxChange(null);
        }

        if (!res.ok) {
          setStage("error");
          setError(data.error || "Unable to verify payment transaction.");
          return;
        }

        if (data.status === "claimed") {
          onPendingTxChange(null);
          setConfirmations(config.minConfirmations);
          setStage("completed");
          if (data.action === "create" && data.apiKey) {
            setRevealedKey(data.apiKey);
          }
          setCompletedSummary({
            keyName: data.key.name,
            remaining: data.key.remaining,
          });
          void refetchBalance();
          onSuccess({
            action: data.action,
            key: data.key,
            payment: data.payment,
          });
          return;
        }
      } catch (err) {
        networkErrors++;
        if (networkErrors >= 3) {
          setStage("error");
          setError(
            err instanceof Error
              ? err.message
              : "Network error while verifying transaction. Use Retry Verification below.",
          );
          return;
        }
        await waitWithHiddenPause(4000);
      }
    }

    setStage("error");
    setError(
      "Transaction is taking longer than expected to reach finality. Click Retry Verification in a few seconds.",
    );
  }, [config.minConfirmations, onPendingTxChange, onRefreshDashboard, onSuccess, refetchBalance]);

  useEffect(() => {
    cancelledRef.current = !open;
    return () => {
      cancelledRef.current = true;
    };
  }, [open]);

  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = open;
    if (!open || wasOpen) return;

    const useTopUp = canTopUp && (initialMode === "topup" || !canCreate);
    setMode(pendingTx?.action ?? (useTopUp ? "topup" : "create"));
    setKeyName(pendingTx?.name ?? `${plan.name} API Key ${keys.length + 1}`);
    setSelectedKeyId(pendingTx?.keyId ?? initialKeyId ?? keys[0]?.id ?? "");
    setStage(pendingTx ? "confirming" : "idle");
    setTransaction(pendingTx ?? null);
    setConfirmations(0);
    setError(null);
    setRevealedKey(null);
    setCompletedSummary(null);
    setSavedConfirmed(false);
    setCopiedField(null);
    if (pendingTx) void claimTransaction(pendingTx);
  }, [
    open, initialMode, initialKeyId, pendingTx, canTopUp, canCreate, keys,
    plan.name, claimTransaction,
  ]);

  useEffect(() => {
    if (open && !isAuthenticated && !revealedKey) onClose();
  }, [open, isAuthenticated, revealedKey, onClose]);

  const busy = stage === "switching_network" || stage === "signing_tx" || stage === "confirming";
  const closeLocked = busy || Boolean(revealedKey);

  useEffect(() => {
    if (!open || closeLocked) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, closeLocked, onClose]);

  if (!open || !plan.available || !plan.priceRaw || !plan.credits) return null;

  const price = formatUsdcRaw(plan.priceRaw);
  const requiredRaw = BigInt(plan.priceRaw);
  const balanceRaw = typeof rawBalance === "bigint" ? rawBalance : null;
  const hasEnoughUsdc = balanceRaw === null ? true : balanceRaw >= requiredRaw;
  const wrongChain = activeChainId !== config.chainId;

  const curlExample = revealedKey
    ? `curl -H "X-API-KEY: Bearer ${revealedKey}" ${apiBaseUrl}/quota`
    : "";

  async function handleCopy(
    text: string,
    field: "key" | "curl" | "treasury",
  ) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 2000);
    } catch {
      setError("Clipboard access denied. Copy the value manually.");
    }
  }

  async function handleSubmitPayment() {
    if (!plan.priceRaw) return;
    if (!config.billingReady || !config.treasuryAddress) {
      setError(
        "Billing treasury or signing key is not configured on this server yet.",
      );
      return;
    }
    if (mode === "create" && !keyName.trim()) {
      setError("Enter a descriptive name for this API key.");
      return;
    }
    if (mode === "topup" && !selectedKeyId) {
      setError("Select an existing API key to top up.");
      return;
    }

    setError(null);

    setStage("switching_network");
    setAddingChain(false);
    let hash: PendingTx["txHash"];
    try {
      const authorized = await ensureWalletAuthorized({ connector, expectedAddress: address });
      if (address && authorized.toLowerCase() !== address.toLowerCase()) {
        throw new Error("Your active wallet account changed. Please sign in with the active account before paying.");
      }
      await ensureWalletChain({
        connector,
        chainId: config.chainId,
        chainName: config.chainName,
        explorerUrl: config.explorerUrl,
        switchChainAsync,
        onAddingChain: () => setAddingChain(true),
      });
      if (cancelledRef.current) return;

      setStage("signing_tx");
      hash = await writeContractAsync({
        address: config.usdcAddress,
        abi: erc20Abi,
        functionName: "transfer",
        args: [config.treasuryAddress, BigInt(plan.priceRaw)],
        chainId: config.chainId,
      });
    } catch (err) {
      setStage("idle");
      setAddingChain(false);
      setError(formatWalletError(err, "Transaction was cancelled."));
      return;
    }

    const tx: PendingTx = {
      txHash: hash,
      planId: plan.id,
      action: mode,
      ...(mode === "create" ? { name: keyName.trim() } : { keyId: selectedKeyId }),
    };
    onPendingTxChange(tx);
    if (cancelledRef.current) return;
    setTransaction(tx);
    setStage("confirming");
    const receipt = await publicClient
      ?.waitForTransactionReceipt({
        hash,
        confirmations: config.minConfirmations,
        timeout: 25_000,
      })
      .catch(() => null);
    if (!receipt) await waitWithHiddenPause(3000);
    if (cancelledRef.current) return;
    await claimTransaction(tx);
  }

  const step1Done = stage === "confirming" || stage === "completed" || Boolean(txHash);
  const step2Done = stage === "completed";
  const step3Done = stage === "completed";

  return (
    <div
      className="dash-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !closeLocked) {
          onClose();
        }
      }}
    >
      <div
        className="dash-modal dash-modal-lg"
        role="dialog"
        aria-modal="true"
        aria-labelledby="payment-modal-title"
      >
        <div className="dash-modal-header">
          <div>
            <h2 id="payment-modal-title" className="dash-modal-title">
              {stage === "completed"
                ? revealedKey
                  ? "API Key Created"
                  : "Credits Added"
                : mode === "create"
                  ? `Create ${plan.name} Key`
                  : "Top Up API Key"}
            </h2>
            <p className="dash-modal-subtitle">
              {plan.name} Pack · +{formatCredits(plan.credits)} prepaid credits ·{" "}
              {price} USDC on {config.chainName}
            </p>
          </div>
          {!closeLocked && (
            <button
              type="button"
              className="dash-icon-btn"
              onClick={onClose}
              aria-label="Close payment modal"
            >
              <CloseIcon size={16} />
            </button>
          )}
        </div>

        <div className="dash-modal-body">
          {stage === "completed" && !completedSummary ? (
            <div className="dash-notice dash-notice-success" role="status">
              <CheckIcon size={16} className="dash-notice-icon" />
              <div>
                This payment was already credited. No further payment is needed.
                {mode === "create" && (
                  <>
                    {" "}If you didn’t copy the API key, use <strong>Rotate</strong>{" "}
                    to get a replacement.
                  </>
                )}
              </div>
            </div>
          ) : completedSummary ? (
            <>
              {revealedKey ? (
                <>
                  <div className="dash-notice dash-notice-warning">
                    <AlertIcon size={16} className="dash-notice-icon" />
                    <div>
                      <strong>Save this API key now.</strong> For security, we
                      only store its SHA-256 hash and cannot display it again.
                      If lost later, use <strong>Rotate</strong> to issue a
                      replacement without losing credits.
                    </div>
                  </div>

                  <div className="dash-field">
                    <label className="dash-label" htmlFor="new-api-key-output">
                      API Key ({completedSummary.keyName})
                    </label>
                    <div className="dash-secret-box">
                      <input
                        id="new-api-key-output"
                        type="text"
                        readOnly
                        value={revealedKey}
                        className="dash-secret-input"
                        onFocus={(e) => e.currentTarget.select()}
                      />
                      <button
                        type="button"
                        className="dash-btn dash-btn-secondary dash-btn-sm"
                        onClick={() => handleCopy(revealedKey, "key")}
                      >
                        {copiedField === "key" ? (
                          <>
                            <CheckIcon size={14} /> Copied
                          </>
                        ) : (
                          <>
                            <CopyIcon size={14} /> Copy
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="dash-field">
                    <label className="dash-label">Quick verification</label>
                    <div className="dash-code-snippet">
                      <code>{curlExample}</code>
                      <button
                        type="button"
                        className="dash-btn dash-btn-ghost dash-btn-sm"
                        onClick={() => handleCopy(curlExample, "curl")}
                      >
                        {copiedField === "curl" ? (
                          <>
                            <CheckIcon size={14} /> Copied
                          </>
                        ) : (
                          <>
                            <CopyIcon size={14} /> Copy
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <label className="dash-checkbox-row">
                    <input
                      type="checkbox"
                      checked={savedConfirmed}
                      onChange={(e) => setSavedConfirmed(e.target.checked)}
                    />
                    <span>I have saved this API key in a secure place.</span>
                  </label>
                </>
              ) : (
                <div className="dash-notice dash-notice-success">
                  <CheckIcon size={16} className="dash-notice-icon" />
                  <div>
                    <strong>+{formatCredits(plan.credits)} credits added</strong>{" "}
                    to <strong>{completedSummary.keyName}</strong>. Updated
                    balance:{" "}
                    <span className="dash-mono">
                      {formatCredits(completedSummary.remaining)}
                    </span>{" "}
                    credits. Your existing API key continues working with no
                    changes.
                  </div>
                </div>
              )}

              {txHash && (
                <div className="dash-tx-row">
                  <span>Transaction receipt</span>
                  <a
                    href={`${config.explorerUrl}/tx/${txHash}`}
                    target="_blank"
                    rel="noreferrer"
                    className="dash-link dash-mono"
                  >
                    {shortAddress(txHash)} <ExternalLinkIcon size={13} />
                  </a>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="dash-segmented" role="tablist" aria-label="Checkout mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "create"}
                  className={`dash-segmented-btn ${mode === "create" ? "is-active" : ""}`}
                  disabled={busy || !!transaction || !canCreate}
                  onClick={() => {
                    setMode("create");
                    setError(null);
                  }}
                >
                  Create New Key
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === "topup"}
                  className={`dash-segmented-btn ${mode === "topup" ? "is-active" : ""}`}
                  disabled={busy || !!transaction || !canTopUp}
                  onClick={() => {
                    setMode("topup");
                    setError(null);
                  }}
                >
                  Top Up Existing Key
                </button>
              </div>

              {mode === "create" ? (
                <div className="dash-field">
                  <label className="dash-label" htmlFor="key-name-input">
                    Key Name
                  </label>
                  <input
                    id="key-name-input"
                    type="text"
                    maxLength={64}
                    value={keyName}
                    onChange={(e) => setKeyName(e.target.value)}
                    placeholder="e.g. Production Backend"
                    className="dash-input"
                    disabled={busy || !!transaction}
                  />
                  <span className="dash-hint">
                    Label for your dashboard ({keys.length}/{config.maxKeysPerWallet}{" "}
                    active keys used).
                  </span>
                </div>
              ) : (
                <div className="dash-field">
                  <label className="dash-label" htmlFor="topup-key-select">
                    Select API Key
                  </label>
                  <select
                    id="topup-key-select"
                    className="dash-input"
                    value={selectedKeyId}
                    onChange={(e) => setSelectedKeyId(e.target.value)}
                    disabled={busy || !!transaction}
                  >
                    {keys.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.name} ({k.keyHint}) — {formatCredits(k.remaining)}{" "}
                        credits
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="dash-summary-panel">
                <div className="dash-summary-row">
                  <span>Plan &amp; Quota</span>
                  <strong>
                    {plan.name} · +{formatCredits(plan.credits)} credits
                  </strong>
                </div>
                <div className="dash-summary-row">
                  <span>Permissions &amp; Limit</span>
                  <span>
                    {plan.scopeLabel} · {plan.rateLimit}
                  </span>
                </div>
                <div className="dash-summary-row">
                  <span>Network</span>
                  <span>
                    <span className="dash-chain-inline">
                      <BaseChainIcon size={13} />{config.chainName}
                    </span>{" "}
                    (Chain ID {config.chainId})
                    {wrongChain && stage === "idle" && (
                      <small className="dash-hint"> (auto-switches on pay)</small>
                    )}
                  </span>
                </div>
                <div className="dash-summary-row">
                  <span>Treasury Recipient</span>
                  {config.treasuryAddress ? (
                    <span className="dash-inline-flex">
                      <code className="dash-inline-code">
                        {shortAddress(config.treasuryAddress)}
                      </code>
                      <button
                        type="button"
                        className="dash-link-btn"
                        onClick={() =>
                          handleCopy(config.treasuryAddress!, "treasury")
                        }
                      >
                        {copiedField === "treasury" ? "Copied" : "Copy"}
                      </button>
                    </span>
                  ) : (
                    <span className="dash-text-error">Not configured</span>
                  )}
                </div>
                <div className="dash-summary-row">
                  <span>Your USDC Balance</span>
                  <span
                    className={`dash-mono ${!hasEnoughUsdc ? "dash-text-error" : ""}`}
                  >
                    {balanceRaw !== null
                      ? `${Number(formatUnits(balanceRaw, USDC_DECIMALS)).toFixed(4)} USDC`
                      : "—"}
                  </span>
                </div>
                <div className="dash-summary-row dash-summary-total">
                  <span>Amount Due</span>
                  <strong className="dash-mono">
                    {price} USDC
                  </strong>
                </div>
              </div>

              {!config.billingReady && (
                <div className="dash-notice dash-notice-warning">
                  <AlertIcon size={16} className="dash-notice-icon" />
                  <div>
                    Payments are disabled until the server’s treasury address
                    and signing key environment variables are configured.
                  </div>
                </div>
              )}

              {!hasEnoughUsdc && config.faucetUrl && (
                <div className="dash-notice dash-notice-warning">
                  <AlertIcon size={16} className="dash-notice-icon" />
                  <div>
                    Your wallet needs at least{" "}
                    <strong>{price} USDC</strong> on{" "}
                    {config.chainName}.{" "}
                    <a
                      href={config.faucetUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="dash-link"
                    >
                      Get free {config.chainName} USDC from Circle Faucet{" "}
                      <ExternalLinkIcon size={12} />
                    </a>
                  </div>
                </div>
              )}

              {(busy || txHash) && (
                <ol className="dash-steps" aria-live="polite">
                  <li
                    className={`dash-step ${step1Done ? "is-done" : busy ? "is-active" : ""}`}
                  >
                    <span className="dash-step-dot">
                      {step1Done ? <CheckIcon size={12} /> : "1"}
                    </span>
                    <div>
                      <strong>Confirm {price} USDC transfer</strong>
                      <span>
                        {stage === "switching_network"
                          ? "Approve network switch / add & USDC transfer in your wallet"
                          : "Approve ERC-20 transfer in your wallet"}
                      </span>
                    </div>
                  </li>
                  <li
                    className={`dash-step ${step2Done ? "is-done" : stage === "confirming" ? "is-active" : ""}`}
                  >
                    <span className="dash-step-dot">
                      {step2Done ? <CheckIcon size={12} /> : "2"}
                    </span>
                    <div>
                      <strong>Verify on {config.chainName}</strong>
                      <span>
                        {stage === "confirming"
                          ? `Confirmations: ${confirmations}/${config.minConfirmations}`
                          : `Requires ${config.minConfirmations} block confirmations`}
                      </span>
                    </div>
                  </li>
                  <li className={`dash-step ${step3Done ? "is-done" : ""}`}>
                    <span className="dash-step-dot">
                      {step3Done ? <CheckIcon size={12} /> : "3"}
                    </span>
                    <div>
                      <strong>
                        {mode === "create"
                          ? `Mint Role ${plan.role} API key`
                          : "Credit existing key"}
                      </strong>
                      <span>Atomic write to Cloudflare D1 quota ledger</span>
                    </div>
                  </li>
                </ol>
              )}

              {txHash && (
                <div className="dash-tx-row">
                  <span>Submitted transaction</span>
                  <a
                    href={`${config.explorerUrl}/tx/${txHash}`}
                    target="_blank"
                    rel="noreferrer"
                    className="dash-link dash-mono"
                  >
                    {shortAddress(txHash)} <ExternalLinkIcon size={13} />
                  </a>
                </div>
              )}

              {error && (
                <div className="dash-notice dash-notice-error" role="alert">
                  <AlertIcon size={16} className="dash-notice-icon" />
                  <div>{error}</div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="dash-modal-footer">
          {stage === "completed" ? (
            <button
              type="button"
              className="dash-btn dash-btn-primary"
              disabled={Boolean(revealedKey) && !savedConfirmed}
              onClick={onClose}
            >
              Done
            </button>
          ) : transaction && stage === "error" ? (
            <>
              <button
                type="button"
                className="dash-btn dash-btn-secondary"
                onClick={onClose}
              >
                Close
              </button>
              <button
                type="button"
                className="dash-btn dash-btn-primary"
                onClick={() => claimTransaction(transaction)}
              >
                Retry Verification
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="dash-btn dash-btn-secondary"
                onClick={onClose}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="button"
                className="dash-btn dash-btn-primary"
                onClick={handleSubmitPayment}
                disabled={busy || !config.billingReady || !hasEnoughUsdc}
              >
                {stage === "switching_network"
                  ? addingChain
                    ? `Adding ${config.chainName}...`
                    : `Switching to ${config.chainName}...`
                  : stage === "signing_tx"
                    ? "Confirm in Wallet..."
                    : stage === "confirming"
                      ? `Confirming (${confirmations}/${config.minConfirmations})...`
                      : `Pay ${price} USDC`}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
