import { randomUUID } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { GET as myOrders, POST as placeOrderRoute } from "@/app/api/account/orders/route";
import { GET as myOrder } from "@/app/api/account/orders/[ref]/route";
import { POST as myCancel } from "@/app/api/account/orders/[ref]/cancel/route";
import { GET as myWallet } from "@/app/api/account/wallet/route";
import { GET as myWalletHistory } from "@/app/api/account/wallet/transactions/route";
import { POST as orderAction } from "@/app/api/admin/orders/[ref]/[action]/route";
import { GET as staffOrder } from "@/app/api/admin/orders/[ref]/route";
import { GET as staffOrders } from "@/app/api/admin/orders/route";
import { GET as reconciliationRoute } from "@/app/api/admin/payments/reconciliation/route";
import { minimumChargeableQuantity, orderTotalCents } from "@/lib/money";
import { markReauthenticated } from "@/server/auth/sessions";
import { createDb, type Db } from "@/server/db/client";
import { auditLog, fulfillmentAttempts, journalEntries, orders, platformSettings, providers, serviceEligibility, servicePriceVersions } from "@/server/db/schema";
import { resetEnvCache } from "@/server/env";
import { AppError } from "@/server/errors";
import { adjustWallet, FINANCIAL_OPERATIONS_ENABLED, refundOrder } from "@/server/ledger/operations";
import { verifyLedger } from "@/server/ledger/ledger";
import {
  approveOrder,
  assignOrder,
  cancelOrderByStaff,
  cancelOwnOrder,
  completeOrder,
  createOrder,
  failOrder,
  getOrderForStaff,
  getOwnOrder,
  listOrdersForStaff,
  recordProgress,
  rejectOrder,
  startFulfillment,
} from "@/server/orders/orders";
import { ADJUSTMENTS_ENABLED, REFUNDS_ENABLED, requestAdjustment, requestRefund } from "@/server/payments/adjustments";
import { createDeposit, recordBankReceipt, verifyAndCredit } from "@/server/payments/deposits";
import { financialSummary, reconcile } from "@/server/payments/reconcile";
import { fulfillmentDetail, prepareAttempt, reconcileAttempt, resolveUnknown, submitAttempt } from "@/server/providers/fulfillment";
import { createMockAdapter } from "@/server/providers/mock";
import { createProvider, saveMapping, setCredential, setMappingActive } from "@/server/providers/providers";
import { ADAPTERS, SUBMISSIONS_ENABLED } from "@/server/providers/registry";
import { listNotifications } from "@/server/support/notifications";
import { walletSummary } from "@/server/wallet/wallet";
import { runMigrations } from "../../scripts/db/migrate";
import { seedReferenceData } from "../../scripts/db/seed";
import { jar, makeCustomer, makeStaff, signInAs } from "./auth-helpers";
import { sqlState } from "./helpers";

vi.mock("next/headers", async () => (await import("./auth-helpers")).jarMock());
vi.mock("next/server", () => ({ connection: async () => {} }));

/*
 * SMM-E2E-01: the whole order lifecycle, end to end, in its OWN throwaway database.
 *
 *  - Wallets are funded only through the real two-person bank-deposit flow (no test shortcuts), so the final
 *    reconciliation must come back with zero exceptions.
 *  - Checkout, the six launch checks and a bank account fixture exist ONLY in this scratch database and process.
 *    Every check is first shown to refuse orders on its own, then recorded here the same way an owner would.
 *  - Fulfilment is simulated with the in-memory mock provider (never registered, no network, fake credential).
 *  - Prices are the current published prices for these services ($ per 1,000).
 */
const scratch = `socivanta_e2e_test_${Date.now()}`;
let db: Db;
let admin: Client;
const BANK = { PAYMENTS_BANK_ENABLED: "true", PAYMENTS_BANK_ACCOUNT_NAME: "Sociotix Test Ltd", PAYMENTS_BANK_NAME: "Test Bank (fixture)", PAYMENTS_BANK_ACCOUNT: "TEST-0000-FIXTURE" };

beforeAll(async () => {
  admin = new Client({ connectionString: inject("adminUrl") });
  await admin.connect();
  await admin.query(`create database ${scratch}`);
  const u = new URL(inject("adminUrl"));
  u.pathname = `/${scratch}`;
  await runMigrations(u.toString());
  process.env.DATABASE_URL = u.toString();
  Object.assign(process.env, BANK);
  resetEnvCache();
  db = createDb(u.toString());
  await seedReferenceData(db);
}, 120_000);
afterEach(() => jar.clear());
afterAll(async () => {
  await db.$client.end();
  for (const k of Object.keys(BANK)) delete process.env[k];
  process.env.DATABASE_URL = inject("databaseUrl");
  resetEnvCache();
  await admin.query(`drop database if exists ${scratch} with (force)`);
  await admin.end();
});

/* ------------------------------------------------------------------ helpers */

const ORIGIN = "http://localhost:3000";
const call = (fn: unknown, init: RequestInit = {}, ctx: unknown = {}, url = "/api/x") =>
  (fn as (r: Request, c: unknown) => Promise<Response>)(new Request(ORIGIN + url, { ...init, headers: { "content-type": "application/json", origin: ORIGIN, ...(init.headers ?? {}) } }), ctx);
const json = async <T,>(r: Response | Promise<Response>) => (await (await r).json()) as T;
const codeOf = (p: Promise<unknown> | (() => unknown)) =>
  Promise.resolve()
    .then(() => (typeof p === "function" ? p() : p))
    .then(
      () => "resolved",
      (e) => (e instanceof AppError ? `${e.code}${e.details?.field ? `:${e.details.field}` : ""}` : e?.name === "ZodError" ? "ZOD" : `other:${String(e)}`),
    );
const key = () => `e2e_${randomUUID().replace(/-/g, "")}`;
type Cust = Awaited<ReturnType<typeof makeCustomer>>;
const actorOf = (c: Cust) => ({ userId: c.user.id, customerId: c.customer.id });
const refCtx = (ref: string) => ({ params: Promise.resolve({ ref }) });
const actCtx = (ref: string, action: string) => ({ params: Promise.resolve({ ref, action }) });
const balance = async (c: Cust) => (await walletSummary(db, c.customer.id)).availableCents;
const done = (what: string) => ({ evidenceNote: `Delivered ${what}, checked on the target profile.`, evidenceUrl: "https://instagram.com/e2e.example", checks: { deliveredAsOrdered: true, verifiedOnTarget: true } as const });

// Current published prices (micros per 1,000) for the services used here.
const PRICE = {
  likes: { id: "instagram-post-likes", micros: 3_480_000, min: 100, max: 100_000 },
  views: { id: "instagram-reels-views", micros: 84_000, min: 100, max: 1_000_000 },
  followers: { id: "instagram-followers", micros: 6_250_000, min: 100, max: 100_000 },
  xViews: { id: "x-post-views", micros: 40_000, min: 100, max: 1_000_000 },
};
const LINK = "https://instagram.com/e2e.example";
const order = (svc: { id: string }, quantity: number, link = svc.id.startsWith("x-") ? "https://x.com/e2e/status/1" : LINK) => ({ serviceId: svc.id, quantity, link, details: {} });

const GATES = ["policyReviewedAt", "supplierVerifiedAt", "fulfillmentVerifiedAt", "paymentAcceptedAt", "legalReviewedAt", "technicalReadyAt"] as const;
const setCheckout = (on: boolean) => db.insert(platformSettings).values({ key: "commerce.checkout_enabled", value: on }).onConflictDoUpdate({ target: platformSettings.key, set: { value: on } });
async function setGates(serviceId: string, gates: readonly (typeof GATES)[number][]) {
  const now = new Date(Date.now() - 60_000);
  const row = { ...Object.fromEntries(GATES.map((g) => [g, gates.includes(g) ? now : null])), activatedAt: gates.length === GATES.length ? now : null };
  await db.insert(serviceEligibility).values({ serviceId, ...row }).onConflictDoUpdate({ target: serviceEligibility.serviceId, set: row });
}
async function publishPrice(p: { id: string; micros: number; min: number; max: number }) {
  await db.insert(servicePriceVersions).values({ serviceId: p.id, pricingModel: "per1000", costMicros: Math.round(p.micros / 1.6), priceMicros: p.micros, minQty: p.min, maxQty: p.max, effectiveFrom: new Date(Date.now() - 60_000) });
}

let ops: Awaited<ReturnType<typeof makeStaff>>;
let finA: Awaited<ReturnType<typeof makeStaff>>;
let finB: Awaited<ReturnType<typeof makeStaff>>;
const opsActor = () => ({ userId: ops.user.id });

/** Funds a wallet the real way: request → receipt on our statement (finance A) → verified by a different person (finance B). */
async function deposit(c: Cust, cents: number) {
  const { deposit: d } = await createDeposit(db, actorOf(c), { amountCents: cents, currency: "USD", method: "bank" }, key());
  await recordBankReceipt(db, { userId: finA.user.id }, d.reference, { bankReference: `E2E${randomUUID().slice(0, 8)}`, amountReceivedCents: cents, receivedOn: new Date().toISOString().slice(0, 10), payerName: "Test Customer", checks: { onBankStatement: true, referenceMatches: true, fundsCleared: true } });
  await verifyAndCredit(db, { userId: finB.user.id }, d.reference);
  return d.reference;
}
async function fundedCustomer(cents: number) {
  const c = await makeCustomer(db);
  await deposit(c, cents);
  return c;
}

/** Zero exceptions, a balanced ledger, and committed funds equal to every order still holding money. */
async function expectReconciled() {
  const r = await reconcile(db);
  expect(r.exceptions).toEqual([]);
  const ledger = await verifyLedger(db);
  expect(ledger.unbalancedEntries).toBe(0);
  expect(ledger.balanceMismatches).toEqual([]);
  const held = await db.execute<{ cents: string }>(sql`select coalesce(sum(total_cents), 0)::text as cents from orders where payment_status in ('charged', 'refund_review') and revenue_status <> 'recognized'`);
  const s = await financialSummary(db);
  expect(s.committedToOrdersCents).toBe(Number(held.rows[0].cents));
  expect(s.negativeWallets).toBe(0);
  return s;
}
const auditActions = async (targetId: string) => (await db.select({ action: auditLog.action }).from(auditLog).where(eq(auditLog.targetId, targetId)).orderBy(asc(auditLog.at))).map((r) => r.action);
const orderRow = async (ref: string) => (await db.select().from(orders).where(eq(orders.publicRef, ref)))[0];
const releaseCount = async (ref: string) => (await db.execute<{ n: number }>(sql`select count(*)::int as n from journal_entries where kind = 'order_cancel' and reference_id = ${ref}`)).rows[0].n;

/** Approve → assign → start, as an order manager. */
async function toInProgress(ref: string, fulfillmentRef = "MAN-E2E-1") {
  await approveOrder(db, opsActor(), ref);
  await assignOrder(db, opsActor(), ref, {});
  await startFulfillment(db, opsActor(), ref, { fulfillmentRef });
}

/* -------------------------------------------------------------------- tests */

describe("SMM-E2E-01 · 0. posture of this build", () => {
  it("ships with checkout, provider submissions, refunds and adjustments switched off in code", () => {
    expect(ADAPTERS).toEqual({});
    expect(SUBMISSIONS_ENABLED).toBe(false);
    expect(REFUNDS_ENABLED).toBe(false);
    expect(ADJUSTMENTS_ENABLED).toBe(false);
    expect(FINANCIAL_OPERATIONS_ENABLED).toBe(false);
  });
});

describe("SMM-E2E-01 · 1. the six launch checks are enforced (no bypass)", () => {
  beforeAll(async () => {
    ops = await makeStaff(db, "orders");
    finA = await makeStaff(db, "finance");
    finB = await makeStaff(db, "finance");
    for (const p of Object.values(PRICE)) await publishPrice(p);
  });

  it("with checkout off, a priced service with every check recorded still can't be ordered, and nothing is charged", async () => {
    await setCheckout(false);
    await setGates(PRICE.likes.id, GATES);
    const c = await fundedCustomer(5_000);
    expect(await codeOf(createOrder(db, actorOf(c), order(PRICE.likes, 1000), key()))).toBe("FEATURE_DISABLED");
    signInAs("customer", c.token);
    const r = await call(placeOrderRoute, { method: "POST", body: JSON.stringify(order(PRICE.likes, 1000)), headers: { "idempotency-key": key() } });
    expect(r.status).toBe(503);
    expect(await balance(c)).toBe(5_000);
    // The database refuses a direct insert too (SV009), whatever the application does.
    const [pv] = await db.select({ id: servicePriceVersions.id }).from(servicePriceVersions).where(eq(servicePriceVersions.serviceId, PRICE.likes.id)).limit(1);
    expect(await sqlState(db.execute(sql`insert into orders (public_ref, customer_id, service_id, price_version_id, quantity, unit_price_micros, total_cents, idempotency_key) values ('ORD-E2EDIRECT', ${c.customer.id}, ${PRICE.likes.id}, ${pv.id}, 1000, 1, 1, 'k-e2e-direct-0001')`))).toBe("SV009");
  });

  it.each(GATES)("with checkout on, missing only %s keeps the service unorderable", async (missing) => {
    await setCheckout(true);
    await setGates(PRICE.likes.id, GATES.filter((g) => g !== missing));
    const c = await fundedCustomer(5_000);
    expect(await codeOf(createOrder(db, actorOf(c), order(PRICE.likes, 1000), key()))).toBe("FEATURE_DISABLED");
    expect(await balance(c)).toBe(5_000);
    expect((await db.execute<{ n: number }>(sql`select count(*)::int as n from purchasable_services where service_id = ${PRICE.likes.id}`)).rows[0].n).toBe(0);
  });

  it("a service with no published price is never orderable, even with all six checks", async () => {
    await setGates("tiktok-followers", GATES);
    const c = await fundedCustomer(5_000);
    expect(await codeOf(createOrder(db, actorOf(c), { serviceId: "tiktok-followers", quantity: 1000, link: "https://tiktok.com/@e2e", details: {} }, key()))).toBe("FEATURE_DISABLED");
  });

  afterAll(async () => {
    // From here on, only the four services under test are orderable in this scratch database.
    await setCheckout(true);
    for (const p of Object.values(PRICE)) await setGates(p.id, GATES);
    await setGates("tiktok-followers", []);
  });
});

describe("SMM-E2E-01 · 2. wallet funding (bank transfer, two-person verification)", () => {
  it("credits exactly once, only after a second person verifies, and the customer sees it", async () => {
    const c = await makeCustomer(db);
    const { deposit: d } = await createDeposit(db, actorOf(c), { amountCents: 10_000, currency: "USD", method: "bank" }, key());
    expect(await walletSummary(db, c.customer.id)).toMatchObject({ availableCents: 0, pendingCents: 10_000 });
    // An order can't be paid from a pending deposit.
    expect(await codeOf(createOrder(db, actorOf(c), order(PRICE.likes, 1000), key()))).toBe("INSUFFICIENT_FUNDS");
    const receipt = { bankReference: `E2E${randomUUID().slice(0, 8)}`, amountReceivedCents: 10_000, receivedOn: new Date().toISOString().slice(0, 10), payerName: "Test Customer", checks: { onBankStatement: true, referenceMatches: true, fundsCleared: true } };
    expect(await codeOf(recordBankReceipt(db, { userId: finA.user.id }, d.reference, { ...receipt, amountReceivedCents: 9_999 }))).toBe("VALIDATION_FAILED:amountReceivedCents");
    await recordBankReceipt(db, { userId: finA.user.id }, d.reference, receipt);
    expect(await codeOf(verifyAndCredit(db, { userId: finA.user.id }, d.reference))).toBe("CONFLICT"); // same person
    const [a, b] = await Promise.all([verifyAndCredit(db, { userId: finB.user.id }, d.reference), verifyAndCredit(db, { userId: finB.user.id }, d.reference)]);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
    expect(await walletSummary(db, c.customer.id)).toMatchObject({ availableCents: 10_000, pendingCents: 0 });
    // The same bank payment can't be credited to a second request.
    const second = await createDeposit(db, actorOf(c), { amountCents: 10_000, currency: "USD", method: "bank" }, key());
    expect(await codeOf(recordBankReceipt(db, { userId: finA.user.id }, second.deposit.reference, receipt))).toBe("CONFLICT");
    signInAs("customer", c.token);
    expect(await json(call(myWallet))).toMatchObject({ availableCents: 10_000, currency: "USD" });
    const history = await json<{ items: { kind: string; amountCents: number }[] }>(call(myWalletHistory));
    expect(history.items).toEqual([expect.objectContaining({ kind: "deposit_credit", amountCents: 10_000 })]);
    await expectReconciled();
  });
});

describe("SMM-E2E-01 · 3. price calculation and deduction", () => {
  it("charges the published price, half-up to the cent, and freezes it on the order", async () => {
    const c = await fundedCustomer(10_000);
    const cases: [keyof typeof PRICE, number, number][] = [
      ["likes", 2_500, 870], // $3.48 × 2.5 = $8.70
      ["views", 12_345, 104], // $0.084 × 12.345 = $1.03698 → $1.04
      ["followers", 1_000, 625], // $6.25
      ["likes", 1_001, 348], // $3.48348 → $3.48 (half-up, not rounded up)
    ];
    let expected = 10_000;
    for (const [svc, qty, cents] of cases) {
      expect(orderTotalCents("per1000", PRICE[svc].micros, qty)).toBe(cents);
      const { order: o } = await createOrder(db, actorOf(c), order(PRICE[svc], qty), key());
      expected -= cents;
      expect(o).toMatchObject({ totalCents: cents, quantity: qty, status: "pending_review", paymentStatus: "charged", unitPrice: { micros: PRICE[svc].micros, unit: "per 1,000" } });
      expect(await balance(c)).toBe(expected);
    }
    // A price change after ordering never changes an existing order.
    const [first] = (await db.select().from(orders).where(eq(orders.customerId, c.customer.id)).orderBy(asc(orders.placedAt)).limit(1));
    await publishPrice({ ...PRICE.likes, micros: 9_990_000 });
    expect((await getOwnOrder(db, c.customer.id, first.publicRef))!.totalCents).toBe(870);
    expect((await createOrder(db, actorOf(c), order(PRICE.likes, 1_000), key())).order.totalCents).toBe(999);
    await publishPrice(PRICE.likes);
    expect(await balance(c)).toBe(expected - 999);
    await expectReconciled();
  });

  it("refuses quantities outside the limits, client-supplied prices and orders the wallet can't cover", async () => {
    const c = await fundedCustomer(1_000);
    expect(await codeOf(createOrder(db, actorOf(c), order(PRICE.likes, 99), key()))).toBe("VALIDATION_FAILED:quantity");
    expect(await codeOf(createOrder(db, actorOf(c), order(PRICE.likes, 100_001), key()))).toBe("VALIDATION_FAILED:quantity");
    expect(await codeOf(createOrder(db, actorOf(c), { ...order(PRICE.likes, 1000), totalCents: 1 }, key()))).toBe("ZOD");
    expect(await codeOf(createOrder(db, actorOf(c), order(PRICE.followers, 2_000), key()))).toBe("INSUFFICIENT_FUNDS"); // $12.50 > $10.00
    expect(await balance(c)).toBe(1_000);
    expect((await db.select().from(orders).where(eq(orders.customerId, c.customer.id))).length).toBe(0);
  });

  it("D1 (fixed in SMM-E2E-02): X Post Views' minimum goes from 100 to 1,000 at the same price; older orders keep their terms", async () => {
    // Before the fix: 100 × $0.04 / 1,000 = $0.004 → 0¢, so the advertised minimum couldn't be ordered (first chargeable: 125).
    expect(orderTotalCents("per1000", PRICE.xViews.micros, 100)).toBe(0);
    expect(minimumChargeableQuantity("per1000", PRICE.xViews.micros)).toBe(125);
    const c = await fundedCustomer(1_000);
    expect(await codeOf(createOrder(db, actorOf(c), order(PRICE.xViews, 100), key()))).toBe("VALIDATION_FAILED:quantity");
    const old = (await createOrder(db, actorOf(c), order(PRICE.xViews, 125), key())).order; // placed under the old version
    expect(old.totalCents).toBe(1);

    // The fix: a new price version, same price, minimum 1,000 (append-only; the old version and the order are untouched).
    await publishPrice({ ...PRICE.xViews, min: 1_000 });
    expect(await codeOf(createOrder(db, actorOf(c), order(PRICE.xViews, 125), key()))).toBe("VALIDATION_FAILED:quantity");
    const now = (await createOrder(db, actorOf(c), order(PRICE.xViews, 1_000), key())).order;
    expect(now).toMatchObject({ totalCents: 4, unitPrice: { micros: 40_000 } }); // $0.04
    const kept = await orderRow(old.reference);
    expect(kept).toMatchObject({ totalCents: 1, unitPriceMicros: 40_000 });
    expect(kept.priceSnapshot).toMatchObject({ minQty: 100, unitPriceMicros: 40_000 });
    expect(await balance(c)).toBe(1_000 - 1 - 4);
    await expectReconciled();
  });
});

describe("SMM-E2E-01 · 4. happy path through the customer and admin APIs", () => {
  it("place → review → approve → assign → start → progress → complete, with timelines, notices, balances and audit", async () => {
    const c = await fundedCustomer(5_000);
    signInAs("customer", c.token);
    const placed = await call(placeOrderRoute, { method: "POST", body: JSON.stringify(order(PRICE.likes, 2_000)), headers: { "idempotency-key": key() } });
    expect(placed.status).toBe(201);
    const { order: o } = (await placed.json()) as { order: { reference: string; totalCents: number } };
    expect(o.totalCents).toBe(696);
    expect(await json(call(myWallet))).toMatchObject({ availableCents: 4_304 });
    const mine = await json<{ items: { reference: string; status: string }[]; total: number }>(call(myOrders));
    expect(mine).toMatchObject({ total: 1, items: [{ reference: o.reference, status: "pending_review" }] });

    // Admin dashboard: the order waits in the review queue.
    signInAs("staff", ops.token);
    const queue = await json<{ items: { reference: string }[]; queues: { review: number } }>(call(staffOrders, {}, {}, "/api/admin/orders?status=pending_review"));
    expect(queue.items.map((i) => i.reference)).toContain(o.reference);
    expect(queue.queues.review).toBeGreaterThanOrEqual(1);
    const post = (action: string, body: object = {}) => call(orderAction, { method: "POST", body: JSON.stringify(body) }, actCtx(o.reference, action));
    expect((await post("approve")).status).toBe(200);
    expect((await post("approve")).status).toBe(409); // a second approval is refused
    expect((await post("start", { fulfillmentRef: "MAN-E2E-0001" })).status).toBe(409); // not assigned yet
    expect((await post("assign")).status).toBe(200);
    expect((await post("start", { fulfillmentRef: "MAN-E2E-0001" })).status).toBe(200);
    expect((await post("progress", { note: "Delivery started on the post." })).status).toBe(200);
    expect((await post("complete", done("2,000 likes"))).status).toBe(403); // needs a fresh re-authentication
    await markReauthenticated(db, ops.sessionId);
    expect((await post("complete", { ...done("2,000 likes"), checks: { deliveredAsOrdered: true } })).status).toBe(400);
    const completed = await json<{ order: { status: string; paymentStatus: string; revenueStatus: string; events: { type: string }[] } }>(post("complete", done("2,000 likes")));
    expect(completed.order).toMatchObject({ status: "completed", paymentStatus: "charged", revenueStatus: "deferred" });
    expect(completed.order.events.map((e) => e.type)).toEqual(["created", "approved", "assigned", "fulfillment_started", "progress", "completed"]);
    expect((await post("complete", done("2,000 likes"))).status).toBe(409); // completing twice is refused
    expect((await post("cancel", { reason: "Trying to cancel a completed order." })).status).toBe(409);
    const staffView = await json<{ order: { ledger: { debitEntryId: string | null; releaseEntryId: string | null } } }>(call(staffOrder, {}, refCtx(o.reference)));
    expect(staffView.order.ledger).toMatchObject({ debitEntryId: expect.any(String), releaseEntryId: null });

    // Customer dashboard: timeline in plain words, internal fulfilment reference hidden, balance unchanged by completion.
    signInAs("customer", c.token);
    const detail = await json<{ order: { status: string; events: { label: string }[] } }>(call(myOrder, {}, refCtx(o.reference)));
    expect(detail.order.status).toBe("completed");
    expect(detail.order.events.map((e) => e.label)).toEqual(["Order placed", "Approved by our team", "Assigned to our fulfilment team", "Work started", "Progress update", "Completed"]);
    expect(JSON.stringify(detail)).not.toContain("MAN-E2E-0001");
    expect(await json(call(myWallet))).toMatchObject({ availableCents: 4_304 });
    expect((await listNotifications(db, c.user.id)).items.map((n) => n.title)).toEqual(["Order completed", "Order in progress", "Order accepted"]);

    const row = await orderRow(o.reference);
    expect(await auditActions(row.id)).toEqual(["order.created", "order.approved", "order.assigned", "order.fulfillment_started", "order.progress_recorded", "order.completed"]);
    await expectReconciled();
  });
});

describe("SMM-E2E-01 · 5. simulated provider fulfilment (mock provider, scratch database only)", () => {
  let providerId: string;
  const mock = createMockAdapter();
  const deps = { adapters: { mock: mock.adapter }, submissionsEnabled: true, timeoutMs: 200, backoffMs: 0 };

  beforeAll(async () => {
    const cfg = await makeStaff(db, "admin");
    providerId = await createProvider(db, { userId: cfg.user.id }, { name: "E2E Mock Supplier", type: "api", authMethod: "api_key" });
    await db.update(providers).set({ adapter: "mock", supplierReviewedAt: new Date(), enabled: true }).where(eq(providers.id, providerId));
    await setCredential(db, { userId: cfg.user.id }, providerId, { secret: "sk_test_FAKE_e2e_not_real_0001" });
    for (const svc of [PRICE.likes.id, PRICE.followers.id]) {
      await saveMapping(db, { userId: cfg.user.id }, providerId, { serviceId: svc, providerRef: `mock-${svc}` });
      await setMappingActive(db, { userId: cfg.user.id }, providerId, svc, true);
    }
  });

  async function approved(svc = PRICE.likes, qty = 1_000) {
    const c = await fundedCustomer(5_000);
    const { order: o } = await createOrder(db, actorOf(c), order(svc, qty), key());
    await approveOrder(db, opsActor(), o.reference);
    return { c, ref: o.reference };
  }

  it("the real code path refuses to send without the submission switch", async () => {
    const { ref } = await approved();
    const attemptId = await prepareAttempt(db, opsActor(), ref, { providerId });
    expect(await codeOf(submitAttempt(db, attemptId, { adapters: deps.adapters }))).toBe("FEATURE_DISABLED");
    expect(mock.calls.submit).toBe(0);
  });

  it("sent once; provider progress and completion are recorded for staff; staff evidence completes the order", async () => {
    const { c, ref } = await approved();
    const attemptId = await prepareAttempt(db, opsActor(), ref, { providerId });
    const sent = await Promise.all([submitAttempt(db, attemptId, deps), submitAttempt(db, attemptId, deps), submitAttempt(db, attemptId, deps)]);
    expect(sent.filter((s) => s.status === "submitted")).toHaveLength(1);
    expect(sent.filter((s) => s.status === "already_claimed")).toHaveLength(2);
    expect(mock.calls.submit).toBe(1);
    const providerOrderId = sent.find((s) => s.status === "submitted")!.providerOrderId!;
    mock.progress(providerOrderId, "In progress", 400);
    expect(await reconcileAttempt(db, attemptId, deps)).toMatchObject({ status: "in_progress", changed: true });
    mock.progress(providerOrderId, "Completed", 1_000);
    expect(await reconcileAttempt(db, attemptId, deps)).toMatchObject({ status: "completed", changed: true });
    // A provider saying "complete" never completes the order or moves money.
    expect((await orderRow(ref)).status).toBe("queued");
    await assignOrder(db, opsActor(), ref, {});
    await startFulfillment(db, opsActor(), ref, { fulfillmentRef: providerOrderId });
    await completeOrder(db, opsActor(), ref, done("1,000 likes via provider"));
    const staff = (await getOrderForStaff(db, ref))!;
    expect(staff.events.map((e) => e.type)).toEqual(["created", "approved", "provider_prepared", "provider_submitted", "provider_progress", "provider_reported_complete", "assigned", "fulfillment_started", "completed"]);
    const customer = (await getOwnOrder(db, c.customer.id, ref))!;
    expect(customer.events.map((e) => e.type)).toEqual(["created", "approved", "assigned", "fulfillment_started", "completed"]); // provider steps stay internal
    expect(JSON.stringify(customer)).not.toContain(providerOrderId);
    expect(await balance(c)).toBe(5_000 - 348);
    await expectReconciled();
  });

  it("a provider refusal fails the attempt only; the order stays approved and can be retried or cancelled with a full refund", async () => {
    const { c, ref } = await approved();
    const a1 = await prepareAttempt(db, opsActor(), ref, { providerId });
    mock.behave("reject");
    expect((await submitAttempt(db, a1, deps)).status).toBe("failed");
    mock.behave("ok");
    expect((await orderRow(ref)).status).toBe("queued");
    expect(await prepareAttempt(db, opsActor(), ref, { providerId })).toBeTruthy(); // a new attempt is allowed
    await failOrder(db, opsActor(), ref, { reason: "Supplier refused the link twice." }); // nothing started: becomes a cancellation
    expect(await getOwnOrder(db, c.customer.id, ref)).toMatchObject({ status: "cancelled", paymentStatus: "released" });
    expect(await balance(c)).toBe(5_000);
    expect(await releaseCount(ref)).toBe(1);
    await expectReconciled();
  });

  it("an uncertain outcome blocks a second send until it is reconciled or resolved by a person", async () => {
    const { ref } = await approved();
    const a1 = await prepareAttempt(db, opsActor(), ref, { providerId });
    mock.behave("accept_then_drop");
    expect((await submitAttempt(db, a1, deps)).status).toBe("unknown");
    mock.behave("ok");
    expect(await codeOf(prepareAttempt(db, opsActor(), ref, { providerId }))).toBe("CONFLICT");
    const detail = (await fulfillmentDetail(db, ref))!;
    expect(detail.canPrepare).toBe(false);
    expect(detail.prepareBlockers.join(" ")).toMatch(/open attempt/);
    expect(detail.attempts[0]).toMatchObject({ status: "unknown", label: "Outcome unknown, check provider" });
    // The mock did receive it: reconciliation finds it by our idempotency key; nothing is sent twice.
    expect(await reconcileAttempt(db, a1, deps)).toMatchObject({ status: "submitted" });
    const sends = mock.calls.submit;
    expect(await codeOf(prepareAttempt(db, opsActor(), ref, { providerId }))).toBe("CONFLICT");
    expect(mock.calls.submit).toBe(sends);

    const other = await approved();
    const a2 = await prepareAttempt(db, opsActor(), other.ref, { providerId });
    mock.behave("timeout");
    expect((await submitAttempt(db, a2, deps)).status).toBe("unknown");
    mock.behave("ok");
    await resolveUnknown(db, opsActor(), other.ref, { resolution: "not_submitted", attemptId: a2, note: "Checked the supplier dashboard: not received." });
    const [row] = await db.select().from(fulfillmentAttempts).where(eq(fulfillmentAttempts.id, a2));
    expect(row.status).toBe("failed");
    await expectReconciled();
  });
});

describe("SMM-E2E-01 · 6. partial delivery", () => {
  it("DEFECT D2: a partial delivery has no supported outcome: no 'partial' order state, no proportional refund", async () => {
    const c = await fundedCustomer(5_000);
    const { order: o } = await createOrder(db, actorOf(c), order(PRICE.followers, 1_000), key()); // $6.25
    await toInProgress(o.reference, "MAN-E2E-PART");
    await recordProgress(db, opsActor(), o.reference, { note: "600 of 1,000 delivered; supplier stopped." });
    // No staff action or API moves an order to "partial" (the status exists in the database only).
    expect((await getOrderForStaff(db, o.reference))!.next.id).toBe("complete");
    // Completing needs "delivered as ordered", which isn't true; the only honest action is Fail.
    await failOrder(db, opsActor(), o.reference, { reason: "Only 600 of 1,000 followers were delivered." });
    expect(await getOwnOrder(db, c.customer.id, o.reference)).toMatchObject({ status: "failed", paymentStatus: "refund_review" });
    // The whole $6.25 is held for refund review: the customer gets nothing back yet, not even for the 400 undelivered.
    expect(await balance(c)).toBe(5_000 - 625);
    expect(() => requestRefund({ orderRef: o.reference, amountCents: 250, reason: "400 of 1,000 followers not delivered." })).toThrow(/Refunds/);
    expect((await getOrderForStaff(db, o.reference))!.blockers.join(" ")).toMatch(/Refunds aren't enabled/);
    await expectReconciled();
  });
});

describe("SMM-E2E-01 · 7. failures", () => {
  it("failed before work starts → full amount back; failed after work starts → held for refund review, never silently refunded", async () => {
    const c = await fundedCustomer(5_000);
    const a = (await createOrder(db, actorOf(c), order(PRICE.likes, 1_000), key())).order;
    await approveOrder(db, opsActor(), a.reference);
    await failOrder(db, opsActor(), a.reference, { reason: "Could not start: target unavailable." });
    expect(await getOwnOrder(db, c.customer.id, a.reference)).toMatchObject({ status: "cancelled", paymentStatus: "released" });
    expect(await balance(c)).toBe(5_000);

    const b = (await createOrder(db, actorOf(c), order(PRICE.likes, 1_000), key())).order;
    await toInProgress(b.reference, "MAN-E2E-FAIL");
    await failOrder(db, opsActor(), b.reference, { reason: "Delivery stopped part way through." });
    expect(await codeOf(failOrder(db, opsActor(), b.reference, { reason: "Delivery stopped part way through." }))).toBe("CONFLICT");
    expect(await getOwnOrder(db, c.customer.id, b.reference)).toMatchObject({ status: "failed", paymentStatus: "refund_review", canCancel: false });
    expect(await balance(c)).toBe(5_000 - 348);
    expect((await listNotifications(db, c.user.id)).items.map((n) => n.title)).toContain("Order couldn't be completed");
    await expectReconciled();
  });
});

describe("SMM-E2E-01 · 8. cancellations and rejections", () => {
  it("customer cancels before review (API); staff cancel or reject before work; each returns exactly the total once", async () => {
    const c = await fundedCustomer(5_000);
    signInAs("customer", c.token);
    const placed = async () => (await json<{ order: { reference: string } }>(call(placeOrderRoute, { method: "POST", body: JSON.stringify(order(PRICE.likes, 1_000)), headers: { "idempotency-key": key() } }))).order.reference;
    const r1 = await placed();
    expect((await call(myCancel, { method: "POST" }, refCtx(r1))).status).toBe(200);
    expect((await call(myCancel, { method: "POST" }, refCtx(r1))).status).toBe(200); // repeat is harmless
    expect(await releaseCount(r1)).toBe(1);
    expect(await balance(c)).toBe(5_000);

    const r2 = await placed();
    await approveOrder(db, opsActor(), r2);
    expect((await call(myCancel, { method: "POST" }, refCtx(r2))).status).toBe(409); // approved: contact support
    await cancelOrderByStaff(db, opsActor(), r2, { reason: "Customer asked us to stop before work." });
    const r3 = await placed();
    await rejectOrder(db, opsActor(), r3, { reason: "The target account is private." });
    expect(await getOwnOrder(db, c.customer.id, r3)).toMatchObject({ status: "rejected", paymentStatus: "released", statusReason: "The target account is private." });
    const r4 = await placed();
    await toInProgress(r4, "MAN-E2E-CXL");
    expect(await codeOf(cancelOrderByStaff(db, opsActor(), r4, { reason: "Too late, work has started." }))).toBe("CONFLICT");
    expect(await codeOf(cancelOwnOrder(db, actorOf(c), r4))).toBe("CONFLICT");
    expect(await balance(c)).toBe(5_000 - 348); // only the in-progress order is still charged
    for (const r of [r2, r3]) expect(await releaseCount(r)).toBe(1);

    // The customer's wallet history shows each charge and each return.
    const history = await json<{ items: { kind: string; amountCents: number; orderRef: string | null }[] }>(call(myWalletHistory, {}, {}, "/api/x?pageSize=50"));
    expect(history.items.filter((i) => i.kind === "order_debit")).toHaveLength(4);
    expect(history.items.filter((i) => i.kind === "order_cancel").map((i) => i.amountCents)).toEqual([348, 348, 348]);
    await expectReconciled();
  });

  it("a customer cancel racing a staff rejection releases the funds exactly once", async () => {
    const c = await fundedCustomer(5_000);
    const { order: o } = await createOrder(db, actorOf(c), order(PRICE.likes, 1_000), key());
    const results = await Promise.all([codeOf(cancelOwnOrder(db, actorOf(c), o.reference)), codeOf(rejectOrder(db, opsActor(), o.reference, { reason: "Duplicate of another order." }))]);
    expect(results).toContain("resolved");
    expect(await releaseCount(o.reference)).toBe(1);
    expect(await balance(c)).toBe(5_000);
    await expectReconciled();
  });
});

describe("SMM-E2E-01 · 9. refunds and manual money movements stay locked", () => {
  it("refunds, adjustments and direct ledger edits are all refused", async () => {
    expect(() => requestRefund({ orderRef: "ORD-AAAAAAAAAA", amountCents: 100, reason: "Customer asked for a refund." })).toThrow(/Refunds/);
    expect(() => requestAdjustment({ customerRef: "CUS-AAAAAAAA", amountCents: 100, reason: "Goodwill credit for a delayed order.", evidenceRef: "ORD-AAAAAAAAAA" })).toThrow(/adjustments/i);
    expect(await codeOf(() => refundOrder("x", 100))).toBe("FEATURE_DISABLED");
    expect(await codeOf(() => adjustWallet("x", 100, "test"))).toBe("FEATURE_DISABLED");
    const [entry] = await db.select({ id: journalEntries.id }).from(journalEntries).limit(1);
    expect(await sqlState(db.update(journalEntries).set({ description: "edited" }).where(eq(journalEntries.id, entry.id)))).toMatch(/^SV/);
    expect(await sqlState(db.delete(journalEntries).where(eq(journalEntries.id, entry.id)))).toMatch(/^SV/);
    const [log] = await db.select({ id: auditLog.id }).from(auditLog).limit(1);
    expect(await sqlState(db.update(auditLog).set({ action: "x.edited" }).where(eq(auditLog.id, log.id)))).toMatch(/^SV/);
  });
});

describe("SMM-E2E-01 · 10. duplicate prevention", () => {
  it("double-clicks and retries charge once; a reused key with other details is refused; concurrent orders never overdraw", async () => {
    const c = await fundedCustomer(1_000);
    const k = key();
    const same = await Promise.all(Array.from({ length: 6 }, () => createOrder(db, actorOf(c), order(PRICE.likes, 1_000), k)));
    expect(new Set(same.map((r) => r.order.reference)).size).toBe(1);
    expect(same.filter((r) => !r.replayed)).toHaveLength(1);
    expect(await balance(c)).toBe(1_000 - 348);
    signInAs("customer", c.token);
    const retry = await call(placeOrderRoute, { method: "POST", body: JSON.stringify(order(PRICE.likes, 1_000)), headers: { "idempotency-key": k } });
    expect(retry.status).toBe(200); // replay, not a new order
    expect(await codeOf(createOrder(db, actorOf(c), order(PRICE.likes, 2_000), k))).toBe("IDEMPOTENCY_CONFLICT");
    // $6.52 left: room for exactly one more $3.48 order out of five concurrent ones.
    const race = await Promise.all(Array.from({ length: 5 }, () => codeOf(createOrder(db, actorOf(c), order(PRICE.likes, 1_000), key()))));
    expect(race.filter((r) => r === "resolved")).toHaveLength(1);
    expect(race.filter((r) => r === "INSUFFICIENT_FUNDS")).toHaveLength(4);
    expect(await balance(c)).toBe(1_000 - 2 * 348);
    // Two staff approving at once: one wins, one is refused; only one approval is audited.
    const ref = same[0].order.reference;
    const approvals = await Promise.all([codeOf(approveOrder(db, opsActor(), ref)), codeOf(approveOrder(db, opsActor(), ref))]);
    expect(approvals.sort()).toEqual(["CONFLICT", "resolved"]);
    expect((await auditActions((await orderRow(ref)).id)).filter((a) => a === "order.approved")).toHaveLength(1);
    await expectReconciled();
  });
});

describe("SMM-E2E-01 · 11. final financial reconciliation", () => {
  it("every cent is accounted for: deposits in = wallets + money held for orders + revenue", async () => {
    const s = await expectReconciled();
    const credited = (await db.execute<{ cents: string }>(sql`select coalesce(sum(amount_cents), 0)::text as cents from deposits where status = 'credited'`)).rows[0].cents;
    expect(s.walletLiabilitiesCents + s.committedToOrdersCents + s.revenueCents).toBe(Number(credited));
    expect(s.revenueCents).toBe(0); // revenue stays deferred (decision D5)
    expect(s.walletMovements.depositCredits.cents).toBe(Number(credited));
    expect(s.walletMovements.refunds.cents).toBe(0);
    expect(s.walletMovements.adjustments.cents).toBe(0);
    // Every order holding or having returned money has exactly one charge, and at most one return.
    const multi = await db.execute(sql`select reference_id, kind, count(*) from journal_entries where kind in ('order_debit', 'order_cancel') group by 1, 2 having count(*) > 1`);
    expect(multi.rows).toEqual([]);
    // Every order and every credited deposit has an audit trail.
    const all = await db.select({ id: orders.id }).from(orders);
    const audited = await db.select({ t: auditLog.targetId }).from(auditLog).where(and(eq(auditLog.action, "order.created"), inArray(auditLog.targetId, all.map((o) => o.id))));
    expect(audited.length).toBe(all.length);
    // Finance sees the same result on the admin reconciliation screen.
    const viewer = await makeStaff(db, "finance");
    signInAs("staff", viewer.token);
    const screen = await call(reconciliationRoute);
    expect(screen.status).toBe(200);
    expect(((await screen.json()) as { exceptions: unknown[] }).exceptions).toEqual([]);
    const admins = await listOrdersForStaff(db, { pageSize: 50 });
    expect(admins.total).toBe(all.length);
  });
});
