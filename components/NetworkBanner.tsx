"use client";


import { useWallet } from "@/lib/hooks/useWallet";

export function NetworkBanner() {
  const { ready, address, network, onTestnet } = useWallet();

  if (!ready || !address || onTestnet) return null;

  return (
    <div
      role="alert"
      className="rounded-xl border border-warning/40 bg-warning-soft px-4 py-3"
    >
      <p className="text-sm font-semibold text-warning">
        Wrong network{network ? `: ${network}` : ""}
      </p>
      <p className="mt-1 text-sm text-foreground/80">
        This app only works on Stellar Testnet. Open Freighter, use the network
        dropdown at the top to select <strong>Testnet</strong>, then return here.
        Tipping stays disabled until you do.
      </p>
    </div>
  );
}
