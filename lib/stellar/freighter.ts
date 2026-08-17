/**
 * Typed wrapper around @stellar/freighter-api (v6).
 *
 * ## Why this file exists
 *
 * Freighter's API does **not** throw on failure. Every method resolves to its
 * value object *merged with* an optional `error` field:
 *
 *   requestAccess() => Promise<{ address: string } & { error?: FreighterApiError }>
 *   signTransaction(xdr, opts)
 *     => Promise<{ signedTxXdr: string; signerAddress: string } & { error?: ... }>
 *
 * So a bare `try/catch` catches nothing and you end up passing `undefined`
 * downstream, surfacing as a confusing failure much later. Each function below
 * checks `.error` explicitly and throws a real `Error`, which lets callers use
 * ordinary try/catch and lets React error states stay simple.
 *
 * Everything here is browser-only — Freighter is a browser extension and the
 * module touches `window`. Import it from client components only.
 */

import freighter from "@stellar/freighter-api";

/** Raised when Freighter reports an error or is unavailable. */
export class FreighterError extends Error {
  readonly code?: number;

  constructor(message: string, code?: number) {
    super(message);
    this.name = "FreighterError";
    this.code = code;
  }
}

/**
 * Freighter's error objects carry a `message` and a numeric `code`.
 * Unwrap them into a thrown FreighterError, or return the payload untouched.
 */
function unwrap<T extends { error?: unknown }>(result: T, context: string): T {
  const err = result?.error as { message?: string; code?: number } | undefined;

  if (err) {
    const detail = err.message ?? "Unknown wallet error";
    throw new FreighterError(`${context}: ${detail}`, err.code);
  }

  return result;
}

/** True when the Freighter extension is installed and reachable. */
export async function isFreighterInstalled(): Promise<boolean> {
  try {
    const result = await freighter.isConnected();
    // A missing extension surfaces as an error rather than isConnected:false,
    // so treat any error here as "not installed" instead of propagating.
    if (result.error) return false;
    return result.isConnected;
  } catch {
    return false;
  }
}

/**
 * True when the user has already granted this site access.
 * Lets the app silently restore a session on reload without popping the
 * Freighter approval dialog on every visit.
 */
export async function isAppAllowed(): Promise<boolean> {
  try {
    const result = await freighter.isAllowed();
    if (result.error) return false;
    return result.isAllowed;
  } catch {
    return false;
  }
}

/**
 * Prompt the user to connect. Opens the Freighter approval dialog the first
 * time; returns immediately on subsequent calls once allowed.
 *
 * @returns the connected public key (G...)
 */
export async function connect(): Promise<string> {
  const installed = await isFreighterInstalled();
  if (!installed) {
    throw new FreighterError(
      "Freighter extension not detected. Install it from freighter.app, then reload this page.",
    );
  }

  const result = unwrap(await freighter.requestAccess(), "Could not connect");

  if (!result.address) {
    throw new FreighterError("Freighter returned an empty address.");
  }

  return result.address;
}

/**
 * Read the currently selected address without prompting.
 * Returns null when the site is not yet authorised or the wallet is locked.
 */
export async function getAddress(): Promise<string | null> {
  try {
    const result = await freighter.getAddress();
    if (result.error || !result.address) return null;
    return result.address;
  } catch {
    return null;
  }
}

export interface NetworkInfo {
  network: string;
  networkPassphrase: string;
}

/** Read the network Freighter is currently pointed at. */
export async function getNetwork(): Promise<NetworkInfo> {
  const result = unwrap(await freighter.getNetwork(), "Could not read network");
  return {
    network: result.network,
    networkPassphrase: result.networkPassphrase,
  };
}

/**
 * Ask Freighter to sign a transaction envelope.
 *
 * Passing `address` pins the signature to a specific account, so if the user
 * switches accounts mid-flow the wallet refuses rather than silently signing
 * with the wrong key. Passing `networkPassphrase` does the same for networks.
 *
 * @param xdr base64 transaction envelope
 * @returns the signed envelope, still base64
 */
export async function signTransaction(
  xdr: string,
  opts: { networkPassphrase: string; address: string },
): Promise<string> {
  const result = unwrap(
    await freighter.signTransaction(xdr, {
      networkPassphrase: opts.networkPassphrase,
      address: opts.address,
    }),
    "Signing failed",
  );

  if (!result.signedTxXdr) {
    throw new FreighterError("Freighter returned an empty signed transaction.");
  }

  return result.signedTxXdr;
}

/**
 * True when the thrown error is the user clicking "Reject" in Freighter.
 * Callers use this to show a calm "cancelled" state instead of a red error.
 */
export function isUserRejection(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const message = error.message.toLowerCase();
  return (
    message.includes("declined") ||
    message.includes("rejected") ||
    message.includes("denied") ||
    message.includes("user rejected")
  );
}

export interface WalletChange {
  address: string;
  network: string;
  networkPassphrase: string;
}

/**
 * Subscribe to account and network changes in Freighter.
 *
 * The extension has no event emitter, so `WatchWalletChanges` polls on an
 * interval and invokes the callback whenever the address or network differs
 * from the last observed value.
 *
 * @param onChange called on every observed change
 * @param timeout poll interval in milliseconds
 * @returns an unsubscribe function — always call it from a useEffect cleanup,
 *          otherwise the poller keeps running after the component unmounts.
 */
export function watchWallet(
  onChange: (change: WalletChange) => void,
  timeout = 3000,
): () => void {
  const watcher = new freighter.WatchWalletChanges(timeout);

  watcher.watch((params) => {
    // The callback also fires with an error field if the wallet becomes
    // unreachable; ignore those ticks rather than spamming the UI.
    if (params.error) return;

    onChange({
      address: params.address,
      network: params.network,
      networkPassphrase: params.networkPassphrase,
    });
  });

  return () => watcher.stop();
}
