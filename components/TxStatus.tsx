"use client";

/**
 * Transaction feedback: pending, success (with hash) or failure.
 *
 * The submission requires showing a clear success/failure state plus the
 * transaction hash, so the hash is always rendered in full and linked to the
 * block explorer where it can be independently verified.
 *
 * A user rejecting the signature in Freighter is deliberately *not* an error
 * state — it is a neutral "cancelled" message, because nothing went wrong.
 */

import { explorerTxUrl } from "@/lib/stellar/config";

export type TxPhase =
  | { kind: "idle" }
  | { kind: "building" }
  | { kind: "signing" }
  | { kind: "submitting" }
  | { kind: "confirming"; hash?: string }
  | { kind: "success"; hash: string; path: "classic" | "soroban" }
  | { kind: "cancelled" }
  | { kind: "error"; message: string };

const PENDING_LABELS: Record<string, string> = {
  building: "Building transaction…",
  signing: "Waiting for you to approve in Freighter…",
  submitting: "Submitting to the network…",
  confirming: "Waiting for the ledger to close…",
};

export function TxStatus({ phase }: { phase: TxPhase }) {
  if (phase.kind === "idle") return null;

  if (phase.kind === "cancelled") {
    return (
      <div className="rounded-xl border border-border-subtle bg-surface-muted px-4 py-3">
        <p className="text-sm text-muted">
          Signature declined — nothing was sent.
        </p>
      </div>
    );
  }

  if (phase.kind === "error") {
    return (
      <div
        role="alert"
        className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3"
      >
        <p className="text-sm font-semibold text-danger">Transaction failed</p>
        <p className="mt-1 text-sm text-foreground/80">{phase.message}</p>
      </div>
    );
  }

  if (phase.kind === "success") {
    return (
      <div
        role="status"
        className="rounded-xl border border-success/30 bg-success-soft px-4 py-3"
      >
        <p className="text-sm font-semibold text-success">
          {phase.path === "classic"
            ? "Tip sent as a classic payment"
            : "Tip recorded in the jar contract"}
        </p>

        <p className="mt-2 text-xs font-medium text-muted">Transaction hash</p>
        <p className="mt-0.5 break-all font-mono text-xs text-foreground/85">
          {phase.hash}
        </p>

        <a
          href={explorerTxUrl(phase.hash)}
          target="_blank"
          rel="noreferrer noopener"
          className="mt-2 inline-block text-sm font-medium text-accent underline underline-offset-2"
        >
          View on stellar.expert →
        </a>
      </div>
    );
  }

  // Every remaining phase is in-flight.
  const label = PENDING_LABELS[phase.kind] ?? "Working…";

  return (
    <div
      role="status"
      className="flex items-center gap-3 rounded-xl border border-border-subtle bg-surface px-4 py-3"
    >
      <span
        className="size-4 shrink-0 animate-spin rounded-full border-2 border-border-subtle border-t-accent"
        aria-hidden="true"
      />
      <p className="text-sm text-foreground/80">{label}</p>
    </div>
  );
}
