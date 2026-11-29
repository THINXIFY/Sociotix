import { clientInfo, requireStaff } from "@/server/auth";
import { requireRecentReauth } from "@/server/auth/staff";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { recordCryptoPayment, getCryptoForStaff } from "@/server/payments/crypto/payments";

/** Review 1 of 2: a fresh blockchain check, then the transaction is recorded (nothing is credited). Needs "Approve deposits" and a fresh re-authentication. */
export const POST = route<{ params: Promise<{ ref: string }> }>(async (request, { params }) => {
  assertSameOrigin(request);
  const actor = await requireStaff("approveDeposits");
  requireRecentReauth(actor.context.session);
  const { ref } = await params;
  await recordCryptoPayment(getDb(), actor, ref, await request.json().catch(() => ({})), await clientInfo());
  return privateJson({ payment: await getCryptoForStaff(getDb(), ref, actor.userId) });
});
