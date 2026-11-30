import { createHmac, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as startRoute } from "@/app/api/account/deposits/nowpayments/route";
import { POST as switchRoute } from "@/app/api/admin/payments/nowpayments/route";
import { POST as ipnRoute } from "@/app/api/payments/webhooks/nowpayments/route";
import { markReauthenticated } from "@/server/auth/sessions";
import type { Db } from "@/server/db/client";
import { deposits, journalEntries, nowpaymentsInvoices, paymentWebhookEvents } from "@/server/db/schema";
import { resetEnvCache } from "@/server/env";
import { AppError } from "@/server/errors";
import { cancelOwnDeposit, getDepositForStaff, getOwnDeposit, rejectDeposit, verifyAndCredit } from "@/server/payments/deposits";
import { methodReadinessLive } from "@/server/payments/methods";
import { handleNowpaymentsIpn, type NpPayment, nowpaymentsAvailable, setNowpaymentsFetcherForTests, setNowpaymentsSwitch, signIpn, startNowpaymentsDeposit, verifyIpnSignature } from "@/server/payments/nowpayments";
import { walletSummary } from "@/server/wallet/wallet";
import { bindRequestDb, makeCustomer, makeStaff, signInAs } from "./auth-helpers";
import { ensureReferenceData, testDb } from "./helpers";

/*
 * PAY-NOWPAY-01 end to end against the test database, with NOWPayments' API replaced by a fake: invoice creation,
 * signed notifications, the authoritative re-read, automatic credit (exactly once), staff review for large,
 * partial, mismatched and late payments, and the on/off switch. The ledger, triggers and permissions are real.
 */

vi.mock("next/headers", async () => (await import("./auth-helpers")).jarMock());
vi.mock("next/server", () => ({ connection: async () => {} }));

const ORIGIN = "http://localhost:3000";
const SECRET = "test-ipn-secret-0123456789";
const KEYS = { NOWPAYMENTS_API_KEY: "TEST-API-KEY-FIXTURE", NOWPAYMENTS_IPN_SECRET: SECRET, NOWPAYMENTS_SANDBOX: "true", NOWPAYMENTS_AUTO_CREDIT_MAX_CENTS: "50000" };
const setKeys = (on: boolean) => {
  for (const [k, v] of Object.entries(KEYS)) {
    if (on) process.env[k] = v;
    else delete process.env[k];
  }
  resetEnvCache();
};
const key = () => `k_${randomUUID().replace(/-/g, "")}`;
const actorOf = (c: Awaited<ReturnType<typeof makeCustomer>>) => ({ userId: c.user.id, customerId: c.customer.id });
const codeOf = (p: Promise<unknown>) =>
  p.then(
    () => "resolved",
    (e) => (e instanceof AppError ? e.code : e?.name === "ZodError" ? "ZOD" : `other:${String(e)}`),
  );
const call = (fn: unknown, url: string, init: RequestInit = {}, ctx: unknown = {}) =>
  (fn as (r: Request, c: unknown) => Promise<Response>)(new Request(ORIGIN + url, { ...init, headers: { "content-type": "application/json", origin: ORIGIN, ...(init.headers ?? {}) } }), ctx);

/* A fake NOWPayments: invoices it created, and the payment state each test sets. */
let invoiceCalls: Record<string, unknown>[] = [];
const payments = new Map<string, NpPayment>();
let apiDown = false;
function installFake() {
  setNowpaymentsFetcherForTests(async (url, init) => {
    expect((init.headers as Record<string, string>)["x-api-key"]).toBe(KEYS.NOWPAYMENTS_API_KEY);
    expect(url.startsWith("https://api-sandbox.nowpayments.io/v1/")).toBe(true);
    if (apiDown) return new Response("down", { status: 502 });
    if (url.endsWith("/invoice")) {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      invoiceCalls.push(body);
      const id = String(4_000_000_000 + invoiceCalls.length);
      return Response.json({ id, order_id: body.order_id, invoice_url: `https://sandbox.nowpayments.io/payment/?iid=${id}` });
    }
    const m = /\/payment\/(\d+)$/.exec(url);
    const p = m ? payments.get(m[1]) : undefined;
    return p ? Response.json(p) : new Response("not found", { status: 404 });
  });
}

let db: Db;
let paymentSeq = 5_000_000_000;
/** NOWPayments' state for a payment, and a signed notification for it. */
function pay(reference: string, cents: number, status: string, over: Partial<NpPayment> = {}) {
  const payment_id = String(++paymentSeq);
  const p: NpPayment = { payment_id, payment_status: status, price_amount: cents / 100, price_currency: "usd", pay_amount: 25.12, actually_paid: status === "finished" ? 25.12 : 0, pay_currency: "usdttrc20", order_id: reference, ...over };
  payments.set(payment_id, p);
  return p;
}
const notify = (p: NpPayment, body: Record<string, unknown> = { ...p }) => {
  const raw = JSON.stringify(body);
  return handleNowpaymentsIpn(db, raw, signIpn(JSON.parse(raw), SECRET));
};
const setStatus = (p: NpPayment, status: string, over: Partial<NpPayment> = {}) => {
  Object.assign(p, { payment_status: status, ...over });
  payments.set(String(p.payment_id), p);
  return p;
};
const credits = async (ref: string) => (await db.select().from(journalEntries).where(and(eq(journalEntries.kind, "deposit_credit"), eq(journalEntries.referenceId, ref)))).length;
const depositOf = async (ref: string) => (await db.select().from(deposits).where(eq(deposits.publicRef, ref)))[0]!;

let owner: Awaited<ReturnType<typeof makeStaff>>;
let finance: Awaited<ReturnType<typeof makeStaff>>;
let support: Awaited<ReturnType<typeof makeStaff>>;

beforeAll(async () => {
  bindRequestDb();
  db = testDb();
  await ensureReferenceData(db);
  installFake();
  [owner, finance, support] = await Promise.all([makeStaff(db, "owner"), makeStaff(db, "finance"), makeStaff(db, "support")]);
});
beforeEach(() => {
  apiDown = false;
});
afterAll(async () => {
  setKeys(false);
  setNowpaymentsFetcherForTests(null);
});

describe("off until connected and switched on", () => {
  it("without keys nothing is offered, and notifications are refused before the body is read", async () => {
    setKeys(false);
    const c = await makeCustomer(db);
    expect(await codeOf(startNowpaymentsDeposit(db, actorOf(c), { amountCents: 2_500 }, key()))).toBe("FEATURE_DISABLED");
    expect((await call(ipnRoute, "/api/payments/webhooks/nowpayments", { method: "POST", body: "{}" })).status).toBe(503);
    expect((await methodReadinessLive(db)).find((m) => m.id === "nowpayments")).toMatchObject({ configured: false, acceptingRequests: false });
    expect(await codeOf(setNowpaymentsSwitch(db, { userId: owner.user.id }, { enabled: true }))).toBe("FEATURE_DISABLED");
  });

  it("with keys it stays off until staff switch it on (Payments: Manage + re-auth)", async () => {
    setKeys(true);
    await setNowpaymentsSwitch(db, { userId: owner.user.id }, { enabled: false });
    expect(await nowpaymentsAvailable(db)).toBe(false);
    expect((await methodReadinessLive(db)).find((m) => m.id === "nowpayments")).toMatchObject({ configured: true, acceptingRequests: false });
    // Support staff can't change it; the owner must re-authenticate first.
    signInAs("staff", support.token);
    await markReauthenticated(db, support.sessionId);
    expect((await call(switchRoute, "/api/admin/payments/nowpayments", { method: "POST", body: JSON.stringify({ enabled: true }) })).status).toBe(403);
    signInAs("staff", owner.token);
    const r = await call(switchRoute, "/api/admin/payments/nowpayments", { method: "POST", body: JSON.stringify({ enabled: true }) });
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe("REAUTH_REQUIRED");
    await markReauthenticated(db, owner.sessionId);
    const ok = await call(switchRoute, "/api/admin/payments/nowpayments", { method: "POST", body: JSON.stringify({ enabled: true }) });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ configured: true, enabled: true, sandbox: true, ipnUrl: expect.stringMatching(/\/api\/payments\/webhooks\/nowpayments$/) });
    expect((await methodReadinessLive(db)).find((m) => m.id === "nowpayments")).toMatchObject({ acceptingRequests: true });
  });
});

describe("checkout", () => {
  it("creates one deposit and one invoice for the exact amount; a retry returns the same checkout", async () => {
    const c = await makeCustomer(db);
    invoiceCalls = [];
    const k = key();
    const first = await startNowpaymentsDeposit(db, actorOf(c), { amountCents: 2_500 }, k);
    const again = await startNowpaymentsDeposit(db, actorOf(c), { amountCents: 2_500 }, k);
    expect(again).toMatchObject({ reference: first.reference, payUrl: first.payUrl, replayed: true });
    expect(invoiceCalls).toHaveLength(1);
    expect(invoiceCalls[0]).toMatchObject({ price_amount: 25, price_currency: "usd", order_id: first.reference, is_fixed_rate: true, is_fee_paid_by_user: true, ipn_callback_url: expect.stringMatching(/\/api\/payments\/webhooks\/nowpayments$/) });
    expect(await codeOf(startNowpaymentsDeposit(db, actorOf(c), { amountCents: 9_900 }, k))).toBe("IDEMPOTENCY_CONFLICT");
    expect(await codeOf(startNowpaymentsDeposit(db, actorOf(c), { amountCents: 500 }, key()))).toBe("ZOD");
    const d = await depositOf(first.reference);
    expect(d).toMatchObject({ method: "nowpayments", processor: "nowpayments", status: "awaiting_payment", amountCents: 2_500, creditedEntryId: null });
    // The customer sees the checkout link while it's unpaid, can't cancel it, and nothing is in their wallet.
    expect(await getOwnDeposit(db, c.customer.id, first.reference)).toMatchObject({ payUrl: first.payUrl, status: "awaiting_payment" });
    expect(await codeOf(cancelOwnDeposit(db, actorOf(c), first.reference))).toBe("CONFLICT");
    expect(await walletSummary(db, c.customer.id)).toMatchObject({ availableCents: 0 });
    // The route needs a request key and a signed-in customer.
    signInAs("customer", c.token);
    expect((await call(startRoute, "/api/account/deposits/nowpayments", { method: "POST", body: JSON.stringify({ amountCents: 2_500 }) })).status).toBe(400);
    const r = await call(startRoute, "/api/account/deposits/nowpayments", { method: "POST", headers: { "idempotency-key": key() }, body: JSON.stringify({ amountCents: 3_000 }) });
    expect(r.status).toBe(201);
    expect(((await r.json()) as { payUrl: string }).payUrl).toMatch(/^https:\/\/sandbox\.nowpayments\.io\//);
  });

  it("if NOWPayments is down, the request closes as failed and nothing is left open", async () => {
    const c = await makeCustomer(db);
    apiDown = true;
    expect(await codeOf(startNowpaymentsDeposit(db, actorOf(c), { amountCents: 2_500 }, key()))).toBe("SERVICE_UNAVAILABLE");
    const [d] = await db.select().from(deposits).where(eq(deposits.customerId, c.customer.id));
    expect(d).toMatchObject({ status: "failed", method: "nowpayments" });
  });
});

describe("notifications", () => {
  it("checks the signature: both NOWPayments serialisations verify, anything else doesn't", () => {
    const body = { payment_id: 1, payment_status: "finished", order_id: "DEP-ABC123", fee: { currency: "usd", depositFee: 0 } };
    const raw = JSON.stringify(body);
    expect(verifyIpnSignature(raw, signIpn(body, SECRET), SECRET)).toBe(true);
    const legacy = createHmac("sha512", SECRET).update(JSON.stringify(body, Object.keys(body).sort())).digest("hex");
    expect(verifyIpnSignature(raw, legacy, SECRET)).toBe(true);
    expect(verifyIpnSignature(raw, signIpn(body, "another-secret-000"), SECRET)).toBe(false);
    expect(verifyIpnSignature(raw, "abc", SECRET)).toBe(false);
    expect(verifyIpnSignature(raw, null, SECRET)).toBe(false);
    expect(verifyIpnSignature("not json", signIpn(body, SECRET), SECRET)).toBe(false);
  });

  it("a bad signature is refused (401) and changes nothing", async () => {
    const c = await makeCustomer(db);
    const { reference } = await startNowpaymentsDeposit(db, actorOf(c), { amountCents: 2_500 }, key());
    const p = pay(reference, 2_500, "finished");
    const r = await call(ipnRoute, "/api/payments/webhooks/nowpayments", { method: "POST", body: JSON.stringify(p), headers: { "x-nowpayments-sig": signIpn({ ...p }, "wrong-secret-0000") } });
    expect(r.status).toBe(401);
    expect(await depositOf(reference)).toMatchObject({ status: "awaiting_payment" });
    expect(await credits(reference)).toBe(0);
  });

  it("confirming then finished credits the wallet exactly once, whatever the notification itself claims", async () => {
    const c = await makeCustomer(db);
    const { reference } = await startNowpaymentsDeposit(db, actorOf(c), { amountCents: 2_500 }, key());
    const p = pay(reference, 2_500, "confirming");
    expect(await notify(p)).toBe("confirming");
    expect(await depositOf(reference)).toMatchObject({ status: "settling", processorRef: String(p.payment_id) });
    // A forged-looking body saying "finished" for a payment the API still reports as confirming changes nothing.
    expect(await notify(p, { ...p, payment_status: "finished" })).toBe("confirming");
    expect(await credits(reference)).toBe(0);
    setStatus(p, "finished", { actually_paid: 25.12 });
    // Through the route, as NOWPayments would call it.
    const raw = JSON.stringify(p);
    const r = await call(ipnRoute, "/api/payments/webhooks/nowpayments", { method: "POST", body: raw, headers: { "x-nowpayments-sig": signIpn(JSON.parse(raw), SECRET) } });
    expect(await r.json()).toMatchObject({ ok: true, outcome: "credited" });
    expect(await notify(p)).toBe("unchanged"); // replay
    expect(await credits(reference)).toBe(1);
    expect(await depositOf(reference)).toMatchObject({ status: "credited" });
    expect(await walletSummary(db, c.customer.id)).toMatchObject({ availableCents: 2_500 });
    const [inv] = await db.select().from(nowpaymentsInvoices).where(eq(nowpaymentsInvoices.paymentId, String(p.payment_id)));
    expect(inv).toMatchObject({ paymentStatus: "finished", payCurrency: "usdttrc20", actuallyPaid: "25.12" });
    expect(await db.select().from(paymentWebhookEvents).where(and(eq(paymentWebhookEvents.processor, "nowpayments"), eq(paymentWebhookEvents.eventId, `${p.payment_id}:finished`)))).toHaveLength(1);
  });

  it("large, partial, mismatched and late payments wait for staff; one approval credits, rejection only in review", async () => {
    const large = await makeCustomer(db);
    const big = await startNowpaymentsDeposit(db, actorOf(large), { amountCents: 60_000 }, key());
    expect(await codeOf(rejectDeposit(db, { userId: finance.user.id }, big.reference, { reason: "Testing an early rejection." }))).toBe("CONFLICT");
    expect(await notify(pay(big.reference, 60_000, "finished"))).toBe("review");
    expect(await depositOf(big.reference)).toMatchObject({ status: "under_review" });
    const view = await getDepositForStaff(db, big.reference, finance.user.id);
    expect(view).toMatchObject({ next: { id: "verify_and_credit", label: "Approve and credit" }, verification: { available: true }, gateway: { status: "finished" } });
    await verifyAndCredit(db, { userId: finance.user.id }, big.reference);
    await verifyAndCredit(db, { userId: finance.user.id }, big.reference); // retry: no second credit
    expect(await credits(big.reference)).toBe(1);
    expect(await walletSummary(db, large.customer.id)).toMatchObject({ availableCents: 60_000 });

    const partial = await makeCustomer(db);
    const pr = await startNowpaymentsDeposit(db, actorOf(partial), { amountCents: 2_500 }, key());
    expect(await notify(pay(pr.reference, 2_500, "partially_paid", { actually_paid: 10 }))).toBe("review");
    expect((await depositOf(pr.reference)).statusReason).toMatch(/Partial payment/);
    await rejectDeposit(db, { userId: finance.user.id }, pr.reference, { reason: "Only part of the payment arrived; refunded via NOWPayments." });
    expect(await depositOf(pr.reference)).toMatchObject({ status: "rejected" });
    expect(await credits(pr.reference)).toBe(0);

    const odd = await makeCustomer(db);
    const od = await startNowpaymentsDeposit(db, actorOf(odd), { amountCents: 2_500 }, key());
    expect(await notify(pay(od.reference, 2_500, "finished", { price_amount: 1 }))).toBe("review");
    expect((await depositOf(od.reference)).statusReason).toMatch(/doesn't match/);

    const late = await makeCustomer(db);
    const lt = await startNowpaymentsDeposit(db, actorOf(late), { amountCents: 2_500 }, key());
    const lp = pay(lt.reference, 2_500, "expired");
    expect(await notify(lp)).toBe("expired");
    setStatus(lp, "finished");
    expect(await notify(lp)).toBe("review");
    expect(await depositOf(lt.reference)).toMatchObject({ status: "under_review" });
  });

  it("failed payments close the request; unknown orders are ignored", async () => {
    const c = await makeCustomer(db);
    const { reference } = await startNowpaymentsDeposit(db, actorOf(c), { amountCents: 2_500 }, key());
    expect(await notify(pay(reference, 2_500, "failed"))).toBe("failed");
    expect(await depositOf(reference)).toMatchObject({ status: "failed" });
    expect(await notify(pay("DEP-NOSUCH0000", 2_500, "finished"))).toBe("ignored");
  });

  it("switching off hides it from customers but notifications for started checkouts still credit", async () => {
    const c = await makeCustomer(db);
    const { reference } = await startNowpaymentsDeposit(db, actorOf(c), { amountCents: 2_000 }, key());
    await setNowpaymentsSwitch(db, { userId: owner.user.id }, { enabled: false });
    expect(await codeOf(startNowpaymentsDeposit(db, actorOf(c), { amountCents: 2_000 }, key()))).toBe("FEATURE_DISABLED");
    expect(await notify(pay(reference, 2_000, "finished"))).toBe("credited");
    expect(await walletSummary(db, c.customer.id)).toMatchObject({ availableCents: 2_000 });
    await setNowpaymentsSwitch(db, { userId: owner.user.id }, { enabled: true });
  });
});
