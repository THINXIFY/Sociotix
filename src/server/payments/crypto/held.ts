import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { CHAIN_PROCESSOR, CRYPTO_OPTIONS, type CryptoChain, type CryptoOptionId, explorerTxUrl, formatUnits, normalizeTxid } from "@/lib/crypto-payments";
import { audit } from "../../audit";
import type { Db, Executor } from "../../db/client";
import { cryptoHeldFunds, cryptoPaymentOptions, customers, deposits, ledgerAccounts, users } from "../../db/schema";
import { getEnv } from "../../env";
import { AppError, errors } from "../../errors";
import { openClearingAccount, openWallet } from "../../ledger/accounts";
import { postJournalEntry } from "../../ledger/ledger";
import { notifyUser } from "../../support/notifications";
import { assessPayment, observeTransaction } from "./chain";
import { chainEndpoints, cryptoSwitchedOn } from "./options";
import { quoteRate } from "./rates";

/*
 * Held crypto funds (PAY-CRYPTO-01): crypto that reached a Sociotix wallet but wasn't credited in full.
 *
 *   overpaid            the excess over the quote, after the quoted amount was credited
 *   underpaid           a payment below the quote (rejected, so nothing was credited)
 *   after_quote_expiry  a late payment the reviewers declined at the old rate
 *   wrong_asset         a different coin or token arrived (no USD value can be assigned)
 *   rejected            any other rejected payment whose funds did arrive
 *   unmatched           a transfer staff found with no matching payment (e.g. sent on another network)
 *
 * Every item is recorded the moment it's known, with the USD value at the quoted rate posted to the ledger as a
 * liability (`crypto_held:<chain>`, which can never go below zero). It stays open — and reconciliation reports it —
 * until a DIFFERENT staff member resolves it: credited to the customer's balance, or returned on-chain with the
 * outgoing transaction recorded. There's no way to write funds off.
 */

type Client = { ip?: string | null; userAgent?: string | null };
type Staff = { userId: string };
export type HeldReason = "overpaid" | "underpaid" | "after_quote_expiry" | "wrong_asset" | "unmatched" | "rejected";

export const HELD_REASON_LABEL: Record<HeldReason, string> = {
  overpaid: "Overpayment (excess)",
  underpaid: "Underpayment",
  after_quote_expiry: "Paid after the quote expired",
  wrong_asset: "Wrong coin or token",
  unmatched: "Transfer with no matching payment",
  rejected: "Rejected payment",
};

export const heldAccountCode = (chain: CryptoChain) => `crypto_held:${chain}`;

async function openHeldAccount(tx: Executor, chain: CryptoChain) {
  const code = heldAccountCode(chain);
  // Money owed back to customers: a liability that can never go negative (nothing can be released twice).
  await tx.insert(ledgerAccounts).values({ code, type: "liability", isSystem: true, allowNegative: false }).onConflictDoNothing({ target: ledgerAccounts.code });
  return code;
}

/** USD cents for base units at a rate (USD per whole unit), rounded half-up. */
export function usdCentsFor(base: bigint, decimals: number, rateUsd: string) {
  const [i, f = ""] = rateUsd.split(".");
  const rate8 = BigInt(i! + f.padEnd(8, "0").slice(0, 8));
  const den = BigInt(10) ** BigInt(decimals + 8);
  const num = base * rate8 * BigInt(100);
  return Number((num + den / BigInt(2)) / den);
}

export interface HoldInput {
  chain: CryptoChain;
  txid: string;
  optionId: CryptoOptionId | null;
  depositId: string | null;
  customerId: string | null;
  reason: HeldReason;
  receivedBase: bigint | null;
  heldBase: bigint | null;
  decimals: number | null;
  rateUsd: string | null;
  recordedBy: string | null;
  note?: string | null;
}

/**
 * Records held funds in the caller's transaction and, when a value is known (≥ 1 cent), posts the hold to the
 * ledger: the receiving wallet's clearing account up, the held liability up. Returns null if this transaction is
 * already held (one record per transaction, ever).
 */
export async function holdFunds(tx: Executor, h: HoldInput, client: Client = {}) {
  const [existing] = await tx.select({ id: cryptoHeldFunds.id }).from(cryptoHeldFunds).where(and(eq(cryptoHeldFunds.chain, h.chain), eq(cryptoHeldFunds.txid, h.txid))).limit(1);
  if (existing) return null;
  const asset = h.optionId ? CRYPTO_OPTIONS[h.optionId].asset : null;
  const cents = h.heldBase !== null && h.decimals !== null && h.rateUsd ? usdCentsFor(h.heldBase, h.decimals, h.rateUsd) : 0;
  const usdCents = cents >= 1 ? cents : null;
  // The ledger hold is posted first, so the record is inserted complete (its value is immutable once written).
  // A concurrent duplicate fails the unique (chain, txid) insert below and rolls the whole transaction back.
  const id = randomUUID();
  let holdEntryId: string | null = null;
  if (usdCents) {
    const clearing = await openClearingAccount(tx, CHAIN_PROCESSOR[h.chain]);
    const held = await openHeldAccount(tx, h.chain);
    const posted = await postJournalEntry(tx as unknown as Db, {
      kind: "crypto_hold",
      idempotencyKey: `crypto-held:${h.chain}:${h.txid}:hold`,
      description: `Crypto held: ${HELD_REASON_LABEL[h.reason]}`,
      reference: { type: "crypto_held", id },
      createdBy: h.recordedBy,
      lines: [
        { accountCode: clearing, amountCents: usdCents },
        { accountCode: held, amountCents: -usdCents },
      ],
    });
    holdEntryId = posted.entryId;
  }
  const [row] = await tx
    .insert(cryptoHeldFunds)
    .values({
      id,
      chain: h.chain,
      txid: h.txid,
      optionId: h.optionId,
      asset: h.reason === "wrong_asset" ? null : asset,
      depositId: h.depositId,
      customerId: h.customerId,
      reason: h.reason,
      receivedBase: h.receivedBase?.toString() ?? null,
      heldBase: h.heldBase && h.heldBase > BigInt(0) ? h.heldBase.toString() : null,
      decimals: h.decimals,
      rateUsd: h.rateUsd,
      usdCents,
      holdEntryId,
      note: h.note || null,
      recordedBy: h.recordedBy,
    })
    .returning();
  await audit(tx, { actorUserId: h.recordedBy, actorType: h.recordedBy ? "staff" : "system", action: "crypto.funds_held", targetType: "crypto_held", targetId: id, after: { reason: h.reason, txid: h.txid, heldBase: h.heldBase?.toString() ?? null, usdCents, depositId: h.depositId }, ip: client.ip, userAgent: client.userAgent });
  return row!;
}

/* -------------------------------------------------------------------------- */
/*  Unmatched transfers                                                       */
/* -------------------------------------------------------------------------- */

export const unmatchedSchema = z
  .object({
    optionId: z.enum(["usdt_bep20", "usdt_trc20", "btc", "eth", "bnb_bep20"]),
    txid: z.string().trim().max(100),
    customerRef: z.string().trim().regex(/^CUS-[A-Z0-9]{4,20}$/, "Use the customer's CUS- reference.").optional(),
    note: z.string().trim().min(10, "Explain where this transfer came from in at least 10 characters.").max(400),
  })
  .strict();

/**
 * Records a transfer to one of our wallets that has no matching payment (for example, USDT sent on Ethereum to
 * the shared EVM address instead of BNB Smart Chain, or a payment submitted too late). The transaction is read from
 * the blockchain: it must exist, have succeeded, be confirmed and send the option's asset to its receiving address,
 * and it must not already be credited or held. Its value is taken at a fresh, multi-source rate.
 */
export async function recordUnmatchedTransfer(db: Db, staff: Staff, raw: unknown, client: Client = {}) {
  const input = unmatchedSchema.parse(raw);
  const meta = CRYPTO_OPTIONS[input.optionId];
  const txid = normalizeTxid(meta.chain, input.txid);
  if (!txid) throw new AppError("VALIDATION_FAILED", "That isn't a transaction hash for this network.", { details: { field: "txid" } });
  const [option] = await db.select().from(cryptoPaymentOptions).where(eq(cryptoPaymentOptions.id, input.optionId)).limit(1);
  if (!option) throw errors.notFound("That wallet");
  const [used] = await db.select({ ref: deposits.publicRef }).from(deposits).where(and(eq(deposits.processor, CHAIN_PROCESSOR[meta.chain]), eq(deposits.processorRef, txid))).limit(1);
  if (used) throw errors.conflict(`This transaction is already the payment for ${used.ref}.`);
  let customerId: string | null = null;
  if (input.customerRef) {
    const [c] = await db.select({ id: customers.id }).from(customers).where(eq(customers.publicRef, input.customerRef)).limit(1);
    if (!c) throw new AppError("VALIDATION_FAILED", "No customer has that reference.", { details: { field: "customerRef" } });
    customerId = c.id;
  }
  const observation = await observeTransaction(chainEndpoints(), meta, txid, option.address);
  const a = assessPayment(observation, { base: BigInt(1), decimals: meta.decimals, displayDecimals: meta.displayDecimals, symbol: meta.asset, confirmations: option.confirmations, quotedAt: new Date(0), quoteExpiresAt: new Date(8.64e15) });
  const blocking = a.issues.filter((i) => i.blocking && i.code !== "underpaid");
  if (blocking.length) throw new AppError("CONFLICT", blocking.map((i) => i.message).join(" "), { details: { issues: blocking.map((i) => i.code) } });
  const received = BigInt(observation.receivedBase);
  if (received <= BigInt(0)) throw errors.conflict(`This transaction didn't send ${meta.asset} to the ${meta.networkLabel} receiving address.`);
  const rate = await quoteRate(meta.asset, { minSources: getEnv().PAYMENTS_CRYPTO_MIN_RATE_SOURCES });
  const held = await db.transaction((tx) =>
    holdFunds(tx, { chain: meta.chain, txid, optionId: meta.id, depositId: null, customerId, reason: "unmatched", receivedBase: received, heldBase: received, decimals: meta.decimals, rateUsd: rate.usd, recordedBy: staff.userId, note: input.note }, client),
  );
  if (!held) throw errors.conflict("This transaction is already recorded as held funds.");
  return held;
}

/* -------------------------------------------------------------------------- */
/*  Resolution                                                                */
/* -------------------------------------------------------------------------- */

export const resolveSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("credit"), customerRef: z.string().trim().regex(/^CUS-[A-Z0-9]{4,20}$/).optional(), note: z.string().trim().min(10).max(400) }).strict(),
  z.object({ action: z.literal("return"), txid: z.string().trim().max(100), note: z.string().trim().min(10).max(400) }).strict(),
]);

/**
 * Closes a held item — by a different staff member than the one who recorded it, with "Approve deposits" and a
 * fresh re-authentication (route). "credit" adds its USD value to a customer's balance; "return" records the
 * outgoing transaction that sent the crypto back. Either way the ledger hold is released exactly once.
 */
export async function resolveHeldFunds(db: Db, staff: Staff, id: string, raw: unknown, client: Client = {}) {
  const input = resolveSchema.parse(raw);
  if (!z.string().uuid().safeParse(id).success) throw errors.notFound("That held payment");
  return db.transaction(async (tx) => {
    const [h] = await tx.select().from(cryptoHeldFunds).where(eq(cryptoHeldFunds.id, id)).for("update").limit(1);
    if (!h) throw errors.notFound("That held payment");
    if (h.status !== "open") throw errors.conflict("This item is already resolved.");
    if (h.recordedBy && h.recordedBy === staff.userId) throw errors.conflict("You recorded these funds, so a different staff member must resolve them.");
    const chain = h.chain as CryptoChain;
    const held = heldAccountCode(chain);
    let releaseEntryId: string | null = null;
    let creditedCustomerId: string | null = null;
    let resolutionTxid: string | null = null;
    if (input.action === "credit") {
      if (!h.usdCents) throw errors.conflict("These funds have no USD value (a different coin or token arrived), so they can only be returned.");
      creditedCustomerId = h.customerId;
      if (input.customerRef) {
        const [c] = await tx.select({ id: customers.id }).from(customers).where(eq(customers.publicRef, input.customerRef)).limit(1);
        if (!c) throw new AppError("VALIDATION_FAILED", "No customer has that reference.", { details: { field: "customerRef" } });
        if (h.customerId && c.id !== h.customerId) throw errors.conflict("These funds belong to the customer who made the payment; credit them to that customer.");
        creditedCustomerId = c.id;
      }
      if (!creditedCustomerId) throw new AppError("VALIDATION_FAILED", "Choose the customer to credit (their CUS- reference).", { details: { field: "customerRef" } });
      const wallet = await openWallet(tx, creditedCustomerId);
      const posted = await postJournalEntry(tx as unknown as Db, {
        kind: "crypto_hold_release",
        idempotencyKey: `crypto-held:${h.id}:release`,
        description: "Held crypto credited to the customer's balance",
        reference: { type: "crypto_held", id: h.id },
        createdBy: h.recordedBy,
        approvedBy: staff.userId,
        lines: [
          { accountCode: held, amountCents: h.usdCents },
          { accountCode: wallet, amountCents: -h.usdCents },
        ],
      });
      releaseEntryId = posted.entryId;
    } else {
      resolutionTxid = normalizeTxid(chain, input.txid);
      if (!resolutionTxid) throw new AppError("VALIDATION_FAILED", "Enter the hash of the transaction that returned the funds.", { details: { field: "txid" } });
      if (h.usdCents) {
        const clearing = await openClearingAccount(tx, CHAIN_PROCESSOR[chain]);
        const posted = await postJournalEntry(tx as unknown as Db, {
          kind: "crypto_hold_release",
          idempotencyKey: `crypto-held:${h.id}:release`,
          description: "Held crypto returned on-chain",
          reference: { type: "crypto_held", id: h.id },
          createdBy: h.recordedBy,
          approvedBy: staff.userId,
          lines: [
            { accountCode: held, amountCents: h.usdCents },
            { accountCode: clearing, amountCents: -h.usdCents },
          ],
        });
        releaseEntryId = posted.entryId;
      }
    }
    const status = input.action === "credit" ? "credited" : "returned";
    await tx
      .update(cryptoHeldFunds)
      .set({ status, resolvedBy: staff.userId, resolvedAt: new Date(), resolutionTxid, resolutionNote: input.note, creditedCustomerId, releaseEntryId, updatedAt: new Date() })
      .where(eq(cryptoHeldFunds.id, h.id));
    await audit(tx, { actorUserId: staff.userId, actorType: "staff", action: `crypto.held_${status}`, targetType: "crypto_held", targetId: h.id, after: { usdCents: h.usdCents, resolutionTxid, creditedCustomerId, recordedBy: h.recordedBy }, ip: client.ip, userAgent: client.userAgent });
    const owner = creditedCustomerId ?? h.customerId;
    if (owner) {
      const [c] = await tx.select({ userId: customers.userId }).from(customers).where(eq(customers.id, owner)).limit(1);
      if (c)
        await notifyUser(tx, {
          userId: c.userId,
          kind: "order",
          title: status === "credited" ? "Crypto funds added to your balance" : "Crypto funds returned",
          body: status === "credited" ? `$${(h.usdCents! / 100).toFixed(2)} from your crypto transfer was added to your balance.` : "We sent the crypto we were holding for you back to you.",
          link: "/dashboard/transactions",
          dedupeKey: `crypto-held:${h.id}:${status}`,
        });
    }
    return { status };
  });
}

/* -------------------------------------------------------------------------- */
/*  Reads                                                                     */
/* -------------------------------------------------------------------------- */

type HeldRow = typeof cryptoHeldFunds.$inferSelect;

export function heldView(h: HeldRow) {
  const chain = h.chain as CryptoChain;
  const option = h.optionId ? CRYPTO_OPTIONS[h.optionId as CryptoOptionId] : null;
  const amount = (b: string | null) => (b && h.decimals !== null && option ? `${formatUnits(b, h.decimals, option.displayDecimals + 2)} ${option.asset}` : null);
  return {
    id: h.id,
    chain,
    networkLabel: option?.networkLabel ?? chain,
    asset: h.asset,
    reason: h.reason as HeldReason,
    reasonLabel: HELD_REASON_LABEL[h.reason as HeldReason],
    received: amount(h.receivedBase),
    held: amount(h.heldBase) ?? (h.reason === "wrong_asset" ? "A different coin or token" : null),
    usdCents: h.usdCents,
    status: h.status as "open" | "returned" | "credited",
    txid: h.txid,
    explorerUrl: explorerTxUrl(chain, h.txid),
    resolutionTxid: h.resolutionTxid,
    resolutionExplorerUrl: h.resolutionTxid ? explorerTxUrl(chain, h.resolutionTxid) : null,
    recordedAt: h.recordedAt.toISOString(),
    resolvedAt: h.resolvedAt?.toISOString() ?? null,
  };
}

/** What a customer sees about funds held from their payments. */
export async function heldForDeposits(db: Executor, depositIds: string[]) {
  if (!depositIds.length) return new Map<string, ReturnType<typeof heldView>[]>();
  const rows = await db.select().from(cryptoHeldFunds).where(inArray(cryptoHeldFunds.depositId, depositIds)).orderBy(asc(cryptoHeldFunds.recordedAt));
  const out = new Map<string, ReturnType<typeof heldView>[]>();
  for (const r of rows) out.set(r.depositId!, [...(out.get(r.depositId!) ?? []), heldView(r)]);
  return out;
}

export const heldQuery = z.object({ status: z.enum(["open", "resolved", "all"]).optional().default("open") });

export async function listHeldForStaff(db: Executor, raw: z.input<typeof heldQuery>, viewerUserId?: string) {
  const q = heldQuery.parse(raw);
  const recorder = sql<string | null>`(select coalesce(u.name, u.email) from ${users} u where u.id = ${cryptoHeldFunds.recordedBy})`;
  const resolver = sql<string | null>`(select coalesce(u.name, u.email) from ${users} u where u.id = ${cryptoHeldFunds.resolvedBy})`;
  const rows = await db
    .select({ h: cryptoHeldFunds, depositRef: deposits.publicRef, customerRef: customers.publicRef, recorder, resolver })
    .from(cryptoHeldFunds)
    .leftJoin(deposits, eq(deposits.id, cryptoHeldFunds.depositId))
    .leftJoin(customers, eq(customers.id, cryptoHeldFunds.customerId))
    .where(q.status === "open" ? eq(cryptoHeldFunds.status, "open") : q.status === "resolved" ? sql`${cryptoHeldFunds.status} <> 'open'` : undefined)
    .orderBy(q.status === "open" ? asc(cryptoHeldFunds.recordedAt) : desc(cryptoHeldFunds.recordedAt))
    .limit(100);
  const [totals] = (await db.execute<{ n: string; cents: string; unvalued: string }>(sql`select count(*)::text as n, coalesce(sum(usd_cents), 0)::text as cents, count(*) filter (where usd_cents is null)::text as unvalued from crypto_held_funds where status = 'open'`)).rows;
  return {
    open: { count: Number(totals?.n ?? 0), usdCents: Number(totals?.cents ?? 0), unvalued: Number(totals?.unvalued ?? 0) },
    switchedOn: await cryptoSwitchedOn(db),
    items: rows.map((r) => ({
      ...heldView(r.h),
      depositRef: r.depositRef,
      customerRef: r.customerRef,
      note: r.h.note,
      resolutionNote: r.h.resolutionNote,
      recordedBy: r.recorder ?? "System",
      resolvedBy: r.resolver,
      recordedByMe: Boolean(viewerUserId && r.h.recordedBy === viewerUserId),
    })),
  };
}
