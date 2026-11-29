import { clientInfo } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { decideLaunchRequest, launchOverview } from "@/server/launch/controls";
import { launchViewer } from "@/server/launch/http";

/** The second person approves or declines; the requester can cancel. Fresh re-authentication required. */
export const POST = route<{ params: Promise<{ id: string }> }>(async (request, { params }) => {
  assertSameOrigin(request);
  const actor = await launchViewer({ change: true });
  const db = getDb();
  await decideLaunchRequest(db, actor, (await params).id, await request.json().catch(() => ({})), await clientInfo());
  return privateJson(await launchOverview(db, actor));
});
