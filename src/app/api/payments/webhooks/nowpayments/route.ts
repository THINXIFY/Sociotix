import { getDb } from "@/server/db/client";
import { privateJson, route } from "@/server/http";
import { handleNowpaymentsIpn } from "@/server/payments/nowpayments";

/**
 * NOWPayments instant payment notifications (IPN), PAY-NOWPAY-01. Paste this URL into NOWPayments → Settings →
 * Payments → Instant payment notifications. The signature must verify with NOWPAYMENTS_IPN_SECRET, and the payment
 * is then re-read from the NOWPayments API before anything changes. No session or cookie is involved.
 */
export const POST = route(async (request) => {
  const raw = await request.text();
  const outcome = await handleNowpaymentsIpn(getDb(), raw, request.headers.get("x-nowpayments-sig"));
  return privateJson({ ok: true, outcome });
});
