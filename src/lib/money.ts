/*
 * The ONE place order totals are calculated: the server charge, the order page's total and review, and the
 * service pop-up's example totals all call this, so a customer never sees a number we wouldn't charge.
 *
 *  - Rates are integer micro-dollars (USD × 1,000,000), because a per-1,000 rate can be a fraction of a cent.
 *  - Totals are integer cents, computed with BigInt (no floating point), rounded ONCE, half-up:
 *    $3.48 per 1,000 × 1,001 = $3.48348 → $3.48;  $0.084 per 1,000 × 12,345 = $1.03698 → $1.04.
 *  - A total that rounds to 0¢ can't be charged; minimumChargeableQuantity() says where that stops.
 *
 * Isomorphic (no server-only imports): safe in client components.
 */

export type PricingModel = "per1000" | "unit" | "fixed" | "fee";

export const MICROS_PER_USD = 1_000_000;
const MICROS_PER_CENT = BigInt(10_000);

/** Dollars (as stored or published) to integer micro-dollars. Exact for anything with up to 6 decimals. */
export const usdToMicros = (usd: number) => Math.round(usd * MICROS_PER_USD);

/** Micro-dollars per cent of total, per unit of quantity, for each quantity-based model. */
function divisor(model: PricingModel): bigint {
  if (model === "per1000") return MICROS_PER_CENT * BigInt(1000);
  if (model === "unit") return MICROS_PER_CENT;
  throw new RangeError(`"${model}" totals don't depend on a quantity.`);
}

/**
 * Order total in whole cents, rounded once, half-up. Throws RangeError for a non-positive or unsafe rate or
 * quantity, and for the fee model (a percentage of a budget, not an orderable total).
 */
export function orderTotalCents(model: PricingModel, priceMicros: number, quantity: number): number {
  if (!Number.isSafeInteger(priceMicros) || priceMicros <= 0) throw new RangeError("The price must be a positive whole number of micro-dollars.");
  if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new RangeError("The quantity must be a positive whole number.");
  if (model === "fee") throw new RangeError("Fee-based services have no order total.");
  const two = BigInt(2);
  const [numerator, d] = model === "fixed" ? [BigInt(priceMicros), MICROS_PER_CENT] : [BigInt(priceMicros) * BigInt(quantity), divisor(model)];
  const cents = (numerator * two + d) / (two * d);
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError("The total is out of range.");
  return Number(cents);
}

/** The smallest quantity whose total is at least 1¢ (half-up), or 1 for a fixed price. */
export function minimumChargeableQuantity(model: PricingModel, priceMicros: number): number {
  if (!Number.isSafeInteger(priceMicros) || priceMicros <= 0) throw new RangeError("The price must be a positive whole number of micro-dollars.");
  if (model === "fixed") return 1;
  const d = divisor(model);
  // total ≥ 1¢  ⇔  2·price·q ≥ d  ⇔  q ≥ ⌈d / (2·price)⌉
  const twice = BigInt(2) * BigInt(priceMicros);
  return Number((d + twice - BigInt(1)) / twice);
}

/** "$1,234.56" from integer cents. */
export const formatCents = (cents: number) => `${cents < 0 ? "−" : ""}$${(Math.abs(cents) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
