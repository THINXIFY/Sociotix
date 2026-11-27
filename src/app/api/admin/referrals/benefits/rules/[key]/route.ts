import { clientInfo, requireStaff } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { listBenefitRules, reviseBenefitRule } from "@/server/referrals/benefits";

/** Saves a change to a draft benefit as its next version (Referrals: Manage). It stays a draft. */
export const POST = route<{ params: Promise<{ key: string }> }>(async (request, { params }) => {
  assertSameOrigin(request);
  const actor = await requireStaff("referrals:manage");
  const db = getDb();
  const rule = await reviseBenefitRule(db, actor, (await params).key, await request.json().catch(() => ({})), await clientInfo());
  return privateJson({ rule, rules: await listBenefitRules(db) });
});
