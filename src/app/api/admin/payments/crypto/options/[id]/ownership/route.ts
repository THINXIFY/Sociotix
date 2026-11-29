import { clientInfo, requireStaff } from "@/server/auth";
import { requireRecentReauth } from "@/server/auth/staff";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { verifyOptionOwnership, optionsForStaff } from "@/server/payments/crypto/options";

/** Record evidence that Sociotix controls the wallet (never a key or seed phrase). Needs "Security settings" and a fresh re-authentication. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (request, { params }) => {
  assertSameOrigin(request);
  const actor = await requireStaff("securitySettings");
  requireRecentReauth(actor.context.session);
  await verifyOptionOwnership(getDb(), actor, (await params).id, await request.json().catch(() => ({})), await clientInfo());
  return privateJson(await optionsForStaff(getDb(), actor.userId));
});
