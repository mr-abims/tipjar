/**
 * The "direct tip" path — a plain classic Stellar payment.
 *
 * This is the simplest thing Stellar can do: one `payment` operation moving XLM
 * from the tipper to the recipient, with an optional text memo. No smart
 * contract is involved, the fee is a flat 100 stroops, and it settles in ~5
 * seconds.
 *
 * Flow:
 *   load account (sequence number)
 *     -> build transaction
 *     -> Freighter signs
 *     -> Horizon submits
 *
 * Contrast with sorobanTip.ts, which needs simulation, resource fees and result
 * polling to do the equivalent job on-chain.
 */

import {
  Asset,
  BASE_FEE,
  Memo,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import {
  MEMO_MAX_BYTES,
  stroopsToHorizonAmount,
  utf8ByteLength,
} from "./amounts";
import { NETWORK_PASSPHRASE, assertTestnet } from "./config";
import { describeHorizonError, loadAccount, submitClassic } from "./horizon";
import { signTransaction } from "./freighter";

export interface ClassicTipParams {
  /** Tipper's public key (the source account). */
  from: string;
  /** Recipient's public key. */
  to: string;
  /** Amount in stroops. */
  amountStroops: bigint;
  /** Optional memo — max 28 UTF-8 bytes. */
  message?: string;
  /** Passphrase reported by the wallet, checked against testnet. */
  networkPassphrase: string;
}

/**
 * Validate a memo before it reaches the SDK.
 *
 * MEMO_TEXT is capped at 28 **bytes**, not characters. A single emoji is 4
 * bytes and an accented letter is 2, so "hello 🎉🎉🎉🎉🎉" already overflows at
 * 11 visible characters. Checking here produces a clear message instead of an
 * opaque throw from deep inside the SDK.
 */
export function validateMemo(message: string): string | null {
  const bytes = utf8ByteLength(message);
  if (bytes > MEMO_MAX_BYTES) {
    return `Message is ${bytes} bytes; classic memos allow ${MEMO_MAX_BYTES}. Shorten it, or use the jar tip which has no such limit.`;
  }
  return null;
}

/**
 * Build, sign and submit a classic XLM payment.
 * @returns the transaction hash
 */
export async function sendClassicTip(
  params: ClassicTipParams,
): Promise<string> {
  const { from, to, amountStroops, message, networkPassphrase } = params;

  assertTestnet(networkPassphrase);

  if (amountStroops <= 0n) {
    throw new Error("Amount must be greater than zero.");
  }

  const trimmedMessage = message?.trim() ?? "";
  if (trimmedMessage) {
    const memoError = validateMemo(trimmedMessage);
    if (memoError) throw new Error(memoError);
  }

  // Loading the account is what supplies the sequence number. Each account has
  // a strictly incrementing sequence, and a transaction is only valid at
  // exactly one value — which is why this is fetched fresh on every send
  // rather than cached.
  const account = await loadAccount(from);

  const builder = new TransactionBuilder(account, {
    fee: BASE_FEE, // 100 stroops per operation
    networkPassphrase,
  }).addOperation(
    Operation.payment({
      destination: to,
      asset: Asset.native(),
      amount: stroopsToHorizonAmount(amountStroops),
    }),
  );

  if (trimmedMessage) {
    builder.addMemo(Memo.text(trimmedMessage));
  }

  // The transaction is invalid after this window, so a signature left pending
  // in the wallet cannot be replayed much later.
  const transaction = builder.setTimeout(120).build();

  const signedXdr = await signTransaction(transaction.toXDR(), {
    networkPassphrase,
    address: from,
  });

  try {
    return await submitClassic(signedXdr, networkPassphrase);
  } catch (error) {
    throw new Error(describeHorizonError(error));
  }
}

/**
 * Estimate the fee for a classic tip, in stroops.
 * One operation at the base fee — this is genuinely all it costs.
 */
export function estimateClassicFee(): bigint {
  return BigInt(BASE_FEE);
}

export { NETWORK_PASSPHRASE };
