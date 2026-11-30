import { clientInfo, requireCustomer } from "@/server/auth";
import { hit } from "@/server/auth/rate-limit";
import { getDb } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { startNowpaymentsDeposit } from "@/server/payments/nowpayments";

const RATE = { limit: 10, windowSeconds: 600 };

/**
 * PAY-NOWPAY-01: start an instant crypto checkout. Creates a deposit and a NOWPayments invoice for the amount and
 * returns the checkout URL. Nothing is credited here. Requires an `Idempotency-Key` header; a retry returns the
 * same checkout.
 */
export const POST = route(async (request) => {
  assertSameOrigin(request);
  const actor = await requireCustomer();
  const db = getDb();
  const limit = await hit(db, "nowpayments-start", actor.userId, RATE);
  if (!limit.ok) throw new AppError("RATE_LIMITED", "You've started several checkouts recently. Please wait a few minutes and try again.");
  const result = await startNowpaymentsDeposit(db, actor, await request.json().catch(() => ({})), request.headers.get("idempotency-key"), await clientInfo());
  return privateJson(result, { status: result.replayed ? 200 : 201 });
});
