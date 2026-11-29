import { clientInfo, requireStaff } from "@/server/auth";
import { requireRecentReauth } from "@/server/auth/staff";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { approveCryptoPayment, getCryptoForStaff } from "@/server/payments/crypto/payments";

/** Review 2 of 2: a different staff member re-checks and approves; the wallet is credited and the order placed, once. Needs "Approve deposits" and a fresh re-authentication. */
export const POST = route<{ params: Promise<{ ref: string }> }>(async (request, { params }) => {
  assertSameOrigin(request);
  const actor = await requireStaff("approveDeposits");
  requireRecentReauth(actor.context.session);
  const { ref } = await params;
  await approveCryptoPayment(getDb(), actor, ref, await request.json().catch(() => ({})), await clientInfo());
  return privateJson({ payment: await getCryptoForStaff(getDb(), ref, actor.userId) });
});
