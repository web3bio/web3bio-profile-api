"use client";

import { useEffect } from "react";
import type { PublicBillingConfig } from "@/utils/billing/config";
import { formatCredits, formatUsdcRaw } from "@/utils/billing/plans";
import { ArrowRightIcon, BaseChainIcon, CheckIcon, CloseIcon, ExternalLinkIcon } from "./Icons";

interface PlansModalProps {
  open: boolean;
  config: PublicBillingConfig;
  isConnected: boolean;
  isAuthenticated: boolean;
  canCreateMore: boolean;
  hasExistingKeys: boolean;
  onClose: () => void;
  onSelectCreate: () => void;
  onSelectTopUp: () => void;
}

export default function PlansModal({
  open,
  config,
  isConnected,
  isAuthenticated,
  canCreateMore,
  hasExistingKeys,
  onClose,
  onSelectCreate,
  onSelectTopUp,
}: PlansModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="dash-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="dash-plans-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="plans-modal-title"
      >
        <button
          type="button"
          className="dash-icon-btn dash-plans-close"
          onClick={onClose}
          aria-label="Close plans"
        >
          <CloseIcon size={18} />
        </button>

        <div className="dash-plans-header">
          <h2 id="plans-modal-title" className="dash-plans-title">
            API Plans
          </h2>
          <p className="dash-plans-subtitle">
            Prepaid credits on{" "}
            <span className="dash-chain-inline">
              <BaseChainIcon size={13} />{config.chainName}
            </span>{" "}
            · Never expire
          </p>
        </div>

        <div className="dash-plans-grid">
          {config.plans.map((plan) => (
            <article
              key={plan.id}
              className={`dash-plan-card ${plan.available ? "is-featured" : "is-locked"}`}
            >
              <div className="dash-plan-head">
                <h3 className="dash-plan-name">{plan.name}</h3>
                <span
                  className={`dash-badge ${plan.available ? "dash-badge-success" : ""}`}
                >
                  {plan.available ? (config.isTestnet ? "Testnet Open" : "Available") : "Coming Soon"}
                </span>
              </div>

              <div className="dash-plan-price">
                <strong className="dash-plan-amount">
                  {plan.displayPriceUsd}
                </strong>
                {plan.displayUnit && (
                  <span className="dash-plan-cadence">{plan.displayUnit}</span>
                )}
              </div>

              <div
                className={`dash-plan-testnet-note ${plan.available ? "" : "is-muted"}`}
              >
                {plan.available && plan.priceRaw ? (
                  <>
                    {config.isTestnet && "Testnet · "}
                    <strong className="dash-mono">
                      {formatUsdcRaw(plan.priceRaw)} USDC
                    </strong>{" "}
                    ·{" "}
                    <span className="dash-chain-inline">
                      <BaseChainIcon size={13} />{config.chainName}
                    </span>
                  </>
                ) : (
                  plan.subline
                )}
              </div>

              <dl className="dash-plan-specs">
                <div>
                  <dt>Quota</dt>
                  <dd className="dash-mono">
                    {plan.credits ? formatCredits(plan.credits) : "Custom"}
                  </dd>
                </div>
                <div>
                  <dt>Rate limit</dt>
                  <dd>{plan.rateLimit}</dd>
                </div>
                <div>
                  <dt>Permissions</dt>
                  <dd>{plan.scopeLabel}</dd>
                </div>
              </dl>

              <ul className="dash-plan-features">
                {plan.features.map((feat) => (
                  <li key={feat}>
                    <CheckIcon size={14} className="dash-feature-check" />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>

              <div className="dash-plan-action">
                {plan.available ? (
                  <div className="dash-plan-cta-group">
                    <button
                      type="button"
                      className="dash-btn dash-btn-primary dash-btn-block"
                      onClick={onSelectCreate}
                      disabled={isAuthenticated && !canCreateMore}
                    >
                      {isAuthenticated
                        ? canCreateMore
                          ? `Get ${plan.name} (${formatUsdcRaw(plan.priceRaw!)} USDC)`
                          : `Max ${config.maxKeysPerWallet} Keys Reached`
                        : isConnected
                          ? `Sign in for ${plan.name}`
                          : `Get ${plan.name}`}
                      <ArrowRightIcon size={14} />
                    </button>
                    {(!isAuthenticated || hasExistingKeys) && (
                      <button
                        type="button"
                        className="dash-btn dash-btn-secondary dash-btn-block"
                        onClick={onSelectTopUp}
                      >
                        Top Up Existing Key (+{formatCredits(plan.credits!)})
                      </button>
                    )}
                  </div>
                ) : plan.contactUrl ? (
                  <a
                    href={plan.contactUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="dash-btn dash-btn-secondary dash-btn-block"
                  >
                    Contact Sales <ExternalLinkIcon size={13} />
                  </a>
                ) : (
                  <button
                    type="button"
                    className="dash-btn dash-btn-secondary dash-btn-block"
                    disabled
                  >
                    Coming Soon
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      </div>
    </div>
  );
}
