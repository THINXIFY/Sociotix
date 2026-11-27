import { clientInfo, requireStaff } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { createRule, listRules } from "@/server/referrals/rewards";

/** Reward rules, every version (Referrals: View). */
export const GET = route(async () => {
  await requireStaff("referrals:view");
  return privateJson({ rules: await listRules(getDb()) });
});

/** Saves a draft rule, or the next version of an existing one (Referrals: Manage). Drafts apply to no one. */
export const POST = route(async (request) => {
  assertSameOrigin(request);
  const actor = await requireStaff("referrals:manage");
  const db = getDb();
  const rule = await createRule(db, actor, await request.json().catch(() => ({})), await clientInfo());
  return privateJson({ rule, rules: await listRules(db) }, { status: 201 });
});
