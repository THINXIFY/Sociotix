import { readFileSync, writeFileSync } from "node:fs";
import { getEnv } from "@/server/env";
import { INDEXNOW_ENDPOINT, INDEXNOW_KEY_PATH, indexNowKey, type IndexNowState, planSubmission, sitemapUrls } from "@/server/seo/indexnow";
import { loadEnvFiles } from "../db/shared";

/*
 * npm run ops:indexnow -- [--state <file>] [--dry-run]
 *
 * Run by deploy-sociotix after a healthy production release (SEO-02). Reads the live sitemap, sends new URLs (and the
 * whole sitemap once a week) to IndexNow, and remembers what it sent in the state file. Production only. It never
 * fails a deploy: every problem is reported on one line and the exit code is still 0.
 */

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const say = (msg: string) => console.log(`IndexNow: ${msg}`);

async function main() {
  loadEnvFiles();
  const env = getEnv();
  if (env.APP_ENV !== "production") return say(`skipped (APP_ENV=${env.APP_ENV}; only production is submitted).`);
  const origin = new URL(env.APP_URL).origin;
  const stateFile = arg("state") ?? "/srv/sociotix/indexnow-state.json";
  const key = indexNowKey();

  // The search engines fetch the key file to check ownership, so confirm it's live first.
  const served = await fetch(`${origin}${INDEXNOW_KEY_PATH}`, { signal: AbortSignal.timeout(15_000) }).then((r) => (r.ok ? r.text() : ""), () => "");
  if (served.trim() !== key) return say(`skipped: ${origin}${INDEXNOW_KEY_PATH} doesn't serve the key yet.`);

  const xml = await fetch(`${origin}/sitemap.xml`, { signal: AbortSignal.timeout(15_000) }).then((r) => (r.ok ? r.text() : ""), () => "");
  const sitemap = sitemapUrls(xml, origin);
  if (!sitemap.length) return say("skipped: the sitemap couldn't be read or is empty.");

  let state: IndexNowState | null = null;
  try {
    state = JSON.parse(readFileSync(stateFile, "utf8")) as IndexNowState;
  } catch {
    state = null; // first run
  }
  const plan = planSubmission(sitemap, state);
  if (!plan.urls.length) return say(`nothing new (${sitemap.length} sitemap URLs already submitted; full resend weekly).`);
  if (process.argv.includes("--dry-run")) return say(`dry run: would submit ${plan.urls.length} URL(s)${plan.full ? " (full sitemap)" : ""}.`);

  const res = await fetch(INDEXNOW_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host: new URL(origin).host, key, keyLocation: `${origin}${INDEXNOW_KEY_PATH}`, urlList: plan.urls.slice(0, 10_000) }),
    signal: AbortSignal.timeout(30_000),
  }).catch((e: unknown) => e as Error);
  if (res instanceof Error) return say(`not sent (${res.message}); will retry on the next deploy.`);
  // 200 OK and 202 Accepted both mean received; anything else is reported and retried next time.
  if (res.status !== 200 && res.status !== 202) return say(`rejected with HTTP ${res.status}; will retry on the next deploy.`);
  const next: IndexNowState = { urls: [...new Set([...(state?.urls ?? []), ...sitemap])], fullAt: plan.full ? new Date().toISOString() : (state?.fullAt ?? null) };
  try {
    writeFileSync(stateFile, JSON.stringify(next, null, 2));
  } catch (e) {
    say(`sent, but the state file couldn't be written (${(e as Error).message}); the next deploy will resend.`);
  }
  say(`submitted ${plan.urls.length} URL(s)${plan.full ? " (full sitemap)" : ""}, HTTP ${res.status}.`);
}

main().catch((e: unknown) => {
  say(`not sent (${e instanceof Error ? e.message.split("\n")[0] : String(e)}); the deploy is unaffected.`);
});
