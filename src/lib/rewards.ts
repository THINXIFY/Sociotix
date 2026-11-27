/*
 * Referral rewards (REF-02): shared labels and shapes for the customer and admin screens.
 *
 * Lifecycle: Locked (not reached) → Pending review (if the rule needs a check) → Earned → Redeemed, plus
 * Expired and Revoked. Only recognition badges can be active today; premium access, discounts and credits can be
 * drafted by staff but never switched on (database check), and nothing can be redeemed (database trigger).
 */

export const BENEFIT_TYPES = ["badge", "premium_access", "discount", "credit"] as const;
export type BenefitType = (typeof BENEFIT_TYPES)[number];

export const BENEFIT_META: Record<BenefitType, { label: string; available: boolean; note: string }> = {
  badge: { label: "Badge", available: true, note: "Recognition only. No cash, credit or prize." },
  premium_access: { label: "Premium access", available: false, note: "Coming later. Can be drafted, not switched on." },
  discount: { label: "Discount", available: false, note: "Coming later. Can be drafted, not switched on." },
  credit: { label: "Sociotix credit", available: false, note: "Coming later. Can be drafted, not switched on." },
};

export const RULE_STATUSES = ["draft", "active", "disabled", "retired"] as const;
export type RuleStatus = (typeof RULE_STATUSES)[number];
export const RULE_STATUS_META: Record<RuleStatus, { label: string; tone: "neutral" | "success" | "danger" | "info" }> = {
  draft: { label: "Draft", tone: "info" },
  active: { label: "Live", tone: "success" },
  disabled: { label: "Turned off", tone: "neutral" },
  retired: { label: "Replaced", tone: "neutral" },
};

export const REWARD_STATUSES = ["pending_review", "earned", "redeemed", "expired", "revoked"] as const;
export type RewardStatus = (typeof REWARD_STATUSES)[number];
/** What the customer sees, including "locked" for rules they haven't reached. */
export type CustomerRewardState = RewardStatus | "locked";
export const REWARD_STATUS_META: Record<CustomerRewardState, { label: string; tone: "neutral" | "success" | "danger" | "info" | "warn" }> = {
  locked: { label: "Locked", tone: "neutral" },
  pending_review: { label: "Being checked", tone: "warn" },
  earned: { label: "Unlocked", tone: "success" },
  redeemed: { label: "Used", tone: "info" },
  expired: { label: "Expired", tone: "neutral" },
  revoked: { label: "Removed", tone: "danger" },
};

export const REWARD_EVENT_LABEL: Record<string, string> = {
  earned: "Unlocked",
  pending_review: "Sent for a check",
  approved: "Approved",
  revoked: "Removed",
  restored: "Unlocked again",
  expired: "Expired",
};

export type RewardRule = {
  id: string;
  key: string;
  version: number;
  name: string;
  description: string | null;
  type: BenefitType;
  threshold: number;
  validDays: number | null;
  requiresReview: boolean;
  status: RuleStatus;
  activatedAt: string | null;
  updatedAt: string;
};

export type OwnReward = {
  key: string;
  name: string;
  description: string | null;
  type: BenefitType;
  threshold: number;
  state: CustomerRewardState;
  earnedAt: string | null;
  expiresAt: string | null;
  toGo: number;
};

export type OwnRewards = {
  qualified: number;
  items: OwnReward[];
  /** Benefit types that exist in the framework but aren't switched on. Never with amounts. */
  comingLater: BenefitType[];
  redemptionEnabled: false;
};

export type AdminRewardRow = {
  id: string;
  status: RewardStatus;
  rule: { key: string; name: string; type: BenefitType; version: number };
  customer: { ref: string; name: string; email: string; qualified: number };
  earnedAt: string;
  expiresAt: string | null;
  revokeReason: string | null;
};
