import { requireStaff } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { errors } from "@/server/errors";
import { privateJson, route } from "@/server/http";
import { getCryptoForStaff } from "@/server/payments/crypto/payments";

export const GET = route<{ params: Promise<{ ref: string }> }>(async (_request, { params }) => {
  const actor = await requireStaff("payments:view");
  const payment = await getCryptoForStaff(getDb(), (await params).ref, actor.userId);
  if (!payment) throw errors.notFound("That payment");
  return privateJson({ payment });
});
