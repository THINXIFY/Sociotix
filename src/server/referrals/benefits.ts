import "server-only";
import { and, asc, desc, eq, inArray, lt, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import {
  type BenefitAssessmentRow,
  type BenefitBudget,
  type BenefitKind,
  type BenefitRule,
  type BenefitStatus,
  type BlockReason,
  BENEFIT_STATUSES,
  type Calc,
  fitsBudget,
  friendDiscount,
  type OrderFinancials,
  referrerCredit,
} from "@/lib/benefits";
import { audit } from "../audit";
import type { Db, Executor } from "../db/client";
import { customers, orderRefunds, orders, platformSettings, referralBenefitAssessments, referralBenefitEvents, referralBenefitRules, referrals, users } from "../db/schema";
import { errors } from "../errors";

/*
 * Referral benefits for paid services (REF-03). DRAFT ONLY.
 *
 * assessOrder() records what the draft program WOULD propose for an order: an amount, or a block reason. It is not
 * called from the order flow, approves nothing, and posts nothing: no discount is applied, no credit or ledger
 * entry is created. The database refuses approved/available/used assessments and any active benefit rule.
 * Activation is a separate, reviewed change: docs/referrals/BENEFITS_ACTIVATION.md.
 */

type Client = { ip?: string | null; userAgent?: string | null };
type Staff = { userId: string };

/* -------------------------------------------------------------------------- */
/*  Rules                                                                     */
/* -------------------------------------------------------------------------- */

const toRule = (r: typeof referralBenefitRules.$inferSelect): BenefitRule => ({
  id: r.id,
  key: r.key,
  version: r.version,
  kind: r.kind as BenefitKind,
  name: r.name,
  status: r.status as "draft" | "retired",
  currency: r.currency,
  rateBp: r.rateBp,
  capCents: r.capCents,
  basis: r.basis as BenefitRule["basis"],
  minOrderCents: r.minOrderCents,
  minMarginBp: r.minMarginBp,
  holdDays: r.holdDays,
  expiryDays: r.expiryDays,
  eligibleServiceIds: r.eligibleServiceIds ?? null,
  termsNote: r.termsNote,
  updatedAt: r.updatedAt.toISOString(),
});

export async function listBenefitRules(db: Executor) {
  return (await db.select().from(referralBenefitRules).orderBy(asc(referralBenefitRules.key), desc(referralBenefitRules.version))).map(toRule);
}

/** The current draft of each benefit key. */
async function currentDrafts(db: Executor) {
  return (await db.select().from(referralBenefitRules).where(eq(referralBenefitRules.status, "draft"))).map(toRule);
}

export const benefitRuleEditSchema = z
  .strictObject({
    name: z.string().trim().min(2).max(60),
    rateBp: z.number().int().min(1).max(10_000),
    capCents: z.number().int().min(1).max(1_000_000),
    minOrderCents: z.number().int().min(0).max(100_000_000).nullable(),
    minMarginBp: z.number().int().min(0).max(10_000).nullable(),
    holdDays: z.number().int().min(0).max(365),
    expiryDays: z.number().int().min(1).max(3650).nullable(),
    eligibleServiceIds: z.array(z.string().trim().min(1).max(80)).max(500).nullable(),
    termsNote: z.string().trim().max(500).nullable(),
  })
  .partial();

/**
 * Changes a draft by saving it as the next version (the previous draft is kept as "retired"), so every past
 * assessment still points at the exact terms it used. The result is still a draft: it applies to no one.
 */
export async function reviseBenefitRule(db: Db, staff: Staff, key: string, raw: unknown, client: Client = {}) {
  const input = benefitRuleEditSchema.parse(raw);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`benefit-rule:${key}`}))`);
    const [cur] = await tx.select().from(referralBenefitRules).where(and(eq(referralBenefitRules.key, key), eq(referralBenefitRules.status, "draft"))).for("update").limit(1);
    if (!cur) throw errors.notFound("That benefit");
    const now = new Date();
    await tx.update(referralBenefitRules).set({ status: "retired", updatedAt: now }).where(eq(referralBenefitRules.id, cur.id));
    const carried = { key: cur.key, kind: cur.kind, name: cur.name, currency: cur.currency, rateBp: cur.rateBp, capCents: cur.capCents, basis: cur.basis, minOrderCents: cur.minOrderCents, minMarginBp: cur.minMarginBp, holdDays: cur.holdDays, expiryDays: cur.expiryDays, eligibleServiceIds: cur.eligibleServiceIds, termsNote: cur.termsNote };
    const [row] = await tx
      .insert(referralBenefitRules)
      .values({ ...carried, ...input, version: cur.version + 1, status: "draft", createdBy: staff.userId })
      .returning();
    await audit(tx, { actorUserId: staff.userId, actorType: "staff", action: "referral.benefit_rule_revised", targetType: "benefit_rule", targetId: row.id, before: { version: cur.version }, after: { version: row.version, ...input }, ip: client.ip, userAgent: client.userAgent });
    return toRule(row);
  });
}

/* -------------------------------------------------------------------------- */
/*  Budget                                                                    */
/* -------------------------------------------------------------------------- */

export const BENEFIT_BUDGET_KEY = "referrals.benefits";
const budgetSchema = z.strictObject({ currency: z.string().regex(/^[A-Z]{3}$/), totalCents: z.number().int().min(0).max(1_000_000_000).nullable(), monthlyCents: z.number().int().min(0).max(1_000_000_000).nullable() });
const NO_BUDGET: BenefitBudget = { currency: "USD", totalCents: null, monthlyCents: null };

export async function loadBenefitBudget(db: Executor): Promise<BenefitBudget & { version: number }> {
  const [row] = await db.select().from(platformSettings).where(eq(platformSettings.key, BENEFIT_BUDGET_KEY)).limit(1);
  if (!row) return { ...NO_BUDGET, version: 0 };
  const parsed = budgetSchema.safeParse(row.value);
  // Unreadable settings fail closed: no budget, so nothing could fit.
  return parsed.success ? { ...parsed.data, version: row.version } : { ...NO_BUDGET, version: row.version };
}

/** Program budget (a planning limit only: setting it activates nothing). */
export async function saveBenefitBudget(db: Db, staff: Staff, raw: unknown, version: number, client: Client = {}) {
  const next = budgetSchema.parse(raw);
  if (next.totalCents !== null && next.monthlyCents !== null && next.monthlyCents > next.totalCents) throw errors.conflict("The monthly budget can't be more than the total budget.");
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(platformSettings).where(eq(platformSettings.key, BENEFIT_BUDGET_KEY)).for("update").limit(1);
    if ((row?.version ?? 0) !== version) throw errors.conflict("Someone else changed the budget. Reload to see the latest values.");
    if (row) await tx.update(platformSettings).set({ value: next, version: row.version + 1, updatedBy: staff.userId, updatedAt: new Date() }).where(eq(platformSettings.key, BENEFIT_BUDGET_KEY));
    else await tx.insert(platformSettings).values({ key: BENEFIT_BUDGET_KEY, value: next, version: 1, updatedBy: staff.userId });
    await audit(tx, { actorUserId: staff.userId, actorType: "staff", action: "referral.benefit_budget_saved", targetType: "setting", targetId: BENEFIT_BUDGET_KEY, before: row ? (row.value as Record<string, unknown>) : null, after: next, ip: client.ip, userAgent: client.userAgent });
  });
}

/** Amounts already proposed (not blocked, reversed or expired) count against the budget. */
async function committed(tx: Executor, now: Date) {
  const live = inArray(referralBenefitAssessments.status, ["pending", "under_review", "approved", "available", "used"]);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [r] = await tx
    .select({
      total: sql<number>`coalesce(sum(${referralBenefitAssessments.proposedCents}), 0)`.mapWith(Number),
      month: sql<number>`coalesce(sum(${referralBenefitAssessments.proposedCents}) filter (where ${referralBenefitAssessments.createdAt} >= ${monthStart}), 0)`.mapWith(Number),
    })
    .from(referralBenefitAssessments)
    .where(live);
  return { totalCents: r.total, monthCents: r.month };
}

/* -------------------------------------------------------------------------- */
/*  Assessment (shadow, never paid)                                           */
/* -------------------------------------------------------------------------- */

export type AssessInput = {
  /** Supplied by finance per order. Null/absent = unknown, which blocks the referrer credit. */
  financials: Partial<OrderFinancials>;
  /** Whether the order already used another promotion (no stacking). */
  otherPromotion?: boolean;
};
export type AssessResult = { key: string; outcome: "skipped" | "recorded" | "existing"; status?: BenefitStatus; reason?: string; proposedCents?: number | null };

const PAID_ORDER_STATUSES = ["pending_review", "queued", "in_progress", "partial", "needs_customer_action", "completed"];

/**
 * Records what each DRAFT benefit would propose for this order. Idempotent: one record per benefit per referred
 * customer (unique index), under a per-referral lock, so duplicate or concurrent events change nothing.
 * The referrer credit is only considered once the order is completed; refunds reverse via reverseOrderBenefits().
 */
export async function assessOrder(db: Db, orderId: string, input: AssessInput, now = new Date()): Promise<AssessResult[]> {
  if (!z.uuid().safeParse(orderId).success) throw errors.notFound("That order");
  return db.transaction(async (tx) => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1);
    if (!order) throw errors.notFound("That order");
    const [ref] = await tx.select().from(referrals).where(eq(referrals.refereeCustomerId, order.customerId)).limit(1);
    if (!ref) return [{ key: "*", outcome: "skipped", reason: "not_referred" }];
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`benefits:${ref.id}`}))`);

    const rules = await currentDrafts(tx);
    const [refunds] = await tx.select({ n: sql<number>`coalesce(sum(${orderRefunds.amountCents}), 0)`.mapWith(Number) }).from(orderRefunds).where(eq(orderRefunds.orderId, orderId));
    // The friend's first paid purchase: no earlier order that was paid and not cancelled or rejected.
    const [earlier] = await tx
      .select({ id: orders.id })
      .from(orders)
      .where(and(eq(orders.customerId, order.customerId), ne(orders.id, order.id), lt(orders.placedAt, order.placedAt), inArray(orders.status, [...PAID_ORDER_STATUSES, "refunded", "failed"])))
      .limit(1);
    const people = await tx
      .select({ customerId: customers.id, status: users.status })
      .from(customers)
      .innerJoin(users, eq(users.id, customers.userId))
      .where(inArray(customers.id, [ref.referrerCustomerId, ref.refereeCustomerId]));
    const active = (id: string) => people.find((p) => p.customerId === id)?.status === "active";
    const budget = await loadBenefitBudget(tx);
    const results: AssessResult[] = [];

    for (const rule of rules) {
      const [existing] = await tx.select({ id: referralBenefitAssessments.id, status: referralBenefitAssessments.status }).from(referralBenefitAssessments).where(and(eq(referralBenefitAssessments.ruleKey, rule.key), eq(referralBenefitAssessments.referralId, ref.id))).limit(1);
      if (existing) {
        results.push({ key: rule.key, outcome: "existing", status: existing.status as BenefitStatus });
        continue;
      }
      const credit = rule.kind === "service_credit";
      // The referrer credit waits for successful paid fulfilment: nothing is recorded before that.
      if (credit && order.status !== "completed" && order.status !== "refunded") {
        results.push({ key: rule.key, outcome: "skipped", reason: "not_fulfilled" });
        continue;
      }
      const financials: OrderFinancials = {
        grossCents: order.totalCents,
        fulfillmentCostCents: input.financials.fulfillmentCostCents ?? null,
        feesCents: input.financials.feesCents ?? null,
        discountsCents: input.financials.discountsCents ?? null,
        refundsCents: refunds.n, // from the ledger-backed refunds table, never from the caller
      };
      const beneficiary = credit ? ref.referrerCustomerId : ref.refereeCustomerId;
      let block: BlockReason | null = null;
      let calc: Calc | null = null;
      if (ref.status !== "qualified") block = "referral_not_qualified";
      else if (!active(ref.referrerCustomerId) || !active(ref.refereeCustomerId)) block = "account_inactive";
      else if (earlier) block = "not_first_purchase";
      else if (order.status === "refunded" || order.paymentStatus === "refunded" || refunds.n > 0) block = "refunded";
      else if (rule.eligibleServiceIds === null) block = "services_not_set";
      else if (!rule.eligibleServiceIds.includes(order.serviceId)) block = "service_not_eligible";
      else {
        calc = credit ? referrerCredit(rule, financials) : friendDiscount(rule, order.totalCents, Boolean(input.otherPromotion));
        if (!calc.ok) block = calc.reason;
        else {
          const fit = fitsBudget(budget, await committed(tx, now), calc.amountCents);
          if (!fit.ok) block = fit.reason;
        }
      }
      const proposedCents = calc?.ok ? calc.amountCents : null;
      const status: BenefitStatus = block ? "blocked" : (ref.flags ?? []).length ? "under_review" : "pending";
      const holdUntil = !block && credit ? new Date((order.completedAt ?? now).getTime() + rule.holdDays * 86_400_000) : null;
      const [row] = await tx
        .insert(referralBenefitAssessments)
        .values({ ruleId: rule.id, ruleKey: rule.key, ruleSnapshot: rule, kind: rule.kind, beneficiaryCustomerId: beneficiary, referralId: ref.id, orderId, status, proposedCents: block ? null : proposedCents, inputs: { ...financials, otherPromotion: Boolean(input.otherPromotion), ...(calc?.ok ? calc.detail : {}), ...(calc && !calc.ok && calc.missing ? { missing: calc.missing } : {}) }, blockReason: block, holdUntil })
        .onConflictDoNothing()
        .returning({ id: referralBenefitAssessments.id });
      if (!row) {
        results.push({ key: rule.key, outcome: "existing" });
        continue;
      }
      await tx.insert(referralBenefitEvents).values({ assessmentId: row.id, type: status, data: block ? { reason: block } : { proposedCents }, actorType: "system" });
      await audit(tx, { actorUserId: null, actorType: "system", action: "referral.benefit_assessed", targetType: "benefit_assessment", targetId: row.id, after: { rule: rule.key, version: rule.version, status, proposedCents: block ? null : proposedCents, reason: block } });
      results.push({ key: rule.key, outcome: "recorded", status, reason: block ?? undefined, proposedCents: block ? null : proposedCents });
    }
    return results;
  });
}

/** A refund, cancellation or chargeback on the order reverses any benefit proposed from it. Idempotent. */
export async function reverseOrderBenefits(db: Db, orderId: string, reason: string) {
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(referralBenefitAssessments)
      .set({ status: "reversed", updatedAt: new Date() })
      .where(and(eq(referralBenefitAssessments.orderId, orderId), inArray(referralBenefitAssessments.status, ["pending", "under_review"])))
      .returning({ id: referralBenefitAssessments.id });
    for (const r of rows) {
      await tx.insert(referralBenefitEvents).values({ assessmentId: r.id, type: "reversed", data: { reason }, actorType: "system" });
      await audit(tx, { actorUserId: null, actorType: "system", action: "referral.benefit_reversed", targetType: "benefit_assessment", targetId: r.id, after: { reason } });
    }
    return rows.length;
  });
}

/* -------------------------------------------------------------------------- */
/*  Staff                                                                     */
/* -------------------------------------------------------------------------- */

export const assessmentQuery = z.object({ status: z.enum(["all", ...BENEFIT_STATUSES]).optional().default("all") });
const beneficiary = alias(customers, "benefit_beneficiary");

export async function listAssessments(db: Executor, raw: z.input<typeof assessmentQuery>) {
  const q = assessmentQuery.parse(raw);
  const rows = await db
    .select({ a: referralBenefitAssessments, c: beneficiary, orderRef: orders.publicRef })
    .from(referralBenefitAssessments)
    .innerJoin(beneficiary, eq(beneficiary.id, referralBenefitAssessments.beneficiaryCustomerId))
    .innerJoin(orders, eq(orders.id, referralBenefitAssessments.orderId))
    .where(q.status === "all" ? undefined : eq(referralBenefitAssessments.status, q.status))
    .orderBy(desc(referralBenefitAssessments.createdAt))
    .limit(200);
  return rows.map(
    (x): BenefitAssessmentRow => ({
      id: x.a.id,
      kind: x.a.kind as BenefitKind,
      ruleKey: x.a.ruleKey,
      ruleVersion: (x.a.ruleSnapshot as { version?: number }).version ?? 0,
      status: x.a.status as BenefitStatus,
      proposedCents: x.a.proposedCents,
      blockReason: x.a.blockReason,
      beneficiary: { ref: x.c.publicRef, name: `${x.c.firstName} ${x.c.lastName}`.trim() },
      orderRef: x.orderRef,
      holdUntil: x.a.holdUntil?.toISOString() ?? null,
      createdAt: x.a.createdAt.toISOString(),
    }),
  );
}

export const assessmentReviewSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("review") }),
  z.strictObject({ action: z.literal("block"), reason: z.string().trim().min(4).max(300) }),
  z.strictObject({ action: z.literal("approve") }),
]);

/** Review queue. Approving is refused while benefits are locked (and the database refuses it too). */
export async function reviewAssessment(db: Db, staff: Staff, id: string, raw: unknown, client: Client = {}) {
  if (!z.uuid().safeParse(id).success) throw errors.notFound("That benefit");
  const input = assessmentReviewSchema.parse(raw);
  if (input.action === "approve") throw errors.conflict("Referral benefits aren't activated. Approving needs the separately reviewed activation change, budgets and final terms.");
  await db.transaction(async (tx) => {
    const [a] = await tx.select().from(referralBenefitAssessments).where(eq(referralBenefitAssessments.id, id)).for("update").limit(1);
    if (!a) throw errors.notFound("That benefit");
    const from = input.action === "review" ? ["pending"] : ["pending", "under_review"];
    if (!from.includes(a.status)) throw errors.conflict("This benefit has changed. Reload to see its current status.");
    const to = input.action === "review" ? "under_review" : "blocked";
    await tx.update(referralBenefitAssessments).set({ status: to, blockReason: input.action === "block" ? input.reason : a.blockReason, updatedAt: new Date() }).where(eq(referralBenefitAssessments.id, id));
    await tx.insert(referralBenefitEvents).values({ assessmentId: id, type: to, data: input.action === "block" ? { reason: input.reason } : {}, actorType: "staff", actorId: staff.userId });
    await audit(tx, { actorUserId: staff.userId, actorType: "staff", action: `referral.benefit_${to}`, targetType: "benefit_assessment", targetId: id, before: { status: a.status }, after: { status: to }, ip: client.ip, userAgent: client.userAgent });
  });
}

