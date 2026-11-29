import { requireStaff } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { privateJson, route } from "@/server/http";
import { listCryptoForStaff } from "@/server/payments/crypto/payments";

export const GET = route(async (request) => {
  await requireStaff("payments:view");
  const p = new URL(request.url).searchParams;
  return privateJson(await listCryptoForStaff(getDb(), Object.fromEntries([...p.entries()].filter(([, v]) => v !== ""))));
});
