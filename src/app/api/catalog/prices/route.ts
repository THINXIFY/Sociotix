import { connection } from "next/server";
import { publishedPrices } from "@/server/catalog/catalog";
import { getDb } from "@/server/db/client";
import { route } from "@/server/http";

/** Public published prices for every listed service (customer-safe: price, unit, limits, orderable). */
export const GET = route(async () => {
  await connection();
  return Response.json({ prices: await publishedPrices(getDb()) }, { headers: { "cache-control": "public, max-age=60, s-maxage=300" } });
});
