import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { orders } from "./commerce";
import { referrals } from "./engagement";
import { AUDIT_ACTOR, BENEFIT_BASIS, BENEFIT_KIND, BENEFIT_RULE_STATUS, BENEFIT_STATUS } from "./enums";
import { createdAt, oneOf, ts, updatedAt } from "./helpers";
import { customers, users } from "./identity";

/*
 * REF-03 referral benefits for paid services: DRAFT rules and proposed (never paid) assessments.
 *
 * Locks (lifting any of them needs a separately reviewed migration, see docs/referrals/BENEFITS_ACTIVATION.md):
 *  - referral_benefit_rules.status can only be 'draft' or 'retired' (no active state exists).
 *  - An assessment can't become approved, available or used (trigger SV014).
 *  - No table here links to the ledger, a wallet or a payment: there is nowhere to post money.
 * Amounts are integer cents; rates are basis points (1/100 of a percent).
 */

export const referralBenefitRules = pgTable(
  "referral_benefit_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    key: text("key").notNull(),
    version: integer("version").notNull(),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    status: text("status").notNull().default("draft"),
    currency: text("currency").notNull().default("USD"),
    rateBp: integer("rate_bp").notNull(),
    capCents: bigint("cap_cents", { mode: "number" }).notNull(),
    basis: text("basis").notNull(),
    /** Null = not decided yet; a rule without these can't be approved. */
    minOrderCents: bigint("min_order_cents", { mode: "number" }),
    minMarginBp: integer("min_margin_bp"),
    holdDays: integer("hold_days").notNull().default(0),
    expiryDays: integer("expiry_days"),
    stackable: boolean("stackable").notNull().default(false),
    perReferredCustomer: integer("per_referred_customer").notNull().default(1),
    /** Service ids that qualify; null = none chosen yet (nothing qualifies). */
    eligibleServiceIds: jsonb("eligible_service_ids").$type<string[] | null>(),
    termsNote: text("terms_note"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("referral_benefit_rules_key_version_key").on(t.key, t.version),
    uniqueIndex("referral_benefit_rules_one_draft_key").on(t.key).where(sql`${t.status} = 'draft'`),
    check("referral_benefit_rules_key_check", sql`${t.key} ~ '^[a-z0-9][a-z0-9-]{1,39}$'`),
    check("referral_benefit_rules_kind_check", oneOf(t.kind, BENEFIT_KIND)),
    check("referral_benefit_rules_basis_check", oneOf(t.basis, BENEFIT_BASIS)),
    /** The activation lock: there is no 'active' status to switch to. */
    check("referral_benefit_rules_status_check", oneOf(t.status, BENEFIT_RULE_STATUS)),
    check("referral_benefit_rules_currency_check", sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check("referral_benefit_rules_rate_check", sql`${t.rateBp} between 1 and 10000`),
    check("referral_benefit_rules_cap_check", sql`${t.capCents} between 1 and 1000000`),
    check("referral_benefit_rules_min_order_check", sql`${t.minOrderCents} is null or ${t.minOrderCents} >= 0`),
    check("referral_benefit_rules_margin_check", sql`${t.minMarginBp} is null or ${t.minMarginBp} between 0 and 10000`),
    check("referral_benefit_rules_days_check", sql`${t.holdDays} between 0 and 365 and (${t.expiryDays} is null or ${t.expiryDays} between 1 and 3650)`),
    check("referral_benefit_rules_no_stacking_check", sql`${t.stackable} = false`),
    check("referral_benefit_rules_per_customer_check", sql`${t.perReferredCustomer} = 1`),
  ],
);

export const referralBenefitAssessments = pgTable(
  "referral_benefit_assessments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ruleId: uuid("rule_id")
      .notNull()
      .references(() => referralBenefitRules.id, { onDelete: "restrict" }),
    ruleKey: text("rule_key").notNull(),
    /** The rule exactly as it was when assessed, kept when rules change. */
    ruleSnapshot: jsonb("rule_snapshot").notNull(),
    kind: text("kind").notNull(),
    beneficiaryCustomerId: uuid("beneficiary_customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    referralId: uuid("referral_id")
      .notNull()
      .references(() => referrals.id, { onDelete: "restrict" }),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "restrict" }),
    status: text("status").notNull(),
    /** The proposed amount in cents; null when blocked before it could be computed. Never paid while locked. */
    proposedCents: bigint("proposed_cents", { mode: "number" }),
    /** Financial inputs as given (cents); missing values stay null and block approval. */
    inputs: jsonb("inputs").notNull(),
    blockReason: text("block_reason"),
    holdUntil: ts("hold_until"),
    expiresAt: ts("expires_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    /** One benefit of each kind per referred customer, however many orders or events arrive. */
    uniqueIndex("referral_benefit_assessments_rule_referral_key").on(t.ruleKey, t.referralId),
    index("referral_benefit_assessments_status_idx").on(t.status, t.createdAt),
    check("referral_benefit_assessments_kind_check", oneOf(t.kind, BENEFIT_KIND)),
    check("referral_benefit_assessments_status_check", oneOf(t.status, BENEFIT_STATUS)),
    check("referral_benefit_assessments_amount_check", sql`${t.proposedCents} is null or ${t.proposedCents} >= 0`),
    check("referral_benefit_assessments_blocked_check", sql`${t.status} <> 'blocked' or ${t.blockReason} is not null`),
  ],
);

export const referralBenefitEvents = pgTable(
  "referral_benefit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    assessmentId: uuid("assessment_id")
      .notNull()
      .references(() => referralBenefitAssessments.id, { onDelete: "restrict" }),
    type: text("type").notNull(),
    data: jsonb("data").notNull().default({}),
    actorType: text("actor_type").notNull(),
    actorId: uuid("actor_id"),
    at: ts("at").notNull().defaultNow(),
  },
  (t) => [index("referral_benefit_events_assessment_idx").on(t.assessmentId, t.at), check("referral_benefit_events_actor_check", oneOf(t.actorType, AUDIT_ACTOR))],
);
