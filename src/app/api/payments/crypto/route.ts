import { requireCustomer } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { privateJson, route } from "@/server/http";
import { cryptoAvailability } from "@/server/payments/crypto/payments";

/** PAY-CRYPTO-01: whether crypto payments are open, the enabled options (no secrets), and whether ordering is open. */
export const GET = route(async () => {
  await requireCustomer();
  return privateJson(await cryptoAvailability(getDb()));
});
