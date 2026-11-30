import { authorize, clientInfo, requireStaff } from "@/server/auth";
import { requireRecentReauth } from "@/server/auth/staff";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { optionsForStaff, ownerChangeAddress } from "@/server/payments/crypto/options";

/**
 * OWNER-ADDR-01: the owner replaces a receiving address and (optionally) turns it straight back on, alone. Needs the
 * owner role, Security settings, Payments: Manage and a fresh re-authentication. Every active owner is emailed.
 */
export const POST = route<{ params: Promise<{ id: string }> }>(async (request, { params }) => {
  assertSameOrigin(request);
  const actor = await requireStaff("securitySettings");
  await authorize(actor, "payments:manage");
  requireRecentReauth(actor.context.session);
  await ownerChangeAddress(getDb(), actor, (await params).id, await request.json().catch(() => ({})), await clientInfo());
  return privateJson(await optionsForStaff(getDb(), actor.userId));
});
