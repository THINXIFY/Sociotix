import { requireStaff } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { privateJson, route } from "@/server/http";
import { adminRewards } from "@/server/referrals/rewards";

/** Customers' rewards with search and status filters (Referrals: View). */
export const GET = route(async (request) => {
  await requireStaff("referrals:view");
  const url = new URL(request.url);
  return privateJson(await adminRewards(getDb(), { status: (url.searchParams.get("status") ?? "all") as "all", q: url.searchParams.get("q") ?? "" }));
});
