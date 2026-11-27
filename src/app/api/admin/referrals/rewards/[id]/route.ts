import { clientInfo, requireStaff } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { reviewReward, rewardHistory } from "@/server/referrals/rewards";

type Ctx = { params: Promise<{ id: string }> };

/** A reward's history (Referrals: View). */
export const GET = route<Ctx>(async (_request, { params }) => {
  await requireStaff("referrals:view");
  return privateJson({ events: await rewardHistory(getDb(), (await params).id) });
});

/** Approves a reward waiting for a check, or removes one with a reason (Referrals: Manage). */
export const POST = route<Ctx>(async (request, { params }) => {
  assertSameOrigin(request);
  const actor = await requireStaff("referrals:manage");
  await reviewReward(getDb(), actor, (await params).id, await request.json().catch(() => ({})), await clientInfo());
  return privateJson({ ok: true });
});
