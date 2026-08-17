"use client";

/**
 * Wallet connect / disconnect control.
 *
 * Renders a stable placeholder until `ready` is true. Wallet state does not
 * exist during server rendering, so painting a real state before mount would
 * cause a hydration mismatch.
 */

import { useState } from "react";
import { useWallet } from "@/lib/hooks/useWallet";
import { explorerAccountUrl, truncateAddress } from "@/lib/stellar/config";

export function ConnectButton() {
  const { ready, address, connecting, installed, error, connect, disconnect } =
    useWallet();
  const [copied, setCopied] = useState(false);

  async function copyAddress() {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard access can be blocked; the address is visible regardless.
    }
  }

  // Placeholder with the same dimensions as the real button, so the layout
  // does not shift once the client takes over.
  if (!ready) {
    return (
      <div
        className="h-10 w-36 animate-pulse rounded-lg bg-surface-muted"
        aria-hidden="true"
      />
    );
  }

  if (!installed) {
    return (
      <a
        href="https://www.freighter.app/"
        target="_blank"
        rel="noreferrer noopener"
        className="inline-flex h-10 items-center rounded-lg border border-border-subtle bg-surface px-4 text-sm font-medium transition-colors hover:bg-surface-muted"
      >
        Install Freighter
      </a>
    );
  }

  if (!address) {
    return (
      <div className="flex flex-col items-end gap-1">
        <button
          type="button"
          onClick={connect}
          disabled={connecting}
          className="inline-flex h-10 items-center rounded-lg bg-accent px-4 text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {connecting ? "Connecting…" : "Connect wallet"}
        </button>
        {error ? (
          <p className="max-w-xs text-right text-xs text-danger">{error}</p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <div className="flex h-10 items-center gap-2 rounded-lg border border-border-subtle bg-surface px-3">
        <span
          className="size-2 rounded-full bg-success"
          aria-hidden="true"
        />
        <button
          type="button"
          onClick={copyAddress}
          title={address}
          className="font-mono text-sm text-foreground transition-opacity hover:opacity-70"
        >
          {copied ? "Copied" : truncateAddress(address)}
        </button>
        <a
          href={explorerAccountUrl(address)}
          target="_blank"
          rel="noreferrer noopener"
          className="text-xs text-muted underline underline-offset-2 hover:text-foreground"
        >
          View
        </a>
      </div>

      <button
        type="button"
        onClick={disconnect}
        className="inline-flex h-10 items-center rounded-lg border border-border-subtle px-3 text-sm font-medium text-muted transition-colors hover:bg-surface-muted hover:text-foreground"
      >
        Disconnect
      </button>
    </div>
  );
}
