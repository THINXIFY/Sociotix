import { clientInfo, requireCustomer } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { createCryptoPayment, listOwnCryptoPayments } from "@/server/payments/crypto/payments";

/** The caller's own crypto payments, newest first. */
export const GET = route(async () => {
  const actor = await requireCustomer();
  return privateJson({ items: await listOwnCryptoPayments(getDb(), actor.customerId, 10) });
});

/**
 * Quote a crypto payment for a wallet top-up or an order. Nothing is charged and no balance changes.
 * Requires an `Idempotency-Key` header; a retry returns the original payment and its original quote.
 */
export const POST = route(async (request) => {
  assertSameOrigin(request);
  const actor = await requireCustomer();
  const result = await createCryptoPayment(getDb(), actor, await request.json().catch(() => ({})), request.headers.get("idempotency-key"), await clientInfo());
  return privateJson(result, { status: result.replayed ? 200 : 201 });
});
