"use client";

/**
 * XLM balance display, with inline Friendbot funding.
 *
 * On testnet a brand-new address has no ledger entry at all until someone funds
 * it, and Horizon answers 404. That is an expected first-run state, so instead
 * of an error this renders a "fund me" call to action.
 */

import { useState } from "react";
import { useWallet } from "@/lib/hooks/useWallet";
import { useBalance } from "@/lib/hooks/useBalance";
import { fundWithFriendbot } from "@/lib/stellar/horizon";
import { formatXlm } from "@/lib/stellar/amounts";

export function BalanceCard({
  balance,
}: {
  balance: ReturnType<typeof useBalance>;
}) {
  const { address, onTestnet } = useWallet();
  const [funding, setFunding] = useState(false);
  const [fundError, setFundError] = useState<string | null>(null);

  const { stroops, spendable, funded, loading, refreshing, error, refresh } =
    balance;

  async function handleFund() {
    if (!address) return;

    setFunding(true);
    setFundError(null);

    try {
      await fundWithFriendbot(address);
      // Friendbot returns once the funding transaction is in a closed ledger,
      // so the new balance is immediately readable.
      await refresh();
    } catch (err) {
      setFundError(err instanceof Error ? err.message : "Funding failed.");
    } finally {
      setFunding(false);
    }
  }

  if (!address) return null;

  return (
    <section className="rounded-2xl border border-border-subtle bg-surface p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-medium text-muted">Your balance</h2>

          {loading ? (
            <div className="mt-2 h-9 w-40 animate-pulse rounded bg-surface-muted" />
          ) : (
            <p className="mt-1 flex items-baseline gap-1.5">
              <span className="font-mono text-3xl font-semibold tabular-nums">
                {formatXlm(stroops, 4)}
              </span>
              <span className="text-sm font-medium text-muted">XLM</span>
            </p>
          )}

          {funded && !loading ? (
            <p className="mt-1 text-xs text-muted">
              {formatXlm(spendable, 4)} XLM available to tip
              <span className="text-muted/70">
                {" "}
                — 1 XLM is held back as the account reserve
              </span>
            </p>
          ) : null}
        </div>

        <button
          type="button"
          onClick={refresh}
          disabled={refreshing || loading}
          className="rounded-lg border border-border-subtle px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:bg-surface-muted hover:text-foreground disabled:opacity-50"
        >
          {refreshing ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {!funded && !loading ? (
        <div className="mt-4 rounded-xl border border-accent/30 bg-accent-soft p-4">
          <p className="text-sm font-medium text-foreground">
            This account isn&rsquo;t on testnet yet
          </p>
          <p className="mt-1 text-sm text-foreground/75">
            A Stellar address is just a keypair until it&rsquo;s funded. Friendbot
            will create the account and seed it with 10,000 test XLM.
          </p>

          <button
            type="button"
            onClick={handleFund}
            disabled={funding || !onTestnet}
            className="mt-3 inline-flex items-center rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {funding ? "Funding…" : "Fund with Friendbot"}
          </button>

          {!onTestnet ? (
            <p className="mt-2 text-xs text-warning">
              Switch Freighter to Testnet first.
            </p>
          ) : null}

          {fundError ? (
            <p className="mt-2 text-xs text-danger">{fundError}</p>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p className="mt-3 text-sm text-danger">{error}</p>
      ) : null}
    </section>
  );
}
