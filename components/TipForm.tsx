"use client";

/**
 * The tip form, offering both delivery paths side by side.
 *
 *   Direct tip — a classic payment operation. One op, flat 100-stroop fee,
 *                settles in ~5s, memo capped at 28 bytes, leaves no on-chain
 *                record beyond the payment itself.
 *
 *   Jar tip    — a Soroban contract call. Simulated for fees, records the
 *                tipper, amount and message in contract storage, and the owner
 *                withdraws later. Costs more and takes longer.
 *
 * Showing both in one form is the point of the project: the difference in cost,
 * latency and capability is visible in a single place.
 */

import { useMemo, useState, type FormEvent } from "react";
import { useWallet } from "@/lib/hooks/useWallet";
import type { useBalance } from "@/lib/hooks/useBalance";
import { TxStatus, type TxPhase } from "./TxStatus";
import {
  MEMO_MAX_BYTES,
  formatXlm,
  stroopsToXlm,
  utf8ByteLength,
  xlmToStroops,
} from "@/lib/stellar/amounts";
import {
  TIP_DESTINATION,
  hasContract,
  hasDestination,
  truncateAddress,
} from "@/lib/stellar/config";
import { sendClassicTip, validateMemo } from "@/lib/stellar/classicTip";
import { sendSorobanTip } from "@/lib/stellar/sorobanTip";
import { isUserRejection } from "@/lib/stellar/freighter";

type TipPath = "classic" | "soroban";

const PRESET_AMOUNTS = ["1", "5", "10", "25"];

export function TipForm({
  balance,
  onTipConfirmed,
}: {
  balance: ReturnType<typeof useBalance>;
  onTipConfirmed: () => void;
}) {
  const { address, networkPassphrase, onTestnet } = useWallet();

  const contractAvailable = hasContract();
  const destinationAvailable = hasDestination();

  const [path, setPath] = useState<TipPath>(
    contractAvailable ? "soroban" : "classic",
  );
  const [amount, setAmount] = useState("5");
  const [message, setMessage] = useState("");
  const [phase, setPhase] = useState<TxPhase>({ kind: "idle" });

  const busy =
    phase.kind === "building" ||
    phase.kind === "signing" ||
    phase.kind === "submitting" ||
    phase.kind === "confirming";

  // Validate as the user types so the button state explains itself, rather
  // than failing only on submit.
  const amountError = useMemo(() => {
    if (amount.trim() === "") return null;
    try {
      const stroops = xlmToStroops(amount);
      if (balance.funded && stroops > balance.spendable) {
        return `Only ${formatXlm(balance.spendable, 4)} XLM is available to tip.`;
      }
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : "Invalid amount.";
    }
  }, [amount, balance.funded, balance.spendable]);

  const memoBytes = utf8ByteLength(message);
  const memoError =
    path === "classic" && message.trim() ? validateMemo(message.trim()) : null;

  const canSubmit =
    Boolean(address) &&
    onTestnet &&
    balance.funded &&
    !busy &&
    !amountError &&
    !memoError &&
    amount.trim() !== "" &&
    (path === "soroban" ? contractAvailable : destinationAvailable);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();

    if (!address || !networkPassphrase || !canSubmit) return;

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

    try {
      setPhase({ kind: "building" });

      let hash: string;

      if (path === "classic") {
        // Freighter opens as soon as the transaction is built, so the signing
        // phase is set before the call rather than after.
        setPhase({ kind: "signing" });
        hash = await sendClassicTip({
          from: address,
          to: TIP_DESTINATION,
          amountStroops,
          message: message.trim(),
          networkPassphrase,
        });
      } else {
        setPhase({ kind: "signing" });
        hash = await sendSorobanTip({
          from: address,
          amountStroops,
          message: message.trim(),
          networkPassphrase,
        });
      }

      setPhase({ kind: "success", hash, path });
      setMessage("");

      // Refresh balance and the on-chain feed now that the ledger has closed.
      onTipConfirmed();
      void balance.refresh();
    } catch (err) {
      if (isUserRejection(err)) {
        setPhase({ kind: "cancelled" });
        return;
      }
      setPhase({
        kind: "error",
        message: err instanceof Error ? err.message : "Something went wrong.",
      });
    }
  }

  if (!address) {
    return (
      <section className="rounded-2xl border border-dashed border-border-subtle bg-surface p-8 text-center">
        <p className="text-sm text-muted">
          Connect your Freighter wallet to leave a tip.
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-2xl border border-border-subtle bg-surface p-5">
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        {/* Path selector */}
        <div>
          <span className="text-sm font-medium text-muted">How to send it</span>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <PathOption
              selected={path === "soroban"}
              disabled={!contractAvailable}
              onSelect={() => setPath("soroban")}
              title="Jar tip"
              subtitle="Soroban contract"
              detail="Records your tip on-chain with an unlimited message. Costs a little more, takes a few seconds longer."
              unavailableNote="No contract deployed yet"
            />
            <PathOption
              selected={path === "classic"}
              disabled={!destinationAvailable}
              onSelect={() => setPath("classic")}
              title="Direct tip"
              subtitle="Classic payment"
              detail="A plain XLM payment straight to the owner. Cheapest and fastest, with a 28-byte memo."
              unavailableNote="No destination configured"
            />
          </div>
        </div>

        {/* Amount */}
        <div>
          <label
            htmlFor="tip-amount"
            className="text-sm font-medium text-muted"
          >
            Amount
          </label>

          <div className="mt-2 flex items-center gap-2">
            <div className="relative flex-1">
              <input
                id="tip-amount"
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                placeholder="5"
                disabled={busy}
                aria-invalid={Boolean(amountError)}
                className="w-full rounded-lg border border-border-subtle bg-background py-2.5 pl-3 pr-14 font-mono text-lg tabular-nums outline-none transition-colors focus:border-accent disabled:opacity-60"
              />
              <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm font-medium text-muted">
                XLM
              </span>
            </div>
          </div>

          <div className="mt-2 flex flex-wrap gap-1.5">
            {PRESET_AMOUNTS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setAmount(preset)}
                disabled={busy}
                className="rounded-md border border-border-subtle px-2.5 py-1 font-mono text-xs text-muted transition-colors hover:bg-surface-muted hover:text-foreground disabled:opacity-50"
              >
                {preset}
              </button>
            ))}
            {balance.funded && balance.spendable > 0n ? (
              <button
                type="button"
                onClick={() => setAmount(stroopsToXlm(balance.spendable))}
                disabled={busy}
                className="rounded-md border border-border-subtle px-2.5 py-1 text-xs text-muted transition-colors hover:bg-surface-muted hover:text-foreground disabled:opacity-50"
              >
                Max
              </button>
            ) : null}
          </div>

          {amountError ? (
            <p className="mt-1.5 text-xs text-danger">{amountError}</p>
          ) : null}
        </div>

        {/* Message */}
        <div>
          <div className="flex items-baseline justify-between">
            <label
              htmlFor="tip-message"
              className="text-sm font-medium text-muted"
            >
              Message <span className="text-muted/70">(optional)</span>
            </label>

            {path === "classic" ? (
              <span
                className={`font-mono text-xs tabular-nums ${
                  memoBytes > MEMO_MAX_BYTES ? "text-danger" : "text-muted"
                }`}
              >
                {memoBytes}/{MEMO_MAX_BYTES} bytes
              </span>
            ) : (
              <span className="text-xs text-muted">no length limit</span>
            )}
          </div>

          <input
            id="tip-message"
            type="text"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            placeholder={
              path === "classic" ? "thanks!" : "Say something nice…"
            }
            disabled={busy}
            aria-invalid={Boolean(memoError)}
            className="mt-2 w-full rounded-lg border border-border-subtle bg-background px-3 py-2.5 outline-none transition-colors focus:border-accent disabled:opacity-60"
          />

          {memoError ? (
            <p className="mt-1.5 text-xs text-danger">{memoError}</p>
          ) : null}

          {path === "classic" && !memoError ? (
            <p className="mt-1.5 text-xs text-muted">
              Classic memos are capped in bytes, not characters — an emoji costs 4.
            </p>
          ) : null}
        </div>

        <button
          type="submit"
          disabled={!canSubmit}
          className="h-11 rounded-lg bg-accent text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy
            ? "Sending…"
            : path === "classic"
              ? `Send ${amount || "0"} XLM directly`
              : `Drop ${amount || "0"} XLM in the jar`}
        </button>

        {path === "classic" && destinationAvailable ? (
          <p className="-mt-2 text-center text-xs text-muted">
            Goes to {truncateAddress(TIP_DESTINATION, 6, 6)}
          </p>
        ) : null}

        {!balance.funded ? (
          <p className="-mt-2 text-center text-xs text-warning">
            Fund your account above before tipping.
          </p>
        ) : null}

        <TxStatus phase={phase} />
      </form>
    </section>
  );
}

function PathOption({
  selected,
  disabled,
  onSelect,
  title,
  subtitle,
  detail,
  unavailableNote,
}: {
  selected: boolean;
  disabled: boolean;
  onSelect: () => void;
  title: string;
  subtitle: string;
  detail: string;
  unavailableNote: string;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={disabled}
      aria-pressed={selected}
      className={`rounded-xl border p-3 text-left transition-colors ${
        selected
          ? "border-accent bg-accent-soft"
          : "border-border-subtle hover:bg-surface-muted"
      } disabled:cursor-not-allowed disabled:opacity-50`}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-semibold">{title}</span>
        <span className="text-[11px] font-medium uppercase tracking-wide text-muted">
          {subtitle}
        </span>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-muted">
        {disabled ? unavailableNote : detail}
      </p>
    </button>
  );
}
