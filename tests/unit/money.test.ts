import { describe, expect, it } from "vitest";
import { formatCents, minimumChargeableQuantity, orderTotalCents, usdToMicros } from "@/lib/money";
import { priceMicros, quoteTotal } from "@/lib/published-prices";

/*
 * SMM-E2E-02: one calculation for every total a customer sees or pays (lib/money). These pin the rounding rule
 * (exact integers, rounded once, half-up to the cent) and the minimum-quantity floor.
 */

/** Reference: the same rule with exact rational arithmetic, written independently. */
const reference = (priceMicros: number, qty: number) => {
  const tenthsOfMicroCents = BigInt(priceMicros) * BigInt(qty); // micros × qty = total in 1/1000 micro-dollars
  const d = BigInt(10_000_000); // per 1,000 units × 10,000 micros per cent
  const whole = tenthsOfMicroCents / d;
  const rest = tenthsOfMicroCents % d;
  return Number(rest * BigInt(2) >= d ? whole + BigInt(1) : whole);
};

describe("order totals (lib/money)", () => {
  it("rounds fractional cents once, half-up", () => {
    expect(orderTotalCents("per1000", 3_480_000, 1_001)).toBe(348); // $3.48348
    expect(orderTotalCents("per1000", 84_000, 12_345)).toBe(104); // $1.03698
    expect(orderTotalCents("per1000", 1_235_000, 1_000)).toBe(124); // exactly 123.5¢ → 124¢
    expect(orderTotalCents("per1000", 1_234_999, 1_000)).toBe(123); // 123.4999¢ → 123¢
    expect(orderTotalCents("per1000", 40_000, 125)).toBe(1); // exactly 0.5¢ → 1¢
    expect(orderTotalCents("per1000", 40_000, 124)).toBe(0); // 0.496¢ → 0¢ (refused when ordering)
    expect(orderTotalCents("unit", 5_000, 1)).toBe(1); // 0.5¢
    expect(orderTotalCents("unit", 15_000, 3)).toBe(5); // 4.5¢
    expect(orderTotalCents("fixed", 49_990_000, 1)).toBe(4_999);
  });

  it("is exact where floating point is not", () => {
    // 0.1 + 0.2 style traps: $0.07 per 1,000 × 1,500 = 10.5¢; float math gives 10.499999…
    expect(0.07 * 1_500 * 100 / 1000).not.toBe(10.5);
    expect(orderTotalCents("per1000", usdToMicros(0.07), 1_500)).toBe(11);
    // Large quantities never drift.
    expect(orderTotalCents("per1000", 3_333_333, 9_000_000)).toBe(3_000_000);
    expect(orderTotalCents("per1000", 999_999_999, 100_000_000)).toBe(9_999_999_990);
  });

  it("matches an independent exact reference across many prices and quantities", () => {
    const prices = [8_000, 21_000, 40_000, 84_000, 98_000, 260_000, 390_000, 560_000, 1_000_000, 2_280_000, 3_280_000, 3_480_000, 3_960_000, 6_250_000, 13_860_000, 31_760_000];
    for (const p of prices) for (let q = 1; q <= 30_000; q += 37) expect(orderTotalCents("per1000", p, q)).toBe(reference(p, q));
  });

  it("refuses invalid inputs instead of guessing", () => {
    expect(() => orderTotalCents("per1000", 0, 10)).toThrow(RangeError);
    expect(() => orderTotalCents("per1000", 1.5, 10)).toThrow(RangeError);
    expect(() => orderTotalCents("per1000", 100, 0)).toThrow(RangeError);
    expect(() => orderTotalCents("per1000", 100, 10.5)).toThrow(RangeError);
    expect(() => orderTotalCents("fee", 100, 10)).toThrow(RangeError);
  });
});

describe("minimum chargeable quantity", () => {
  it("is the first quantity that costs at least 1¢, for every price", () => {
    for (const p of [1, 7, 8_000, 21_000, 40_000, 84_000, 98_000, 260_000, 999_999, 1_000_000, 5_000_000, 10_000_000, 31_760_000]) {
      const q = minimumChargeableQuantity("per1000", p);
      expect(orderTotalCents("per1000", p, q)).toBeGreaterThanOrEqual(1);
      if (q > 1) expect(orderTotalCents("per1000", p, q - 1)).toBe(0);
    }
    expect(minimumChargeableQuantity("per1000", 40_000)).toBe(125); // X views at $0.04 per 1,000
    expect(minimumChargeableQuantity("per1000", 84_000)).toBe(60); // $0.084 per 1,000
    expect(minimumChargeableQuantity("unit", 5_000)).toBe(1);
    expect(minimumChargeableQuantity("fixed", 1)).toBe(1);
  });
});

describe("what customers see equals what is charged", () => {
  it("the price pop-up and order page format the server's cents", () => {
    // The pop-up's example totals and the order page both call orderTotalCents, then format whole cents.
    expect(quoteTotal(3_480_000, 1_001)).toBe("$3.48");
    expect(quoteTotal(84_000, 12_345)).toBe("$1.04");
    expect(quoteTotal(40_000, 1_000)).toBe("$0.04");
    expect(quoteTotal(13_860_000, 100_000)).toBe("$1,386.00");
    expect(formatCents(0)).toBe("$0.00");
    expect(formatCents(-348)).toBe("−$3.48");
  });

  it("a published dollar amount converts back to the exact stored micros", () => {
    for (const micros of [8_000, 21_000, 40_000, 84_000, 98_000, 3_480_000, 6_250_000, 13_860_000, 31_760_000]) {
      expect(usdToMicros(micros / 1_000_000)).toBe(micros);
      expect(priceMicros({ amount: micros / 1_000_000 })).toBe(micros);
    }
    expect(priceMicros({ amount: 0.04, micros: 40_000 })).toBe(40_000);
  });
});
