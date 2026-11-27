import { clientInfo, requireStaff } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { reviewAssessment } from "@/server/referrals/benefits";

/** Holds a proposed benefit for review or blocks it with a reason (Referrals: Manage). Approving is refused. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (request, { params }) => {
  assertSameOrigin(request);
  const actor = await requireStaff("referrals:manage");
  await reviewAssessment(getDb(), actor, (await params).id, await request.json().catch(() => ({})), await clientInfo());
  return privateJson({ ok: true });
});
