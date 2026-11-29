import { requireCustomer } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { errors } from "@/server/errors";
import { privateJson, route } from "@/server/http";
import { getOwnCryptoPayment } from "@/server/payments/crypto/payments";

export const GET = route<{ params: Promise<{ ref: string }> }>(async (_request, { params }) => {
  const actor = await requireCustomer();
  const payment = await getOwnCryptoPayment(getDb(), actor.customerId, (await params).ref);
  if (!payment) throw errors.notFound("That payment");
  return privateJson({ payment });
});
