import { requireStaff } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { checkCryptoPayment, getCryptoForStaff } from "@/server/payments/crypto/payments";

/** Read the transaction from the blockchain and assess it (read-only; nothing is recorded or credited). */
export const POST = route<{ params: Promise<{ ref: string }> }>(async (request, { params }) => {
  assertSameOrigin(request);
  const actor = await requireStaff("approveDeposits");
  const { ref } = await params;
  const assessment = await checkCryptoPayment(getDb(), actor, ref);
  return privateJson({ assessment, payment: await getCryptoForStaff(getDb(), ref, actor.userId) });
});
