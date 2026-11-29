import { clientInfo, requireStaff } from "@/server/auth";
import { requireRecentReauth } from "@/server/auth/staff";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { updateOptionSettings, optionsForStaff } from "@/server/payments/crypto/options";

/** Limits, confirmations and availability. Needs Payments: Manage and a fresh re-authentication; enabling needs a confirmed, verified wallet. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (request, { params }) => {
  assertSameOrigin(request);
  const actor = await requireStaff("payments:manage");
  requireRecentReauth(actor.context.session);
  await updateOptionSettings(getDb(), actor, (await params).id, await request.json().catch(() => ({})), await clientInfo());
  return privateJson(await optionsForStaff(getDb(), actor.userId));
});
