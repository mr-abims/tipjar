/**
 * XLM amount conversion.
 *
 * XLM has exactly 7 decimal places. The smallest unit is a "stroop":
 *   1 XLM = 10,000,000 stroops
 *
 * All conversion here goes through `BigInt` and string manipulation. Floating
 * point is never used, because IEEE-754 doubles cannot represent most decimal
 * fractions exactly and silently lose stroops on large amounts:
 *   0.1 + 0.2 === 0.30000000000000004
 *
 * Two representations are in play:
 *   - Classic payments (Horizon) take a **decimal string**, e.g. "12.5000000"
 *   - Soroban contracts take **i128 stroops**, e.g. 125000000n
 */

/** Number of decimal places in XLM. */
export const XLM_DECIMALS = 7;

/** Stroops in one XLM. */
export const STROOPS_PER_XLM = 10_000_000n;

/**
 * Parse a user-entered decimal XLM string into stroops.
 *
 * @throws if the input is not a valid non-negative decimal, or has more than
 *         7 decimal places (which would silently lose precision).
 */
export function xlmToStroops(xlm: string): bigint {
  const trimmed = xlm.trim();

  if (trimmed === "") {
    throw new Error("Enter an amount.");
  }

  // Reject anything that is not a plain non-negative decimal. In particular
  // this rejects scientific notation, signs, and stray characters.
  if (!/^\d*\.?\d*$/.test(trimmed) || trimmed === ".") {
    throw new Error("Amount must be a positive number, e.g. 12.5");
  }

  const [wholePart = "", fracPart = ""] = trimmed.split(".");

  if (fracPart.length > XLM_DECIMALS) {
    throw new Error(`XLM supports at most ${XLM_DECIMALS} decimal places.`);
  }

  // Right-pad the fraction to exactly 7 digits, then treat the whole thing as
  // an integer number of stroops.
  const paddedFrac = fracPart.padEnd(XLM_DECIMALS, "0");
  const stroops = BigInt(`${wholePart || "0"}${paddedFrac}`);

  if (stroops <= 0n) {
    throw new Error("Amount must be greater than zero.");
  }

  return stroops;
}

/**
 * Format stroops as a decimal XLM string with trailing zeros removed.
 * 125000000n -> "12.5",  10000000n -> "1",  1n -> "0.0000001"
 */
export function stroopsToXlm(stroops: bigint): string {
  const negative = stroops < 0n;
  const abs = negative ? -stroops : stroops;

  const whole = abs / STROOPS_PER_XLM;
  const frac = abs % STROOPS_PER_XLM;

  let result: string;
  if (frac === 0n) {
    result = whole.toString();
  } else {
    // Zero-pad the fraction to 7 digits, then trim meaningless trailing zeros.
    const fracStr = frac.toString().padStart(XLM_DECIMALS, "0").replace(/0+$/, "");
    result = `${whole}.${fracStr}`;
  }

  return negative ? `-${result}` : result;
}

/**
 * Convert stroops into the fixed 7-decimal string Horizon expects for a
 * classic payment operation amount.
 */
export function stroopsToHorizonAmount(stroops: bigint): string {
  if (stroops <= 0n) {
    throw new Error("Amount must be greater than zero.");
  }
  const whole = stroops / STROOPS_PER_XLM;
  const frac = stroops % STROOPS_PER_XLM;
  return `${whole}.${frac.toString().padStart(XLM_DECIMALS, "0")}`;
}

/**
 * Parse a Horizon balance string (always 7 decimals) into stroops.
 * Horizon is the source of truth here, so this is lenient about format but
 * still avoids floating point.
 */
export function horizonAmountToStroops(amount: string): bigint {
  const [whole = "0", frac = ""] = amount.trim().split(".");
  return BigInt(`${whole}${frac.padEnd(XLM_DECIMALS, "0").slice(0, XLM_DECIMALS)}`);
}

/**
 * Format stroops for display, grouping thousands and showing at most
 * `maxDecimals` places. Purely cosmetic — never feed this back into a
 * transaction.
 */
export function formatXlm(stroops: bigint, maxDecimals = 7): string {
  const plain = stroopsToXlm(stroops);
  const [whole, frac] = plain.split(".");

  const groupedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  if (!frac) return groupedWhole;

  const clipped = frac.slice(0, maxDecimals).replace(/0+$/, "");
  return clipped ? `${groupedWhole}.${clipped}` : groupedWhole;
}

/**
 * The base reserve a classic account must always keep on hand.
 *
 * Stellar requires a minimum balance of (2 + subentries) x 0.5 XLM. A plain
 * account with no trustlines therefore needs 1 XLM, and we keep a little extra
 * back for the transaction fee so "Tip max" never produces a failing tx.
 */
export const MIN_ACCOUNT_RESERVE_STROOPS = 10_000_000n; // 1 XLM
export const FEE_BUFFER_STROOPS = 1_000_000n; // 0.1 XLM

/** How much of a balance is actually spendable, after reserve and fee buffer. */
export function spendableStroops(balanceStroops: bigint): bigint {
  const spendable =
    balanceStroops - MIN_ACCOUNT_RESERVE_STROOPS - FEE_BUFFER_STROOPS;
  return spendable > 0n ? spendable : 0n;
}

/**
 * Byte length of a string when UTF-8 encoded.
 * Classic transaction memos are capped at 28 **bytes**, not characters, so an
 * emoji or accented character can blow the limit well before 28 keystrokes.
 */
export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/** Maximum size of a classic MEMO_TEXT payload, in bytes. */
export const MEMO_MAX_BYTES = 28;
