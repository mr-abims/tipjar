"use client";

/**
 * Wallet connection state.
 *
 * Two Next.js-specific hazards are handled here:
 *
 * 1. **Hydration.** Freighter lives in the browser, so wallet state cannot
 *    exist during server rendering. Rendering a connected address on the server
 *    and a disconnected one on the client produces a hydration mismatch. Every
 *    consumer therefore waits on `ready`, which only flips true after mount.
 *
 * 2. **Disconnect.** Freighter has no `disconnect()` method — a site's approval
 *    is revoked from within the extension, not by the page. "Disconnect" here
 *    means forgetting the session locally: clear state and set a flag so the
 *    session is not silently restored on the next reload.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  connect as freighterConnect,
  getAddress,
  getNetwork,
  isAppAllowed,
  isFreighterInstalled,
  watchWallet,
} from "@/lib/stellar/freighter";
import { NETWORK_PASSPHRASE } from "@/lib/stellar/config";

/** localStorage key recording a deliberate disconnect. */
const DISCONNECTED_KEY = "tipjar:disconnected";

export interface WalletState {
  /** True once the client has mounted and the initial check has run. */
  ready: boolean;
  /** Connected public key, or null. */
  address: string | null;
  /** Network name reported by the wallet, e.g. "TESTNET". */
  network: string | null;
  /** Network passphrase reported by the wallet. */
  networkPassphrase: string | null;
  /** True when the wallet is on testnet. */
  onTestnet: boolean;
  /** True while a connect attempt is in flight. */
  connecting: boolean;
  /** Whether the Freighter extension was detected. */
  installed: boolean;
  /** Last connection error, if any. */
  error: string | null;
  connect: () => Promise<void>;
  disconnect: () => void;
}

const WalletContext = createContext<WalletState | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [address, setAddress] = useState<string | null>(null);
  const [network, setNetwork] = useState<string | null>(null);
  const [networkPassphrase, setNetworkPassphrase] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Tracks a deliberate disconnect so the restore effect does not immediately
  // reconnect a user who just asked to be logged out.
  const disconnectedRef = useRef(false);

  /** Pull the current network from the wallet into state. */
  const refreshNetwork = useCallback(async () => {
    try {
      const info = await getNetwork();
      setNetwork(info.network);
      setNetworkPassphrase(info.networkPassphrase);
    } catch {
      setNetwork(null);
      setNetworkPassphrase(null);
    }
  }, []);

  // Initial mount: detect the extension and silently restore an existing
  // session. `getAddress` does not prompt, so this never pops a dialog.
  useEffect(() => {
    let cancelled = false;

    (async () => {
      const hasExtension = await isFreighterInstalled();
      if (cancelled) return;
      setInstalled(hasExtension);

      const wasDisconnected =
        typeof window !== "undefined" &&
        window.localStorage.getItem(DISCONNECTED_KEY) === "1";
      disconnectedRef.current = wasDisconnected;

      if (hasExtension && !wasDisconnected && (await isAppAllowed())) {
        const existing = await getAddress();
        if (!cancelled && existing) {
          setAddress(existing);
          await refreshNetwork();
        }
      }

      if (!cancelled) setReady(true);
    })();

    return () => {
      cancelled = true;
    };
  }, [refreshNetwork]);

  // Watch for the user switching accounts or networks inside the extension.
  // Without this the app keeps showing a stale address and builds transactions
  // the wallet will then refuse to sign.
  useEffect(() => {
    if (!address) return;

    const unwatch = watchWallet((change) => {
      setAddress((current) => (change.address ? change.address : current));
      setNetwork(change.network);
      setNetworkPassphrase(change.networkPassphrase);
    });

    // Stopping the poller on unmount is essential — it otherwise keeps running
    // and firing setState on an unmounted tree.
    return unwatch;
  }, [address]);

  const connect = useCallback(async () => {
    setConnecting(true);
    setError(null);

    try {
      const pubkey = await freighterConnect();
      setAddress(pubkey);
      await refreshNetwork();

      disconnectedRef.current = false;
      window.localStorage.removeItem(DISCONNECTED_KEY);
      setInstalled(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not connect to Freighter.");
    } finally {
      setConnecting(false);
    }
  }, [refreshNetwork]);

  const disconnect = useCallback(() => {
    setAddress(null);
    setNetwork(null);
    setNetworkPassphrase(null);
    setError(null);

    disconnectedRef.current = true;
    window.localStorage.setItem(DISCONNECTED_KEY, "1");
  }, []);

  const value = useMemo<WalletState>(
    () => ({
      ready,
      address,
      network,
      networkPassphrase,
      onTestnet: networkPassphrase === NETWORK_PASSPHRASE,
      connecting,
      installed,
      error,
      connect,
      disconnect,
    }),
    [
      ready,
      address,
      network,
      networkPassphrase,
      connecting,
      installed,
      error,
      connect,
      disconnect,
    ],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletState {
  const context = useContext(WalletContext);
  if (!context) {
    throw new Error("useWallet must be used inside a <WalletProvider>.");
  }
  return context;
}
