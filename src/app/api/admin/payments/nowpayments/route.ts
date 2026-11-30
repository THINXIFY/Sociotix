import { clientInfo, requireStaff } from "@/server/auth";
import { requireRecentReauth } from "@/server/auth/staff";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { nowpaymentsStatus, setNowpaymentsSwitch } from "@/server/payments/nowpayments";

/** NOWPayments for the Payments page: connected (env), switched on, sandbox, and the IPN URL to paste. */
export const GET = route(async () => {
  await requireStaff("payments:view");
  return privateJson(await nowpaymentsStatus(getDb()));
});

/** Switch NOWPayments on or off for customers. Payments: Manage and a fresh re-authentication; audited. */
export const POST = route(async (request) => {
  assertSameOrigin(request);
  const actor = await requireStaff("payments:manage");
  requireRecentReauth(actor.context.session);
  await setNowpaymentsSwitch(getDb(), actor, await request.json().catch(() => ({})), await clientInfo());
  return privateJson(await nowpaymentsStatus(getDb()));
});
