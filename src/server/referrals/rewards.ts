import "server-only";
import { and, count, desc, eq, gte, ilike, inArray, lt, or, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { type AdminRewardRow, BENEFIT_TYPES, type BenefitType, type OwnRewards, REWARD_STATUSES, type RewardRule, type RewardStatus, type RuleStatus } from "@/lib/rewards";
import { audit } from "../audit";
import type { Db, Executor } from "../db/client";
import { customerRewardEvents, customerRewards, customers, referralRewardRules, referrals, users } from "../db/schema";
import { errors } from "../errors";
import { notifyUser } from "../support/notifications";

/*
 * Referral rewards (REF-02).
 *
 *  - A reward is earned from qualified referrals only (REF-01 qualification already excludes self-referrals,
 *    fraud-flagged sign-ups until reviewed, and unconfirmed emails). Suspended or disabled accounts earn nothing.
 *  - evaluateRewards() is idempotent and runs inside the caller's transaction under a per-customer advisory lock:
 *    a customer earns each rule key once (unique index), however many requests race.
 *  - If a qualifying referral is reversed and the count drops below a rule's threshold, the system removes that
 *    reward; it comes back automatically if the count recovers. A removal by staff is final.
 *  - Nothing here touches wallets, the ledger or orders. Only badges can be live and nothing can be redeemed
 *    (database check and trigger).
 */

type Client = { ip?: string | null; userAgent?: string | null };
type Staff = { userId: string };
const SYSTEM_REVERSED = "A qualifying referral was reversed";

/* -------------------------------------------------------------------------- */
/*  Engine                                                                    */
/* -------------------------------------------------------------------------- */

async function rewardEvent(tx: Executor, rewardId: string, type: string, actor: { type: "system" | "staff"; id?: string }, data: Record<string, unknown> = {}) {
  await tx.insert(customerRewardEvents).values({ rewardId, type, data, actorType: actor.type, actorId: actor.id ?? null });
}

async function notify(tx: Executor, userId: string, rewardId: string, event: "earned" | "pending_review" | "approved" | "revoked", name: string) {
  const text = {
    earned: { title: `You unlocked the ${name} badge`, body: "Thank you for sharing Sociotix." },
    pending_review: { title: `You reached the ${name} milestone`, body: "We're confirming it. This usually takes a few days." },
    approved: { title: `${name} confirmed`, body: "Your reward has been confirmed." },
    revoked: { title: `${name} was removed`, body: "It no longer meets the program rules. See Referrals & Rewards for details." },
  }[event];
  // Once per reward and event type: re-earning after a reversal doesn't notify again.
  await notifyUser(tx, { userId, kind: "referral", title: text.title, body: text.body, link: "/dashboard/referrals", dedupeKey: `reward-${event}:${rewardId}` });
}

/** Grants, restores or removes the customer's rewards to match their qualified referrals. Safe to call any time. */
export async function evaluateRewards(tx: Executor, customerId: string, now = new Date()) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`rewards:${customerId}`}))`);
  const [owner] = await tx.select({ userId: users.id, status: users.status }).from(customers).innerJoin(users, eq(users.id, customers.userId)).where(eq(customers.id, customerId)).limit(1);
  if (!owner) return;
  const [{ n: qualified }] = await tx.select({ n: count() }).from(referrals).where(and(eq(referrals.referrerCustomerId, customerId), eq(referrals.status, "qualified")));
  const rules = await tx.select().from(referralRewardRules).where(eq(referralRewardRules.status, "active"));
  const mine = await tx
    .select({ r: customerRewards, threshold: referralRewardRules.threshold, name: referralRewardRules.name })
    .from(customerRewards)
    .innerJoin(referralRewardRules, eq(referralRewardRules.id, customerRewards.ruleId))
    .where(eq(customerRewards.customerId, customerId));
  const byKey = new Map(mine.map((m) => [m.r.ruleKey, m]));

  // Reversals: the count fell below what a held reward needed.
  for (const m of mine) {
    if (qualified >= m.threshold || !["earned", "pending_review"].includes(m.r.status)) continue;
    await tx.update(customerRewards).set({ status: "revoked", revokedAt: now, revokedBy: null, revokeReason: SYSTEM_REVERSED, updatedAt: now }).where(eq(customerRewards.id, m.r.id));
    await rewardEvent(tx, m.r.id, "revoked", { type: "system" }, { from: m.r.status, reason: SYSTEM_REVERSED, qualified });
    await audit(tx, { actorUserId: null, actorType: "system", action: "referral.reward_revoked", targetType: "customer_reward", targetId: m.r.id, before: { status: m.r.status }, after: { status: "revoked", reason: SYSTEM_REVERSED } });
    await notify(tx, owner.userId, m.r.id, "revoked", m.name);
  }

  if (owner.status !== "active") return; // suspended or disabled accounts earn nothing new
  for (const rule of rules) {
    if (qualified < rule.threshold) continue;
    const status = rule.requiresReview ? "pending_review" : "earned";
    const expiresAt = rule.validDays ? new Date(now.getTime() + rule.validDays * 86_400_000) : null;
    const held = byKey.get(rule.key);
    if (!held) {
      const [row] = await tx.insert(customerRewards).values({ customerId, ruleId: rule.id, ruleKey: rule.key, status, earnedAt: now, expiresAt }).onConflictDoNothing().returning({ id: customerRewards.id });
      if (!row) continue;
      await rewardEvent(tx, row.id, status, { type: "system" }, { rule: rule.key, version: rule.version, qualified });
      await audit(tx, { actorUserId: null, actorType: "system", action: "referral.reward_granted", targetType: "customer_reward", targetId: row.id, after: { rule: rule.key, version: rule.version, status } });
      await notify(tx, owner.userId, row.id, status, rule.name);
    } else if (held.r.status === "revoked" && held.r.revokedBy === null && held.r.revokeReason === SYSTEM_REVERSED) {
      // The count recovered after a system removal: give it back (staff removals stay final).
      await tx.update(customerRewards).set({ status, ruleId: rule.id, earnedAt: now, expiresAt, revokedAt: null, revokeReason: null, updatedAt: now }).where(eq(customerRewards.id, held.r.id));
      await rewardEvent(tx, held.r.id, "restored", { type: "system" }, { rule: rule.key, version: rule.version, status, qualified });
      await audit(tx, { actorUserId: null, actorType: "system", action: "referral.reward_restored", targetType: "customer_reward", targetId: held.r.id, after: { status } });
    }
  }
}

/** Earned rewards past their end date become expired. Idempotent. */
export async function expireRewards(db: Executor, now = new Date()) {
  const rows = await db
    .update(customerRewards)
    .set({ status: "expired", updatedAt: now })
    .where(and(inArray(customerRewards.status, ["earned", "pending_review"]), lt(customerRewards.expiresAt, now)))
    .returning({ id: customerRewards.id });
  for (const r of rows) await rewardEvent(db, r.id, "expired", { type: "system" });
}

/** Redemption isn't enabled for any reward type. Kept as the single entry point so enabling it is one reviewed change. */
export async function redeemReward(): Promise<never> {
  throw errors.featureDisabled("Using rewards");
}

/* -------------------------------------------------------------------------- */
/*  Customer view                                                             */
/* -------------------------------------------------------------------------- */

export async function ownRewards(db: Db, customerId: string): Promise<OwnRewards> {
  // Catches up anyone whose referrals qualified before a rule existed, and ends expired rewards.
  await db.transaction(async (tx) => {
    await evaluateRewards(tx, customerId);
    await expireRewards(tx);
  });
  const [{ n: qualified }] = await db.select({ n: count() }).from(referrals).where(and(eq(referrals.referrerCustomerId, customerId), eq(referrals.status, "qualified")));
  const rules = await db.select().from(referralRewardRules).where(eq(referralRewardRules.status, "active")).orderBy(referralRewardRules.threshold);
  const held = await db
    .select({ r: customerRewards, rule: referralRewardRules })
    .from(customerRewards)
    .innerJoin(referralRewardRules, eq(referralRewardRules.id, customerRewards.ruleId))
    .where(eq(customerRewards.customerId, customerId));
  const byKey = new Map(held.map((h) => [h.r.ruleKey, h]));
  const items = rules.map((rule) => {
    const h = byKey.get(rule.key);
    return {
      key: rule.key,
      name: rule.name,
      description: rule.description,
      type: rule.type as BenefitType,
      threshold: rule.threshold,
      state: h ? (h.r.status as RewardStatus) : ("locked" as const),
      earnedAt: h?.r.earnedAt.toISOString() ?? null,
      expiresAt: h?.r.expiresAt?.toISOString() ?? null,
      toGo: Math.max(0, rule.threshold - qualified),
    };
  });
  // Rewards from rules that are no longer live stay visible as history.
  for (const h of held) {
    if (rules.some((r) => r.key === h.r.ruleKey)) continue;
    items.push({ key: h.r.ruleKey, name: h.rule.name, description: h.rule.description, type: h.rule.type as BenefitType, threshold: h.rule.threshold, state: h.r.status as RewardStatus, earnedAt: h.r.earnedAt.toISOString(), expiresAt: h.r.expiresAt?.toISOString() ?? null, toGo: 0 });
  }
  const live = new Set(rules.map((r) => r.type));
  return { qualified, items, comingLater: BENEFIT_TYPES.filter((t) => t !== "badge" && !live.has(t)), redemptionEnabled: false };
}

/* -------------------------------------------------------------------------- */
/*  Rules (staff)                                                             */
/* -------------------------------------------------------------------------- */

const toRule = (r: typeof referralRewardRules.$inferSelect): RewardRule => ({
  id: r.id,
  key: r.key,
  version: r.version,
  name: r.name,
  description: r.description,
  type: r.type as BenefitType,
  threshold: r.threshold,
  validDays: r.validDays,
  requiresReview: r.requiresReview,
  status: r.status as RuleStatus,
  activatedAt: r.activatedAt?.toISOString() ?? null,
  updatedAt: r.updatedAt.toISOString(),
});

export async function listRules(db: Executor) {
  const rows = await db.select().from(referralRewardRules).orderBy(referralRewardRules.threshold, referralRewardRules.key, desc(referralRewardRules.version));
  return rows.map(toRule);
}

const ruleFields = {
  name: z.string().trim().min(2, "Give the reward a name (at least 2 characters).").max(60),
  description: z.string().trim().max(200).nullable().optional(),
  type: z.enum(BENEFIT_TYPES),
  threshold: z.number().int().min(1, "Use at least 1 qualified referral.").max(10_000),
  validDays: z.number().int().min(1).max(3650).nullable().optional(),
  requiresReview: z.boolean().optional().default(false),
};
export const createRuleSchema = z.strictObject({ ...ruleFields, key: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,39}$/, "Use 2–40 lowercase letters, numbers or dashes.").optional() });
export const updateRuleSchema = z.strictObject({ ...ruleFields }).partial();

const slug = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "reward";

/**
 * Saves a draft. Passing an existing key starts the next version of that rule (the live version keeps applying
 * until the new one is switched on). Drafts never apply to anyone.
 */
export async function createRule(db: Db, staff: Staff, raw: unknown, client: Client = {}) {
  const input = createRuleSchema.parse(raw);
  const key = input.key ?? slug(input.name);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`reward-rule:${key}`}))`);
    const [{ v }] = await tx.select({ v: sql<number>`coalesce(max(${referralRewardRules.version}), 0)`.mapWith(Number) }).from(referralRewardRules).where(eq(referralRewardRules.key, key));
    const [draft] = await tx.select({ id: referralRewardRules.id }).from(referralRewardRules).where(and(eq(referralRewardRules.key, key), eq(referralRewardRules.status, "draft"))).limit(1);
    if (draft) throw errors.conflict("This reward already has a draft. Edit that draft instead.");
    const [row] = await tx
      .insert(referralRewardRules)
      .values({ key, version: v + 1, name: input.name, description: input.description ?? null, type: input.type, threshold: input.threshold, validDays: input.validDays ?? null, requiresReview: input.requiresReview, createdBy: staff.userId })
      .returning();
    await audit(tx, { actorUserId: staff.userId, actorType: "staff", action: "referral.reward_rule_drafted", targetType: "reward_rule", targetId: row.id, after: { key, version: row.version, type: row.type, threshold: row.threshold }, ip: client.ip, userAgent: client.userAgent });
    return toRule(row);
  });
}

/** Edits a draft. Live, turned-off and replaced versions are history and can't change. */
export async function updateRule(db: Db, staff: Staff, id: string, raw: unknown, client: Client = {}) {
  if (!z.uuid().safeParse(id).success) throw errors.notFound("That reward");
  const input = updateRuleSchema.parse(raw);
  return db.transaction(async (tx) => {
    const [r] = await tx.select().from(referralRewardRules).where(eq(referralRewardRules.id, id)).for("update").limit(1);
    if (!r) throw errors.notFound("That reward");
    if (r.status !== "draft") throw errors.conflict("Only drafts can be edited. Start a new version to change a live reward.");
    const [row] = await tx
      .update(referralRewardRules)
      .set({ ...input, description: input.description === undefined ? r.description : input.description, validDays: input.validDays === undefined ? r.validDays : input.validDays, updatedAt: new Date() })
      .where(eq(referralRewardRules.id, id))
      .returning();
    await audit(tx, { actorUserId: staff.userId, actorType: "staff", action: "referral.reward_rule_edited", targetType: "reward_rule", targetId: id, before: { name: r.name, type: r.type, threshold: r.threshold }, after: { name: row.name, type: row.type, threshold: row.threshold }, ip: client.ip, userAgent: client.userAgent });
    return toRule(row);
  });
}

/**
 * Switches a draft on (replacing the key's live version) or turns a live rule off. Only badges can go live:
 * premium access, discounts and credits need separate approval (the database refuses them too).
 */
export async function setRuleStatus(db: Db, staff: Staff, id: string, action: "activate" | "disable", client: Client = {}) {
  if (!z.uuid().safeParse(id).success) throw errors.notFound("That reward");
  return db.transaction(async (tx) => {
    const [r] = await tx.select().from(referralRewardRules).where(eq(referralRewardRules.id, id)).for("update").limit(1);
    if (!r) throw errors.notFound("That reward");
    const now = new Date();
    if (action === "activate") {
      if (r.type !== "badge") throw errors.conflict("Only badges can be switched on. Premium access, discounts and credits need separate approval first.");
      if (r.status !== "draft") throw errors.conflict("Only a draft can be switched on.");
      await tx.update(referralRewardRules).set({ status: "retired", updatedAt: now }).where(and(eq(referralRewardRules.key, r.key), eq(referralRewardRules.status, "active")));
      await tx.update(referralRewardRules).set({ status: "active", activatedAt: now, updatedAt: now }).where(eq(referralRewardRules.id, id));
    } else {
      if (r.status !== "active" && r.status !== "draft") throw errors.conflict("This reward is already off.");
      await tx.update(referralRewardRules).set({ status: "disabled", updatedAt: now }).where(eq(referralRewardRules.id, id));
    }
    await audit(tx, { actorUserId: staff.userId, actorType: "staff", action: `referral.reward_rule_${action === "activate" ? "activated" : "disabled"}`, targetType: "reward_rule", targetId: id, before: { status: r.status }, after: { status: action === "activate" ? "active" : "disabled" }, ip: client.ip, userAgent: client.userAgent });
  });
}

/** How many customers already meet a rule's threshold (active accounts only), before switching it on. */
export async function previewRule(db: Executor, id: string) {
  if (!z.uuid().safeParse(id).success) throw errors.notFound("That reward");
  const [r] = await db.select().from(referralRewardRules).where(eq(referralRewardRules.id, id)).limit(1);
  if (!r) throw errors.notFound("That reward");
  const counts = db
    .select({ customerId: referrals.referrerCustomerId, n: count().as("n") })
    .from(referrals)
    .where(eq(referrals.status, "qualified"))
    .groupBy(referrals.referrerCustomerId)
    .as("counts");
  const [{ n }] = await db
    .select({ n: count() })
    .from(counts)
    .innerJoin(customers, eq(customers.id, counts.customerId))
    .innerJoin(users, eq(users.id, customers.userId))
    .where(and(gte(counts.n, r.threshold), eq(users.status, "active")));
  return { rule: toRule(r), eligibleCustomers: n };
}

/* -------------------------------------------------------------------------- */
/*  Customer rewards (staff)                                                  */
/* -------------------------------------------------------------------------- */

export const adminRewardQuery = z.object({ status: z.enum(["all", ...REWARD_STATUSES]).optional().default("all"), q: z.string().trim().max(80).optional().default("") });
const owner = alias(users, "reward_owner");

export async function adminRewards(db: Db, raw: z.input<typeof adminRewardQuery>) {
  const q = adminRewardQuery.parse(raw);
  await expireRewards(db);
  const filters: SQL[] = [];
  if (q.status !== "all") filters.push(eq(customerRewards.status, q.status));
  if (q.q) {
    const term = `%${q.q.replace(/[%_\\]/g, "\\$&")}%`;
    filters.push(or(ilike(customers.publicRef, term), ilike(owner.email, term), ilike(referralRewardRules.name, term))!);
  }
  const rows = await db
    .select({ r: customerRewards, rule: referralRewardRules, c: customers, email: owner.email })
    .from(customerRewards)
    .innerJoin(referralRewardRules, eq(referralRewardRules.id, customerRewards.ruleId))
    .innerJoin(customers, eq(customers.id, customerRewards.customerId))
    .innerJoin(owner, eq(owner.id, customers.userId))
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(desc(customerRewards.earnedAt))
    .limit(200);
  const ids = [...new Set(rows.map((x) => x.c.id))];
  const counts = ids.length
    ? await db.select({ id: referrals.referrerCustomerId, n: count() }).from(referrals).where(and(inArray(referrals.referrerCustomerId, ids), eq(referrals.status, "qualified"))).groupBy(referrals.referrerCustomerId)
    : [];
  const qualifiedOf = new Map(counts.map((c) => [c.id, c.n]));
  const [totals] = await db
    .select({
      all: count(),
      pending_review: sql<number>`count(*) filter (where ${customerRewards.status} = 'pending_review')`.mapWith(Number),
      earned: sql<number>`count(*) filter (where ${customerRewards.status} = 'earned')`.mapWith(Number),
      expired: sql<number>`count(*) filter (where ${customerRewards.status} = 'expired')`.mapWith(Number),
      revoked: sql<number>`count(*) filter (where ${customerRewards.status} = 'revoked')`.mapWith(Number),
    })
    .from(customerRewards);
  const list: AdminRewardRow[] = rows.map((x) => ({
    id: x.r.id,
    status: x.r.status as RewardStatus,
    rule: { key: x.rule.key, name: x.rule.name, type: x.rule.type as BenefitType, version: x.rule.version },
    customer: { ref: x.c.publicRef, name: `${x.c.firstName} ${x.c.lastName}`.trim(), email: x.email, qualified: qualifiedOf.get(x.c.id) ?? 0 },
    earnedAt: x.r.earnedAt.toISOString(),
    expiresAt: x.r.expiresAt?.toISOString() ?? null,
    revokeReason: x.r.revokeReason,
  }));
  return { rewards: list, totals };
}

export async function rewardHistory(db: Executor, id: string) {
  if (!z.uuid().safeParse(id).success) throw errors.notFound("That reward");
  const events = await db
    .select({ type: customerRewardEvents.type, data: customerRewardEvents.data, actorType: customerRewardEvents.actorType, actor: users.name, at: customerRewardEvents.at })
    .from(customerRewardEvents)
    .leftJoin(users, eq(users.id, customerRewardEvents.actorId))
    .where(eq(customerRewardEvents.rewardId, id))
    .orderBy(customerRewardEvents.at);
  return events.map((e) => ({ type: e.type, data: e.data as Record<string, unknown>, actor: e.actorType === "staff" ? (e.actor ?? "Staff") : "System", at: e.at.toISOString() }));
}

export const rewardReviewSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("approve") }),
  z.strictObject({ action: z.literal("revoke"), reason: z.string().trim().min(4, "Give a short reason (at least 4 characters).").max(300) }),
]);

/** Approves a reward that was waiting for a check, or removes one with a reason. Each is applied once. */
export async function reviewReward(db: Db, staff: Staff, id: string, raw: unknown, client: Client = {}) {
  if (!z.uuid().safeParse(id).success) throw errors.notFound("That reward");
  const input = rewardReviewSchema.parse(raw);
  await db.transaction(async (tx) => {
    const [x] = await tx
      .select({ r: customerRewards, name: referralRewardRules.name, userId: customers.userId })
      .from(customerRewards)
      .innerJoin(referralRewardRules, eq(referralRewardRules.id, customerRewards.ruleId))
      .innerJoin(customers, eq(customers.id, customerRewards.customerId))
      .where(eq(customerRewards.id, id))
      .for("update", { of: customerRewards })
      .limit(1);
    if (!x) throw errors.notFound("That reward");
    const now = new Date();
    if (input.action === "approve") {
      if (x.r.status !== "pending_review") throw errors.conflict("This reward has changed. Reload to see its current status.");
      await tx.update(customerRewards).set({ status: "earned", reviewedBy: staff.userId, updatedAt: now }).where(eq(customerRewards.id, id));
      await rewardEvent(tx, id, "approved", { type: "staff", id: staff.userId });
      await notify(tx, x.userId, id, "approved", x.name);
    } else {
      if (!["pending_review", "earned"].includes(x.r.status)) throw errors.conflict("This reward has changed. Reload to see its current status.");
      await tx.update(customerRewards).set({ status: "revoked", revokedAt: now, revokedBy: staff.userId, revokeReason: input.reason, reviewedBy: staff.userId, updatedAt: now }).where(eq(customerRewards.id, id));
      await rewardEvent(tx, id, "revoked", { type: "staff", id: staff.userId }, { from: x.r.status, reason: input.reason });
      await notify(tx, x.userId, id, "revoked", x.name);
    }
    await audit(tx, { actorUserId: staff.userId, actorType: "staff", action: `referral.reward_${input.action === "approve" ? "approved" : "revoked"}`, targetType: "customer_reward", targetId: id, before: { status: x.r.status }, after: input.action === "approve" ? { status: "earned" } : { status: "revoked", reason: input.reason }, ip: client.ip, userAgent: client.userAgent });
  });
}

