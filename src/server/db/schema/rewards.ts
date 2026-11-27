import { sql } from "drizzle-orm";
import { boolean, check, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { AUDIT_ACTOR, BENEFIT_TYPE, CUSTOMER_REWARD_STATUS, REWARD_RULE_STATUS } from "./enums";
import { createdAt, oneOf, ts, updatedAt } from "./helpers";
import { customers, users } from "./identity";

/*
 * REF-02 referral rewards: milestone rules (versioned) and the rewards customers earn from them.
 *
 * No table here holds an amount, a balance or a ledger link: rewards never move money. Only recognition badges
 * can be active (referral_reward_rules_active_type_check); premium access, discounts and credits can be drafted
 * but not switched on. Redemption is refused by a database trigger until it's separately approved.
 */

export const referralRewardRules = pgTable(
  "referral_reward_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Stable identity across versions, e.g. "connector". A customer earns each key at most once. */
    key: text("key").notNull(),
    version: integer("version").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    type: text("type").notNull(),
    /** Qualified referrals needed. */
    threshold: integer("threshold").notNull(),
    /** How long an earned reward lasts; null = no expiry. */
    validDays: integer("valid_days"),
    requiresReview: boolean("requires_review").notNull().default(false),
    status: text("status").notNull().default("draft"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    activatedAt: ts("activated_at"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("referral_reward_rules_key_version_key").on(t.key, t.version),
    uniqueIndex("referral_reward_rules_one_active_key").on(t.key).where(sql`${t.status} = 'active'`),
    check("referral_reward_rules_key_check", sql`${t.key} ~ '^[a-z0-9][a-z0-9-]{1,39}$'`),
    check("referral_reward_rules_name_check", sql`char_length(${t.name}) between 2 and 60`),
    check("referral_reward_rules_description_check", sql`${t.description} is null or char_length(${t.description}) <= 200`),
    check("referral_reward_rules_type_check", oneOf(t.type, BENEFIT_TYPE)),
    check("referral_reward_rules_status_check", oneOf(t.status, REWARD_RULE_STATUS)),
    check("referral_reward_rules_threshold_check", sql`${t.threshold} between 1 and 10000`),
    check("referral_reward_rules_valid_days_check", sql`${t.validDays} is null or ${t.validDays} between 1 and 3650`),
    /** The reward lock: nothing but recognition badges can be live until separately approved. */
    check("referral_reward_rules_active_type_check", sql`${t.status} <> 'active' or ${t.type} = 'badge'`),
  ],
);

export const customerRewards = pgTable(
  "customer_rewards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    /** The exact rule version that granted it, kept when rules change later. */
    ruleId: uuid("rule_id")
      .notNull()
      .references(() => referralRewardRules.id, { onDelete: "restrict" }),
    ruleKey: text("rule_key").notNull(),
    status: text("status").notNull(),
    earnedAt: ts("earned_at").notNull().defaultNow(),
    expiresAt: ts("expires_at"),
    redeemedAt: ts("redeemed_at"),
    revokedAt: ts("revoked_at"),
    /** Null when the system revoked it (a qualifying referral was reversed); staff revocations are final. */
    revokedBy: uuid("revoked_by").references(() => users.id, { onDelete: "set null" }),
    revokeReason: text("revoke_reason"),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    /** One reward per customer per rule key, whatever happens to rule versions. */
    uniqueIndex("customer_rewards_customer_key").on(t.customerId, t.ruleKey),
    index("customer_rewards_status_idx").on(t.status, t.earnedAt),
    check("customer_rewards_status_check", oneOf(t.status, CUSTOMER_REWARD_STATUS)),
    check("customer_rewards_revoked_check", sql`${t.status} <> 'revoked' or (${t.revokedAt} is not null and ${t.revokeReason} is not null)`),
    check("customer_rewards_redeemed_check", sql`${t.status} <> 'redeemed' or ${t.redeemedAt} is not null`),
  ],
);

export const customerRewardEvents = pgTable(
  "customer_reward_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    rewardId: uuid("reward_id")
      .notNull()
      .references(() => customerRewards.id, { onDelete: "restrict" }),
    type: text("type").notNull(),
    data: jsonb("data").notNull().default({}),
    actorType: text("actor_type").notNull(),
    actorId: uuid("actor_id"),
    at: ts("at").notNull().defaultNow(),
  },
  (t) => [index("customer_reward_events_reward_idx").on(t.rewardId, t.at), check("customer_reward_events_actor_check", oneOf(t.actorType, AUDIT_ACTOR))],
);
