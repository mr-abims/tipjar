"use client";

/**
 * Tip Jar — the whole app on one page.
 *
 * This is a client component because everything below it depends on wallet
 * state, which only exists in the browser.
 */

import { useCallback, useState } from "react";
import { ConnectButton } from "@/components/ConnectButton";
import { NetworkBanner } from "@/components/NetworkBanner";
import { BalanceCard } from "@/components/BalanceCard";
import { TipForm } from "@/components/TipForm";
import { TipFeed } from "@/components/TipFeed";
import { OwnerPanel } from "@/components/OwnerPanel";
import { useWallet } from "@/lib/hooks/useWallet";
import { useBalance } from "@/lib/hooks/useBalance";

export default function Home() {
  const { address } = useWallet();
  const balance = useBalance(address);

  // Bumped after any confirmed transaction to re-read on-chain state.
  const [refreshKey, setRefreshKey] = useState(0);
  const refreshChainState = useCallback(() => {
    setRefreshKey((key) => key + 1);
  }, []);

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-8 sm:py-12">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Tip Jar</h1>
          <p className="mt-1 text-sm text-muted">
            Two ways to send XLM on Stellar Testnet — a classic payment, or a
            smart contract that remembers.
          </p>
        </div>

        <ConnectButton />
      </header>

      <NetworkBanner />

      <BalanceCard balance={balance} />

      <TipForm balance={balance} onTipConfirmed={refreshChainState} />

      <OwnerPanel refreshKey={refreshKey} onWithdrawn={refreshChainState} />

      <TipFeed refreshKey={refreshKey} />

      <footer className="mt-auto border-t border-border-subtle pt-5">
        <p className="text-xs leading-relaxed text-muted">
          Running on Stellar Testnet. The XLM here has no value — fund your
          wallet from Friendbot and experiment freely. Built with Freighter,
          Horizon and Soroban.
        </p>
      </footer>
    </div>
  );
}
