/*
 * Referral program definitions shared by the customer and admin UIs (Phase 5G-B, REF-01).
 *
 * Statuses are the database values. "Invited" isn't one of them: Sociotix
 * doesn't send invitations, so nothing records a real invitation event, and a
 * copied link is never counted as one. Link opens are counted per browser,
 * never as people.
 *
 * REF-01 policy:
 *  - A link (/r/CODE) remembers the first referrer for 30 days in this browser; a later link doesn't replace it.
 *  - The referred person must confirm their email within 30 days of signing up for the referral to qualify.
 *  - Qualifying is a status only. Rewards, credits and payouts stay off until separately approved (database guard).
 */

export const ATTRIBUTION_DAYS = 30;
export const VERIFY_DAYS = 30;

export const REFERRAL_STATUSES = ["signed_up", "pending", "qualified", "ineligible"] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];

/** What a customer sees: three simple stages. */
export type ReferralStage = "pending" | "qualified" | "rejected";
export const STAGE_META: Record<ReferralStage, { label: string; tone: "info" | "success" | "danger" }> = {
  pending: { label: "Pending", tone: "info" },
  qualified: { label: "Qualified", tone: "success" },
  rejected: { label: "Rejected", tone: "danger" },
};

export const REFERRAL_STATUS_META: Record<ReferralStatus, { label: string; customer: string; tone: "neutral" | "info" | "success" | "danger" }> = {
  signed_up: { label: "Signed up", customer: "Pending", tone: "neutral" },
  pending: { label: "Under review", customer: "Pending", tone: "info" },
  qualified: { label: "Qualified", customer: "Qualified", tone: "success" },
  ineligible: { label: "Rejected", customer: "Rejected", tone: "danger" },
};

/** The customer-facing stage and a one-line reason, without exposing staff notes or the friend's details. */
export function customerStage(status: ReferralStatus, verified: boolean): { stage: ReferralStage; detail: string } {
  if (status === "qualified") return { stage: "qualified", detail: "Confirmed their email. This referral counts." };
  if (status === "ineligible") return { stage: "rejected", detail: "This referral didn't meet the program rules." };
  if (status === "pending") return { stage: "pending", detail: "Being checked by our team. This usually takes a few days." };
  return verified
    ? { stage: "pending", detail: "Email confirmed. Waiting for a final check." }
    : { stage: "pending", detail: `Waiting for them to confirm their email (within ${VERIFY_DAYS} days of joining).` };
}

/** Review signals. They only ever flag a referral for a person to look at; they never reject it. */
export const REFERRAL_FLAGS = ["same_network", "similar_email", "high_volume"] as const;
export type ReferralFlag = (typeof REFERRAL_FLAGS)[number];
export const FLAG_LABEL: Record<ReferralFlag, { label: string; detail: string }> = {
  same_network: { label: "Same network", detail: "The sign-up came from an IP address the referrer used in the last 30 days." },
  similar_email: { label: "Similar email", detail: "The new email matches the referrer's once dots and +tags are ignored." },
  high_volume: { label: "High volume", detail: "This code brought 10 or more sign-ups in the past 24 hours." },
};

export const EVENT_LABEL: Record<string, string> = {
  signed_up: "Signed up with the referral",
  email_verified: "Confirmed their email",
  marked_review: "Marked for review",
  qualified: "Qualified",
  expired: "Expired: email not confirmed in time",
  rejected: "Rejected",
  restored: "Restored to signed up",
};

export const REJECT_REASONS = ["Same person or household", "Duplicate or fake account", "Breaks the program terms", "Other"] as const;

/** Non-financial program switches. Rewards aren't a switch: they stay off until separately approved. */
export type ProgramSettings = { attributionEnabled: boolean; sharingEnabled: boolean; autoQualify: boolean };

/** Recognition milestones (qualified referrals). They carry no reward and promise none. */
export const MILESTONES = [1, 5, 10, 25] as const;

export type OwnReferral = { id: string; name: string; joinedAt: string; verified: boolean; status: ReferralStatus; stage: ReferralStage; detail: string };
export type OwnReferralSummary = {
  code: string | null;
  link: string | null;
  program: ProgramSettings;
  rewardsEnabled: false;
  counts: { linkOpens: number; browsers: number; joined: number; verified: number; pending: number; underReview: number; qualified: number; rejected: number };
  history: OwnReferral[];
};

export type AdminReferralRow = {
  id: string;
  status: ReferralStatus;
  via: "link" | "code";
  code: string | null;
  flags: ReferralFlag[];
  attributedAt: string;
  verifiedAt: string | null;
  referrer: { ref: string; name: string; email: string };
  referee: { ref: string; name: string; email: string };
};
