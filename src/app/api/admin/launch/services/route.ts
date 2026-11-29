import { getDb } from "@/server/db/client";
import { privateJson, route } from "@/server/http";
import { listLaunchServices } from "@/server/launch/controls";
import { launchViewer } from "@/server/launch/http";

/** Services with their six approvals and activation state. Search, platform and status filters. */
export const GET = route(async (request) => {
  await launchViewer();
  const p = new URL(request.url).searchParams;
  return privateJson(await listLaunchServices(getDb(), { q: p.get("q") ?? undefined, platform: p.get("platform") || undefined, status: (p.get("status") as never) ?? undefined, page: p.get("page") ?? undefined, pageSize: p.get("pageSize") ?? undefined }));
});
