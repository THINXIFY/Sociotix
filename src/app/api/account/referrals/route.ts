import { requireCustomer } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { privateJson, route } from "@/server/http";
import { ownReferralSummary } from "@/server/referrals/referrals";
import { ownRewards } from "@/server/referrals/rewards";

/** The caller's referral code, link, the people who joined with it, and their rewards (REF-02). */
export const GET = route(async () => {
  const actor = await requireCustomer();
  const db = getDb();
  const summary = await ownReferralSummary(db, actor.customerId);
  return privateJson({ ...summary, rewards: await ownRewards(db, actor.customerId) });
});
