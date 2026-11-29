import { clientInfo, requireStaff } from "@/server/auth";
import { requireRecentReauth } from "@/server/auth/staff";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { confirmOptionAddress, optionsForStaff } from "@/server/payments/crypto/options";

/** A different staff member confirms the address against the wallet. Needs "Approve deposits" and a fresh re-authentication. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (request, { params }) => {
  assertSameOrigin(request);
  const actor = await requireStaff("approveDeposits");
  requireRecentReauth(actor.context.session);
  await confirmOptionAddress(getDb(), actor, (await params).id, await request.json().catch(() => ({})), await clientInfo());
  return privateJson(await optionsForStaff(getDb(), actor.userId));
});
