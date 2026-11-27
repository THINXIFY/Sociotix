/*
 * Referral benefits for paid services (REF-03): shared types, labels and the pure calculations.
 *
 * Everything is integer cents and basis points (1 bp = 0.01%); results round DOWN so a benefit is never
 * overstated. Missing financial inputs are never guessed: they block the benefit with a reason. These are DRAFT
 * rules: nothing here can approve, credit or discount anything (see the database locks in migration 0027).
 */

export const BENEFIT_KINDS = ["first_purchase_discount", "service_credit"] as const;
export type BenefitKind = (typeof BENEFIT_KINDS)[number];
export const BENEFIT_STATUSES = ["pending", "under_review", "approved", "available", "used", "expired", "reversed", "blocked"] as const;
export type BenefitStatus = (typeof BENEFIT_STATUSES)[number];

export const BENEFIT_KIND_META: Record<BenefitKind, { label: string; who: string }> = {
  first_purchase_discount: { label: "Friend discount", who: "The referred friend" },
  service_credit: { label: "Referrer service credit", who: "The customer who referred" },
};
export const BENEFIT_STATUS_META: Record<BenefitStatus, { label: string; tone: "neutral" | "success" | "danger" | "info" | "warn" }> = {
  pending: { label: "Pending", tone: "info" },
  under_review: { label: "Under review", tone: "warn" },
  approved: { label: "Approved", tone: "success" },
  available: { label: "Available", tone: "success" },
  used: { label: "Used", tone: "neutral" },
  expired: { label: "Expired", tone: "neutral" },
  reversed: { label: "Reversed", tone: "danger" },
  blocked: { label: "Blocked", tone: "danger" },
};

export const BLOCK_REASONS = {
  missing_inputs: "Missing financial data",
  not_profitable: "No contribution profit",
  below_margin: "Below the minimum margin",
  below_minimum: "Below the minimum order",
  margin_not_set: "Minimum margin not decided",
  minimum_not_set: "Minimum order not decided",
  services_not_set: "Eligible services not decided",
  service_not_eligible: "Service not eligible",
  stacking: "Another promotion was used",
  no_budget: "No program budget set",
  budget_exhausted: "Program budget used up",
  not_first_purchase: "Not the first paid purchase",
  referral_not_qualified: "Referral isn't qualified",
  account_inactive: "Account suspended or disabled",
  not_fulfilled: "Order not successfully fulfilled",
  refunded: "Order refunded or reversed",
} as const;
export type BlockReason = keyof typeof BLOCK_REASONS;

export type BenefitRule = {
  id: string;
  key: string;
  version: number;
  kind: BenefitKind;
  name: string;
  status: "draft" | "retired";
  currency: string;
  rateBp: number;
  capCents: number;
  basis: "order_subtotal" | "contribution_profit";
  minOrderCents: number | null;
  minMarginBp: number | null;
  holdDays: number;
  expiryDays: number | null;
  eligibleServiceIds: string[] | null;
  termsNote: string | null;
  updatedAt: string;
};

/** Financial inputs for one order, in cents. Null means "not known" and is never treated as zero. */
export type OrderFinancials = {
  grossCents: number | null;
  fulfillmentCostCents: number | null;
  feesCents: number | null;
  discountsCents: number | null;
  refundsCents: number | null;
};

export type Calc = { ok: true; amountCents: number; detail: Record<string, number> } | { ok: false; reason: BlockReason; missing?: (keyof OrderFinancials)[] };

const isCents = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
/** floor(base * bp / 10000) in exact integer arithmetic. */
export const applyBp = (baseCents: number, bp: number) => Number((BigInt(baseCents) * BigInt(bp)) / BigInt(10_000));

/** Revenue kept after discounts, refunds, fulfilment cost and fees. Every input must be known. */
export function contributionProfit(f: OrderFinancials): { ok: true; contributionCents: number; netRevenueCents: number } | { ok: false; missing: (keyof OrderFinancials)[] } {
  const keys: (keyof OrderFinancials)[] = ["grossCents", "fulfillmentCostCents", "feesCents", "discountsCents", "refundsCents"];
  const missing = keys.filter((k) => !isCents(f[k]));
  if (missing.length) return { ok: false, missing };
  const net = f.grossCents! - f.discountsCents! - f.refundsCents!;
  return { ok: true, netRevenueCents: net, contributionCents: net - f.fulfillmentCostCents! - f.feesCents! };
}

/** The friend's first-purchase discount: rate of the order subtotal, capped, never with another promotion. */
export function friendDiscount(rule: Pick<BenefitRule, "rateBp" | "capCents" | "minOrderCents">, subtotalCents: number | null, otherPromotion: boolean): Calc {
  if (otherPromotion) return { ok: false, reason: "stacking" };
  if (!isCents(subtotalCents)) return { ok: false, reason: "missing_inputs", missing: ["grossCents"] };
  if (rule.minOrderCents === null) return { ok: false, reason: "minimum_not_set" };
  if (subtotalCents < rule.minOrderCents) return { ok: false, reason: "below_minimum" };
  const raw = applyBp(subtotalCents, rule.rateBp);
  return { ok: true, amountCents: Math.min(raw, rule.capCents), detail: { subtotalCents, uncappedCents: raw } };
}

/** The referrer's service credit: rate of contribution profit, capped, only with a known positive margin. */
export function referrerCredit(rule: Pick<BenefitRule, "rateBp" | "capCents" | "minMarginBp" | "minOrderCents">, f: OrderFinancials): Calc {
  const c = contributionProfit(f);
  if (!c.ok) return { ok: false, reason: "missing_inputs", missing: c.missing };
  if (rule.minOrderCents === null) return { ok: false, reason: "minimum_not_set" };
  if (f.grossCents! < rule.minOrderCents) return { ok: false, reason: "below_minimum" };
  if (c.contributionCents <= 0 || c.netRevenueCents <= 0) return { ok: false, reason: "not_profitable" };
  if (rule.minMarginBp === null) return { ok: false, reason: "margin_not_set" };
  // margin = contribution / net revenue, compared in integers: contribution * 10000 >= minMargin * net.
  if (BigInt(c.contributionCents) * BigInt(10_000) < BigInt(rule.minMarginBp) * BigInt(c.netRevenueCents)) return { ok: false, reason: "below_margin" };
  const raw = applyBp(c.contributionCents, rule.rateBp);
  return { ok: true, amountCents: Math.min(raw, rule.capCents), detail: { contributionCents: c.contributionCents, netRevenueCents: c.netRevenueCents, uncappedCents: raw } };
}

export type BenefitBudget = { currency: string; totalCents: number | null; monthlyCents: number | null };

/** Whether a proposed amount fits the program budget. No budget set = nothing fits. */
export function fitsBudget(budget: BenefitBudget, committed: { totalCents: number; monthCents: number }, amountCents: number): { ok: true } | { ok: false; reason: "no_budget" | "budget_exhausted" } {
  if (budget.totalCents === null || budget.monthlyCents === null) return { ok: false, reason: "no_budget" };
  if (committed.totalCents + amountCents > budget.totalCents || committed.monthCents + amountCents > budget.monthlyCents) return { ok: false, reason: "budget_exhausted" };
  return { ok: true };
}

export const formatCents = (cents: number, currency = "USD") => new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
export const formatBp = (bp: number) => `${(bp / 100).toFixed(2).replace(/\.?0+$/, "")}%`;

export type BenefitAssessmentRow = {
  id: string;
  kind: BenefitKind;
  ruleKey: string;
  ruleVersion: number;
  status: BenefitStatus;
  proposedCents: number | null;
  blockReason: string | null;
  beneficiary: { ref: string; name: string };
  orderRef: string;
  holdUntil: string | null;
  createdAt: string;
};
