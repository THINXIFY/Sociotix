import "server-only";
import { cacheLife } from "next/cache";
import { getDb } from "../db/client";
import { AppError } from "../errors";
import { logger } from "../log";
import { type PublishedPrice, publishedPrices } from "./catalog";

/**
 * Published prices for server-rendered public pages (SEO-02 service pages), so crawlers see the same prices the
 * homepage shows after it loads them in the browser. Cached for minutes like the blog: a price change shows up on the
 * next refresh, and an unconfigured or unreachable database (a public-only build) means "no prices", never an error.
 * Prices never make a service orderable; `orderable` comes from the database's eligibility view.
 */
export async function cachedPublishedPrices(): Promise<Record<string, PublishedPrice>> {
  "use cache";
  cacheLife("minutes");
  try {
    return await publishedPrices(getDb());
  } catch (e) {
    if (!(e instanceof AppError)) logger().warn({ reason: (e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : String(e)).split("\n")[0].slice(0, 200) }, "published prices unavailable");
    return {};
  }
}
