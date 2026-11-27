import { describe, expect, it } from "vitest";
import { applyBp, contributionProfit, fitsBudget, friendDiscount, type OrderFinancials, referrerCredit } from "@/lib/benefits";

/* REF-03 draft benefit calculations: integer cents, rounding down, nothing guessed. */

const FRIEND = { rateBp: 500, capCents: 200, minOrderCents: 0 }; // 5% off, capped at $2 (minimum not decided in the seed: tested separately)
const REFERRER = { rateBp: 1000, capCents: 500, minOrderCents: 0, minMarginBp: 1000 }; // 10% of contribution, $5 cap
const full = (o: Partial<OrderFinancials> = {}): OrderFinancials => ({ grossCents: 2000, fulfillmentCostCents: 900, feesCents: 100, discountsCents: 0, refundsCents: 0, ...o });

describe("exact arithmetic", () => {
  it("rounds down in integer cents", () => {
    expect(applyBp(1999, 500)).toBe(99); // 99.95 -> 99
    expect(applyBp(1, 500)).toBe(0);
    expect(applyBp(9_007_199_254_740, 1000)).toBe(900_719_925_474); // no floating-point drift on large amounts
  });
});

describe("friend discount (5%, $2 cap, first purchase, no stacking)", () => {
  it("is 5% of the subtotal, capped at $2", () => {
    expect(friendDiscount(FRIEND, 2000, false)).toMatchObject({ ok: true, amountCents: 100 });
    expect(friendDiscount(FRIEND, 10_000, false)).toMatchObject({ ok: true, amountCents: 200 });
    expect(friendDiscount(FRIEND, 100_000, false)).toMatchObject({ ok: true, amountCents: 200, detail: { uncappedCents: 5000 } });
  });
  it("never stacks, and needs a decided minimum order", () => {
    expect(friendDiscount(FRIEND, 2000, true)).toEqual({ ok: false, reason: "stacking" });
    expect(friendDiscount({ ...FRIEND, minOrderCents: null }, 2000, false)).toEqual({ ok: false, reason: "minimum_not_set" });
    expect(friendDiscount({ ...FRIEND, minOrderCents: 2500 }, 2000, false)).toEqual({ ok: false, reason: "below_minimum" });
    expect(friendDiscount(FRIEND, null, false)).toMatchObject({ ok: false, reason: "missing_inputs" });
  });
});

describe("contribution profit", () => {
  it("subtracts discounts, refunds, fulfilment cost and fees", () => {
    expect(contributionProfit(full())).toEqual({ ok: true, netRevenueCents: 2000, contributionCents: 1000 });
    expect(contributionProfit(full({ discountsCents: 100, refundsCents: 200 }))).toEqual({ ok: true, netRevenueCents: 1700, contributionCents: 700 });
  });
  it("refuses to guess: any unknown input blocks it", () => {
    expect(contributionProfit(full({ fulfillmentCostCents: null }))).toEqual({ ok: false, missing: ["fulfillmentCostCents"] });
    expect(contributionProfit(full({ feesCents: null, discountsCents: null }))).toEqual({ ok: false, missing: ["feesCents", "discountsCents"] });
    expect(contributionProfit(full({ feesCents: -1 }))).toMatchObject({ ok: false });
    expect(contributionProfit(full({ feesCents: 1.5 }))).toMatchObject({ ok: false });
  });
});

describe("referrer credit (10% of contribution, $5 cap, margin floor)", () => {
  it("is 10% of contribution profit, capped at $5", () => {
    expect(referrerCredit(REFERRER, full())).toMatchObject({ ok: true, amountCents: 100 });
    expect(referrerCredit(REFERRER, full({ grossCents: 100_000, fulfillmentCostCents: 40_000, feesCents: 3_000 }))).toMatchObject({ ok: true, amountCents: 500, detail: { uncappedCents: 5700 } });
  });
  it("is blocked with missing costs, no profit, a low margin or an undecided margin floor", () => {
    expect(referrerCredit(REFERRER, full({ fulfillmentCostCents: null }))).toMatchObject({ ok: false, reason: "missing_inputs", missing: ["fulfillmentCostCents"] });
    expect(referrerCredit(REFERRER, full({ fulfillmentCostCents: 1900 }))).toEqual({ ok: false, reason: "not_profitable" });
    expect(referrerCredit(REFERRER, full({ fulfillmentCostCents: 1850 }))).toEqual({ ok: false, reason: "below_margin" }); // 50 / 2000 = 2.5% < 10%
    expect(referrerCredit({ ...REFERRER, minMarginBp: null }, full())).toEqual({ ok: false, reason: "margin_not_set" });
    expect(referrerCredit(REFERRER, full({ refundsCents: 2000 }))).toEqual({ ok: false, reason: "not_profitable" });
  });
});

describe("budget", () => {
  const budget = { currency: "USD", totalCents: 10_000, monthlyCents: 1_000 };
  it("needs a budget, and enforces the total and monthly limits", () => {
    expect(fitsBudget({ ...budget, totalCents: null }, { totalCents: 0, monthCents: 0 }, 100)).toEqual({ ok: false, reason: "no_budget" });
    expect(fitsBudget(budget, { totalCents: 0, monthCents: 900 }, 100)).toEqual({ ok: true });
    expect(fitsBudget(budget, { totalCents: 0, monthCents: 950 }, 100)).toEqual({ ok: false, reason: "budget_exhausted" });
    expect(fitsBudget(budget, { totalCents: 9_950, monthCents: 0 }, 100)).toEqual({ ok: false, reason: "budget_exhausted" });
  });
});
