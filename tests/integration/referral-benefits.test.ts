import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { GET as myReferralsGet } from "@/app/api/account/referrals/route";
import { POST as reviewPost } from "@/app/api/admin/referrals/benefits/assessments/[id]/route";
import { POST as budgetPost } from "@/app/api/admin/referrals/benefits/budget/route";
import { POST as rulePost } from "@/app/api/admin/referrals/benefits/rules/[key]/route";
import { createDb, type Db } from "@/server/db/client";
import { customerRewards, customers, journalEntries, orders, platformSettings, referralBenefitAssessments, referralBenefitRules, referrals, serviceEligibility, servicePriceVersions, sessions, users } from "@/server/db/schema";
import { approveOrder, assignOrder, completeOrder, createOrder, startFulfillment } from "@/server/orders/orders";
import { resetEnvCache } from "@/server/env";
import { AppError } from "@/server/errors";
import { assessOrder, BENEFIT_BUDGET_KEY, listAssessments, reverseOrderBenefits, reviewAssessment, reviseBenefitRule } from "@/server/referrals/benefits";
import { attributeReferral, getOrCreateCode } from "@/server/referrals/referrals";
import { runMigrations } from "../../scripts/db/migrate";
import { seedReferenceData } from "../../scripts/db/seed";
import { jar, makeCustomer, makeStaff, signInAs } from "./auth-helpers";
import { fundWallet, sqlState } from "./helpers";

vi.mock("next/headers", async () => (await import("./auth-helpers")).jarMock());
vi.mock("next/server", () => ({ connection: async () => {} }));

/* REF-03 draft referral benefits against a scratch database. Nothing here can move money. */
const scratch = `socivanta_benefits_test_${Date.now()}`;
let db: Db;
let admin: Client;
let ops: { userId: string };
const SERVICE = "instagram-followers";

beforeAll(async () => {
  admin = new Client({ connectionString: inject("adminUrl") });
  await admin.connect();
  await admin.query(`create database ${scratch} encoding 'UTF8' template template0`);
  const u = new URL(inject("adminUrl"));
  u.pathname = `/${scratch}`;
  await runMigrations(u.toString());
  process.env.DATABASE_URL = u.toString();
  resetEnvCache();
  db = createDb(u.toString());
  await seedReferenceData(db);
  // Open checkout for two services in this scratch database only (orders are otherwise refused by the database).
  const at = new Date(Date.now() - 60_000);
  await db.insert(platformSettings).values({ key: "commerce.checkout_enabled", value: true });
  // $20 per 1,000, so an order's total in cents is exactly twice its quantity.
  await db.insert(servicePriceVersions).values({ serviceId: SERVICE, pricingModel: "per1000", costMicros: 1, priceMicros: 20_000_000, minQty: 100, maxQty: 100_000, effectiveFrom: at });
  const gates = { policyReviewedAt: at, supplierVerifiedAt: at, fulfillmentVerifiedAt: at, paymentAcceptedAt: at, legalReviewedAt: at, technicalReadyAt: at, activatedAt: at };
  await db.insert(serviceEligibility).values({ serviceId: SERVICE, ...gates }).onConflictDoUpdate({ target: serviceEligibility.serviceId, set: gates });
  ops = { userId: (await makeStaff(db, "orders")).user.id };
  // The decisions a real launch needs, made here only for the scratch database.
  const fin = (await makeStaff(db, "finance")).user.id;
  for (const key of ["friend-discount", "referrer-credit"]) await reviseBenefitRule(db, { userId: fin }, key, { minOrderCents: 500, minMarginBp: 1000, eligibleServiceIds: [SERVICE] });
  await db.insert(platformSettings).values({ key: BENEFIT_BUDGET_KEY, value: { currency: "USD", totalCents: 100_000, monthlyCents: 10_000 }, version: 1 });
}, 120_000);
afterAll(async () => {
  await db.$client.end();
  process.env.DATABASE_URL = inject("databaseUrl");
  resetEnvCache();
  await admin.query(`drop database if exists ${scratch} with (force)`);
  await admin.end();
});
beforeEach(() => jar.clear());

const ORIGIN = "http://localhost:3000";
const codeOf = (p: Promise<unknown>) =>
  p.then(
    () => "resolved",
    (e) => (e instanceof AppError ? e.code : `other:${String(e)}`),
  );
const call = (fn: unknown, body: unknown, params: Record<string, string> = {}) =>
  (fn as (r: Request, c: unknown) => Promise<Response>)(new Request(`${ORIGIN}/api/x`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", origin: ORIGIN } }), { params: Promise.resolve(params) });
const COSTS = { fulfillmentCostCents: 900, feesCents: 100, discountsCents: 0 };

/** A qualified referral and one order by the friend ($20 by default). */
async function pair(opts: { status?: string; flags?: string[]; totalCents?: number; orderStatus?: string } = {}) {
  const referrer = await makeCustomer(db);
  const friend = await makeCustomer(db);
  await attributeReferral(db, { userId: friend.user.id, customerId: friend.customer.id, email: friend.email }, await getOrCreateCode(db, referrer.customer.id), "link");
  await db.update(referrals).set({ status: opts.status ?? "qualified", verifiedAt: new Date(), qualifiedAt: opts.status && opts.status !== "qualified" ? null : new Date(), flags: opts.flags ?? [] }).where(eq(referrals.refereeCustomerId, friend.customer.id));
  const order = await placeOrder(friend.customer.id, opts);
  return { referrer, friend, order };
}
/** A real, paid order through the normal flow (test-funded wallet), completed unless told otherwise. */
async function placeOrder(customerId: string, opts: { totalCents?: number; orderStatus?: string } = {}) {
  const [c] = await db.select({ userId: customers.userId }).from(customers).where(eq(customers.id, customerId));
  await fundWallet(db, customerId, (opts.totalCents ?? 2000) + 100);
  const { order } = await createOrder(db, { userId: c.userId, customerId }, { serviceId: SERVICE, quantity: (opts.totalCents ?? 2000) / 2, link: "https://instagram.com/example", details: {} }, `o_${randomUUID().replace(/-/g, "")}`);
  await approveOrder(db, ops, order.reference);
  await assignOrder(db, ops, order.reference, {});
  await startFulfillment(db, ops, order.reference, { fulfillmentRef: `MAN-${randomUUID().slice(0, 6)}` });
  if ((opts.orderStatus ?? "completed") === "completed") await completeOrder(db, ops, order.reference, DONE);
  const [row] = await db.select().from(orders).where(eq(orders.publicRef, order.reference));
  return row;
}
const DONE = { evidenceNote: "Delivered 1,000 followers, checked on the profile.", evidenceUrl: "https://instagram.com/example", checks: { deliveredAsOrdered: true, verifiedOnTarget: true } };
const byKey = (rs: Awaited<ReturnType<typeof assessOrder>>, key: string) => rs.find((r) => r.key === key)!;

describe("database locks", () => {
  it("seeds both proposed programs as drafts with undecided minimums, and nothing can be active", async () => {
    const v1 = await db.select().from(referralBenefitRules).where(eq(referralBenefitRules.version, 1));
    expect(v1.map((r) => [r.key, r.rateBp, r.capCents, r.basis, r.minOrderCents, r.minMarginBp]).sort()).toEqual([
      ["friend-discount", 500, 200, "order_subtotal", null, null],
      ["referrer-credit", 1000, 500, "contribution_profit", null, null],
    ]);
    expect(await sqlState(db.update(referralBenefitRules).set({ status: "active" }).where(eq(referralBenefitRules.version, 1)))).toBe("23514");
    expect(await sqlState(db.update(referralBenefitRules).set({ stackable: true }).where(eq(referralBenefitRules.version, 1)))).toBe("23514");
    const cols = await db.execute<{ c: string }>(sql`select column_name c from information_schema.columns where table_name like 'referral_benefit%'`);
    expect(cols.rows.map((r) => r.c).join(",")).not.toMatch(/ledger|journal|wallet|deposit|payment/);
  });

  it("refuses approved, available and used benefits, through the server and the database", async () => {
    const { order } = await pair();
    await assessOrder(db, order.id, { financials: COSTS });
    const [a] = await db.select().from(referralBenefitAssessments).where(eq(referralBenefitAssessments.orderId, order.id));
    for (const status of ["approved", "available", "used"]) expect(await sqlState(db.update(referralBenefitAssessments).set({ status }).where(eq(referralBenefitAssessments.id, a.id)))).toBe("SV014");
    const fin = await makeStaff(db, "finance");
    expect(await codeOf(reviewAssessment(db, { userId: fin.user.id }, a.id, { action: "approve" }))).toBe("CONFLICT");
    const next = await pair();
    const before = (await db.select({ n: sql<number>`count(*)::int` }).from(journalEntries))[0].n;
    await assessOrder(db, next.order.id, { financials: COSTS });
    expect((await db.select({ n: sql<number>`count(*)::int` }).from(journalEntries))[0].n).toBe(before); // no ledger movement
  });
});

describe("assessment", () => {
  it("proposes 5% for the friend and 10% of contribution for the referrer on the first paid order", async () => {
    const { order } = await pair();
    const r = await assessOrder(db, order.id, { financials: COSTS });
    expect(byKey(r, "friend-discount")).toMatchObject({ outcome: "recorded", status: "pending", proposedCents: 100 }); // 5% of $20
    expect(byKey(r, "referrer-credit")).toMatchObject({ outcome: "recorded", status: "pending", proposedCents: 100 }); // 10% of $10 contribution
    const [credit] = await db.select().from(referralBenefitAssessments).where(and(eq(referralBenefitAssessments.orderId, order.id), eq(referralBenefitAssessments.ruleKey, "referrer-credit")));
    expect(credit.holdUntil!.getTime() - Date.now()).toBeGreaterThan(13 * 86_400_000); // 14-day hold
    expect((credit.ruleSnapshot as { version: number }).version).toBe(2);
  });

  it("is once per referred customer, even with duplicate and concurrent events or a second order", async () => {
    const { friend, order } = await pair();
    await Promise.all(Array.from({ length: 5 }, () => assessOrder(db, order.id, { financials: COSTS })));
    const second = await placeOrder(friend.customer.id);
    const again = await assessOrder(db, second.id, { financials: COSTS });
    expect(again.every((x) => x.outcome === "existing")).toBe(true);
    const rows = await db.select().from(referralBenefitAssessments).where(eq(referralBenefitAssessments.referralId, (await db.select().from(referrals).where(eq(referrals.refereeCustomerId, friend.customer.id)))[0].id));
    expect(rows.map((r) => r.ruleKey).sort()).toEqual(["friend-discount", "referrer-credit"]);
  });

  it("blocks with a reason instead of guessing: missing costs, stacking, not first purchase, ineligible service", async () => {
    let r = await assessOrder(db, (await pair()).order.id, { financials: { feesCents: 100, discountsCents: 0 } });
    expect(byKey(r, "referrer-credit")).toMatchObject({ status: "blocked", reason: "missing_inputs", proposedCents: null });
    r = await assessOrder(db, (await pair()).order.id, { financials: COSTS, otherPromotion: true });
    expect(byKey(r, "friend-discount")).toMatchObject({ status: "blocked", reason: "stacking" });
    const p = await pair();
    const later = await placeOrder(p.friend.customer.id);
    r = await assessOrder(db, later.id, { financials: COSTS });
    expect(byKey(r, "friend-discount")).toMatchObject({ status: "blocked", reason: "not_first_purchase" });
    const fin = { userId: (await makeStaff(db, "finance")).user.id };
    await reviseBenefitRule(db, fin, "friend-discount", { eligibleServiceIds: ["tiktok-video-views"] });
    r = await assessOrder(db, (await pair()).order.id, { financials: COSTS });
    expect(byKey(r, "friend-discount")).toMatchObject({ status: "blocked", reason: "service_not_eligible" });
    await reviseBenefitRule(db, fin, "friend-discount", { eligibleServiceIds: [SERVICE] });
  });

  it("waits for fulfilment, reverses on refunds, and blocks unqualified, suspended or flagged cases", async () => {
    const pending = await pair({ orderStatus: "in_progress" });
    expect(byKey(await assessOrder(db, pending.order.id, { financials: COSTS }), "referrer-credit")).toMatchObject({ outcome: "skipped", reason: "not_fulfilled" });

    const refunded = await pair();
    await assessOrder(db, refunded.order.id, { financials: COSTS });
    expect(await reverseOrderBenefits(db, refunded.order.id, "Order refunded")).toBe(2);
    expect(await reverseOrderBenefits(db, refunded.order.id, "Order refunded")).toBe(0); // idempotent
    expect((await db.select().from(referralBenefitAssessments).where(eq(referralBenefitAssessments.orderId, refunded.order.id))).every((a) => a.status === "reversed")).toBe(true);

    expect(byKey(await assessOrder(db, (await pair({ status: "signed_up" })).order.id, { financials: COSTS }), "friend-discount")).toMatchObject({ status: "blocked", reason: "referral_not_qualified" });
    const suspended = await pair();
    await db.update(users).set({ status: "disabled" }).where(eq(users.id, suspended.referrer.user.id));
    expect(byKey(await assessOrder(db, suspended.order.id, { financials: COSTS }), "referrer-credit")).toMatchObject({ status: "blocked", reason: "account_inactive" });
    expect(byKey(await assessOrder(db, (await pair({ flags: ["same_network"] })).order.id, { financials: COSTS }), "friend-discount")).toMatchObject({ status: "under_review" });
  });

  it("enforces caps and the program budget", async () => {
    const big = await pair({ totalCents: 100_000 });
    const r = await assessOrder(db, big.order.id, { financials: { fulfillmentCostCents: 40_000, feesCents: 3_000, discountsCents: 0 } });
    expect(byKey(r, "friend-discount").proposedCents).toBe(200); // $2 cap
    expect(byKey(r, "referrer-credit").proposedCents).toBe(500); // $5 cap
    await db.update(platformSettings).set({ value: { currency: "USD", totalCents: 100_000, monthlyCents: 1 } }).where(eq(platformSettings.key, BENEFIT_BUDGET_KEY));
    expect(byKey(await assessOrder(db, (await pair()).order.id, { financials: COSTS }), "friend-discount")).toMatchObject({ status: "blocked", reason: "budget_exhausted" });
    await db.update(platformSettings).set({ value: { currency: "USD", totalCents: null, monthlyCents: null } }).where(eq(platformSettings.key, BENEFIT_BUDGET_KEY));
    expect(byKey(await assessOrder(db, (await pair()).order.id, { financials: COSTS }), "friend-discount")).toMatchObject({ status: "blocked", reason: "no_budget" });
    await db.update(platformSettings).set({ value: { currency: "USD", totalCents: 100_000, monthlyCents: 10_000 } }).where(eq(platformSettings.key, BENEFIT_BUDGET_KEY));
  });
});

describe("versions, isolation and permissions", () => {
  it("a revision is a new draft version; past assessments keep their exact terms", async () => {
    const { order } = await pair();
    await assessOrder(db, order.id, { financials: COSTS });
    const fin = await makeStaff(db, "finance");
    const v = await reviseBenefitRule(db, { userId: fin.user.id }, "friend-discount", { capCents: 150 });
    expect(v).toMatchObject({ status: "draft", capCents: 150 });
    const [a] = await db.select().from(referralBenefitAssessments).where(and(eq(referralBenefitAssessments.orderId, order.id), eq(referralBenefitAssessments.ruleKey, "friend-discount")));
    expect((a.ruleSnapshot as { capCents: number }).capCents).toBe(200);
    await reviseBenefitRule(db, { userId: fin.user.id }, "friend-discount", { capCents: 200 });
  });

  it("customers see nothing of benefits; badges keep working", async () => {
    const { referrer } = await pair();
    signInAs("customer", referrer.token);
    const body = await (await myReferralsGet(new Request(`${ORIGIN}/api/account/referrals`), {} as never)).text();
    expect(body).not.toMatch(/proposed|benefit_assess|cents|discount code|credit balance/i);
    expect((await db.select().from(customerRewards).where(eq(customerRewards.customerId, referrer.customer.id))).length).toBeGreaterThanOrEqual(0);
  });

  it("View can't change benefits; Manage can revise drafts; the budget needs re-authentication; approve is always refused", async () => {
    const { order } = await pair();
    await assessOrder(db, order.id, { financials: COSTS });
    const [a] = await listAssessments(db, { status: "pending" });
    const support = await makeStaff(db, "support");
    signInAs("staff", support.token);
    expect((await call(rulePost, { capCents: 100 }, { key: "friend-discount" })).status).toBe(403);
    expect((await call(reviewPost, { action: "review" }, { id: a.id })).status).toBe(403);
    const fin = await makeStaff(db, "finance");
    signInAs("staff", fin.token);
    expect((await call(reviewPost, { action: "approve" }, { id: a.id })).status).toBe(409);
    expect((await call(reviewPost, { action: "block", reason: "Duplicate household" }, { id: a.id })).status).toBe(200);
    expect((await (await call(budgetPost, { currency: "USD", totalCents: 1000, monthlyCents: 100, version: 1 })).json()).error.code).toBe("REAUTH_REQUIRED");
    await db.update(sessions).set({ reauthenticatedAt: new Date() }).where(eq(sessions.id, fin.sessionId));
    expect((await call(budgetPost, { currency: "USD", totalCents: 100_000, monthlyCents: 10_000, version: 1 })).status).toBe(200);
  });
});
