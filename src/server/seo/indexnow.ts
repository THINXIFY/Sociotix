import "server-only";
import { hmac } from "../auth/crypto";

/*
 * IndexNow (SEO-02): tells participating search engines (Bing, Yandex, Seznam, Naver and others; not Google) which
 * URLs are new or changed. The key proves the submission comes from the site: it's served at INDEXNOW_KEY_PATH and
 * sent with every submission. It's derived one-way from AUTH_SECRET with a fixed label, so it needs no configuration,
 * is stable across deploys, and never reveals the secret.
 */

export const INDEXNOW_KEY_PATH = "/indexnow-key.txt";
export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
/** Re-send the full sitemap at most this often; new URLs go out on every deploy. */
export const FULL_RESUBMIT_MS = 7 * 24 * 60 * 60 * 1000;

export const indexNowKey = () => hmac("sociotix:indexnow-key:v1").slice(0, 32);

export interface IndexNowState {
  /** Every URL submitted so far (the sitemap at the last successful submission). */
  urls: string[];
  /** When the full list was last sent (ISO). */
  fullAt: string | null;
}

/** What to send now: the whole sitemap when the weekly full resend is due, otherwise only URLs not sent before. */
export function planSubmission(sitemap: string[], state: IndexNowState | null, now = new Date()): { urls: string[]; full: boolean } {
  const due = !state?.fullAt || now.getTime() - new Date(state.fullAt).getTime() >= FULL_RESUBMIT_MS;
  if (due) return { urls: [...new Set(sitemap)], full: true };
  const seen = new Set(state.urls);
  return { urls: [...new Set(sitemap.filter((u) => !seen.has(u)))], full: false };
}

/** <loc> values from a sitemap, limited to the site's own origin (IndexNow rejects other hosts). */
export function sitemapUrls(xml: string, origin: string): string[] {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, "&")).filter((u) => u.startsWith(`${origin}/`) || u === origin);
}
