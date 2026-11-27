import { z } from "zod";
import { clientInfo, requireStaff } from "@/server/auth";
import { requireRecentReauth } from "@/server/auth/staff";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { loadBenefitBudget, saveBenefitBudget } from "@/server/referrals/benefits";

const Body = z.object({ currency: z.string(), totalCents: z.number().nullable(), monthlyCents: z.number().nullable(), version: z.number().int().min(0) });

/** Sets the program budget (Referrals: Manage, recent re-authentication). A planning limit: it activates nothing. */
export const POST = route(async (request) => {
  assertSameOrigin(request);
  const actor = await requireStaff("referrals:manage");
  requireRecentReauth(actor.context.session);
  const { version, ...value } = Body.parse(await request.json().catch(() => ({})));
  const db = getDb();
  await saveBenefitBudget(db, actor, value, version, await clientInfo());
  return privateJson({ budget: await loadBenefitBudget(db) });
});
