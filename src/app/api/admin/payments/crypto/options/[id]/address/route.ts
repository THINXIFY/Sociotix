import { clientInfo, requireStaff } from "@/server/auth";
import { requireRecentReauth } from "@/server/auth/staff";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { setOptionAddress, optionsForStaff } from "@/server/payments/crypto/options";

/** Replace a receiving address. Needs "Security settings" and a fresh re-authentication; the option switches off until a second person confirms it and ownership is verified again. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (request, { params }) => {
  assertSameOrigin(request);
  const actor = await requireStaff("securitySettings");
  requireRecentReauth(actor.context.session);
  await setOptionAddress(getDb(), actor, (await params).id, await request.json().catch(() => ({})), await clientInfo());
  return privateJson(await optionsForStaff(getDb(), actor.userId));
});
