import { z } from "zod";
import { clientInfo, requireStaff } from "@/server/auth";
import { requireRecentReauth } from "@/server/auth/staff";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { listRules, previewRule, setRuleStatus, updateRule } from "@/server/referrals/rewards";

type Ctx = { params: Promise<{ id: string }> };
const Action = z.strictObject({ action: z.enum(["activate", "disable"]) });

/** A rule with how many customers already qualify for it (Referrals: View). */
export const GET = route<Ctx>(async (_request, { params }) => {
  await requireStaff("referrals:view");
  return privateJson(await previewRule(getDb(), (await params).id));
});

/** Edits a draft (Referrals: Manage). */
export const PATCH = route<Ctx>(async (request, { params }) => {
  assertSameOrigin(request);
  const actor = await requireStaff("referrals:manage");
  const db = getDb();
  const rule = await updateRule(db, actor, (await params).id, await request.json().catch(() => ({})), await clientInfo());
  return privateJson({ rule, rules: await listRules(db) });
});

/** Switches a badge draft on (recent re-authentication) or turns a rule off (Referrals: Manage). */
export const POST = route<Ctx>(async (request, { params }) => {
  assertSameOrigin(request);
  const actor = await requireStaff("referrals:manage");
  const { action } = Action.parse(await request.json().catch(() => ({})));
  if (action === "activate") requireRecentReauth(actor.context.session);
  const db = getDb();
  await setRuleStatus(db, actor, (await params).id, action, await clientInfo());
  return privateJson({ rules: await listRules(db) });
});
