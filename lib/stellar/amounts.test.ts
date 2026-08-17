/**
 * Tests for XLM amount conversion.
 *
 * Run with:  npm run test
 *
 * These matter more than they look. Every amount the user types crosses this
 * boundary on its way to the network, and a rounding slip here becomes a wrong
 * transfer that cannot be undone.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MEMO_MAX_BYTES,
  formatXlm,
  horizonAmountToStroops,
  spendableStroops,
  stroopsToHorizonAmount,
  stroopsToXlm,
  utf8ByteLength,
  xlmToStroops,
  // Node's test runner resolves ESM specifiers literally, so this needs the
  // explicit extension. TypeScript allows it because the project is noEmit.
} from "./amounts.ts";

describe("xlmToStroops", () => {
  it("converts whole numbers", () => {
    assert.equal(xlmToStroops("1"), 10_000_000n);
    assert.equal(xlmToStroops("100"), 1_000_000_000n);
  });

  it("converts decimals", () => {
    assert.equal(xlmToStroops("12.5"), 125_000_000n);
    assert.equal(xlmToStroops("0.1"), 1_000_000n);
    assert.equal(xlmToStroops("0.0000001"), 1n);
  });

  it("handles a leading decimal point", () => {
    assert.equal(xlmToStroops(".5"), 5_000_000n);
  });

  it("pads short fractions to seven places", () => {
    assert.equal(xlmToStroops("1.5"), 15_000_000n);
    assert.equal(xlmToStroops("1.05"), 10_500_000n);
  });

  it("keeps full precision on large amounts", () => {
    // Beyond 2^53 stroops, which is where a float-based implementation would
    // start silently rounding.
    assert.equal(xlmToStroops("1000000000.0000001"), 10_000_000_000_000_001n);
  });

  it("rejects more than seven decimal places", () => {
    assert.throws(() => xlmToStroops("1.00000001"), /7 decimal places/);
  });

  it("rejects zero and negatives", () => {
    assert.throws(() => xlmToStroops("0"), /greater than zero/);
    assert.throws(() => xlmToStroops("-1"), /positive number/);
  });

  it("rejects junk", () => {
    assert.throws(() => xlmToStroops(""), /Enter an amount/);
    assert.throws(() => xlmToStroops("abc"), /positive number/);
    assert.throws(() => xlmToStroops("1e5"), /positive number/);
    assert.throws(() => xlmToStroops("."), /positive number/);
  });
});

describe("stroopsToXlm", () => {
  it("round-trips through xlmToStroops", () => {
    for (const value of ["1", "12.5", "0.0000001", "999.9999999"]) {
      assert.equal(stroopsToXlm(xlmToStroops(value)), value);
    }
  });

  it("strips trailing zeros", () => {
    assert.equal(stroopsToXlm(10_000_000n), "1");
    assert.equal(stroopsToXlm(125_000_000n), "12.5");
  });

  it("handles zero and sub-unit amounts", () => {
    assert.equal(stroopsToXlm(0n), "0");
    assert.equal(stroopsToXlm(1n), "0.0000001");
  });
});

describe("stroopsToHorizonAmount", () => {
  it("always emits seven decimal places", () => {
    assert.equal(stroopsToHorizonAmount(10_000_000n), "1.0000000");
    assert.equal(stroopsToHorizonAmount(125_000_000n), "12.5000000");
    assert.equal(stroopsToHorizonAmount(1n), "0.0000001");
  });

  it("rejects non-positive amounts", () => {
    assert.throws(() => stroopsToHorizonAmount(0n), /greater than zero/);
  });
});

describe("horizonAmountToStroops", () => {
  it("parses Horizon's fixed-precision strings", () => {
    assert.equal(horizonAmountToStroops("1.0000000"), 10_000_000n);
    assert.equal(horizonAmountToStroops("10000.0000000"), 100_000_000_000n);
  });

  it("tolerates a missing fraction", () => {
    assert.equal(horizonAmountToStroops("5"), 50_000_000n);
  });
});

describe("formatXlm", () => {
  it("groups thousands", () => {
    assert.equal(formatXlm(100_000_000_000n), "10,000");
  });

  it("clips to the requested precision", () => {
    assert.equal(formatXlm(125_500_000n, 2), "12.55");
    assert.equal(formatXlm(10_000_001n, 2), "1");
  });
});

describe("spendableStroops", () => {
  it("holds back the reserve and a fee buffer", () => {
    // 100 XLM minus 1 XLM reserve minus 0.1 XLM buffer.
    assert.equal(spendableStroops(1_000_000_000n), 989_000_000n);
  });

  it("never goes negative", () => {
    assert.equal(spendableStroops(0n), 0n);
    assert.equal(spendableStroops(5_000_000n), 0n);
  });
});

describe("utf8ByteLength", () => {
  it("counts bytes, not characters", () => {
    assert.equal(utf8ByteLength("hello"), 5);
    // An emoji is four bytes, so it costs four of the 28 memo bytes.
    assert.equal(utf8ByteLength("🎉"), 4);
    assert.equal(utf8ByteLength("café"), 5);
  });

  it("shows how few emoji fit in a classic memo", () => {
    const sevenEmoji = "🎉".repeat(7);
    assert.equal(utf8ByteLength(sevenEmoji), 28);
    assert.ok(utf8ByteLength("🎉".repeat(8)) > MEMO_MAX_BYTES);
  });
});
