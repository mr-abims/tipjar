"use client";

/**
 * The on-chain tip feed.
 *
 * This is the thing a classic payment cannot give you: every jar tip is stored
 * in contract state, so the list below is reconstructed from the ledger rather
 * than from any database. It loads through simulation only — no signature, no
 * fee, no transaction.
 */

import { useCallback, useEffect, useState } from "react";
import { useWallet } from "@/lib/hooks/useWallet";
import { getJarStats, getTips, type JarStats, type TipRecord } from "@/lib/stellar/sorobanTip";
import { formatXlm } from "@/lib/stellar/amounts";
import {
  TIPJAR_CONTRACT_ID,
  explorerContractUrl,
  hasContract,
  truncateAddress,
} from "@/lib/stellar/config";

export function TipFeed({ refreshKey }: { refreshKey: number }) {
  const { address, networkPassphrase, onTestnet, ready } = useWallet();

  const [tips, setTips] = useState<TipRecord[]>([]);
  const [stats, setStats] = useState<JarStats | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    // Reading requires a source account only to build the simulated
    // transaction; nothing is signed and the account is never charged.
    if (!address || !networkPassphrase || !onTestnet || !hasContract()) return;

    setLoading(true);
    setError(null);

    try {
      const [nextStats, nextTips] = await Promise.all([
        getJarStats(address, networkPassphrase),
        getTips(address, networkPassphrase, 20),
      ]);
      setStats(nextStats);
      setTips(nextTips);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not read the jar contract.",
      );
    } finally {
      setLoading(false);
    }
  }, [address, networkPassphrase, onTestnet]);

  useEffect(() => {
    // Reading contract state on mount is a genuine effect; the loading flag has
    // to be set before the RPC call goes out.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load, refreshKey]);

  if (!ready || !hasContract()) return null;

  return (
    <section className="rounded-2xl border border-border-subtle bg-surface p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold">On-chain tip feed</h2>
          <p className="mt-0.5 text-xs text-muted">
            Read straight from contract storage
          </p>
        </div>

        <a
          href={explorerContractUrl(TIPJAR_CONTRACT_ID)}
          target="_blank"
          rel="noreferrer noopener"
          className="font-mono text-xs text-muted underline underline-offset-2 hover:text-foreground"
        >
          {truncateAddress(TIPJAR_CONTRACT_ID, 4, 4)}
        </a>
      </div>

      {stats ? (
        <dl className="mt-4 grid grid-cols-3 gap-3">
          <Stat label="Tips" value={stats.count.toString()} />
          <Stat label="Total" value={`${formatXlm(stats.total, 2)} XLM`} />
          <Stat label="In jar" value={`${formatXlm(stats.balance, 2)} XLM`} />
        </dl>
      ) : null}

      <div className="mt-4">
        {!address ? (
          <p className="py-6 text-center text-sm text-muted">
            Connect a wallet to read the feed.
          </p>
        ) : loading && tips.length === 0 ? (
          <div className="flex flex-col gap-2">
            {[0, 1, 2].map((index) => (
              <div
                key={index}
                className="h-14 animate-pulse rounded-lg bg-surface-muted"
              />
            ))}
          </div>
        ) : error ? (
          <p className="py-4 text-sm text-danger">{error}</p>
        ) : tips.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted">
            No tips yet. Be the first.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {tips.map((tip, index) => (
              <li
                key={`${tip.ledger}-${tip.from}-${index}`}
                className="rounded-lg border border-border-subtle bg-background px-3 py-2.5"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-mono text-xs text-muted">
                    {truncateAddress(tip.from, 4, 4)}
                  </span>
                  <span className="font-mono text-sm font-semibold tabular-nums text-accent">
                    +{formatXlm(tip.amount, 4)} XLM
                  </span>
                </div>

                {tip.message ? (
                  <p className="mt-1 text-sm break-words text-foreground/85">
                    {tip.message}
                  </p>
                ) : null}

                <p className="mt-1 text-[11px] text-muted/70">
                  ledger {tip.ledger.toLocaleString()}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-surface-muted px-3 py-2">
      <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">
        {label}
      </dt>
      <dd className="mt-0.5 font-mono text-sm font-semibold tabular-nums">
        {value}
      </dd>
    </div>
  );
}
