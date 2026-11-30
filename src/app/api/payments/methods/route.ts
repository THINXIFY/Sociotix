import { connection } from "next/server";
import { privateJson, route } from "@/server/http";
import { getDb } from "@/server/db/client";
import { methodReadinessLive } from "@/server/payments/methods";

/** Which deposit methods are usable right now and why not. No account details or secrets. */
export const GET = route(async () => {
  await connection();
  return privateJson({ methods: await methodReadinessLive(getDb()) });
});
