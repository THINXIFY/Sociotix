import type { Metadata } from "next";

/**
 * Site identity and canonical URLs for metadata, sitemaps and structured data
 * (SEO-01). Server-side only in practice: it reads APP_URL, which is never
 * exposed to the browser.
 *
 * The canonical origin is APP_URL. Production requires it (https, validated
 * in env.ts); this module also refuses to fall back to localhost when
 * APP_ENV=production, so canonicals and the sitemap can never point there.
 */

export const SITE = {
  name: "Sociotix",
  aiName: "Sociotix AI",
  tagline: "Smarter Social. Bigger Impact.",
  /** Brand positioning. Describes where the product is going; page copy states what works today. */
  positioning: "AI-Powered Social Growth & Marketing Platform",
  description: "Sociotix is a social growth and marketing platform: one clear marketplace for social media services across every major platform, order tracking in one dashboard, and Sociotix AI tools for planning social content as they launch.",
  locale: "en_US",
  /** The public contact address (footer, privacy policy, media kit) and the Organization's contact point. */
  contactEmail: "hello@sociotix.com",
} as const;

const DEV_ORIGIN = "http://localhost:3000";

export function siteOrigin(): string {
  const raw = process.env.APP_URL?.trim();
  if (raw) {
    try {
      return new URL(raw).origin;
    } catch {
      // Invalid values are reported by env validation; fall through.
    }
  }
  if (process.env.APP_ENV === "production") throw new Error("APP_URL must be set to the public https origin in production (canonical URLs and the sitemap use it).");
  return DEV_ORIGIN;
}

export const absoluteUrl = (path = "/") => new URL(path, siteOrigin()).toString();

/** Google Search Console verification for the sociotix.com property (meta-tag method). Keep it: removing it unverifies the site. */
const GOOGLE_SITE_VERIFICATION = "wnqCouxANeD3OrvqBf8Pz5DsYsK4b5U0rpMJhVMMPaA";

export function siteVerification(): Metadata["verification"] {
  const google = process.env.GOOGLE_SITE_VERIFICATION?.trim() || GOOGLE_SITE_VERIFICATION;
  const bing = process.env.BING_SITE_VERIFICATION?.trim();
  if (!google && !bing) return undefined;
  return { ...(google ? { google } : {}), ...(bing ? { other: { "msvalidate.01": bing } } : {}) };
}
