import { clientInfo, requireStaff } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { confirmOptionAddress, optionsForStaff } from "@/server/payments/crypto/options";

/**
 * A different staff member confirms the address against the wallet. Needs "Approve deposits" in an MFA-verified
 * session; no extra re-authentication prompt (owner decision, 2026-11-29). Enabling the wallet still needs one.
 */
export const POST = route<{ params: Promise<{ id: string }> }>(async (request, { params }) => {
  assertSameOrigin(request);
  const actor = await requireStaff("approveDeposits");
  await confirmOptionAddress(getDb(), actor, (await params).id, await request.json().catch(() => ({})), await clientInfo());
  return privateJson(await optionsForStaff(getDb(), actor.userId));
});
