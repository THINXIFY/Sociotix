import { requireStaff } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { privateJson, route } from "@/server/http";
import { listAssessments, listBenefitRules, loadBenefitBudget } from "@/server/referrals/benefits";

/** Draft referral benefits: rules (every version), budget and the review queue (Referrals: View). Always locked. */
export const GET = route(async (request) => {
  await requireStaff("referrals:view");
  const db = getDb();
  const status = new URL(request.url).searchParams.get("status") ?? "all";
  return privateJson({ locked: true, rules: await listBenefitRules(db), budget: await loadBenefitBudget(db), assessments: await listAssessments(db, { status: status as "all" }) });
});
