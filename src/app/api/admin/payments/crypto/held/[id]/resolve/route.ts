import { clientInfo, requireStaff } from "@/server/auth";
import { requireRecentReauth } from "@/server/auth/staff";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { listHeldForStaff, resolveHeldFunds } from "@/server/payments/crypto/held";

/** Return held crypto on-chain or credit it to the customer's balance — by a different person than who recorded it. Needs "Approve deposits" and a fresh re-authentication. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (request, { params }) => {
  assertSameOrigin(request);
  const actor = await requireStaff("approveDeposits");
  requireRecentReauth(actor.context.session);
  await resolveHeldFunds(getDb(), actor, (await params).id, await request.json().catch(() => ({})), await clientInfo());
  return privateJson(await listHeldForStaff(getDb(), {}, actor.userId));
});
