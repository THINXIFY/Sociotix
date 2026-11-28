import "server-only";
import { orderTotalCents as exactTotal, type PricingModel } from "@/lib/money";
import { AppError } from "../errors";

/**
 * Money is integer USD cents everywhere on the server. Per-unit rates are
 * micro-dollars (1e-6 USD) because per-1,000 prices can be fractions of a cent.
 * Totals are rounded once, half-up, to cents.
 */

export const MAX_CENTS = 100_000_000_00; // $100M — far above any single movement; catches unit mistakes.

export function assertCents(n: number, label = "amount"): number {
  if (!Number.isSafeInteger(n)) throw new AppError("VALIDATION_FAILED", `The ${label} must be a whole number of cents.`);
  if (Math.abs(n) > MAX_CENTS) throw new AppError("VALIDATION_FAILED", `The ${label} is out of range.`);
  return n;
}

export type { PricingModel };

/**
 * Order total in cents: the shared calculation in lib/money (rounded once, half-up), with server-side errors.
 * Never rounds a sub-cent total up to 1¢: a 0¢ total is returned as 0 so callers refuse it.
 */
export function orderTotalCents(model: PricingModel, priceMicros: number, quantity: number): number {
  try {
    return assertCents(exactTotal(model, priceMicros, quantity), "total");
  } catch (e) {
    if (e instanceof RangeError) throw new AppError("VALIDATION_FAILED", e.message);
    throw e;
  }
}

export const formatUsd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
