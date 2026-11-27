import { z } from "zod";
import { requireStaff } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { errors } from "@/server/errors";
import { assertSameOrigin, privateJson, route } from "@/server/http";
import { friendDiscount, referrerCredit } from "@/lib/benefits";
import { listBenefitRules } from "@/server/referrals/benefits";

const cents = z.number().int().min(0).max(100_000_000).nullable().optional();
const Body = z.strictObject({ key: z.string(), grossCents: cents, fulfillmentCostCents: cents, feesCents: cents, discountsCents: cents, refundsCents: cents, otherPromotion: z.boolean().optional() });

/** Calculates what a draft benefit would propose for example numbers. Writes nothing (Referrals: View). */
export const POST = route(async (request) => {
  assertSameOrigin(request);
  await requireStaff("referrals:view");
  const b = Body.parse(await request.json().catch(() => ({})));
  const rule = (await listBenefitRules(getDb())).find((r) => r.key === b.key && r.status === "draft");
  if (!rule) throw errors.notFound("That benefit");
  const f = { grossCents: b.grossCents ?? null, fulfillmentCostCents: b.fulfillmentCostCents ?? null, feesCents: b.feesCents ?? null, discountsCents: b.discountsCents ?? null, refundsCents: b.refundsCents ?? null };
  // Preview only: service eligibility and budget are checked during a real assessment.
  const result = rule.kind === "service_credit" ? referrerCredit(rule, f) : friendDiscount(rule, f.grossCents, Boolean(b.otherPromotion));
  return privateJson({ rule: { key: rule.key, version: rule.version }, result });
});
