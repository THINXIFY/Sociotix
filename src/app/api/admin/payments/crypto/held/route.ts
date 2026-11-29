import { clientInfo, requireStaff } from "@/server/auth";
import { requireRecentReauth } from "@/server/auth/staff";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { listHeldForStaff, recordUnmatchedTransfer } from "@/server/payments/crypto/held";

/** Held crypto funds: received but not (fully) credited, until returned or credited. */
export const GET = route(async (request) => {
  const actor = await requireStaff("payments:view");
  const status = new URL(request.url).searchParams.get("status") ?? undefined;
  return privateJson(await listHeldForStaff(getDb(), { status: status as "open" | "resolved" | "all" | undefined }, actor.userId));
});

/** Record a transfer to our wallet with no matching payment (checked on the blockchain). Needs "Approve deposits" and a fresh re-authentication. */
export const POST = route(async (request) => {
  assertSameOrigin(request);
  const actor = await requireStaff("approveDeposits");
  requireRecentReauth(actor.context.session);
  await recordUnmatchedTransfer(getDb(), actor, await request.json().catch(() => ({})), await clientInfo());
  return privateJson(await listHeldForStaff(getDb(), {}, actor.userId), { status: 201 });
});
