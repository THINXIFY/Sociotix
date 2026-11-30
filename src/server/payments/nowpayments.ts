import "server-only";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { and, count, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { DEPOSIT_LIMITS_CENTS, OPEN_DEPOSIT_STATUSES } from "@/lib/deposits";
import { audit } from "../audit";
import type { Db, Executor } from "../db/client";
import { customers, depositReviews, deposits, nowpaymentsInvoices, paymentWebhookEvents, platformSettings } from "../db/schema";
import { type Env, getEnv } from "../env";
import { AppError, errors } from "../errors";
import { openClearingAccount, openWallet } from "../ledger/accounts";
import { postJournalEntry } from "../ledger/ledger";
import { logger } from "../log";
import { notifyUser } from "../support/notifications";
import { IDEMPOTENCY_KEY, MAX_OPEN_REQUESTS } from "./deposits";

/*
 * NOWPayments crypto gateway (PAY-NOWPAY-01).
 *
 *  - A customer asks to add funds: we create a deposit (USD, method "nowpayments") and a NOWPayments invoice for
 *    exactly that amount, and send them to NOWPayments' hosted checkout. Nothing is credited at this point.
 *  - NOWPayments notifies us (IPN). The notification's HMAC-SHA512 signature must verify with our IPN secret, and
 *    even then we don't trust its contents: we fetch the payment from the NOWPayments API with our API key and use
 *    that answer. The payment must belong to the deposit (order id), in USD, for the deposit's exact amount.
 *  - "finished" credits the wallet once, through the normal idempotent ledger posting (clearing account
 *    `processor_clearing:nowpayments`). Payments above NOWPAYMENTS_AUTO_CREDIT_MAX_CENTS, partial payments and late
 *    payments wait for a staff member instead (Payments → Deposits).
 *  - The deposit state machine and the credited-amount check are enforced by the database (SV010) as well.
 *  - Customers see it only when both secrets are configured AND staff have switched it on in Payments.
 */

type Client = { ip?: string | null; userAgent?: string | null };
type Actor = { userId: string; customerId: string };
type Staff = { userId: string };

export const NOWPAYMENTS = "nowpayments";
export const NOWPAYMENTS_SWITCH_KEY = "payments.nowpayments";
/** How long an unpaid NOWPayments deposit stays open. A payment that arrives later goes to staff review. */
const EXPIRY_HOURS = 24;

/* -------------------------------------------------------------------------- */
/*  Configuration and the on/off switch                                       */
/* -------------------------------------------------------------------------- */

function safeEnv(): Env | null {
  try {
    return getEnv();
  } catch {
    return null;
  }
}

/** Both secrets are set (env). Says nothing about whether staff switched it on. */
export function nowpaymentsConfigured(env: Env | null = safeEnv()) {
  return Boolean(env?.NOWPAYMENTS_API_KEY && env.NOWPAYMENTS_IPN_SECRET);
}

export async function nowpaymentsSwitchedOn(db: Executor): Promise<boolean> {
  const [row] = await db.select({ value: platformSettings.value }).from(platformSettings).where(eq(platformSettings.key, NOWPAYMENTS_SWITCH_KEY)).limit(1);
  return (row?.value as { enabled?: unknown } | undefined)?.enabled === true;
}

/** Customers can pay with NOWPayments right now. Anything unreadable means no (fail closed). */
export async function nowpaymentsAvailable(db: Executor, env: Env | null = safeEnv()) {
  if (!nowpaymentsConfigured(env)) return false;
  return nowpaymentsSwitchedOn(db).catch(() => false);
}

export const switchSchema = z.object({ enabled: z.boolean() }).strict();

/** Staff switch (Payments: Manage + re-auth, in the route). Turning it on needs both secrets configured. */
export async function setNowpaymentsSwitch(db: Db, staff: Staff, raw: unknown, client: Client = {}) {
  const { enabled } = switchSchema.parse(raw);
  if (enabled && !nowpaymentsConfigured()) throw new AppError("FEATURE_DISABLED", "Add NOWPAYMENTS_API_KEY and NOWPAYMENTS_IPN_SECRET to the server settings first.");
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(platformSettings).where(eq(platformSettings.key, NOWPAYMENTS_SWITCH_KEY)).for("update").limit(1);
    const before = (row?.value as { enabled?: boolean } | undefined)?.enabled === true;
    if (row) await tx.update(platformSettings).set({ value: { enabled }, version: row.version + 1, updatedBy: staff.userId, updatedAt: new Date() }).where(eq(platformSettings.key, NOWPAYMENTS_SWITCH_KEY));
    else await tx.insert(platformSettings).values({ key: NOWPAYMENTS_SWITCH_KEY, value: { enabled }, version: 1, updatedBy: staff.userId });
    if (before !== enabled) await audit(tx, { actorUserId: staff.userId, actorType: "staff", action: enabled ? "nowpayments.enabled" : "nowpayments.disabled", targetType: "setting", targetId: NOWPAYMENTS_SWITCH_KEY, before: { enabled: before }, after: { enabled }, ip: client.ip, userAgent: client.userAgent });
  });
  return { enabled };
}

/** For the admin Payments page: configured, switched on, sandbox, and the URL to paste into NOWPayments. */
export async function nowpaymentsStatus(db: Executor) {
  const env = safeEnv();
  return {
    configured: nowpaymentsConfigured(env),
    enabled: await nowpaymentsSwitchedOn(db).catch(() => false),
    sandbox: Boolean(env?.NOWPAYMENTS_SANDBOX),
    autoCreditMaxCents: env?.NOWPAYMENTS_AUTO_CREDIT_MAX_CENTS ?? 0,
    ipnUrl: `${env?.APP_URL ?? ""}/api/payments/webhooks/nowpayments`,
  };
}

/* -------------------------------------------------------------------------- */
/*  NOWPayments API                                                           */
/* -------------------------------------------------------------------------- */

export interface NpPayment {
  payment_id: number | string;
  invoice_id?: number | string | null;
  payment_status: string;
  price_amount: number | string;
  price_currency: string;
  pay_amount?: number | string | null;
  actually_paid?: number | string | null;
  pay_currency?: string | null;
  order_id?: string | null;
}

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;
let fetcher: Fetcher = (url, init) => fetch(url, init);
/** Tests replace the network with a fake NOWPayments. */
export function setNowpaymentsFetcherForTests(f: Fetcher | null) {
  fetcher = f ?? ((url, init) => fetch(url, init));
}

const apiBase = (env: Env) => (env.NOWPAYMENTS_SANDBOX ? "https://api-sandbox.nowpayments.io/v1" : "https://api.nowpayments.io/v1");
const unavailable = () => new AppError("SERVICE_UNAVAILABLE", "Crypto checkout is unavailable right now. Please try again in a few minutes, or pay manually below.");

async function call<T>(env: Env, path: string, init: { method: "GET" | "POST"; body?: unknown }): Promise<T> {
  let res: Response;
  try {
    res = await fetcher(`${apiBase(env)}${path}`, {
      method: init.method,
      headers: { "x-api-key": env.NOWPAYMENTS_API_KEY!, "content-type": "application/json", accept: "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
  } catch (err) {
    logger().warn({ err: String(err), path: path.split("/")[1] }, "nowpayments request failed");
    throw unavailable();
  }
  if (!res.ok) {
    // Never log the key; the status and endpoint are enough to diagnose.
    logger().warn({ status: res.status, path: path.split("/")[1] }, "nowpayments request refused");
    throw unavailable();
  }
  return (await res.json()) as T;
}

const centsToUsd = (c: number) => Number((c / 100).toFixed(2));
const usdToCents = (v: number | string) => Math.round(Number(v) * 100);

/** The invoice page must be NOWPayments' own. */
function safeInvoiceUrl(raw: unknown) {
  if (typeof raw !== "string") return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && (u.hostname === "nowpayments.io" || u.hostname.endsWith(".nowpayments.io")) ? u.toString() : null;
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/*  IPN signature                                                             */
/* -------------------------------------------------------------------------- */

function sortDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.keys(v as Record<string, unknown>)
        .sort()
        .map((k) => [k, sortDeep((v as Record<string, unknown>)[k])]),
    );
  return v;
}

const hmac = (text: string, secret: string) => createHmac("sha512", secret).update(text).digest();

/**
 * NOWPayments signs the notification body re-serialised with its keys sorted (HMAC-SHA512, hex, header
 * `x-nowpayments-sig`). Both serialisations their documentation has used are accepted; either way the payment is
 * then re-read from the API before anything changes.
 */
export function verifyIpnSignature(rawBody: string, header: string | null, secret: string): boolean {
  if (!header || !/^[0-9a-f]{128}$/i.test(header.trim())) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return false;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const given = Buffer.from(header.trim(), "hex");
  const candidates = [JSON.stringify(sortDeep(parsed)), JSON.stringify(parsed, Object.keys(parsed as object).sort())];
  return candidates.some((c) => {
    const expected = hmac(c, secret);
    return expected.length === given.length && timingSafeEqual(expected, given);
  });
}

/** Signs a notification the way NOWPayments does (tests and local simulation only). */
export function signIpn(body: Record<string, unknown>, secret: string) {
  return hmac(JSON.stringify(sortDeep(body)), secret).toString("hex");
}

/* -------------------------------------------------------------------------- */
/*  Customer: start a NOWPayments deposit                                     */
/* -------------------------------------------------------------------------- */

export const startSchema = z
  .object({
    amountCents: z.number().int("Enter whole cents.").min(DEPOSIT_LIMITS_CENTS.min, "The minimum deposit is $10.00.").max(DEPOSIT_LIMITS_CENTS.max, "The maximum deposit is $5,000.00."),
    /** Where NOWPayments sends the customer back: Add Funds, or the order they were paying for. */
    returnTo: z.enum(["add-funds", "order"]).optional().default("add-funds"),
  })
  .strict();

const newRef = () => `DEP-${randomBytes(8).toString("hex").toUpperCase().slice(0, 10)}`;

/**
 * Creates the deposit and its NOWPayments invoice, and returns the checkout URL. Retrying with the same
 * idempotency key returns the same invoice. Nothing is credited here.
 */
export async function startNowpaymentsDeposit(db: Db, actor: Actor, raw: unknown, idempotencyKey: string | null, client: Client = {}) {
  if (!idempotencyKey || !IDEMPOTENCY_KEY.test(idempotencyKey)) throw new AppError("VALIDATION_FAILED", "A request key is required. Please refresh and try again.", { details: { field: "idempotencyKey" } });
  const input = startSchema.parse(raw);
  const env = getEnv();
  if (!(await nowpaymentsAvailable(db, env))) throw new AppError("FEATURE_DISABLED", "Instant crypto checkout isn't available right now. You can still pay manually.", { details: { method: NOWPAYMENTS } });
  const requestHash = createHash("sha256").update(JSON.stringify({ ...input, method: NOWPAYMENTS })).digest("hex");

  const existing = async () => {
    const [row] = await db
      .select({ d: deposits, url: nowpaymentsInvoices.invoiceUrl })
      .from(deposits)
      .leftJoin(nowpaymentsInvoices, eq(nowpaymentsInvoices.depositId, deposits.id))
      .where(and(eq(deposits.customerId, actor.customerId), eq(deposits.idempotencyKey, idempotencyKey)))
      .limit(1);
    if (!row) return null;
    if (row.d.requestHash !== requestHash) throw errors.idempotencyConflict();
    if (!row.url) throw unavailable();
    return { reference: row.d.publicRef, payUrl: row.url, replayed: true };
  };
  const earlier = await existing();
  if (earlier) return earlier;

  // 1. The deposit (created → awaiting_payment once the invoice exists).
  const deposit = await db.transaction(async (tx) => {
    await tx.execute(sql`select id from customers where id = ${actor.customerId} for update`);
    const [{ n }] = await tx.select({ n: count() }).from(deposits).where(and(eq(deposits.customerId, actor.customerId), inArray(deposits.status, OPEN_DEPOSIT_STATUSES)));
    if (Number(n) >= MAX_OPEN_REQUESTS) throw errors.conflict(`You already have ${MAX_OPEN_REQUESTS} open deposit requests. Complete or cancel one before creating another.`);
    const [row] = await tx
      .insert(deposits)
      .values({ publicRef: newRef(), customerId: actor.customerId, amountCents: input.amountCents, currency: "USD", method: NOWPAYMENTS, processor: NOWPAYMENTS, status: "created", idempotencyKey, requestHash })
      .onConflictDoNothing({ target: [deposits.customerId, deposits.idempotencyKey] })
      .returning();
    if (row) await audit(tx, { actorUserId: actor.userId, actorType: "customer", action: "deposit.requested", targetType: "deposit", targetId: row.id, after: { amountCents: row.amountCents, method: NOWPAYMENTS }, ip: client.ip, userAgent: client.userAgent });
    return row ?? null;
  });
  if (!deposit) return (await existing())!;

  // 2. The invoice. If NOWPayments is down, the deposit is closed as failed so it never lingers as "open".
  let invoice: { id: string; url: string };
  try {
    const res = await call<{ id?: number | string; invoice_url?: string }>(env, "/invoice", {
      method: "POST",
      body: {
        price_amount: centsToUsd(input.amountCents),
        price_currency: "usd",
        order_id: deposit.publicRef,
        order_description: `Sociotix balance top-up ${deposit.publicRef}`,
        ipn_callback_url: `${env.APP_URL}/api/payments/webhooks/nowpayments`,
        success_url: input.returnTo === "order" ? `${env.APP_URL}/dashboard/new-order?resume=1&deposit=${deposit.publicRef}` : `${env.APP_URL}/dashboard/add-funds?deposit=${deposit.publicRef}&paid=1`,
        cancel_url: input.returnTo === "order" ? `${env.APP_URL}/dashboard/new-order?resume=1&deposit=${deposit.publicRef}` : `${env.APP_URL}/dashboard/add-funds?deposit=${deposit.publicRef}`,
        is_fixed_rate: true,
        is_fee_paid_by_user: true,
      },
    });
    const url = safeInvoiceUrl(res.invoice_url);
    if (!res.id || !url) throw unavailable();
    invoice = { id: String(res.id), url };
  } catch (e) {
    await db.update(deposits).set({ status: "failed", statusReason: "The crypto checkout couldn't be opened. Nothing was charged.", updatedAt: new Date() }).where(eq(deposits.id, deposit.id));
    throw e instanceof AppError ? e : unavailable();
  }

  await db.transaction(async (tx) => {
    await tx.insert(nowpaymentsInvoices).values({ depositId: deposit.id, invoiceId: invoice.id, invoiceUrl: invoice.url });
    await tx.update(deposits).set({ status: "awaiting_payment", expiresAt: new Date(Date.now() + EXPIRY_HOURS * 3_600_000), updatedAt: new Date() }).where(eq(deposits.id, deposit.id));
  });
  return { reference: deposit.publicRef, payUrl: invoice.url, replayed: false };
}

/* -------------------------------------------------------------------------- */
/*  IPN: confirm with the API, then move the deposit                          */
/* -------------------------------------------------------------------------- */

type DepositRow = typeof deposits.$inferSelect;

/** Credits a NOWPayments deposit exactly once (settled or under_review → credited). */
async function credit(tx: Executor, d: DepositRow, approvedBy: string | null) {
  const wallet = await openWallet(tx, d.customerId);
  const clearing = await openClearingAccount(tx, NOWPAYMENTS);
  const posted = await postJournalEntry(tx as unknown as Db, {
    kind: "deposit_credit",
    idempotencyKey: `deposit:${d.id}:credit`,
    description: `Deposit ${d.publicRef} credited (NOWPayments)`,
    reference: { type: "deposit", id: d.publicRef },
    createdBy: null,
    approvedBy,
    lines: [
      { accountCode: clearing, amountCents: d.amountCents },
      { accountCode: wallet, amountCents: -d.amountCents },
    ],
  });
  await tx.update(deposits).set({ status: "credited", creditedEntryId: posted.entryId, statusReason: null, updatedAt: new Date() }).where(eq(deposits.id, d.id));
  const [c] = await tx.select({ userId: customers.userId }).from(customers).where(eq(customers.id, d.customerId)).limit(1);
  if (c) await notifyUser(tx, { userId: c.userId, kind: "order", title: `$${(d.amountCents / 100).toFixed(2)} added to your balance`, body: `Your crypto payment ${d.publicRef} is confirmed.`, link: "/dashboard/transactions", dedupeKey: `deposit:${d.id}:credited` });
  return posted.entryId;
}

const move = (tx: Executor, d: DepositRow, status: string, extra: Partial<typeof deposits.$inferInsert> = {}) =>
  tx.update(deposits).set({ status, updatedAt: new Date(), ...extra }).where(eq(deposits.id, d.id)).returning().then((r) => r[0]!);

/** What happened, for the event log and tests. */
export type IpnOutcome = "ignored" | "waiting" | "confirming" | "credited" | "review" | "failed" | "expired" | "unchanged";

/**
 * Applies one confirmed NOWPayments payment to its deposit. Idempotent: replays and out-of-order notifications
 * leave a deposit where it is, and a credited deposit never changes.
 */
async function applyPayment(db: Db, p: NpPayment, env: Env): Promise<IpnOutcome> {
  const reference = typeof p.order_id === "string" ? p.order_id : "";
  if (!/^DEP-[A-Z0-9]{4,20}$/.test(reference)) return "ignored";
  return db.transaction(async (tx) => {
    let [d] = await tx.select().from(deposits).where(and(eq(deposits.publicRef, reference), eq(deposits.method, NOWPAYMENTS))).for("update").limit(1);
    if (!d) return "ignored";
    const now = new Date();
    await tx
      .update(nowpaymentsInvoices)
      .set({
        paymentId: String(p.payment_id),
        paymentStatus: p.payment_status,
        payCurrency: p.pay_currency ?? null,
        payAmount: p.pay_amount == null ? null : String(p.pay_amount),
        actuallyPaid: p.actually_paid == null ? null : String(p.actually_paid),
        lastEventAt: now,
        updatedAt: now,
      })
      .where(eq(nowpaymentsInvoices.depositId, d.id));

    if (["credited", "rejected", "cancelled"].includes(d.status)) return "unchanged";
    const sys = { actorUserId: null, actorType: "system" as const, targetType: "deposit", targetId: d.id };
    const amountOk = String(p.price_currency).toLowerCase() === "usd" && usdToCents(p.price_amount) === d.amountCents;
    const toReview = async (reason: string): Promise<IpnOutcome> => {
      if (d!.status === "under_review") return "review";
      // The state machine reaches review from awaiting_payment, settled or expired.
      if (d!.status === "settling") d = await move(tx, d!, "settled", { settledAt: now });
      if (d!.status === "created") d = await move(tx, d!, "awaiting_payment");
      d = await move(tx, d!, "under_review", { settledAt: d!.settledAt ?? now, statusReason: reason });
      await audit(tx, { ...sys, action: "deposit.nowpayments_review", after: { status: p.payment_status, reason } });
      return "review";
    };

    switch (p.payment_status) {
      case "waiting":
        return "waiting";
      case "confirming":
      case "confirmed":
      case "sending":
        if (d.status === "awaiting_payment") {
          d = await move(tx, d, "settling", { processorRef: String(p.payment_id) });
          await audit(tx, { ...sys, action: "deposit.nowpayments_confirming", after: { paymentId: String(p.payment_id) } });
        }
        return "confirming";
      case "partially_paid":
        return toReview(`Partial payment: ${p.actually_paid ?? "?"} of ${p.pay_amount ?? "?"} ${String(p.pay_currency ?? "").toUpperCase()} received. A team member will review it.`);
      case "finished": {
        if (!amountOk) return toReview("The payment amount doesn't match this request. A team member will review it.");
        const ref = d.processorRef ? {} : { processorRef: String(p.payment_id) };
        if (d.status === "expired") return toReview("Paid after the request expired. A team member will review it.");
        if (d.status === "awaiting_payment") d = await move(tx, d, "settling", ref);
        if (d.status === "settling") d = await move(tx, d, "settled", { settledAt: now, ...(d.processorRef ? {} : ref) });
        if (d.status === "under_review") return "review";
        if (d.amountCents > env.NOWPAYMENTS_AUTO_CREDIT_MAX_CENTS) return toReview(`Confirmed by NOWPayments. Payments over $${(env.NOWPAYMENTS_AUTO_CREDIT_MAX_CENTS / 100).toFixed(2)} are checked by our team before they're added.`);
        const entryId = await credit(tx, d, null);
        await audit(tx, { ...sys, action: "deposit.credited", after: { amountCents: d.amountCents, entryId, via: "nowpayments", paymentId: String(p.payment_id) } });
        return "credited";
      }
      case "failed":
      case "refunded":
        if (d.status === "awaiting_payment" || d.status === "settling") {
          await move(tx, d, "failed", { statusReason: p.payment_status === "refunded" ? "The payment was refunded by NOWPayments. Nothing was added to your balance." : "The payment failed. Nothing was added to your balance." });
          return "failed";
        }
        return "unchanged";
      case "expired":
        if (d.status === "awaiting_payment") {
          await move(tx, d, "expired", { statusReason: "No payment was received before the checkout expired." });
          return "expired";
        }
        return "unchanged";
      default:
        return "unchanged";
    }
  });
}

/**
 * Handles one notification: signature, authoritative re-read from the API, event log, then the deposit.
 * Throws for a bad signature (the route answers 401); everything else is recorded and answered 200.
 */
export async function handleNowpaymentsIpn(db: Db, rawBody: string, signature: string | null): Promise<IpnOutcome> {
  const env = getEnv();
  if (!nowpaymentsConfigured(env)) throw errors.featureDisabled("Payment notifications");
  if (rawBody.length > 20_000 || !verifyIpnSignature(rawBody, signature, env.NOWPAYMENTS_IPN_SECRET!)) throw new AppError("UNAUTHENTICATED", "Invalid signature.");
  const body = JSON.parse(rawBody) as Partial<NpPayment>;
  const paymentId = String(body.payment_id ?? "");
  if (!/^\d{1,30}$/.test(paymentId)) return "ignored";

  // Never trust the notification's own fields: ask NOWPayments.
  const p = await call<NpPayment>(env, `/payment/${paymentId}`, { method: "GET" });
  const eventId = `${paymentId}:${p.payment_status}`;
  const [event] = await db
    .insert(paymentWebhookEvents)
    .values({ processor: NOWPAYMENTS, eventId, signatureValid: true, payload: { payment_id: paymentId, payment_status: p.payment_status, order_id: p.order_id ?? null, price_amount: String(p.price_amount), price_currency: p.price_currency } })
    .onConflictDoNothing({ target: [paymentWebhookEvents.processor, paymentWebhookEvents.eventId] })
    .returning({ id: paymentWebhookEvents.id });
  try {
    const outcome = await applyPayment(db, { ...p, order_id: p.order_id ?? body.order_id ?? null }, env);
    if (event) await db.update(paymentWebhookEvents).set({ processedAt: new Date() }).where(eq(paymentWebhookEvents.id, event.id));
    return outcome;
  } catch (err) {
    if (event) await db.update(paymentWebhookEvents).set({ error: String(err).slice(0, 300) }).where(eq(paymentWebhookEvents.id, event.id));
    throw err;
  }
}

/* -------------------------------------------------------------------------- */
/*  Staff: approve a NOWPayments deposit that's waiting for review            */
/* -------------------------------------------------------------------------- */

/**
 * Credits a NOWPayments deposit in review (large, partial or late payment). NOWPayments already confirmed the
 * payment, so one staff member with "Approve deposits" and a fresh re-authentication decides. Idempotent.
 */
export async function approveNowpaymentsDeposit(tx: Executor, staff: Staff, d: DepositRow, client: Client = {}) {
  if (d.status === "credited") return { credited: true, replayed: true, entryId: d.creditedEntryId! };
  if (d.status !== "under_review") throw errors.conflict("This payment isn't waiting for review.");
  const [inv] = await tx.select().from(nowpaymentsInvoices).where(eq(nowpaymentsInvoices.depositId, d.id)).limit(1);
  if (!inv?.paymentId) throw errors.conflict("NOWPayments hasn't confirmed a payment for this request.");
  await tx.insert(depositReviews).values({ depositId: d.id, step: "first", decision: "approve", checklist: { source: "nowpayments", paymentId: inv.paymentId, paymentStatus: inv.paymentStatus }, decidedBy: staff.userId });
  const entryId = await credit(tx, d, staff.userId);
  await audit(tx, { actorUserId: staff.userId, actorType: "staff", action: "deposit.credited", targetType: "deposit", targetId: d.id, after: { amountCents: d.amountCents, entryId, via: "nowpayments_review", paymentStatus: inv.paymentStatus }, ip: client.ip, userAgent: client.userAgent });
  return { credited: true, replayed: false, entryId };
}

/** The NOWPayments details staff see on a deposit. */
export async function nowpaymentsDetails(db: Executor, depositId: string) {
  const [inv] = await db.select().from(nowpaymentsInvoices).where(eq(nowpaymentsInvoices.depositId, depositId)).limit(1);
  if (!inv) return null;
  return { invoiceId: inv.invoiceId, paymentId: inv.paymentId, status: inv.paymentStatus, payCurrency: inv.payCurrency?.toUpperCase() ?? null, payAmount: inv.payAmount, actuallyPaid: inv.actuallyPaid, lastEventAt: inv.lastEventAt?.toISOString() ?? null };
}

/** Invoice URLs for the customer's own unpaid NOWPayments deposits, by deposit id. */
export async function payUrlsFor(db: Executor, depositIds: string[]) {
  if (!depositIds.length) return new Map<string, string>();
  const rows = await db.select({ id: nowpaymentsInvoices.depositId, url: nowpaymentsInvoices.invoiceUrl }).from(nowpaymentsInvoices).where(inArray(nowpaymentsInvoices.depositId, depositIds));
  return new Map(rows.map((r) => [r.id, r.url]));
}
