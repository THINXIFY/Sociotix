import { authorize, clientInfo, requireStaff } from "@/server/auth";
import { requireRecentReauth } from "@/server/auth/staff";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { optionsForStaff, quickSetupOptions } from "@/server/payments/crypto/options";

/**
 * One-step wallet setup: confirm, verify ownership (attestation) and enable the chosen wallets together. Needs all
 * three wallet permissions (Approve deposits, Security settings, Payments: Manage) and a fresh re-authentication.
 */
export const POST = route(async (request) => {
  assertSameOrigin(request);
  const actor = await requireStaff("payments:manage");
  await authorize(actor, "approveDeposits");
  await authorize(actor, "securitySettings");
  requireRecentReauth(actor.context.session);
  await quickSetupOptions(getDb(), actor, await request.json().catch(() => ({})), await clientInfo());
  return privateJson(await optionsForStaff(getDb(), actor.userId));
});
