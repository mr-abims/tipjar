/**
 * Horizon (classic Stellar) access: account lookup, XLM balance, funding.
 *
 * Horizon is the REST API over classic Stellar state — accounts, balances,
 * payments and history. It is a different service from the Soroban RPC used
 * for smart contracts (see sorobanTip.ts).
 */

import { Horizon } from "@stellar/stellar-sdk";
import { FRIENDBOT_URL, HORIZON_URL } from "./config";
import { horizonAmountToStroops } from "./amounts";

/** Shared Horizon client. */
export const horizon = new Horizon.Server(HORIZON_URL);

/**
 * Raised when an account does not exist on the network yet.
 *
 * On Stellar an address is just a keypair until someone funds it — an unfunded
 * address has no ledger entry at all, and Horizon answers 404. This is an
 * expected state for a new wallet, not a bug, so it gets its own error type and
 * the UI offers Friendbot instead of showing a failure.
 */
export class AccountNotFoundError extends Error {
  readonly address: string;

  constructor(address: string) {
    super("Account not found on testnet. It needs to be funded before use.");
    this.name = "AccountNotFoundError";
    this.address = address;
  }
}

/** True when a Horizon rejection is a 404. */
function isNotFound(error: unknown): boolean {
  const status =
    (error as { response?: { status?: number } })?.response?.status ??
    (error as { status?: number })?.status;
  return status === 404;
}

/**
 * Load an account record from Horizon.
 * @throws AccountNotFoundError when the account is not funded yet.
 */
export async function loadAccount(
  address: string,
): Promise<Horizon.AccountResponse> {
  try {
    return await horizon.loadAccount(address);
  } catch (error) {
    if (isNotFound(error)) {
      throw new AccountNotFoundError(address);
    }
    throw error;
  }
}

export interface BalanceInfo {
  /** Native XLM balance in stroops. */
  stroops: bigint;
  /** Number of subentries — each one raises the account's minimum balance. */
  subentryCount: number;
  /** Whether the account exists on the ledger at all. */
  funded: boolean;
}

/**
 * Fetch the native XLM balance for an address.
 *
 * Returns `funded: false` with a zero balance for accounts that do not exist
 * yet, rather than throwing, so the UI can render a "fund me" state inline.
 */
export async function getXlmBalance(address: string): Promise<BalanceInfo> {
  try {
    const account = await loadAccount(address);

    // An account's `balances` array holds one entry per asset it holds.
    // Native XLM is the entry with asset_type "native"; it is always present.
    const native = account.balances.find(
      (balance) => balance.asset_type === "native",
    );

    return {
      stroops: native ? horizonAmountToStroops(native.balance) : 0n,
      subentryCount: account.subentry_count,
      funded: true,
    };
  } catch (error) {
    if (error instanceof AccountNotFoundError) {
      return { stroops: 0n, subentryCount: 0, funded: false };
    }
    throw error;
  }
}

/**
 * Fund a testnet account using Friendbot.
 *
 * Friendbot is a testnet-only faucet that creates the account and seeds it with
 * 10,000 XLM. It is idempotent per account — asking twice returns an error
 * because the account already exists, which we surface plainly.
 */
export async function fundWithFriendbot(address: string): Promise<void> {
  const response = await fetch(
    `${FRIENDBOT_URL}?addr=${encodeURIComponent(address)}`,
  );

  if (!response.ok) {
    // Friendbot returns JSON with a detail field on failure.
    let detail = `Friendbot returned ${response.status}`;
    try {
      const body = (await response.json()) as {
        detail?: string;
        title?: string;
      };
      detail = body.detail ?? body.title ?? detail;
    } catch {
      // Non-JSON body — keep the status-code message.
    }

    if (detail.toLowerCase().includes("already")) {
      throw new Error("This account is already funded.");
    }

    throw new Error(`Funding failed. ${detail}`);
  }
}

/**
 * Submit a signed classic transaction envelope.
 * @returns the transaction hash
 */
export async function submitClassic(
  signedXdr: string,
  networkPassphrase: string,
): Promise<string> {
  const { TransactionBuilder } = await import("@stellar/stellar-sdk");
  const tx = TransactionBuilder.fromXDR(signedXdr, networkPassphrase);
  const result = await horizon.submitTransaction(tx);
  return result.hash;
}

/**
 * Turn a Horizon submission failure into something a human can act on.
 *
 * Horizon reports failures as `result_codes` on the error response, e.g.
 * `tx_insufficient_balance` or `op_no_destination`. Surfacing the raw code is
 * unhelpful, so map the common ones a tipping flow can actually hit.
 */
export function describeHorizonError(error: unknown): string {
  const extras = (
    error as {
      response?: {
        data?: {
          extras?: {
            result_codes?: { transaction?: string; operations?: string[] };
          };
        };
      };
    }
  )?.response?.data?.extras;

  const txCode = extras?.result_codes?.transaction;
  const opCodes = extras?.result_codes?.operations ?? [];

  const opMessages: Record<string, string> = {
    op_underfunded: "Not enough XLM to cover that tip plus the account reserve.",
    op_no_destination:
      "The destination account does not exist on testnet yet. It must be funded first.",
    op_line_full: "The destination cannot receive that amount.",
    op_malformed: "The destination address or amount is invalid.",
  };

  for (const code of opCodes) {
    if (opMessages[code]) return opMessages[code];
  }

  const txMessages: Record<string, string> = {
    tx_insufficient_balance:
      "Not enough XLM to cover the transaction fee and account reserve.",
    tx_bad_seq: "Transaction sequence out of date. Please try again.",
    tx_too_late: "The transaction expired before it reached the network. Try again.",
    tx_no_source_account: "Your account does not exist on testnet yet. Fund it first.",
    tx_failed: "The transaction was rejected by the network.",
  };

  if (txCode && txMessages[txCode]) return txMessages[txCode];
  if (txCode) return `Transaction failed (${txCode}).`;

  if (error instanceof Error) return error.message;
  return "The transaction could not be submitted.";
}
