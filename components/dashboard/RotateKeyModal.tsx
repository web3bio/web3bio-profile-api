"use client";

import { useEffect, useState } from "react";
import { CheckIcon, CloseIcon, CopyIcon, RotateIcon, AlertIcon } from "./Icons";
import { formatCredits } from "@/utils/billing/plans";
import type { WalletKeyRecord } from "@/utils/billing/service";

interface RotateKeyModalProps {
  targetKey: WalletKeyRecord;
  isAuthenticated: boolean;
  apiBaseUrl: string;
  onClose: () => void;
  onRotated: (updated: WalletKeyRecord) => void;
}

export default function RotateKeyModal({
  targetKey,
  isAuthenticated,
  apiBaseUrl,
  onClose,
  onRotated,
}: RotateKeyModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rotatedKey, setRotatedKey] = useState<WalletKeyRecord | null>(null);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [savedConfirmed, setSavedConfirmed] = useState(false);
  const [copiedField, setCopiedField] = useState<"key" | "curl" | null>(null);

  useEffect(() => {
    if (!isAuthenticated && !revealedKey) onClose();
  }, [isAuthenticated, revealedKey, onClose]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !loading && !revealedKey) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [loading, revealedKey, onClose]);

  const displayedKey = rotatedKey ?? targetKey;

  const curlExample = revealedKey
    ? `curl -H "X-API-KEY: Bearer ${revealedKey}" ${apiBaseUrl}/quota`
    : "";

  async function handleCopy(text: string, field: "key" | "curl") {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 2000);
    } catch {
      setError("Clipboard permission denied. Select and copy the key manually.");
    }
  }

  async function handleRotate() {
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/billing/keys/${encodeURIComponent(targetKey.id)}/rotate`,
        { method: "POST" },
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to rotate API key.");
      }
      setRotatedKey(data.key);
      setRevealedKey(data.apiKey);
      onRotated(data.key);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to rotate API key.",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="dash-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading && !revealedKey) {
          onClose();
        }
      }}
    >
      <div
        className="dash-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rotate-modal-title"
      >
        <div className="dash-modal-header">
          <div>
            <h2 id="rotate-modal-title" className="dash-modal-title">
              {revealedKey ? "New API Key Issued" : "Rotate API Key"}
            </h2>
            <p className="dash-modal-subtitle">
              {displayedKey.name} ({displayedKey.keyHint})
            </p>
          </div>
          {!revealedKey && (
            <button
              type="button"
              className="dash-icon-btn"
              onClick={onClose}
              disabled={loading}
              aria-label="Close rotate dialog"
            >
              <CloseIcon size={16} />
            </button>
          )}
        </div>

        <div className="dash-modal-body">
          {revealedKey ? (
            <>
              <div className="dash-notice dash-notice-warning">
                <AlertIcon size={16} className="dash-notice-icon" />
                <div>
                  <strong>Copy this replacement key now.</strong> It is only
                  shown once. Your previous key is now invalidated and all{" "}
                  <span className="dash-mono">
                    {formatCredits(displayedKey.remaining)}
                  </span>{" "}
                  credits have moved to this key.
                </div>
              </div>

              <div className="dash-field">
                <label className="dash-label" htmlFor="rotated-key-output">
                  New API Key (Bearer token)
                </label>
                <div className="dash-secret-box">
                  <input
                    id="rotated-key-output"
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
                <label className="dash-label">Verify quota</label>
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
                <span>I have stored this replacement API key securely.</span>
              </label>
            </>
          ) : (
            <>
              <div className="dash-notice dash-notice-warning">
                <AlertIcon size={16} className="dash-notice-icon" />
                <div>
                  Rotating immediately invalidates{" "}
                  <code className="dash-inline-code">{targetKey.keyHint}</code>{" "}
                  and transfers all{" "}
                  <strong className="dash-mono">
                    {formatCredits(targetKey.remaining)}
                  </strong>{" "}
                  remaining credits to a newly minted key. No additional USDC
                  payment is required.
                </div>
              </div>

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
          {revealedKey ? (
            <button
              type="button"
              className="dash-btn dash-btn-primary"
              disabled={!savedConfirmed}
              onClick={onClose}
            >
              Done
            </button>
          ) : (
            <>
              <button
                type="button"
                className="dash-btn dash-btn-secondary"
                onClick={onClose}
                disabled={loading}
              >
                Cancel
              </button>
              <button
                type="button"
                className="dash-btn dash-btn-primary"
                onClick={handleRotate}
                disabled={loading}
              >
                <RotateIcon size={14} />
                {loading ? "Rotating..." : "Confirm Rotate"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
