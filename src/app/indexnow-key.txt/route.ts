import { connection } from "next/server";
import { getEnv } from "@/server/env";
import { indexNowKey } from "@/server/seo/indexnow";

/** The IndexNow key file (SEO-02): production only, so staging and local copies are never submitted. */
export async function GET() {
  await connection();
  let production = false;
  try {
    production = getEnv().APP_ENV === "production";
  } catch {
    production = false;
  }
  if (!production) return new Response("Not found", { status: 404 });
  return new Response(indexNowKey(), { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
