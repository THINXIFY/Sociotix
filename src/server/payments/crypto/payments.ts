import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, asc, count, desc, eq, ilike, inArray, isNotNull, isNull, ne, or, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import QRCode from "qrcode";
import { z } from "zod";
import {
  CHAIN_PROCESSOR,
  type CryptoChain,
  CRYPTO_OPTION_IDS,
  CRYPTO_OPTIONS,
  type CryptoAvailability,
  type CryptoOptionId,
  type CryptoPaymentStage,
  type CryptoPaymentView,
  explorerAddressUrl,
  explorerTxUrl,
  displayAmount,
  isCryptoOptionId,
  normalizeTxid,
} from "@/lib/crypto-payments";
import { OPEN_DEPOSIT_STATUSES } from "@/lib/deposits";
import { audit } from "../../audit";
import { inspectImage, MAX_IMAGE_BYTES } from "../../blog/media";
import type { Db, Executor } from "../../db/client";
import { cryptoPaymentOptions, cryptoPayments, customers, depositReviews, deposits, digitalProductPurchases, journalEntries, orders, paymentEvidenceFiles, users } from "../../db/schema";
import { getEnv } from "../../env";
import { AppError, errors, pgErrorOf } from "../../errors";
import { openClearingAccount, openWallet } from "../../ledger/accounts";
import { postJournalEntry } from "../../ledger/ledger";
import { checkoutEnabled, createOrderSchema, type CreateOrderInput, insertChargedOrder, orderRequestHash, prepareOrder } from "../../orders/orders";
import { insertPurchase, preparePurchase, type ProductIntent, productPurchaseSchema } from "../../digital-products/purchases";
import { notifyUser } from "../../support/notifications";
import { IDEMPOTENCY_KEY, MAX_OPEN_REQUESTS, rejectDeposit, rejectSchema } from "../deposits";
import { type HeldReason, heldForDeposits, holdFunds, usdCentsFor } from "./held";
import { assessPayment, type Assessment, type IssueCode, observeTransaction } from "./chain";
import { availableOptions, chainEndpoints, cryptoSwitchedOn, displayAddress, toPublic } from "./options";
import { cryptoAmountFor, quoteRate } from "./rates";

/*
 * PAY-CRYPTO-01: manual cryptocurrency payments, built on the existing deposit pipeline.
 *
 *  1. Quote. The customer picks one of the five options for a wallet top-up or for a specific order. The order is
 *     checked with the same rules as a wallet order (checkout open, all six gates, limits), the USD total is fixed,
 *     and an exchange rate from independent sources is frozen with an expiry. A deposit (method 'crypto') and its
 *     crypto record are created together. Nothing is charged; no balance changes.
 *  2. Proof. The customer submits the transaction hash and a screenshot. A hash already used for any payment is
 *     refused. The screenshot is stored privately and is never evidence on its own.
 *  3. Review 1 of 2. A staff member with "Approve deposits" and a fresh re-authentication checks the transaction on
 *     the blockchain: receiving address, network, token, amount and confirmations, and that it was made after the
 *     quote. Blocking problems (not found, failed, wrong address/asset, underpaid, too few confirmations, made
 *     before the quote) can't be overridden; overpayment and late payment need an explicit acknowledgement.
 *  4. Review 2 of 2. A DIFFERENT staff member re-checks the chain and approves. In one transaction the wallet is
 *     credited (deposit_credit, once per deposit) and, for an order payment, the order is placed and charged from
 *     that credit into the fulfilment review queue. If the order can no longer be placed (price changed, service
 *     paused, checkout closed) the money stays in the customer's balance and they're told why.
 *
 * The database backs all of this: a blockchain transaction can be recorded against at most one deposit
 * (unique processor + reference), only against the hash the customer submitted (trigger), quotes and proof can't be
 * edited (trigger), and the deposit state machine and ledger rules still apply (SV010, SV001).
 */

type Client = { ip?: string | null; userAgent?: string | null };
type Staff = { userId: string };
type Actor = { userId: string; customerId: string };
type PaymentRow = typeof cryptoPayments.$inferSelect;
type DepositRow = typeof deposits.$inferSelect;

interface OrderIntent {
  input: CreateOrderInput;
  priceVersionId: string;
  totalCents: number;
  serviceName: string;
  platformName: string;
}

const REF = /^DEP-[A-Z0-9]{4,20}$/;
const newRef = () => `DEP-${randomBytes(8).toString("hex").toUpperCase().slice(0, 10)}`;

function stageOf(d: Pick<DepositRow, "status">, p: Pick<PaymentRow, "txid">): CryptoPaymentStage {
  switch (d.status) {
    case "credited":
      return "approved";
    case "rejected":
    case "failed":
      return "rejected";
    case "expired":
      return "expired";
    case "cancelled":
      return "cancelled";
    case "under_review":
      return "pending_verification";
    default:
      return p.txid ? "pending_verification" : "awaiting_payment";
  }
}

/** The QR a wallet scans: a BIP-21 URI with the amount for Bitcoin; the bare address elsewhere (token-URI support varies by wallet). */
async function qrFor(id: CryptoOptionId, address: string, amount: string) {
  const text = id === "btc" ? `bitcoin:${address}?amount=${amount}` : address;
  const svg = await QRCode.toString(text, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#111111", light: "#ffffff" } });
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
}

async function toView(d: DepositRow, p: PaymentRow, o: typeof cryptoPaymentOptions.$inferSelect, creditedAt: Date | null, orderRef: string | null, held: CryptoPaymentView["held"] = [], now = new Date(), purchaseRef: string | null = null): Promise<CryptoPaymentView> {
  const id = p.optionId as CryptoOptionId;
  const meta = CRYPTO_OPTIONS[id];
  const stage = stageOf(d, p);
  const cryptoAmount = displayAmount(p.amountBase, p.decimals, p.displayDecimals);
  const address = displayAddress(id, p.address);
  const intent = p.orderIntent as OrderIntent | null;
  return {
    reference: d.publicRef,
    stage,
    statusReason: d.statusReason,
    option: { ...toPublic(o), confirmations: o.confirmations },
    amountCents: d.amountCents,
    cryptoAmount,
    rateUsd: String(p.rateUsd),
    address,
    qr: stage === "awaiting_payment" ? await qrFor(id, address, cryptoAmount) : null,
    quotedAt: p.quotedAt.toISOString(),
    quoteExpiresAt: p.quoteExpiresAt.toISOString(),
    quoteExpired: now > p.quoteExpiresAt,
    submitBy: p.submitBy.toISOString(),
    txid: p.txid,
    submittedAt: p.submittedAt?.toISOString() ?? null,
    explorerUrl: p.txid ? explorerTxUrl(meta.chain, p.txid) : null,
    order: intent
      ? { serviceName: intent.serviceName, platformName: intent.platformName, quantity: intent.input.quantity, link: intent.input.link || null, reference: orderRef, outcome: (p.orderOutcome ?? "pending") as "pending" | "placed" | "not_placed", outcomeReason: p.orderOutcomeReason }
      : null,
    product: productView(p, purchaseRef),
    createdAt: d.requestedAt.toISOString(),
    creditedAt: creditedAt?.toISOString() ?? null,
    held,
  };
}

function productView(p: PaymentRow, purchaseRef: string | null) {
  const pi = p.productIntent as ProductIntent | null;
  return pi ? { title: pi.title, slug: pi.slug, priceCents: pi.priceCents, reference: purchaseRef, outcome: (p.purchaseOutcome ?? "pending") as "pending" | "placed" | "not_placed", outcomeReason: p.purchaseOutcomeReason } : null;
}

type HeldItems = Awaited<ReturnType<typeof heldForDeposits>> extends Map<string, infer V> ? V : never;
const customerHeld = (items: HeldItems): CryptoPaymentView["held"] => items.map((h) => ({ reasonLabel: h.reasonLabel, amount: h.held, usdCents: h.usdCents, status: h.status, resolvedAt: h.resolvedAt }));

/* -------------------------------------------------------------------------- */
/*  Customer                                                                  */
/* -------------------------------------------------------------------------- */

export async function cryptoAvailability(db: Executor): Promise<CryptoAvailability> {
  const env = (() => {
    try {
      return getEnv();
    } catch {
      return null;
    }
  })();
  const options = await availableOptions(db).catch(() => []);
  const checkoutOpen = await checkoutEnabled(db).catch(() => false);
  const reason = !(await cryptoSwitchedOn(db).catch(() => false))
    ? "Crypto payments aren't open yet. Nothing can be charged."
    : !options.length
      ? "No crypto wallet is available right now."
      : null;
  return { open: !reason, checkoutOpen, reason, options: options.map(toPublic), quoteMinutes: env?.PAYMENTS_CRYPTO_QUOTE_MINUTES ?? 30 };
}

export const createCryptoSchema = z
  .object({
    optionId: z.enum(["usdt_bep20", "usdt_trc20", "btc", "eth", "bnb_bep20"]),
    /** A wallet top-up amount… */
    amountCents: z.number().int().positive().optional(),
    /** …or the order this payment is for… */
    order: createOrderSchema.optional(),
    /** …or the paid digital product (exactly one of the three). */
    product: productPurchaseSchema.optional(),
  })
  .strict()
  .refine((v) => [v.amountCents, v.order, v.product].filter((x) => x !== undefined).length === 1, { message: "Send an amount, an order or a product." });

/**
 * Issues a quote and opens a crypto payment (a deposit request). Retrying with the same idempotency key returns
 * the original payment and its original quote; reusing the key with different details is refused.
 */
export async function createCryptoPayment(db: Db, actor: Actor, raw: unknown, idempotencyKey: string | null, client: Client = {}) {
  if (!idempotencyKey || !IDEMPOTENCY_KEY.test(idempotencyKey)) throw new AppError("VALIDATION_FAILED", "A request key is required. Please refresh and try again.", { details: { field: "idempotencyKey" } });
  const input = createCryptoSchema.parse(raw);
  const requestHash = createHash("sha256").update(JSON.stringify(input)).digest("hex");

  const existing = async () => {
    const [row] = await db.select().from(deposits).where(and(eq(deposits.customerId, actor.customerId), eq(deposits.idempotencyKey, idempotencyKey))).limit(1);
    if (!row) return null;
    if (row.requestHash !== requestHash) throw errors.idempotencyConflict();
    return { payment: (await getOwnCryptoPayment(db, actor.customerId, row.publicRef))!, replayed: true };
  };
  const earlier = await existing();
  if (earlier) return earlier;

  if (!(await cryptoSwitchedOn(db))) throw new AppError("FEATURE_DISABLED", "Crypto payments aren't open yet. Nothing has been charged.");
  const env = getEnv();
  const [option] = (await availableOptions(db)).filter((o) => o.id === input.optionId);
  if (!option) throw new AppError("FEATURE_DISABLED", "That payment option isn't available right now.", { details: { field: "optionId" } });
  const meta = CRYPTO_OPTIONS[option.id as CryptoOptionId];

  let amountCents: number;
  let intent: OrderIntent | null = null;
  let productIntent: ProductIntent | null = null;
  if (input.product) {
    productIntent = (await preparePurchase(db, actor, input.product)).intent;
    amountCents = productIntent.priceCents;
  } else if (input.order) {
    const prepared = await prepareOrder(db, actor, input.order);
    amountCents = prepared.totalCents;
    intent = { input: prepared.input, priceVersionId: prepared.priceVersionId, totalCents: prepared.totalCents, serviceName: String(prepared.snapshot.serviceName), platformName: String(prepared.snapshot.platformName) };
  } else {
    amountCents = input.amountCents!;
  }
  const usd = (c: number) => `$${(c / 100).toFixed(2)}`;
  if (amountCents < option.minCents) throw new AppError("VALIDATION_FAILED", `The minimum for ${meta.asset} on ${meta.networkLabel} is ${usd(option.minCents)}.${intent ? " Choose a larger quantity, or add funds and pay from your balance." : productIntent ? " Add funds and pay from your balance instead." : ""}`, { details: { field: intent ? "quantity" : productIntent ? "product" : "amountCents" } });
  if (amountCents > option.maxCents) throw new AppError("VALIDATION_FAILED", `The maximum for ${meta.asset} on ${meta.networkLabel} is ${usd(option.maxCents)}.`, { details: { field: intent ? "quantity" : productIntent ? "product" : "amountCents" } });

  const rate = await quoteRate(meta.asset, { minSources: env.PAYMENTS_CRYPTO_MIN_RATE_SOURCES });
  const amountBase = cryptoAmountFor(amountCents, rate.usd, meta.decimals, meta.displayDecimals);
  const quotedAt = new Date();
  const quoteExpiresAt = new Date(quotedAt.getTime() + env.PAYMENTS_CRYPTO_QUOTE_MINUTES * 60_000);
  const submitBy = new Date(quotedAt.getTime() + Math.max(env.PAYMENTS_CRYPTO_SUBMIT_HOURS * 3_600_000, env.PAYMENTS_CRYPTO_QUOTE_MINUTES * 60_000));

  const created = await db.transaction(async (tx) => {
    // Serialise this customer's requests so the open-request cap can't be raced.
    await tx.execute(sql`select id from customers where id = ${actor.customerId} for update`);
    const [{ n }] = await tx.select({ n: count() }).from(deposits).where(and(eq(deposits.customerId, actor.customerId), inArray(deposits.status, OPEN_DEPOSIT_STATUSES)));
    if (Number(n) >= MAX_OPEN_REQUESTS) throw errors.conflict(`You already have ${MAX_OPEN_REQUESTS} open payment requests. Complete or cancel one before creating another.`);
    const [d] = await tx
      .insert(deposits)
      .values({
        publicRef: newRef(),
        customerId: actor.customerId,
        amountCents,
        currency: "USD",
        method: "crypto",
        processor: CHAIN_PROCESSOR[meta.chain],
        asset: meta.asset,
        network: meta.chain,
        status: "awaiting_payment",
        expiresAt: submitBy,
        idempotencyKey,
        requestHash,
      })
      .onConflictDoNothing({ target: [deposits.customerId, deposits.idempotencyKey] })
      .returning();
    if (!d) return null;
    await tx.insert(cryptoPayments).values({
      depositId: d.id,
      optionId: option.id,
      chain: meta.chain,
      asset: meta.asset,
      address: option.address,
      amountBase: amountBase.toString(),
      decimals: meta.decimals,
      displayDecimals: meta.displayDecimals,
      rateUsd: rate.usd,
      rateSources: rate.sources,
      quotedAt,
      quoteExpiresAt,
      submitBy,
      orderIntent: intent,
      orderOutcome: intent ? "pending" : null,
      productIntent,
      purchaseOutcome: productIntent ? "pending" : null,
    });
    await audit(tx, {
      actorUserId: actor.userId,
      actorType: "customer",
      action: "crypto.payment_quoted",
      targetType: "deposit",
      targetId: d.id,
      after: { amountCents, optionId: option.id, amountBase: amountBase.toString(), rateUsd: rate.usd, sources: rate.sources.map((s) => s.name), order: intent ? { serviceId: intent.input.serviceId, quantity: intent.input.quantity } : null, product: productIntent ? { productId: productIntent.productId, priceCents: productIntent.priceCents } : null },
      ip: client.ip,
      userAgent: client.userAgent,
    });
    return d;
  });
  if (!created) return (await existing())!;
  return { payment: (await getOwnCryptoPayment(db, actor.customerId, created.publicRef))!, replayed: false };
}

async function loadOwn(db: Executor, customerId: string, reference: string) {
  if (!REF.test(reference)) return null;
  const [row] = await db
    .select({ d: deposits, p: cryptoPayments, o: cryptoPaymentOptions, entryAt: journalEntries.createdAt, orderRef: orders.publicRef, purchaseRef: digitalProductPurchases.publicRef })
    .from(deposits)
    .innerJoin(cryptoPayments, eq(cryptoPayments.depositId, deposits.id))
    .innerJoin(cryptoPaymentOptions, eq(cryptoPaymentOptions.id, cryptoPayments.optionId))
    .leftJoin(journalEntries, eq(journalEntries.id, deposits.creditedEntryId))
    .leftJoin(orders, eq(orders.id, cryptoPayments.orderId))
    .leftJoin(digitalProductPurchases, eq(digitalProductPurchases.id, cryptoPayments.purchaseId))
    .where(and(eq(deposits.customerId, customerId), eq(deposits.publicRef, reference)))
    .limit(1);
  return row ?? null;
}

export async function getOwnCryptoPayment(db: Executor, customerId: string, reference: string) {
  const row = await loadOwn(db, customerId, reference);
  if (!row) return null;
  const held = await heldForDeposits(db, [row.d.id]);
  return toView(row.d, row.p, row.o, row.entryAt, row.orderRef, customerHeld(held.get(row.d.id) ?? []), undefined, row.purchaseRef);
}

export async function listOwnCryptoPayments(db: Executor, customerId: string, limit = 10) {
  const rows = await db
    .select({ d: deposits, p: cryptoPayments, o: cryptoPaymentOptions, entryAt: journalEntries.createdAt, orderRef: orders.publicRef, purchaseRef: digitalProductPurchases.publicRef })
    .from(deposits)
    .innerJoin(cryptoPayments, eq(cryptoPayments.depositId, deposits.id))
    .innerJoin(cryptoPaymentOptions, eq(cryptoPaymentOptions.id, cryptoPayments.optionId))
    .leftJoin(journalEntries, eq(journalEntries.id, deposits.creditedEntryId))
    .leftJoin(orders, eq(orders.id, cryptoPayments.orderId))
    .leftJoin(digitalProductPurchases, eq(digitalProductPurchases.id, cryptoPayments.purchaseId))
    .where(eq(deposits.customerId, customerId))
    .orderBy(desc(deposits.requestedAt))
    .limit(Math.min(Math.max(1, limit), 50));
  const held = await heldForDeposits(db, rows.map((r) => r.d.id));
  return Promise.all(rows.map((r) => toView(r.d, r.p, r.o, r.entryAt, r.orderRef, customerHeld(held.get(r.d.id) ?? []), undefined, r.purchaseRef)));
}

export const proofSchema = z.object({ txid: z.string().trim().max(100) }).strict();

/**
 * The customer's proof: the transaction hash and a screenshot (JPEG, PNG or WebP, ≤ 5 MB, checked by its bytes).
 * Accepted once. A hash that's already the payment reference of any deposit, or that this customer already
 * submitted for another open or approved payment, is refused. The same hash claimed by a different customer is
 * accepted but flagged to reviewers (the first to pay can't be blocked by someone copying their hash).
 */
export async function submitCryptoProof(db: Db, actor: Actor, reference: string, raw: unknown, screenshot: Buffer | null, client: Client = {}) {
  const { txid: rawTxid } = proofSchema.parse(raw);
  if (!screenshot?.length) throw new AppError("VALIDATION_FAILED", "Add a screenshot of the payment from your wallet or exchange.", { details: { field: "screenshot" } });
  if (screenshot.length > MAX_IMAGE_BYTES) throw new AppError("VALIDATION_FAILED", "Screenshots can be up to 5 MB.", { details: { field: "screenshot" } });
  const image = inspectImage(screenshot);
  try {
    await db.transaction(async (tx) => {
      const own = await loadOwn(tx, actor.customerId, reference);
      if (!own) throw errors.notFound("That payment");
      const [d] = await tx.select().from(deposits).where(eq(deposits.id, own.d.id)).for("update").limit(1);
      const [p] = await tx.select().from(cryptoPayments).where(eq(cryptoPayments.depositId, own.d.id)).for("update").limit(1);
      const meta = CRYPTO_OPTIONS[p!.optionId as CryptoOptionId];
      if (p!.txid) throw errors.conflict("Proof for this payment has already been submitted.");
      if (d!.status !== "awaiting_payment") throw errors.conflict("This payment request is closed. Create a new one.");
      if (new Date() > p!.submitBy) throw errors.conflict("The time to submit this payment has passed. If you paid, contact support with your transaction hash.");
      const txid = normalizeTxid(meta.chain, rawTxid);
      if (!txid) throw new AppError("VALIDATION_FAILED", meta.chain === "bitcoin" || meta.chain === "tron" ? "Enter the 64-character transaction hash (TXID)." : "Enter the transaction hash: 0x followed by 64 characters.", { details: { field: "txid" } });
      const [used] = await tx.select({ ref: deposits.publicRef }).from(deposits).where(and(eq(deposits.processor, d!.processor), eq(deposits.processorRef, txid))).limit(1);
      if (used) throw errors.conflict("This transaction has already been used for a payment. Each transaction can be used once.");
      const [mine] = await tx
        .select({ ref: deposits.publicRef })
        .from(cryptoPayments)
        .innerJoin(deposits, eq(deposits.id, cryptoPayments.depositId))
        .where(and(eq(cryptoPayments.chain, meta.chain), eq(cryptoPayments.txid, txid), eq(deposits.customerId, actor.customerId), inArray(deposits.status, [...OPEN_DEPOSIT_STATUSES, "credited"])))
        .limit(1);
      if (mine) throw errors.conflict(`You already submitted this transaction for payment ${mine.ref}.`);
      const sha256 = createHash("sha256").update(screenshot).digest("hex");
      const [file] = await tx
        .insert(paymentEvidenceFiles)
        .values({ customerId: actor.customerId, depositId: d!.id, mime: image.mime, bytes: screenshot, sizeBytes: screenshot.length, width: image.width, height: image.height, sha256 })
        .returning({ id: paymentEvidenceFiles.id });
      await tx.update(cryptoPayments).set({ txid, submittedAt: new Date(), screenshotId: file!.id, updatedAt: new Date() }).where(eq(cryptoPayments.depositId, d!.id));
      await audit(tx, { actorUserId: actor.userId, actorType: "customer", action: "crypto.proof_submitted", targetType: "deposit", targetId: d!.id, after: { txid, screenshotSha256: sha256 }, ip: client.ip, userAgent: client.userAgent });
    });
  } catch (e) {
    const pg = pgErrorOf(e);
    if (pg?.code === "SV015") throw errors.conflict("Proof for this payment has already been submitted.");
    throw e;
  }
  return (await getOwnCryptoPayment(db, actor.customerId, reference))!;
}

/** The screenshot bytes, for the customer who uploaded it (any other customer gets nothing). */
export async function getOwnEvidence(db: Executor, customerId: string, reference: string) {
  if (!REF.test(reference)) return null;
  const [row] = await db
    .select({ mime: paymentEvidenceFiles.mime, bytes: paymentEvidenceFiles.bytes, sha256: paymentEvidenceFiles.sha256 })
    .from(deposits)
    .innerJoin(cryptoPayments, eq(cryptoPayments.depositId, deposits.id))
    .innerJoin(paymentEvidenceFiles, eq(paymentEvidenceFiles.id, cryptoPayments.screenshotId))
    .where(and(eq(deposits.publicRef, reference), eq(deposits.customerId, customerId), eq(paymentEvidenceFiles.customerId, customerId)))
    .limit(1);
  return row ?? null;
}

/* -------------------------------------------------------------------------- */
/*  Staff                                                                     */
/* -------------------------------------------------------------------------- */

export async function getStaffEvidence(db: Executor, reference: string) {
  if (!REF.test(reference)) return null;
  const [row] = await db
    .select({ mime: paymentEvidenceFiles.mime, bytes: paymentEvidenceFiles.bytes, sha256: paymentEvidenceFiles.sha256 })
    .from(deposits)
    .innerJoin(cryptoPayments, eq(cryptoPayments.depositId, deposits.id))
    .innerJoin(paymentEvidenceFiles, eq(paymentEvidenceFiles.id, cryptoPayments.screenshotId))
    .where(eq(deposits.publicRef, reference))
    .limit(1);
  return row ?? null;
}

export const staffCryptoQuery = z.object({
  q: z.string().trim().max(80).optional().default(""),
  stage: z.enum(["all", "review", "awaiting_payment", "approved", "rejected", "closed"]).optional().default("review"),
  /** One receiving wallet (network), e.g. usdt_trc20. */
  option: z.enum(CRYPTO_OPTION_IDS).optional(),
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(50).optional().default(20),
});

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export async function listCryptoForStaff(db: Executor, raw: z.input<typeof staffCryptoQuery>) {
  const q = staffCryptoQuery.parse(raw);
  const conds: SQL[] = [];
  for (const term of q.q.split(/\s+/).filter(Boolean).slice(0, 5)) {
    const p = `%${likeEscape(term)}%`;
    conds.push(or(ilike(deposits.publicRef, p), ilike(customers.publicRef, p), ilike(users.email, p), ilike(cryptoPayments.txid, p))!);
  }
  if (q.option) conds.push(eq(cryptoPayments.optionId, q.option));
  // Counts per stage for the same search and network (the stage tabs), in one query.
  const base = conds.length ? and(...conds) : undefined;
  const [c] = await db
    .select({
      review: sql<number>`count(*) filter (where ${deposits.status} = 'under_review' or (${deposits.status} = 'awaiting_payment' and ${cryptoPayments.txid} is not null))`.mapWith(Number),
      awaiting_payment: sql<number>`count(*) filter (where ${deposits.status} = 'awaiting_payment' and ${cryptoPayments.txid} is null)`.mapWith(Number),
      approved: sql<number>`count(*) filter (where ${deposits.status} = 'credited')`.mapWith(Number),
      approvedCents: sql<number>`coalesce(sum(${deposits.amountCents}) filter (where ${deposits.status} = 'credited'), 0)`.mapWith(Number),
      rejected: sql<number>`count(*) filter (where ${deposits.status} in ('rejected', 'failed'))`.mapWith(Number),
      closed: sql<number>`count(*) filter (where ${deposits.status} in ('expired', 'cancelled'))`.mapWith(Number),
      all: count(),
    })
    .from(deposits)
    .innerJoin(cryptoPayments, eq(cryptoPayments.depositId, deposits.id))
    .innerJoin(customers, eq(customers.id, deposits.customerId))
    .innerJoin(users, eq(users.id, customers.userId))
    .where(base);
  if (q.stage === "review") conds.push(or(eq(deposits.status, "under_review"), and(eq(deposits.status, "awaiting_payment"), isNotNull(cryptoPayments.txid)))!);
  else if (q.stage === "awaiting_payment") conds.push(and(eq(deposits.status, "awaiting_payment"), isNull(cryptoPayments.txid))!);
  else if (q.stage === "approved") conds.push(eq(deposits.status, "credited"));
  else if (q.stage === "rejected") conds.push(inArray(deposits.status, ["rejected", "failed"]));
  else if (q.stage === "closed") conds.push(inArray(deposits.status, ["expired", "cancelled"]));
  const where = conds.length ? and(...conds) : undefined;
  const from = () =>
    db
      .select({
        d: deposits,
        p: cryptoPayments,
        customerRef: customers.publicRef,
        name: sql<string>`coalesce(nullif(${customers.displayName}, ''), ${customers.firstName} || ' ' || ${customers.lastName})`,
        email: users.email,
        reviews: sql<number>`(select count(*) from ${depositReviews} r where r.deposit_id = ${deposits.id})`.mapWith(Number),
      })
      .from(deposits)
      .innerJoin(cryptoPayments, eq(cryptoPayments.depositId, deposits.id))
      .innerJoin(customers, eq(customers.id, deposits.customerId))
      .innerJoin(users, eq(users.id, customers.userId));
  const [{ total }] = await db
    .select({ total: count() })
    .from(deposits)
    .innerJoin(cryptoPayments, eq(cryptoPayments.depositId, deposits.id))
    .innerJoin(customers, eq(customers.id, deposits.customerId))
    .innerJoin(users, eq(users.id, customers.userId))
    .where(where);
  const rows = await from()
    .where(where)
    .orderBy(q.stage === "review" ? asc(sql`coalesce(${cryptoPayments.submittedAt}, ${deposits.requestedAt})`) : desc(deposits.requestedAt))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  return {
    items: rows.map((r) => {
      const meta = CRYPTO_OPTIONS[r.p.optionId as CryptoOptionId];
      return {
        reference: r.d.publicRef,
        stage: stageOf(r.d, r.p),
        customer: { publicRef: r.customerRef, name: r.name, email: r.email },
        amountCents: r.d.amountCents,
        cryptoAmount: displayAmount(r.p.amountBase, r.p.decimals, r.p.displayDecimals),
        optionId: meta.id,
        asset: meta.asset,
        badge: meta.badge,
        txid: r.p.txid,
        forOrder: Boolean(r.p.orderIntent),
        forProduct: Boolean(r.p.productIntent),
        submittedAt: r.p.submittedAt?.toISOString() ?? null,
        requestedAt: r.d.requestedAt.toISOString(),
        reviewsDone: r.reviews,
      };
    }),
    total: Number(total),
    page: q.page,
    pageSize: q.pageSize,
    pages: Math.max(1, Math.ceil(Number(total) / q.pageSize)),
    counts: { review: c?.review ?? 0, awaiting_payment: c?.awaiting_payment ?? 0, approved: c?.approved ?? 0, rejected: c?.rejected ?? 0, closed: c?.closed ?? 0, all: Number(c?.all ?? 0) },
    approvedCents: c?.approvedCents ?? 0,
  };
}

async function loadForStaff(db: Executor, reference: string) {
  if (!REF.test(reference)) return null;
  const [row] = await db
    .select({ d: deposits, p: cryptoPayments, o: cryptoPaymentOptions, c: customers, email: users.email, orderRef: orders.publicRef, purchaseRef: digitalProductPurchases.publicRef })
    .from(deposits)
    .innerJoin(cryptoPayments, eq(cryptoPayments.depositId, deposits.id))
    .innerJoin(cryptoPaymentOptions, eq(cryptoPaymentOptions.id, cryptoPayments.optionId))
    .innerJoin(customers, eq(customers.id, deposits.customerId))
    .innerJoin(users, eq(users.id, customers.userId))
    .leftJoin(orders, eq(orders.id, cryptoPayments.orderId))
    .leftJoin(digitalProductPurchases, eq(digitalProductPurchases.id, cryptoPayments.purchaseId))
    .where(eq(deposits.publicRef, reference))
    .limit(1);
  return row ?? null;
}

export interface StaffNext {
  id: "wait_for_customer" | "record" | "approve" | "none";
  label: string;
  explain: string;
}

/** Everything a reviewer needs: the quote, the proof, duplicates, the last blockchain check, reviews and the next step. */
export async function getCryptoForStaff(db: Executor, reference: string, viewerUserId?: string) {
  const row = await loadForStaff(db, reference);
  if (!row) return null;
  const { d, p, o, c } = row;
  const id = p.optionId as CryptoOptionId;
  const meta = CRYPTO_OPTIONS[id];
  const reviewer = alias(users, "reviewer");
  const reviews = await db
    .select({ step: depositReviews.step, decision: depositReviews.decision, checklist: depositReviews.checklist, decidedAt: depositReviews.decidedAt, by: depositReviews.decidedBy, byName: reviewer.name, byEmail: reviewer.email })
    .from(depositReviews)
    .innerJoin(reviewer, eq(reviewer.id, depositReviews.decidedBy))
    .where(eq(depositReviews.depositId, d.id))
    .orderBy(asc(depositReviews.decidedAt));
  // Other payments claiming the same transaction, and screenshots seen before (copied or reused images).
  const sameTx = p.txid
    ? await db
        .select({ ref: deposits.publicRef, status: deposits.status, customerId: deposits.customerId })
        .from(cryptoPayments)
        .innerJoin(deposits, eq(deposits.id, cryptoPayments.depositId))
        .where(and(eq(cryptoPayments.chain, p.chain), eq(cryptoPayments.txid, p.txid), ne(cryptoPayments.depositId, d.id)))
    : [];
  const [shot] = p.screenshotId ? await db.select({ sha256: paymentEvidenceFiles.sha256, width: paymentEvidenceFiles.width, height: paymentEvidenceFiles.height, size: paymentEvidenceFiles.sizeBytes }).from(paymentEvidenceFiles).where(eq(paymentEvidenceFiles.id, p.screenshotId)).limit(1) : [];
  const sameShot = shot
    ? await db
        .select({ ref: deposits.publicRef })
        .from(paymentEvidenceFiles)
        .innerJoin(deposits, eq(deposits.id, paymentEvidenceFiles.depositId))
        .where(and(eq(paymentEvidenceFiles.sha256, shot.sha256), ne(paymentEvidenceFiles.depositId, d.id)))
        .limit(5)
    : [];
  const [entry] = d.creditedEntryId ? await db.select().from(journalEntries).where(eq(journalEntries.id, d.creditedEntryId)).limit(1) : [];
  const stage = stageOf(d, p);
  const first = reviews.find((r) => r.step === "first" && r.decision === "approve");
  const blockers: string[] = [];
  let next: StaffNext = { id: "none", label: "No action needed", explain: "" };
  if (stage === "awaiting_payment") next = { id: "wait_for_customer", label: "Waiting for the customer", explain: "The customer hasn't submitted a transaction hash yet." };
  else if (d.status === "awaiting_payment" && p.txid) next = { id: "record", label: "Verify on the blockchain (review 1 of 2)", explain: "Check the transaction on the blockchain and record it. Nothing is credited at this step." };
  else if (d.status === "under_review") {
    const self = viewerUserId && first?.by === viewerUserId;
    next = { id: "approve", label: "Re-check and approve (review 2 of 2)", explain: "A second staff member re-checks the blockchain and approves. The wallet is credited and the order placed (or the product unlocked) in one step." };
    if (self) blockers.push("You recorded this payment, so a different staff member must approve it.");
  } else if (d.status === "credited") next = { id: "none", label: "Approved", explain: "Verified on the blockchain by two staff members and credited." };
  else if (d.status === "rejected") next = { id: "none", label: "Rejected", explain: "Rejected. The customer sees the reason; nothing was credited." };
  if (!(await cryptoSwitchedOn(db)) && (next.id === "record" || next.id === "approve")) blockers.push("Crypto payments are switched off or suspended, so payments can't be verified or credited.");
  if (sameTx.length) blockers.push(`The same transaction hash is also claimed on ${sameTx.map((s) => s.ref).join(", ")}. Only one payment can ever use it.`);
  const intent = p.orderIntent as OrderIntent | null;
  const orderRef = row.orderRef;
  const who = (n: string | null, e: string) => n || e;
  return {
    reference: d.publicRef,
    stage,
    status: d.status,
    statusReason: d.statusReason,
    amountCents: d.amountCents,
    option: { id, asset: meta.asset, assetName: meta.assetName, networkLabel: meta.networkLabel, badge: meta.badge, color: meta.color, tokenContract: meta.token?.contract ?? null, confirmations: o.confirmations },
    cryptoAmount: displayAmount(p.amountBase, p.decimals, p.displayDecimals),
    rateUsd: String(p.rateUsd),
    rateSources: p.rateSources as { name: string; usd: number }[],
    address: displayAddress(id, p.address),
    addressExplorerUrl: explorerAddressUrl(meta.chain, p.address),
    addressStillCurrent: o.address === p.address,
    quotedAt: p.quotedAt.toISOString(),
    quoteExpiresAt: p.quoteExpiresAt.toISOString(),
    submitBy: p.submitBy.toISOString(),
    txid: p.txid,
    txExplorerUrl: p.txid ? explorerTxUrl(meta.chain, p.txid) : null,
    /** EVM hashes look the same on Ethereum and BNB Smart Chain: a link to the other chain helps spot a wrong-network payment. */
    otherNetworkExplorerUrl: p.txid && (meta.chain === "bsc" || meta.chain === "ethereum") ? explorerTxUrl(meta.chain === "bsc" ? "ethereum" : "bsc", p.txid) : null,
    submittedAt: p.submittedAt?.toISOString() ?? null,
    screenshot: shot ? { url: `/api/admin/payments/crypto/${encodeURIComponent(d.publicRef)}/screenshot`, width: shot.width, height: shot.height, sizeBytes: shot.size, reusedOn: sameShot.map((s) => s.ref) } : null,
    duplicates: sameTx.map((s) => ({ reference: s.ref, status: s.status, sameCustomer: s.customerId === d.customerId })),
    lastCheck: (p.lastCheck as Assessment | null) ?? null,
    customer: { publicRef: c.publicRef, accountRef: c.accountRef, name: c.displayName || `${c.firstName} ${c.lastName}`.trim(), email: row.email },
    order: intent ? { serviceId: intent.input.serviceId, serviceName: intent.serviceName, platformName: intent.platformName, quantity: intent.input.quantity, link: intent.input.link || null, totalCents: intent.totalCents, outcome: p.orderOutcome, outcomeReason: p.orderOutcomeReason, reference: orderRef } : null,
    product: productView(p, row.purchaseRef ?? null),
    reviews: reviews.map((r) => ({ step: r.step as "first" | "second", decision: r.decision as "approve" | "reject", evidence: r.checklist as Record<string, unknown>, decidedAt: r.decidedAt.toISOString(), by: who(r.byName, r.byEmail), mine: Boolean(viewerUserId && r.by === viewerUserId) })),
    ledgerEntry: entry ? { id: entry.id, kind: entry.kind, postedAt: entry.createdAt.toISOString(), idempotencyKey: entry.idempotencyKey } : null,
    blockers,
    next,
  };
}

/** Reads the payment's transaction from the blockchain and assesses it against the frozen quote. Stores the result for reviewers. */
export async function checkCryptoPayment(db: Db, staff: Staff, reference: string) {
  const row = await loadForStaff(db, reference);
  if (!row) throw errors.notFound("That payment");
  const { d, p, o } = row;
  if (!p.txid) throw errors.conflict("The customer hasn't submitted a transaction hash yet.");
  const meta = CRYPTO_OPTIONS[p.optionId as CryptoOptionId];
  const observation = await observeTransaction(chainEndpoints(), meta, p.txid, p.address);
  const assessment = assessPayment(observation, { base: BigInt(String(p.amountBase)), decimals: p.decimals, displayDecimals: p.displayDecimals, symbol: meta.asset, confirmations: o.confirmations, quotedAt: p.quotedAt, quoteExpiresAt: p.quoteExpiresAt });
  await db.update(cryptoPayments).set({ lastCheck: assessment, lastCheckedAt: new Date(), updatedAt: new Date() }).where(eq(cryptoPayments.depositId, d.id));
  await audit(db, { actorUserId: staff.userId, actorType: "staff", action: "crypto.chain_checked", targetType: "deposit", targetId: d.id, after: { verifiable: assessment.verifiable, issues: assessment.issues.map((i) => i.code), confirmations: observation.confirmations } });
  return assessment;
}

export const reviewSchema = z
  .object({
    /** Non-blocking issues the reviewer has read and accepts (overpaid, paid after the quote expired). */
    acknowledge: z.array(z.enum(["overpaid", "after_quote_expiry"])).max(2).optional().default([]),
    /** The reviewer looked at the screenshot and it's consistent with the transaction (never sufficient alone). */
    screenshotReviewed: z.literal(true, { message: "Confirm you've looked at the customer's screenshot." }),
    note: z.string().trim().max(500).optional().default(""),
  })
  .strict();

function requireClean(a: Assessment, acknowledged: IssueCode[]) {
  const blocking = a.issues.filter((i) => i.blocking);
  if (blocking.length) throw new AppError("CONFLICT", blocking.map((i) => i.message).join(" "), { details: { issues: a.issues.map((i) => i.code) } });
  const missing = a.issues.filter((i) => !i.blocking && !acknowledged.includes(i.code));
  if (missing.length) throw new AppError("CONFLICT", `Acknowledge before continuing: ${missing.map((i) => i.message).join(" ")}`, { details: { acknowledge: missing.map((i) => i.code) } });
}

const SENSITIVE = /(password|passcode|otp|api[_ -]?key|secret|private[_ -]?key|seed[_ -]?phrase|recovery[_ -]?phrase|mnemonic)/i;
const summary = (a: Assessment) => ({
  source: "blockchain",
  checkedAt: a.checkedAt,
  node: a.observation.source,
  confirmations: a.observation.confirmations,
  requiredConfirmations: a.requiredConfirmations,
  receivedBase: a.observation.receivedBase,
  expectedBase: a.expectedBase,
  blockNumber: a.observation.blockNumber,
  blockTime: a.observation.blockTime,
  from: a.observation.from,
  issues: a.issues.map((i) => i.code),
});

/**
 * Review 1 of 2: a fresh blockchain check, then the transaction is recorded as this deposit's payment reference
 * (it can never be recorded on another). Nothing is credited here.
 */
export async function recordCryptoPayment(db: Db, staff: Staff, reference: string, raw: unknown, client: Client = {}) {
  const input = reviewSchema.parse(raw);
  if (input.note && SENSITIVE.test(input.note)) throw new AppError("VALIDATION_FAILED", "Notes can't contain passwords, keys or seed phrases.", { details: { field: "note" } });
  if (!(await cryptoSwitchedOn(db))) throw new AppError("FEATURE_DISABLED", "Crypto payments are switched off or suspended in Launch controls.");
  const assessment = await checkCryptoPayment(db, staff, reference);
  requireClean(assessment, input.acknowledge);
  try {
    await db.transaction(async (tx) => {
      const [d] = await tx.select().from(deposits).where(eq(deposits.publicRef, reference)).for("update").limit(1);
      const [p] = await tx.select().from(cryptoPayments).where(eq(cryptoPayments.depositId, d!.id)).for("update").limit(1);
      if (d!.status !== "awaiting_payment" || !p!.txid) throw errors.conflict("This payment isn't waiting for review 1 (it may have just been recorded by someone else).");
      if (assessment.observation.txid !== p!.txid) throw errors.conflict("The transaction changed while it was being checked. Check again.");
      await tx.update(deposits).set({ status: "under_review", processorRef: p!.txid, settledAt: assessment.observation.blockTime ? new Date(assessment.observation.blockTime) : new Date(), updatedAt: new Date() }).where(eq(deposits.id, d!.id));
      await tx.insert(depositReviews).values({ depositId: d!.id, step: "first", decision: "approve", checklist: { ...summary(assessment), acknowledged: input.acknowledge, screenshotReviewed: true, note: input.note || null }, decidedBy: staff.userId });
      await audit(tx, { actorUserId: staff.userId, actorType: "staff", action: "crypto.payment_recorded", targetType: "deposit", targetId: d!.id, after: { txid: p!.txid, ...summary(assessment) }, ip: client.ip, userAgent: client.userAgent });
    });
  } catch (e) {
    const pg = pgErrorOf(e);
    if (pg?.code === "23505" && pg.constraint === "deposits_processor_ref_key") throw errors.conflict("This transaction is already recorded on another payment. One transaction can only be credited once.");
    throw e;
  }
}

/**
 * Review 2 of 2: a different staff member re-checks the blockchain and approves. In ONE transaction the wallet is
 * credited exactly once and, for an order payment, the order is placed and charged from that credit. Retrying
 * after success (or a concurrent second approval) returns the approved payment without posting again.
 */
export async function approveCryptoPayment(db: Db, staff: Staff, reference: string, raw: unknown, client: Client = {}) {
  const input = reviewSchema.parse(raw);
  if (input.note && SENSITIVE.test(input.note)) throw new AppError("VALIDATION_FAILED", "Notes can't contain passwords, keys or seed phrases.", { details: { field: "note" } });
  const pre = await loadForStaff(db, reference);
  if (!pre) throw errors.notFound("That payment");
  if (pre.d.status === "credited") return { approved: true, replayed: true, orderOutcome: pre.p.orderOutcome };
  if (!(await cryptoSwitchedOn(db))) throw new AppError("FEATURE_DISABLED", "Crypto payments are switched off or suspended in Launch controls.");
  if (pre.d.status !== "under_review") throw errors.conflict("Verify and record the payment (review 1 of 2) before approving.");
  const assessment = await checkCryptoPayment(db, staff, reference);
  requireClean(assessment, input.acknowledge);

  return db.transaction(async (tx) => {
    const [d] = await tx.select().from(deposits).where(eq(deposits.publicRef, reference)).for("update").limit(1);
    const [p] = await tx.select().from(cryptoPayments).where(eq(cryptoPayments.depositId, d!.id)).for("update").limit(1);
    if (d!.status === "credited") return { approved: true, replayed: true, orderOutcome: p!.orderOutcome };
    if (d!.status !== "under_review") throw errors.conflict("This payment is no longer awaiting approval.");
    if (d!.processorRef !== p!.txid || assessment.observation.txid !== p!.txid) throw errors.conflict("The recorded transaction doesn't match. Check again.");
    const [first] = await tx.select().from(depositReviews).where(and(eq(depositReviews.depositId, d!.id), eq(depositReviews.step, "first"))).limit(1);
    if (!first || first.decision !== "approve") throw errors.conflict("This payment has no recorded first review.");
    if (first.decidedBy === staff.userId) throw errors.conflict("You recorded this payment. A different staff member must approve it.");

    await tx.insert(depositReviews).values({ depositId: d!.id, step: "second", decision: "approve", checklist: { ...summary(assessment), acknowledged: input.acknowledge, screenshotReviewed: true, note: input.note || null }, decidedBy: staff.userId });
    const wallet = await openWallet(tx, d!.customerId);
    const clearing = await openClearingAccount(tx, d!.processor);
    const posted = await postJournalEntry(tx as unknown as Db, {
      kind: "deposit_credit",
      idempotencyKey: `deposit:${d!.id}:credit`,
      description: `Crypto payment ${d!.publicRef} credited`,
      reference: { type: "deposit", id: d!.publicRef },
      createdBy: first.decidedBy,
      approvedBy: staff.userId,
      lines: [
        { accountCode: clearing, amountCents: d!.amountCents },
        { accountCode: wallet, amountCents: -d!.amountCents },
      ],
    });
    await tx.update(deposits).set({ status: "credited", creditedEntryId: posted.entryId, statusReason: null, updatedAt: new Date() }).where(eq(deposits.id, d!.id));
    await audit(tx, { actorUserId: staff.userId, actorType: "staff", action: "crypto.payment_approved", targetType: "deposit", targetId: d!.id, after: { amountCents: d!.amountCents, entryId: posted.entryId, recordedBy: first.decidedBy, txid: p!.txid }, ip: client.ip, userAgent: client.userAgent });

    // Anything received above the quote is owed to the customer: hold it (never keep it silently).
    const excess = BigInt(assessment.observation.receivedBase) - BigInt(String(p!.amountBase));
    if (excess > BigInt(0) && usdCentsFor(excess, p!.decimals, String(p!.rateUsd)) >= 1)
      await holdFunds(
        tx,
        { chain: p!.chain as CryptoChain, txid: p!.txid!, optionId: p!.optionId as CryptoOptionId, depositId: d!.id, customerId: d!.customerId, reason: "overpaid", receivedBase: BigInt(assessment.observation.receivedBase), heldBase: excess, decimals: p!.decimals, rateUsd: String(p!.rateUsd), recordedBy: staff.userId },
        client,
      );

    const [owner] = await tx.select({ userId: customers.userId }).from(customers).where(eq(customers.id, d!.customerId)).limit(1);
    const intent = p!.orderIntent as OrderIntent | null;
    let outcome: "placed" | "not_placed" | null = null;
    let outcomeReason: string | null = null;
    if (intent) {
      const actor = { userId: owner!.userId, customerId: d!.customerId };
      try {
        // A savepoint: if the order can't be placed, only the order is rolled back; the credit stands.
        const placed = await tx.transaction(async (sp) => {
          const prepared = await prepareOrder(sp, actor, intent.input);
          if (prepared.priceVersionId !== intent.priceVersionId || prepared.totalCents !== d!.amountCents) throw new AppError("CONFLICT", "The service's price changed after this payment was quoted.");
          const row = await insertChargedOrder(sp as unknown as Db, actor, prepared, { idempotencyKey: `crypto-${d!.id}`, requestHash: orderRequestHash(prepared.input) }, {}, { rateLimit: false, paidWith: { method: "crypto", paymentRef: d!.publicRef } });
          if (!row) throw new AppError("CONFLICT", "This order was already placed.");
          return row;
        });
        await tx.update(cryptoPayments).set({ orderId: placed.id, orderOutcome: "placed", updatedAt: new Date() }).where(eq(cryptoPayments.depositId, d!.id));
        outcome = "placed";
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        outcomeReason = `${e.message} The payment was added to your balance instead; you can place the order again from New Order.`.slice(0, 300);
        await tx.update(cryptoPayments).set({ orderOutcome: "not_placed", orderOutcomeReason: outcomeReason, updatedAt: new Date() }).where(eq(cryptoPayments.depositId, d!.id));
        outcome = "not_placed";
      }
    }
    const productIntent = p!.productIntent as ProductIntent | null;
    let bought: { slug: string } | null = null;
    if (productIntent) {
      const actor = { userId: owner!.userId, customerId: d!.customerId };
      try {
        // A savepoint: if the product can't be unlocked, only the purchase is rolled back; the credit stands.
        const purchase = await tx.transaction(async (sp) => {
          const { intent: current } = await preparePurchase(sp, actor, { slug: productIntent.slug });
          if (current.productId !== productIntent.productId || current.priceCents !== d!.amountCents) throw new AppError("CONFLICT", "The product's price changed after this payment was quoted.");
          return insertPurchase(sp as unknown as Db, actor, current, { method: "crypto", paymentRef: d!.publicRef });
        });
        await tx.update(cryptoPayments).set({ purchaseId: purchase.id, purchaseOutcome: "placed", updatedAt: new Date() }).where(eq(cryptoPayments.depositId, d!.id));
        outcome = "placed";
        bought = { slug: productIntent.slug };
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        outcomeReason = `${e.message} The payment was added to your balance instead; you can buy the product from its page.`.slice(0, 300);
        await tx.update(cryptoPayments).set({ purchaseOutcome: "not_placed", purchaseOutcomeReason: outcomeReason, updatedAt: new Date() }).where(eq(cryptoPayments.depositId, d!.id));
        outcome = "not_placed";
      }
    }
    await notifyUser(tx, {
      userId: owner!.userId,
      kind: "order",
      title: outcome === "placed" ? (bought ? "Crypto payment approved — your product is ready" : "Crypto payment approved — your order is in review") : "Crypto payment approved",
      body: outcome === "not_placed" ? outcomeReason : `$${(d!.amountCents / 100).toFixed(2)} was verified on the blockchain${outcome === "placed" ? (bought ? " and the product was added to My Digital Products." : " and your order was placed.") : " and added to your balance."}`,
      link: bought ? `/dashboard/digital-products/${bought.slug}` : outcome === "placed" ? "/dashboard/orders" : "/dashboard/transactions",
      dedupeKey: `crypto:${d!.id}:approved`,
    });
    return { approved: true, replayed: false, orderOutcome: outcome };
  });
}

/**
 * Reject a crypto payment (reason shown to the customer). After review 1, only a different person can reject.
 * If the customer already sent something, the blockchain is checked first and whatever arrived is recorded as held
 * funds (underpaid, late, wrong coin…) in the same transaction — so rejecting never leaves customer money unrecorded.
 */
export async function rejectCryptoPayment(db: Db, staff: Staff, reference: string, raw: unknown, client: Client = {}) {
  const { reason } = rejectSchema.parse(raw);
  const row = await loadForStaff(db, reference);
  if (!row) throw errors.notFound("That payment");
  const { d, p } = row;
  let assessment: Assessment | null = null;
  if (p.txid && (d.status === "awaiting_payment" || d.status === "under_review")) {
    assessment = await checkCryptoPayment(db, staff, reference);
    if (!assessment.observation.reachable) throw errors.conflict("The blockchain couldn't be checked right now, so any funds the customer sent can't be recorded. Try again in a moment.");
  }
  await db.transaction(async (tx) => {
    await rejectDeposit(tx as unknown as Db, staff, reference, raw, client, { crypto: true });
    const o = assessment?.observation;
    if (assessment && o?.found && o.success) {
      const received = BigInt(o.receivedBase);
      const codes = assessment.issues.map((i) => i.code);
      // A transaction from before the quote isn't this customer's payment for it (it may be someone else's).
      const [elsewhere] = await tx
        .select({ id: deposits.id })
        .from(deposits)
        .where(and(eq(deposits.processor, d.processor), eq(deposits.processorRef, p.txid!), ne(deposits.id, d.id)))
        .limit(1);
      if (!codes.includes("before_quote") && !elsewhere && (received > BigInt(0) || o.otherAssetToAddress)) {
        const why: HeldReason =
          received === BigInt(0) ? "wrong_asset" : received < BigInt(String(p.amountBase)) ? "underpaid" : codes.includes("after_quote_expiry") ? "after_quote_expiry" : "rejected";
        await holdFunds(
          tx,
          { chain: p.chain as CryptoChain, txid: p.txid!, optionId: p.optionId as CryptoOptionId, depositId: d.id, customerId: d.customerId, reason: why, receivedBase: received, heldBase: received > BigInt(0) ? received : null, decimals: p.decimals, rateUsd: String(p.rateUsd), recordedBy: staff.userId },
          client,
        );
      }
    }
    if (p.orderIntent && p.orderOutcome === "pending")
      await tx.update(cryptoPayments).set({ orderOutcome: "not_placed", orderOutcomeReason: "The payment was rejected, so the order wasn't placed.", updatedAt: new Date() }).where(eq(cryptoPayments.depositId, d.id));
    if (p.productIntent && p.purchaseOutcome === "pending")
      await tx.update(cryptoPayments).set({ purchaseOutcome: "not_placed", purchaseOutcomeReason: "The payment was rejected, so the product wasn't unlocked.", updatedAt: new Date() }).where(eq(cryptoPayments.depositId, d.id));
    await notifyUser(tx, { userId: row.c.userId, kind: "order", title: "Crypto payment rejected", body: reason.slice(0, 200), link: "/dashboard/add-funds", dedupeKey: `crypto:${d.id}:rejected` });
  });
}

export { isCryptoOptionId };
