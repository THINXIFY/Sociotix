import { z } from "zod";
import { clientInfo } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { activateService, getLaunchService, recordApproval, revokeApproval, suspendService } from "@/server/launch/controls";
import { launchViewer } from "@/server/launch/http";

type Ctx = { params: Promise<{ id: string }> };

export const GET = route<Ctx>(async (_request, { params }) => {
  const actor = await launchViewer();
  return privateJson(await getLaunchService(getDb(), actor, (await params).id));
});

const body = z.object({ type: z.enum(["approve", "revoke", "activate", "suspend"]) }).passthrough();

/** Record or revoke an approval, activate (owner) or suspend. Fresh re-authentication required. */
export const POST = route<Ctx>(async (request, { params }) => {
  assertSameOrigin(request);
  const actor = await launchViewer({ change: true });
  const id = (await params).id;
  const raw = await request.json().catch(() => ({}));
  const input = body.parse(raw);
  const db = getDb();
  const client = await clientInfo();
  if (input.type === "approve") await recordApproval(db, actor, id, raw, client);
  else if (input.type === "revoke") await revokeApproval(db, actor, id, raw, client);
  else if (input.type === "activate") await activateService(db, actor, id, raw, client);
  else await suspendService(db, actor, id, raw, client);
  return privateJson(await getLaunchService(db, actor, id));
});
