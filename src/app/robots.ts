import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { absoluteUrl } from "@/lib/seo/site";

/**
 * robots.txt (SEO-01). Crawl hints only — never a security control: private
 * areas are protected by authentication, and their pages also send noindex.
 * Sign-in and registration pages stay crawlable so their noindex is seen.
 *
 * Only production (sociotix.com) may be crawled. Staging (staging.sociotix.com) and every other environment
 * disallow everything, so a copy of the site is never indexed. Read per request rather than at build time, so
 * this can't be baked wrong by a build. (Canonical URLs still are fixed at build time: build with the env file loaded.)
 */
export function robotsFor(appEnv: string | undefined): MetadataRoute.Robots {
  if (appEnv !== "production") return { rules: [{ userAgent: "*", disallow: "/" }] };
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/dashboard", "/admin", "/api/", "/dev/", "/r/"] }],
    sitemap: absoluteUrl("/sitemap.xml"),
  };
}

export default async function robots(): Promise<MetadataRoute.Robots> {
  await connection();
  return robotsFor(process.env.APP_ENV);
}
