"use client";

/**
 * Fetch and track the connected wallet's native XLM balance.
 *
 * Exposes `refresh` so the UI can re-read after a tip or a Friendbot top-up,
 * and distinguishes "unfunded" from "error" — an unfunded account is a normal
 * starting state on testnet, not a failure.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { getXlmBalance } from "@/lib/stellar/horizon";
import { spendableStroops } from "@/lib/stellar/amounts";

export interface BalanceState {
  /** Balance in stroops. Zero when unfunded. */
  stroops: bigint;
  /** Amount that can actually be sent, after reserve and fee buffer. */
  spendable: bigint;
  /** False when the account does not exist on the ledger yet. */
  funded: boolean;
  /** True during the first load only, so refreshes do not blank the UI. */
  loading: boolean;
  /** True during a background refresh. */
  refreshing: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

export function useBalance(address: string | null): BalanceState {
  const [stroops, setStroops] = useState(0n);
  const [funded, setFunded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Guards against a slow response for a previous address overwriting the
  // balance of the address the user has since switched to.
  const requestRef = useRef(0);

  const load = useCallback(
    async (isRefresh: boolean) => {
      const requestId = ++requestRef.current;

      if (!address) {
        setStroops(0n);
        setFunded(false);
        setError(null);
        setLoading(false);
        setRefreshing(false);
        return;
      }

      if (isRefresh) setRefreshing(true);
      else setLoading(true);

      try {
        const balance = await getXlmBalance(address);
        if (requestId !== requestRef.current) return;

        setStroops(balance.stroops);
        setFunded(balance.funded);
        setError(null);
      } catch (err) {
        if (requestId !== requestRef.current) return;
        setError(
          err instanceof Error ? err.message : "Could not load balance from Horizon.",
        );
      } finally {
        if (requestId === requestRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [address],
  );

  useEffect(() => {
    // Fetching remote data on mount is the legitimate use of an effect, and the
    // loading flag has to be set before the request goes out. The rule cannot
    // distinguish that from a render cascade, so it is disabled here rather
    // than contorting the hook around it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load(false);
  }, [load]);

  const refresh = useCallback(() => load(true), [load]);

  return {
    stroops,
    spendable: spendableStroops(stroops),
    funded,
    loading,
    refreshing,
    error,
    refresh,
  };
}
