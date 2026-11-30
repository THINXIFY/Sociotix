import { z } from "zod";
import { clientInfo } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { closeCheckout, createLaunchRequest, launchOverview, ownerLaunch, recordSignoff, revokeSignoff, suspendCrypto } from "@/server/launch/controls";
import { launchViewer } from "@/server/launch/http";

/** LAUNCH-01 overview: ordering, crypto, services, financial readiness, requests and recent decisions. */
export const GET = route(async () => {
  const actor = await launchViewer();
  return privateJson(await launchOverview(getDb(), actor));
});

const body = z.object({ type: z.enum(["close_checkout", "suspend_crypto", "request", "record_signoff", "revoke_signoff", "owner_launch"]) }).passthrough();

/** Platform-wide actions. Each checks its own permission; all need a fresh re-authentication. */
export const POST = route(async (request) => {
  assertSameOrigin(request);
  const actor = await launchViewer({ change: true });
  const raw = await request.json().catch(() => ({}));
  const input = body.parse(raw);
  const db = getDb();
  const client = await clientInfo();
  if (input.type === "close_checkout") await closeCheckout(db, actor, raw, client);
  else if (input.type === "suspend_crypto") await suspendCrypto(db, actor, raw, client);
  else if (input.type === "request") await createLaunchRequest(db, actor, raw, client);
  else if (input.type === "record_signoff") await recordSignoff(db, actor, raw, client);
  else if (input.type === "owner_launch") await ownerLaunch(db, actor, raw, client);
  else await revokeSignoff(db, actor, raw, client);
  return privateJson(await launchOverview(db, actor));
});
