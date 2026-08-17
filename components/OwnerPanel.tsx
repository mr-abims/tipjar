"use client";

/**
 * Withdrawal panel, shown only to the jar owner.
 *
 * The contract enforces ownership itself — `withdraw` calls `require_auth` on
 * the stored owner, so a non-owner attempt fails during *simulation*, before
 * Freighter is ever opened. Hiding the panel is therefore a convenience, not
 * the security boundary.
 */

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useWallet } from "@/lib/hooks/useWallet";
import { getJarOwner, getJarStats, withdrawFromJar } from "@/lib/stellar/sorobanTip";
import { formatXlm, stroopsToXlm, xlmToStroops } from "@/lib/stellar/amounts";
import { hasContract } from "@/lib/stellar/config";
import { isUserRejection } from "@/lib/stellar/freighter";
import { TxStatus, type TxPhase } from "./TxStatus";

export function OwnerPanel({
  refreshKey,
  onWithdrawn,
}: {
  refreshKey: number;
  onWithdrawn: () => void;
}) {
  const { address, networkPassphrase, onTestnet } = useWallet();

  const [isOwner, setIsOwner] = useState(false);
  const [jarBalance, setJarBalance] = useState(0n);
  const [amount, setAmount] = useState("");
  const [phase, setPhase] = useState<TxPhase>({ kind: "idle" });

  const check = useCallback(async () => {
    if (!address || !networkPassphrase || !onTestnet || !hasContract()) {
      setIsOwner(false);
      return;
    }

    try {
      const [owner, stats] = await Promise.all([
        getJarOwner(address, networkPassphrase),
        getJarStats(address, networkPassphrase),
      ]);
      setIsOwner(owner === address);
      setJarBalance(stats.balance);
    } catch {
      // A contract that is unreachable or uninitialised simply means no panel.
      setIsOwner(false);
    }
  }, [address, networkPassphrase, onTestnet]);

  useEffect(() => {
    // Ownership is read from the contract, so this has to happen in an effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void check();
  }, [check, refreshKey]);

  const busy =
    phase.kind === "signing" ||
    phase.kind === "submitting" ||
    phase.kind === "confirming";

  async function handleWithdraw(event: FormEvent) {
    event.preventDefault();
    if (!address || !networkPassphrase || busy) return;

    let amountStroops: bigint;
    try {
      amountStroops = xlmToStroops(amount);
    } catch (err) {
      setPhase({
        kind: "error",
        message: err instanceof Error ? err.message : "Invalid amount.",
      });
      return;
    }

    if (amountStroops > jarBalance) {
      setPhase({
        kind: "error",
        message: `The jar only holds ${formatXlm(jarBalance, 4)} XLM.`,
      });
      return;
    }

    try {
      setPhase({ kind: "signing" });

      const hash = await withdrawFromJar({
        owner: address,
        to: address,
        amountStroops,
        networkPassphrase,
      });

      setPhase({ kind: "success", hash, path: "soroban" });
      setAmount("");
      onWithdrawn();
      void check();
    } catch (err) {
      if (isUserRejection(err)) {
        setPhase({ kind: "cancelled" });
        return;
      }
      setPhase({
        kind: "error",
        message: err instanceof Error ? err.message : "Withdrawal failed.",
      });
    }
  }

  if (!isOwner) return null;

  return (
    <section className="rounded-2xl border border-accent/30 bg-accent-soft p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold">Owner controls</h2>
        <span className="text-[11px] font-medium uppercase tracking-wide text-muted">
          you own this jar
        </span>
      </div>

      <p className="mt-2 text-sm text-foreground/80">
        The jar holds{" "}
        <strong className="font-mono tabular-nums">
          {formatXlm(jarBalance, 4)} XLM
        </strong>
        . Withdrawals go to your connected address.
      </p>

      <form onSubmit={handleWithdraw} className="mt-3 flex flex-col gap-3">
        <div className="flex gap-2">
          <input
            type="text"
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            placeholder="0.0"
            disabled={busy || jarBalance === 0n}
            aria-label="Withdrawal amount in XLM"
            className="flex-1 rounded-lg border border-border-subtle bg-background px-3 py-2 font-mono tabular-nums outline-none transition-colors focus:border-accent disabled:opacity-60"
          />
          <button
            type="button"
            onClick={() => setAmount(stroopsToXlm(jarBalance))}
            disabled={busy || jarBalance === 0n}
            className="rounded-lg border border-border-subtle px-3 text-xs font-medium text-muted transition-colors hover:bg-surface-muted hover:text-foreground disabled:opacity-50"
          >
            All
          </button>
        </div>

        <button
          type="submit"
          disabled={busy || jarBalance === 0n || amount.trim() === ""}
          className="h-10 rounded-lg bg-accent text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? "Withdrawing…" : "Withdraw"}
        </button>

        <TxStatus phase={phase} />
      </form>
    </section>
  );
}
