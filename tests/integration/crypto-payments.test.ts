import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { POST as proofRoute } from "@/app/api/account/crypto-payments/[ref]/proof/route";
import { GET as ownShot } from "@/app/api/account/crypto-payments/[ref]/screenshot/route";
import { POST as createRoute } from "@/app/api/account/crypto-payments/route";
import { POST as recordRoute } from "@/app/api/admin/payments/crypto/[ref]/record/route";
import { GET as staffShot } from "@/app/api/admin/payments/crypto/[ref]/screenshot/route";
import { POST as bankVerifyRoute } from "@/app/api/admin/payments/deposits/[ref]/verify/route";
import { CRYPTO_OPTIONS } from "@/lib/crypto-payments";
import { markReauthenticated } from "@/server/auth/sessions";
import { createDb, type Db } from "@/server/db/client";
import { auditLog, cryptoHeldFunds, cryptoPaymentOptions, cryptoPayments, deposits, digitalProductPurchases, digitalProducts, journalEntries, orders, platformSettings, serviceEligibility, servicePriceVersions } from "@/server/db/schema";
import { customerLibrary, customerLibraryItem } from "@/server/digital-products/library";
import { purchaseStatus, purchaseWithBalance } from "@/server/digital-products/purchases";
import { resetEnvCache } from "@/server/env";
import { AppError } from "@/server/errors";
import { tronHex20 } from "@/server/payments/crypto/addresses";
import { setChainFetcherForTests, TRANSFER_TOPIC } from "@/server/payments/crypto/chain";
import { confirmOptionAddress, optionsForStaff, ownerChangeAddress, quickSetupOptions, SEED_RECEIVING_ADDRESSES, setOptionAddress, updateOptionSettings, verifyOptionOwnership } from "@/server/payments/crypto/options";
import { POST as setupRoute } from "@/app/api/admin/payments/crypto/options/setup/route";
import { POST as ownerAddressRoute } from "@/app/api/admin/payments/crypto/options/[id]/owner-address/route";
import {
  approveCryptoPayment,
  createCryptoPayment,
  cryptoAvailability,
  getCryptoForStaff,
  getOwnCryptoPayment,
  listCryptoForStaff,
  recordCryptoPayment,
  rejectCryptoPayment,
  submitCryptoProof,
} from "@/server/payments/crypto/payments";
import { setRateFetcherForTests } from "@/server/payments/crypto/rates";
import { listHeldForStaff, recordUnmatchedTransfer, resolveHeldFunds } from "@/server/payments/crypto/held";
import { createDeposit, expireDeposits, rejectDeposit } from "@/server/payments/deposits";
import { reconcile } from "@/server/payments/reconcile";
import { walletSummary } from "@/server/wallet/wallet";
import { runMigrations } from "../../scripts/db/migrate";
import { seedReferenceData } from "../../scripts/db/seed";
import { lastEmailTo, makeCustomer, makeStaff, signInAs } from "./auth-helpers";
import { fundWallet, sqlState } from "./helpers";

/*
 * PAY-CRYPTO-01, end to end in the isolated test database: quote → proof → blockchain review 1 → review 2 by a
 * different person → wallet credit and order placement in one transaction. The blockchain and the price sources are
 * replaced by fixtures; everything else (permissions, triggers, ledger, order rules) is real.
 *
 * Like the orders tests, this runs in its OWN scratch database: checkout, purchasable services and enabled wallets
 * exist only there, never in the shared test database or any real environment.
 */

vi.mock("next/headers", async () => (await import("./auth-helpers")).jarMock());
vi.mock("next/server", () => ({ connection: async () => {} }));

let db: Db;
let admin: Client;
const scratch = `socivanta_crypto_test_${Date.now()}`;
const TRON = SEED_RECEIVING_ADDRESSES.usdt_trc20;
const ORIGIN = "http://localhost:3000";
const key = () => `k_${randomUUID().replace(/-/g, "")}`;
const txid = () => randomUUID().replace(/-/g, "").repeat(2);
const actorOf = (c: Awaited<ReturnType<typeof makeCustomer>>) => ({ userId: c.user.id, customerId: c.customer.id });
const staffOf = (s: Awaited<ReturnType<typeof makeStaff>>) => ({ userId: s.user.id });
const review = (over: object = {}) => ({ screenshotReviewed: true, ...over });
const codeOf = (p: Promise<unknown>) =>
  p.then(
    () => "resolved",
    (e) => (e instanceof AppError ? e.code : e?.name === "ZodError" ? "ZOD" : `other:${String(e)}`),
  );
const png = (w = 40, h = 30) => {
  const b = Buffer.alloc(64);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write("IHDR", 12, "latin1");
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  b.write(randomUUID(), 30, "latin1"); // unique bytes per screenshot
  return b;
};

/* Fixtures: a stable $1.00 USDT rate, and a TRON node that reports whatever each test puts in `chain`. */
type OnChain = { amountBase: bigint; to?: string; blockTime?: number; confirmations?: number; failed?: boolean; contract?: string };
const chain = new Map<string, OnChain>();
let chainDown = false;
function installFixtures() {
  setRateFetcherForTests(async (url: string) => {
    if (url.includes("coingecko")) return Response.json({ tether: { usd: 1 } });
    if (url.includes("coinbase")) return Response.json({ data: { amount: "1.0000" } });
    if (url.includes("kraken")) return Response.json({ error: [], result: { USDTZUSD: { c: ["1.0001", "1"] } } });
    return new Response("no", { status: 404 });
  });
  setChainFetcherForTests(async (url: string, init?: RequestInit) => {
    if (chainDown) return new Response("down", { status: 502 });
    const body = init?.body ? (JSON.parse(String(init.body)) as { value?: string }) : {};
    if (url.endsWith("/wallet/getnowblock")) return Response.json({ block_header: { raw_data: { number: 5_000 } } });
    const tx = body.value ? chain.get(body.value) : undefined;
    if (!tx) return Response.json({});
    if (url.endsWith("/walletsolidity/gettransactioninfobyid") || url.endsWith("/wallet/gettransactioninfobyid")) {
      const to = tronHex20(tx.to ?? TRON)!;
      return Response.json({
        id: body.value,
        blockNumber: 5_000 - (tx.confirmations ?? 30) + 1,
        blockTimeStamp: tx.blockTime ?? Date.now(),
        receipt: { result: tx.failed ? "REVERT" : "SUCCESS" },
        log: [{ address: tx.contract ?? "a614f803b6fd780986a42c78ec9c7f77e6ded13c", topics: [TRANSFER_TOPIC.slice(2), `${"0".repeat(24)}${"1".repeat(40)}`, `${"0".repeat(24)}${to}`], data: tx.amountBase.toString(16).padStart(64, "0") }],
      });
    }
    return Response.json({});
  });
}
const setCrypto = (on: boolean) => {
  if (on) process.env.PAYMENTS_CRYPTO_ENABLED = "true";
  else delete process.env.PAYMENTS_CRYPTO_ENABLED;
  resetEnvCache();
};
const setCheckout = (on: boolean) => db.insert(platformSettings).values({ key: "commerce.checkout_enabled", value: on }).onConflictDoUpdate({ target: platformSettings.key, set: { value: on } });
const SVC = "facebook-page-likes";
async function makePurchasable(priceMicros = 2_000_000) {
  const now = new Date(Date.now() - 1_000); // strictly later than any earlier version, so it becomes the current price
  await db.insert(servicePriceVersions).values({ serviceId: SVC, pricingModel: "per1000", costMicros: 1, priceMicros, minQty: 100, maxQty: 100_000, effectiveFrom: now });
  const gates = { policyReviewedAt: now, supplierVerifiedAt: now, fulfillmentVerifiedAt: now, paymentAcceptedAt: now, legalReviewedAt: now, technicalReadyAt: now, activatedAt: now };
  await db.insert(serviceEligibility).values({ serviceId: SVC, ...gates }).onConflictDoUpdate({ target: serviceEligibility.serviceId, set: gates });
}
const orderBody = (quantity = 5_000) => ({ serviceId: SVC, quantity, link: "https://facebook.com/example-page", details: {} });

let A: Awaited<ReturnType<typeof makeStaff>>;
let B: Awaited<ReturnType<typeof makeStaff>>;
let C: Awaited<ReturnType<typeof makeStaff>>;
let owner: Awaited<ReturnType<typeof makeStaff>>;

/** A customer, a quoted payment, and (optionally) submitted proof whose chain record is `onChain`. */
async function quoted(opts: { cents?: number; order?: ReturnType<typeof orderBody>; product?: string; onChain?: Partial<OnChain> | null; customer?: Awaited<ReturnType<typeof makeCustomer>> } = {}) {
  const c = opts.customer ?? (await makeCustomer(db));
  const body = opts.product ? { optionId: "usdt_trc20", product: { slug: opts.product } } : opts.order ? { optionId: "usdt_trc20", order: opts.order } : { optionId: "usdt_trc20", amountCents: opts.cents ?? 5_000 };
  const { payment } = await createCryptoPayment(db, actorOf(c), body, key());
  if (opts.onChain === null) return { c, payment, hash: null as string | null };
  const hash = txid();
  const expected = BigInt(Math.round(Number(payment.cryptoAmount) * 1_000_000));
  chain.set(hash, { amountBase: expected, ...opts.onChain });
  const submitted = await submitCryptoProof(db, actorOf(c), payment.reference, { txid: hash }, png());
  return { c, payment: submitted, hash };
}
const ledgerCredits = async (ref: string) => (await db.select().from(journalEntries).where(and(eq(journalEntries.kind, "deposit_credit"), eq(journalEntries.referenceId, ref)))).length;
/** Reconciliation across the shared test database: fixture-funded wallets are expected orphans; nothing else may be off. */
const reconciles = async (refs: string[]) => {
  const r = await reconcile(db);
  // Held crypto left open by earlier tests is expected here (the held-funds tests check those items directly).
  return r.exceptions.filter((e) => e.code !== "crypto_funds_held" && (e.code !== "orphan_deposit_credit" || refs.includes(String(e.reference))));
};

beforeAll(async () => {
  admin = new Client({ connectionString: inject("adminUrl") });
  await admin.connect();
  await admin.query(`create database ${scratch}`);
  const u = new URL(inject("adminUrl"));
  u.pathname = `/${scratch}`;
  await runMigrations(u.toString());
  process.env.DATABASE_URL = u.toString();
  resetEnvCache();
  db = createDb(u.toString());
  await seedReferenceData(db);
  installFixtures();
  [A, B, C, owner] = await Promise.all([makeStaff(db, "finance"), makeStaff(db, "finance"), makeStaff(db, "finance"), makeStaff(db, "owner")]);
});
afterAll(async () => {
  setCrypto(false);
  setChainFetcherForTests(null);
  setRateFetcherForTests(null);
  await db.$client.end();
  process.env.DATABASE_URL = inject("databaseUrl");
  resetEnvCache();
  await admin.query(`drop database if exists ${scratch} with (force)`);
  await admin.end();
}, 120_000);

describe("off by default", () => {
  it("seeds exactly five wallets, all switched off, unconfirmed and unverified; nothing can be quoted", async () => {
    setCrypto(false);
    const rows = await db.select().from(cryptoPaymentOptions);
    expect(rows.map((r) => r.id).sort()).toEqual(["bnb_bep20", "btc", "eth", "usdt_bep20", "usdt_trc20"]);
    expect(rows.find((r) => r.id === "usdt_bep20")!.address).toBe("0x2f94b75535eff533378c90f8dda29cf10208b174");
    expect(rows.every((r) => !r.enabled && !r.addressConfirmedAt && !r.ownershipVerifiedAt)).toBe(true);
    expect(await cryptoAvailability(db)).toMatchObject({ open: false, options: [] });
    const c = await makeCustomer(db);
    expect(await codeOf(createCryptoPayment(db, actorOf(c), { optionId: "usdt_trc20", amountCents: 5_000 }, key()))).toBe("FEATURE_DISABLED");
    // The generic deposit endpoint never creates crypto deposits, on or off.
    setCrypto(true);
    expect(await codeOf(createDeposit(db, actorOf(c), { amountCents: 5_000, currency: "USD", method: "crypto" }, key()))).toBe("FEATURE_DISABLED");
  });

  it("no other coin or network can be added, and an option can't be enabled without a confirmed, verified wallet", async () => {
    expect(await sqlState(db.insert(cryptoPaymentOptions).values({ id: "doge", address: "D".repeat(34), minCents: 500, maxCents: 1000, confirmations: 5 }))).toBe("23514");
    expect(await sqlState(db.update(cryptoPaymentOptions).set({ enabled: true }).where(eq(cryptoPaymentOptions.id, "btc")))).toBe("23514");
    expect(await sqlState(db.delete(cryptoPaymentOptions).where(eq(cryptoPaymentOptions.id, "btc")))).toBe("SV001");
    expect(await codeOf(updateOptionSettings(db, staffOf(A), "btc", { enabled: true }))).toBe("CONFLICT");
  });
});

describe("receiving wallets", () => {
  it("two people: the confirmer must re-enter the exact address and can't be the person who set it", async () => {
    // A changes BTC's address (valid bech32): the option drops back to unconfirmed and off.
    await setOptionAddress(db, staffOf(owner), "btc", { address: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4" });
    expect(await codeOf(setOptionAddress(db, staffOf(owner), "btc", { address: "1AKBC7Puuqpp5Voqqbe6kiMETma9aYLQpE" }))).toBe("VALIDATION_FAILED"); // bad checksum
    expect(await codeOf(confirmOptionAddress(db, staffOf(owner), "btc", { address: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4" }))).toBe("CONFLICT"); // same person
    expect(await codeOf(confirmOptionAddress(db, staffOf(A), "btc", { address: SEED_RECEIVING_ADDRESSES.btc }))).toBe("VALIDATION_FAILED"); // doesn't match
    await confirmOptionAddress(db, staffOf(A), "btc", { address: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4" });
    expect(await codeOf(verifyOptionOwnership(db, staffOf(owner), "btc", { method: "signed_message", evidence: "my seed phrase is abandon abandon", attest: true }))).toBe("VALIDATION_FAILED");
    await verifyOptionOwnership(db, staffOf(owner), "btc", { method: "signed_message", evidence: "Signed 'Sociotix 2026-11-29' in the hardware wallet; verified on a second device.", attest: true });
    await updateOptionSettings(db, staffOf(A), "btc", { enabled: true });
    // Changing the address again switches it off and clears both checks (database trigger).
    await setOptionAddress(db, staffOf(owner), "btc", { address: SEED_RECEIVING_ADDRESSES.btc });
    const [btc] = await db.select().from(cryptoPaymentOptions).where(eq(cryptoPaymentOptions.id, "btc"));
    expect(btc).toMatchObject({ address: SEED_RECEIVING_ADDRESSES.btc, enabled: false, addressConfirmedAt: null, ownershipVerifiedAt: null });
    const audits = await db.select({ a: auditLog.action }).from(auditLog).where(and(eq(auditLog.targetType, "crypto_payment_option"), eq(auditLog.targetId, "btc")));
    expect(audits.map((r) => r.a)).toEqual(expect.arrayContaining(["crypto.address_changed", "crypto.address_confirmed", "crypto.ownership_verified", "crypto.option_updated"]));
  });

  it("enables USDT TRC20 for the payment tests (confirmed, ownership verified, switched on)", async () => {
    setCrypto(true);
    await confirmOptionAddress(db, staffOf(A), "usdt_trc20", { address: TRON });
    await verifyOptionOwnership(db, staffOf(owner), "usdt_trc20", { method: "outgoing_test_transfer", evidence: `Outgoing 1 USDT test transfer ${"e".repeat(64)} from this wallet.`, attest: true });
    await updateOptionSettings(db, staffOf(A), "usdt_trc20", { enabled: true, minCents: 500, confirmations: 20 });
    const avail = await cryptoAvailability(db);
    expect(avail.open).toBe(true);
    expect(avail.options.map((o) => o.id)).toEqual(["usdt_trc20"]);
    const staff = await optionsForStaff(db, A.user.id);
    expect(staff.options.find((o) => o.id === "usdt_trc20")).toMatchObject({ live: true, address: TRON, blockers: [] });
  });
});

describe("customer flow", () => {
  it("a quote shows the exact amount, address, QR and expiry, and never changes the balance", async () => {
    const { c, payment } = await quoted({ cents: 2_500, onChain: null });
    expect(payment).toMatchObject({ stage: "awaiting_payment", amountCents: 2_500, address: TRON, txid: null, quoteExpired: false, order: null });
    expect(payment.cryptoAmount).toBe("25.00"); // $25.00 at the $1.0000 median, rounded up to cents of USDT (stablecoins keep their cents)
    expect(payment.qr).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(Date.parse(payment.quoteExpiresAt) - Date.parse(payment.quotedAt)).toBe(30 * 60_000);
    expect(await walletSummary(db, c.customer.id)).toMatchObject({ availableCents: 0 });
    const [d] = await db.select().from(deposits).where(eq(deposits.publicRef, payment.reference));
    expect(d).toMatchObject({ method: "crypto", processor: "crypto_tron", asset: "USDT", network: "tron", status: "awaiting_payment" });
    // Same key, same body → the same payment and quote; same key, different body → refused.
    const k = key();
    const first = await createCryptoPayment(db, actorOf(c), { optionId: "usdt_trc20", amountCents: 3_000 }, k);
    const again = await createCryptoPayment(db, actorOf(c), { optionId: "usdt_trc20", amountCents: 3_000 }, k);
    expect(again).toMatchObject({ replayed: true, payment: { reference: first.payment.reference, rateUsd: first.payment.rateUsd } });
    expect(await codeOf(createCryptoPayment(db, actorOf(c), { optionId: "usdt_trc20", amountCents: 3_100 }, k))).toBe("IDEMPOTENCY_CONFLICT");
    // Limits are per wallet.
    expect(await codeOf(createCryptoPayment(db, actorOf(c), { optionId: "usdt_trc20", amountCents: 100 }, key()))).toBe("VALIDATION_FAILED");
    expect(await codeOf(createCryptoPayment(db, actorOf(c), { optionId: "btc", amountCents: 5_000 }, key()))).toBe("FEATURE_DISABLED");
  });

  it("proof: a real image and a well-formed hash, accepted once", async () => {
    const { c, payment } = await quoted({ onChain: null });
    const act = actorOf(c);
    expect(await codeOf(submitCryptoProof(db, act, payment.reference, { txid: "0x1234" }, png()))).toBe("VALIDATION_FAILED");
    expect(await codeOf(submitCryptoProof(db, act, payment.reference, { txid: txid() }, Buffer.from("<svg onload=alert(1)>")))).toBe("VALIDATION_FAILED");
    const hash = txid();
    const done = await submitCryptoProof(db, act, payment.reference, { txid: hash.toUpperCase() }, png());
    expect(done).toMatchObject({ stage: "pending_verification", txid: hash, qr: null, explorerUrl: `https://tronscan.org/#/transaction/${hash}` });
    expect(await codeOf(submitCryptoProof(db, act, payment.reference, { txid: txid() }, png()))).toBe("CONFLICT");
    // The database refuses edits to submitted proof and to the quote.
    const [d] = await db.select().from(deposits).where(eq(deposits.publicRef, payment.reference));
    expect(await sqlState(db.update(cryptoPayments).set({ txid: txid() }).where(eq(cryptoPayments.depositId, d.id)))).toBe("SV015");
    expect(await sqlState(db.update(cryptoPayments).set({ rateUsd: "0.5" }).where(eq(cryptoPayments.depositId, d.id)))).toBe("SV015");
    // Once proof is in, the customer can't cancel and the request never expires.
    await db.execute(sql`update deposits set expires_at = now() - interval '1 hour' where id = ${d.id}`);
    await expireDeposits(db);
    expect((await getOwnCryptoPayment(db, c.customer.id, payment.reference))!.stage).toBe("pending_verification");
  });

  it("an unpaid quote past its submit-by time expires", async () => {
    const { payment } = await quoted({ onChain: null });
    await db.execute(sql`update deposits set expires_at = now() - interval '1 minute' where public_ref = ${payment.reference}`);
    await expireDeposits(db);
    const [d] = await db.select().from(deposits).where(eq(deposits.publicRef, payment.reference));
    expect(d.status).toBe("expired");
  });

  it("screenshots are private: the owner and Payments staff only", async () => {
    const { c, payment } = await quoted({});
    const ctx = { params: Promise.resolve({ ref: payment.reference }) };
    signInAs("customer", c.token);
    expect((await ownShot(new Request(`${ORIGIN}/x`), ctx)).status).toBe(200);
    const other = await makeCustomer(db);
    signInAs("customer", other.token);
    expect((await ownShot(new Request(`${ORIGIN}/x`), ctx)).status).toBe(404);
    signInAs("staff", A.token);
    const res = await staffShot(new Request(`${ORIGIN}/x`), ctx);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const support = await makeStaff(db, "support"); // no Payments access
    signInAs("staff", support.token);
    expect((await staffShot(new Request(`${ORIGIN}/x`), ctx)).status).toBe(403);
  });

  it("routes: same-origin, idempotency key and multipart proof", async () => {
    const c = await makeCustomer(db);
    signInAs("customer", c.token);
    const post = (body: unknown, headers: Record<string, string> = {}) => createRoute(new Request(`${ORIGIN}/api/account/crypto-payments`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", origin: ORIGIN, ...headers } }), {});
    expect((await post({ optionId: "usdt_trc20", amountCents: 5_000 })).status).toBe(400); // no key
    const created = await post({ optionId: "usdt_trc20", amountCents: 5_000 }, { "idempotency-key": key() });
    expect(created.status).toBe(201);
    const { payment } = (await created.json()) as { payment: { reference: string } };
    const form = new FormData();
    form.set("txid", txid());
    form.set("screenshot", new File([new Uint8Array(png())], "shot.png", { type: "image/png" }));
    const res = await proofRoute(new Request(`${ORIGIN}/x`, { method: "POST", body: form, headers: { origin: ORIGIN } }), { params: Promise.resolve({ ref: payment.reference }) });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { payment: { stage: string } }).payment.stage).toBe("pending_verification");
  });
});

describe("two-person blockchain verification", () => {
  it("top-up: review 1 records, the same person can't approve, a second person approves and the wallet is credited once", async () => {
    const { c, payment, hash } = await quoted({ cents: 5_000 });
    await recordCryptoPayment(db, staffOf(A), payment.reference, review());
    const [d] = await db.select().from(deposits).where(eq(deposits.publicRef, payment.reference));
    expect(d).toMatchObject({ status: "under_review", processorRef: hash });
    expect(await codeOf(recordCryptoPayment(db, staffOf(B), payment.reference, review()))).toBe("CONFLICT"); // already recorded
    expect(await codeOf(approveCryptoPayment(db, staffOf(A), payment.reference, review()))).toBe("CONFLICT"); // same person
    expect(await codeOf(approveCryptoPayment(db, staffOf(B), payment.reference, {}))).toBe("ZOD"); // must confirm the screenshot review
    expect(await approveCryptoPayment(db, staffOf(B), payment.reference, review())).toMatchObject({ approved: true, replayed: false, orderOutcome: null });
    expect(await approveCryptoPayment(db, staffOf(C), payment.reference, review())).toMatchObject({ approved: true, replayed: true });
    expect(await walletSummary(db, c.customer.id)).toMatchObject({ availableCents: 5_000 });
    expect(await ledgerCredits(payment.reference)).toBe(1);
    const staff = (await getCryptoForStaff(db, payment.reference, A.user.id))!;
    expect(staff).toMatchObject({ stage: "approved", reviews: [{ step: "first", mine: true }, { step: "second", mine: false }] });
    expect(staff.ledgerEntry?.kind).toBe("deposit_credit");
    expect((await getOwnCryptoPayment(db, c.customer.id, payment.reference))!.stage).toBe("approved");
    expect(await reconciles([payment.reference])).toEqual([]);
  });

  it("concurrent approvals by two different reviewers credit exactly once", async () => {
    const { c, payment } = await quoted({ cents: 7_500 });
    await recordCryptoPayment(db, staffOf(A), payment.reference, review());
    const results = await Promise.allSettled([approveCryptoPayment(db, staffOf(B), payment.reference, review()), approveCryptoPayment(db, staffOf(C), payment.reference, review())]);
    expect(results.every((r) => r.status === "fulfilled")).toBe(true);
    expect(results.map((r) => (r as PromiseFulfilledResult<{ replayed: boolean }>).value.replayed).sort()).toEqual([false, true]);
    expect(await ledgerCredits(payment.reference)).toBe(1);
    expect(await walletSummary(db, c.customer.id)).toMatchObject({ availableCents: 7_500 });
  });

  it("concurrent first reviews record once", async () => {
    const { payment } = await quoted({});
    const results = await Promise.allSettled([recordCryptoPayment(db, staffOf(A), payment.reference, review()), recordCryptoPayment(db, staffOf(B), payment.reference, review())]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("a transaction can be credited once, ever: reusing someone else's hash is caught at review", async () => {
    const first = await quoted({});
    // Another customer submits the same hash before it's reviewed (allowed, so a copier can't block the real payer) …
    const thief = await makeCustomer(db);
    const { payment } = await createCryptoPayment(db, actorOf(thief), { optionId: "usdt_trc20", amountCents: 5_000 }, key());
    await submitCryptoProof(db, actorOf(thief), payment.reference, { txid: first.hash! }, png());
    const detail = (await getCryptoForStaff(db, payment.reference))!;
    expect(detail.duplicates).toEqual([{ reference: first.payment.reference, status: "awaiting_payment", sameCustomer: false }]);
    expect(detail.blockers.join(" ")).toMatch(/also claimed/);
    // … but only one payment can ever record it: the second is refused by the unique payment reference.
    await recordCryptoPayment(db, staffOf(A), first.payment.reference, review());
    expect(await codeOf(recordCryptoPayment(db, staffOf(B), payment.reference, review()))).toBe("CONFLICT");
    // Once recorded, the hash is refused at submission for anyone.
    const late = await makeCustomer(db);
    const { payment: third } = await createCryptoPayment(db, actorOf(late), { optionId: "usdt_trc20", amountCents: 5_000 }, key());
    expect(await codeOf(submitCryptoProof(db, actorOf(late), third.reference, { txid: first.hash! }, png()))).toBe("CONFLICT");
    // The same customer can't reuse their own hash on another payment, and a recorded hash is refused outright.
    const { payment: second } = await createCryptoPayment(db, actorOf(first.c), { optionId: "usdt_trc20", amountCents: 5_000 }, key());
    expect(await codeOf(submitCryptoProof(db, actorOf(first.c), second.reference, { txid: first.hash! }, png()))).toBe("CONFLICT");
    // The database won't move a crypto deposit to review against a hash that isn't the customer's own.
    const [d] = await db.select().from(deposits).where(eq(deposits.publicRef, second.reference));
    expect(await sqlState(db.update(deposits).set({ status: "under_review", processorRef: txid(), settledAt: new Date() }).where(eq(deposits.id, d.id)))).toBe("SV015");
  });

  it("blocking problems can't be overridden: wrong address, failed, too few confirmations, underpaid, made before the quote", async () => {
    const cases: [string, Partial<{ amountBase: bigint; to: string; blockTime: number; confirmations: number; failed: boolean }>][] = [
      ["no_transfer", { to: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t" }],
      ["failed", { failed: true }],
      ["confirmations", { confirmations: 3 }],
      ["underpaid", { amountBase: BigInt(49_990_000) }],
      ["before_quote", { blockTime: Date.now() - 3 * 3_600_000 }],
    ];
    for (const [code, onChain] of cases) {
      const { payment } = await quoted({ cents: 5_000, onChain });
      const e = await recordCryptoPayment(db, staffOf(A), payment.reference, review({ acknowledge: ["overpaid", "after_quote_expiry"] })).catch((x) => x);
      expect(e, code).toBeInstanceOf(AppError);
      expect((e as AppError).details?.issues, code).toContain(code);
    }
    // A hash that isn't on the network at all (e.g. sent on a different network).
    const c = await makeCustomer(db);
    const { payment } = await createCryptoPayment(db, actorOf(c), { optionId: "usdt_trc20", amountCents: 5_000 }, key());
    await submitCryptoProof(db, actorOf(c), payment.reference, { txid: txid() }, png());
    expect(((await recordCryptoPayment(db, staffOf(A), payment.reference, review()).catch((x) => x)) as AppError).details?.issues).toEqual(["not_found"]);
  });

  it("overpaid and late payments need an explicit acknowledgement; only the quoted amount is credited", async () => {
    const over = await quoted({ cents: 5_000, onChain: { amountBase: BigInt(60_000_000) } });
    const e = (await recordCryptoPayment(db, staffOf(A), over.payment.reference, review()).catch((x) => x)) as AppError;
    expect(e.details?.acknowledge).toEqual(["overpaid"]);
    await recordCryptoPayment(db, staffOf(A), over.payment.reference, review({ acknowledge: ["overpaid"] }));
    expect(await codeOf(approveCryptoPayment(db, staffOf(B), over.payment.reference, review()))).toBe("CONFLICT");
    await approveCryptoPayment(db, staffOf(B), over.payment.reference, review({ acknowledge: ["overpaid"] }));
    expect(await walletSummary(db, over.c.customer.id)).toMatchObject({ availableCents: 5_000 });

    const late = await quoted({ cents: 5_000, onChain: { blockTime: Date.now() + 45 * 60_000 } });
    expect(((await recordCryptoPayment(db, staffOf(A), late.payment.reference, review()).catch((x) => x)) as AppError).details?.acknowledge).toEqual(["after_quote_expiry"]);
    await recordCryptoPayment(db, staffOf(A), late.payment.reference, review({ acknowledge: ["after_quote_expiry"] }));
  });

  it("rejection: reason shown to the customer; after review 1 only a different person can reject; nothing credited", async () => {
    const { c, payment } = await quoted({});
    await recordCryptoPayment(db, staffOf(A), payment.reference, review());
    expect(await codeOf(rejectCryptoPayment(db, staffOf(A), payment.reference, { reason: "Paid from a sanctioned address." }))).toBe("CONFLICT");
    await rejectCryptoPayment(db, staffOf(B), payment.reference, { reason: "The payment came from an address we can't accept." });
    const mine = (await getOwnCryptoPayment(db, c.customer.id, payment.reference))!;
    expect(mine).toMatchObject({ stage: "rejected", statusReason: "The payment came from an address we can't accept." });
    expect(await walletSummary(db, c.customer.id)).toMatchObject({ availableCents: 0 });
    expect(await ledgerCredits(payment.reference)).toBe(0);
    expect(await codeOf(approveCryptoPayment(db, staffOf(C), payment.reference, review()))).toBe("CONFLICT");
  });

  it("admin routes need Approve deposits and a fresh re-authentication; bank steps refuse crypto deposits", async () => {
    const { payment } = await quoted({});
    const ctx = { params: Promise.resolve({ ref: payment.reference }) };
    const call = (fn: typeof recordRoute, body: unknown) => fn(new Request(`${ORIGIN}/x`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", origin: ORIGIN } }), ctx);
    signInAs("staff", A.token);
    expect((await call(recordRoute, review())).status).toBe(403); // REAUTH_REQUIRED
    await markReauthenticated(db, A.sessionId);
    expect((await call(recordRoute, review())).status).toBe(200);
    await markReauthenticated(db, B.sessionId);
    signInAs("staff", B.token);
    const bank = await call(bankVerifyRoute, {});
    expect(bank.status).toBe(503);
    expect(((await bank.json()) as { error: { message: string } }).error.message).toMatch(/Crypto payments/);
    const support = await makeStaff(db, "support");
    signInAs("staff", support.token);
    expect((await call(recordRoute, review())).status).toBe(403);
    // The generic deposit rejection can't bypass the crypto screen (which also closes the linked order).
    expect(await codeOf(rejectDeposit(db, staffOf(B), payment.reference, { reason: "Trying the bank-transfer path." }))).toBe("FEATURE_DISABLED");
  });

  it("switching crypto off stops verification and crediting", async () => {
    const { payment } = await quoted({});
    setCrypto(false);
    expect(await codeOf(recordCryptoPayment(db, staffOf(A), payment.reference, review()))).toBe("FEATURE_DISABLED");
    setCrypto(true);
  });
});

describe("paying for an order", () => {
  it("is refused while checkout is closed or the service isn't purchasable", async () => {
    await setCheckout(false);
    const c = await makeCustomer(db);
    expect(await codeOf(createCryptoPayment(db, actorOf(c), { optionId: "usdt_trc20", order: orderBody() }, key()))).toBe("FEATURE_DISABLED");
  });

  it("approval credits the wallet and places the order in one transaction, into the review queue", async () => {
    await setCheckout(true);
    await makePurchasable(2_000_000); // $2.00 per 1,000 → 5,000 = $10.00
    const { c, payment } = await quoted({ order: orderBody(5_000) });
    expect(payment).toMatchObject({ amountCents: 1_000, order: { serviceName: expect.any(String), quantity: 5_000, outcome: "pending", reference: null } });
    await recordCryptoPayment(db, staffOf(A), payment.reference, review());
    expect(await approveCryptoPayment(db, staffOf(B), payment.reference, review())).toMatchObject({ approved: true, orderOutcome: "placed" });
    const mine = (await getOwnCryptoPayment(db, c.customer.id, payment.reference))!;
    expect(mine.order).toMatchObject({ outcome: "placed", reference: expect.stringMatching(/^[A-Z]+-/) });
    const [o] = await db.select().from(orders).where(eq(orders.customerId, c.customer.id));
    expect(o).toMatchObject({ status: "pending_review", totalCents: 1_000, quantity: 5_000, paymentStatus: "charged" });
    expect((o.priceSnapshot as Record<string, unknown>).paymentRef).toBe(payment.reference);
    // Credited then charged: the balance is back to zero and the money sits in orders in progress.
    expect(await walletSummary(db, c.customer.id)).toMatchObject({ availableCents: 0 });
    expect(await reconciles([payment.reference])).toEqual([]);
    // Approving again never places a second order.
    await approveCryptoPayment(db, staffOf(C), payment.reference, review());
    expect(await db.select().from(orders).where(eq(orders.customerId, c.customer.id))).toHaveLength(1);
  });

  it("if the order can't be placed at approval (the price changed), the money stays in the customer's balance", async () => {
    await setCheckout(true);
    await makePurchasable(2_000_000);
    const { c, payment } = await quoted({ order: orderBody(5_000) });
    await recordCryptoPayment(db, staffOf(A), payment.reference, review());
    await makePurchasable(3_000_000); // a new price version after the quote
    expect(await approveCryptoPayment(db, staffOf(B), payment.reference, review())).toMatchObject({ approved: true, orderOutcome: "not_placed" });
    const mine = (await getOwnCryptoPayment(db, c.customer.id, payment.reference))!;
    expect(mine).toMatchObject({ stage: "approved", order: { outcome: "not_placed", outcomeReason: expect.stringMatching(/price changed.*added to your balance/) } });
    expect(await walletSummary(db, c.customer.id)).toMatchObject({ availableCents: 1_000 });
    expect(await db.select().from(orders).where(eq(orders.customerId, c.customer.id))).toHaveLength(0);
  });

  it("a rejected order payment never places the order", async () => {
    await setCheckout(true);
    await makePurchasable(2_000_000);
    const { c, payment } = await quoted({ order: orderBody(5_000) });
    await rejectCryptoPayment(db, staffOf(A), payment.reference, { reason: "Underpaid by 0.01 USDT; please contact support." });
    expect((await getOwnCryptoPayment(db, c.customer.id, payment.reference))!.order).toMatchObject({ outcome: "not_placed" });
    expect(await db.select().from(orders).where(eq(orders.customerId, c.customer.id))).toHaveLength(0);
    await setCheckout(false);
  });

  it("the staff queue lists submitted payments oldest first", async () => {
    const list = await listCryptoForStaff(db, { stage: "review" });
    expect(list.items.length).toBeGreaterThan(0);
    expect(list.items.every((i) => i.stage === "pending_verification")).toBe(true);
    expect(CRYPTO_OPTIONS[list.items[0]!.optionId].asset).toBe("USDT");
  });
});

describe("paying for a digital product (DIGITAL-PURCHASE-01)", () => {
  const product = async (over: Partial<typeof digitalProducts.$inferInsert> = {}) => {
    const slug = `kit-${randomUUID().slice(0, 8)}`;
    const [row] = await db
      .insert(digitalProducts)
      .values({ slug, title: `Creator kit ${slug}`, category: "templates", productType: "Template", pricing: "paid", priceCents: 1_500, availability: "available", status: "published", publishedAt: new Date(), ...over })
      .returning();
    return row!;
  };

  it("is refused while checkout is closed, for unreleased or free products, and never charges", async () => {
    await setCheckout(false);
    const p = await product();
    const c = await makeCustomer(db);
    await fundWallet(db, c.customer.id, 5_000);
    expect(await codeOf(purchaseWithBalance(db, actorOf(c), { slug: p.slug }))).toBe("FEATURE_DISABLED");
    expect(await codeOf(createCryptoPayment(db, actorOf(c), { optionId: "usdt_trc20", product: { slug: p.slug } }, key()))).toBe("FEATURE_DISABLED");
    expect(await purchaseStatus(db, actorOf(c), p.slug)).toMatchObject({ open: false, owned: false, priceCents: 1_500 });
    await setCheckout(true);
    const soon = await product({ availability: "coming_soon" });
    expect(await codeOf(purchaseWithBalance(db, actorOf(c), { slug: soon.slug }))).toBe("FEATURE_DISABLED");
    const free = await product({ pricing: "free", priceCents: null });
    expect(await codeOf(purchaseWithBalance(db, actorOf(c), { slug: free.slug }))).toBe("FEATURE_DISABLED");
    const draft = await product({ status: "draft", publishedAt: null });
    expect(await codeOf(purchaseWithBalance(db, actorOf(c), { slug: draft.slug }))).toBe("NOT_FOUND");
    expect(await walletSummary(db, c.customer.id)).toMatchObject({ availableCents: 5_000 });
    await setCheckout(false);
  });

  it("buying with the balance charges once, records the purchase and unlocks it in the library", async () => {
    await setCheckout(true);
    const p = await product();
    const c = await makeCustomer(db);
    expect(await customerLibraryItem(db, c.user.id, p.slug)).toBeNull();
    expect(await codeOf(purchaseWithBalance(db, actorOf(c), { slug: p.slug }))).toBe("INSUFFICIENT_FUNDS");
    await fundWallet(db, c.customer.id, 2_000);
    const bought = await purchaseWithBalance(db, actorOf(c), { slug: p.slug });
    expect(bought).toMatchObject({ reference: expect.stringMatching(/^PUR-/), priceCents: 1_500 });
    expect(await walletSummary(db, c.customer.id)).toMatchObject({ availableCents: 500 });
    expect(await codeOf(purchaseWithBalance(db, actorOf(c), { slug: p.slug }))).toBe("CONFLICT"); // never twice
    expect(await walletSummary(db, c.customer.id)).toMatchObject({ availableCents: 500 });
    expect(await purchaseStatus(db, actorOf(c), p.slug)).toMatchObject({ owned: true });
    expect(await customerLibraryItem(db, c.user.id, p.slug)).not.toBeNull();
    expect((await customerLibrary(db, c.user.id)).items.map((i) => i.product.id)).toContain(p.slug);
    // Another customer still can't see it.
    const other = await makeCustomer(db);
    expect(await customerLibraryItem(db, other.user.id, p.slug)).toBeNull();
    // The ledger entry and the purchase are permanent.
    const [row] = await db.select().from(digitalProductPurchases).where(eq(digitalProductPurchases.customerId, c.customer.id));
    expect(row).toMatchObject({ paidWith: "balance", priceCents: 1_500, paymentRef: null });
    expect(await sqlState(db.update(digitalProductPurchases).set({ priceCents: 1 }).where(eq(digitalProductPurchases.id, row!.id)))).toBe("SV001");
    expect(await sqlState(db.delete(digitalProductPurchases).where(eq(digitalProductPurchases.id, row!.id)))).toBe("SV001");
    const [entry] = await db.select().from(journalEntries).where(eq(journalEntries.id, row!.entryId));
    expect(entry).toMatchObject({ kind: "digital_sale", referenceId: bought.reference });
    await setCheckout(false);
  });

  it("a crypto payment for a product: two reviews, then the balance is credited and the product unlocked in one step", async () => {
    await setCheckout(true);
    const p = await product({ priceCents: 1_200 });
    const { c, payment } = await quoted({ product: p.slug });
    expect(payment).toMatchObject({ amountCents: 1_200, order: null, product: { slug: p.slug, priceCents: 1_200, outcome: "pending", reference: null } });
    // The product is frozen with the quote.
    const [d] = await db.select().from(deposits).where(eq(deposits.publicRef, payment.reference));
    expect(await sqlState(db.update(cryptoPayments).set({ productIntent: { slug: "other" } }).where(eq(cryptoPayments.depositId, d!.id)))).toBe("SV015");
    await recordCryptoPayment(db, staffOf(A), payment.reference, review());
    expect(await customerLibraryItem(db, c.user.id, p.slug)).toBeNull(); // nothing unlocked after review 1
    expect(await approveCryptoPayment(db, staffOf(B), payment.reference, review())).toMatchObject({ approved: true, orderOutcome: "placed" });
    const mine = (await getOwnCryptoPayment(db, c.customer.id, payment.reference))!;
    expect(mine.product).toMatchObject({ outcome: "placed", reference: expect.stringMatching(/^PUR-/) });
    expect(await walletSummary(db, c.customer.id)).toMatchObject({ availableCents: 0 });
    expect(await customerLibraryItem(db, c.user.id, p.slug)).not.toBeNull();
    const [row] = await db.select().from(digitalProductPurchases).where(eq(digitalProductPurchases.customerId, c.customer.id));
    expect(row).toMatchObject({ paidWith: "crypto", paymentRef: payment.reference, priceCents: 1_200 });
    const staff = await getCryptoForStaff(db, payment.reference, B.user.id);
    expect(staff!.product).toMatchObject({ outcome: "placed", reference: row!.publicRef });
    expect(await reconciles([payment.reference])).toEqual([]);
    // Approving again never buys twice.
    await approveCryptoPayment(db, staffOf(C), payment.reference, review());
    expect(await db.select().from(digitalProductPurchases).where(eq(digitalProductPurchases.customerId, c.customer.id))).toHaveLength(1);
  });

  it("if the product can't be unlocked at approval (price changed, or already bought), the money stays in the balance", async () => {
    await setCheckout(true);
    const p = await product({ priceCents: 1_000 });
    const { c, payment } = await quoted({ product: p.slug });
    await recordCryptoPayment(db, staffOf(A), payment.reference, review());
    await db.update(digitalProducts).set({ priceCents: 1_100 }).where(eq(digitalProducts.id, p.id));
    expect(await approveCryptoPayment(db, staffOf(B), payment.reference, review())).toMatchObject({ approved: true, orderOutcome: "not_placed" });
    expect((await getOwnCryptoPayment(db, c.customer.id, payment.reference))!.product).toMatchObject({ outcome: "not_placed", outcomeReason: expect.stringMatching(/price changed.*added to your balance/) });
    expect(await walletSummary(db, c.customer.id)).toMatchObject({ availableCents: 1_000 });
    expect(await customerLibraryItem(db, c.user.id, p.slug)).toBeNull();
    // Already owned → can't quote again.
    const q = await product();
    await fundWallet(db, c.customer.id, 1_500);
    await purchaseWithBalance(db, actorOf(c), { slug: q.slug });
    expect(await codeOf(createCryptoPayment(db, actorOf(c), { optionId: "usdt_trc20", product: { slug: q.slug } }, key()))).toBe("CONFLICT");
    // Exactly one of amount, order or product.
    expect(await codeOf(createCryptoPayment(db, actorOf(c), { optionId: "usdt_trc20", amountCents: 1_000, product: { slug: q.slug } }, key()))).toBe("ZOD");
  });

  it("a rejected product payment never unlocks the product", async () => {
    await setCheckout(true);
    const p = await product();
    const { c, payment } = await quoted({ product: p.slug, onChain: null });
    await rejectCryptoPayment(db, staffOf(A), payment.reference, { reason: "No transaction was found for this payment." });
    expect((await getOwnCryptoPayment(db, c.customer.id, payment.reference))!.product).toMatchObject({ outcome: "not_placed" });
    expect(await customerLibraryItem(db, c.user.id, p.slug)).toBeNull();
    await setCheckout(false);
  });
});

describe("held funds: nothing received is ever kept silently", () => {
  const heldFor = async (ref: string) => {
    const [d] = await db.select().from(deposits).where(eq(deposits.publicRef, ref));
    return db.select().from(cryptoHeldFunds).where(eq(cryptoHeldFunds.depositId, d.id));
  };
  const heldExceptions = async () => (await reconcile(db)).exceptions.filter((e) => e.code.startsWith("crypto_"));

  it("an overpayment's excess is held at the quoted rate and owed to the customer until a second person resolves it", async () => {
    const { c, payment } = await quoted({ cents: 5_000, onChain: { amountBase: BigInt(57_500_000) } }); // $50 quoted, 57.50 USDT sent
    await recordCryptoPayment(db, staffOf(A), payment.reference, review({ acknowledge: ["overpaid"] }));
    await approveCryptoPayment(db, staffOf(B), payment.reference, review({ acknowledge: ["overpaid"] }));
    const [h] = await heldFor(payment.reference);
    expect(h).toMatchObject({ reason: "overpaid", status: "open", heldBase: "7500000", usdCents: 750, recordedBy: B.user.id });
    expect(h.holdEntryId).toBeTruthy();
    expect(await walletSummary(db, c.customer.id)).toMatchObject({ availableCents: 5_000 });
    expect((await heldExceptions()).map((e) => e.code)).toContain("crypto_funds_held");
    expect((await heldExceptions()).some((e) => e.code === "crypto_held_mismatch")).toBe(false);
    // The customer sees it.
    expect((await getOwnCryptoPayment(db, c.customer.id, payment.reference))!.held).toEqual([expect.objectContaining({ reasonLabel: "Overpayment (excess)", usdCents: 750, status: "open" })]);
    // The approver who recorded the hold can't resolve it; someone else credits it, exactly once.
    expect(await codeOf(resolveHeldFunds(db, staffOf(B), h.id, { action: "credit", note: "Customer asked for the excess as balance." }))).toBe("CONFLICT");
    await resolveHeldFunds(db, staffOf(C), h.id, { action: "credit", note: "Customer asked for the excess as balance." });
    expect(await codeOf(resolveHeldFunds(db, staffOf(A), h.id, { action: "credit", note: "Trying to credit it a second time." }))).toBe("CONFLICT");
    expect(await walletSummary(db, c.customer.id)).toMatchObject({ availableCents: 5_750 });
    const [after] = await heldFor(payment.reference);
    expect(after).toMatchObject({ status: "credited", creditedCustomerId: c.customer.id });
    expect((await heldExceptions()).filter((e) => e.reference === h.txid)).toEqual([]);
  });

  it("rejecting an underpayment holds what arrived; returning it on-chain releases the hold", async () => {
    const { c, payment, hash } = await quoted({ cents: 5_000, onChain: { amountBase: BigInt(49_000_000) } });
    await rejectCryptoPayment(db, staffOf(A), payment.reference, { reason: "Underpaid by 1 USDT; we'll return what you sent." });
    const [h] = await heldFor(payment.reference);
    expect(h).toMatchObject({ reason: "underpaid", status: "open", heldBase: "49000000", usdCents: 4_900, txid: hash });
    expect(await walletSummary(db, c.customer.id)).toMatchObject({ availableCents: 0 });
    expect(await codeOf(resolveHeldFunds(db, staffOf(B), h.id, { action: "return", txid: "nope", note: "Returned the 49 USDT to the sender." }))).toBe("VALIDATION_FAILED");
    await resolveHeldFunds(db, staffOf(B), h.id, { action: "return", txid: txid(), note: "Returned the 49 USDT to the sender's address." });
    expect((await heldFor(payment.reference))[0]).toMatchObject({ status: "returned" });
    expect((await heldExceptions()).filter((e) => e.reference === hash || e.code === "crypto_held_mismatch")).toEqual([]);
    // Resolved items are final and records are never deleted.
    expect(await sqlState(db.update(cryptoHeldFunds).set({ resolutionNote: "edited later" }).where(eq(cryptoHeldFunds.id, h.id)))).toBe("SV015");
    expect(await sqlState(db.delete(cryptoHeldFunds).where(eq(cryptoHeldFunds.id, h.id)))).toBe("SV001");
  });

  it("the wrong coin is held without a USD value and can only be returned", async () => {
    const { payment } = await quoted({ cents: 5_000, onChain: { amountBase: BigInt(50_000_000), contract: "1111111111111111111111111111111111111111" } });
    await rejectCryptoPayment(db, staffOf(A), payment.reference, { reason: "A different coin was sent; we'll return it to you." });
    const [h] = await heldFor(payment.reference);
    expect(h).toMatchObject({ reason: "wrong_asset", asset: null, usdCents: null, holdEntryId: null, status: "open" });
    expect(await codeOf(resolveHeldFunds(db, staffOf(B), h.id, { action: "credit", note: "Credit attempt for another coin." }))).toBe("CONFLICT");
    await resolveHeldFunds(db, staffOf(B), h.id, { action: "return", txid: txid(), note: "Returned the coins to the sender." });
  });

  it("a late payment that's declined is held as 'paid after the quote expired'; nothing is held when nothing arrived", async () => {
    const late = await quoted({ cents: 5_000, onChain: { blockTime: Date.now() + 45 * 60_000 } });
    await rejectCryptoPayment(db, staffOf(A), late.payment.reference, { reason: "The rate moved; we'll return your payment." });
    expect((await heldFor(late.payment.reference))[0]).toMatchObject({ reason: "after_quote_expiry", usdCents: 5_000 });
    // A hash that isn't on the network: nothing arrived here, nothing to hold.
    const c = await makeCustomer(db);
    const { payment } = await createCryptoPayment(db, actorOf(c), { optionId: "usdt_trc20", amountCents: 5_000 }, key());
    await submitCryptoProof(db, actorOf(c), payment.reference, { txid: txid() }, png());
    await rejectCryptoPayment(db, staffOf(A), payment.reference, { reason: "We couldn't find this transaction on TRON." });
    expect(await heldFor(payment.reference)).toEqual([]);
  });

  it("can't reject a submitted payment while the blockchain is unreachable (any funds must be recorded first)", async () => {
    const { payment } = await quoted({});
    chainDown = true;
    try {
      expect(await codeOf(rejectCryptoPayment(db, staffOf(A), payment.reference, { reason: "Trying to reject while the node is down." }))).toBe("CONFLICT");
    } finally {
      chainDown = false;
    }
    const [d] = await db.select().from(deposits).where(eq(deposits.publicRef, payment.reference));
    expect(d.status).toBe("awaiting_payment");
  });

  it("an unmatched transfer is checked on the blockchain, valued at a fresh rate, held once, and credited to the right customer", async () => {
    const hash = txid();
    chain.set(hash, { amountBase: BigInt(20_000_000) });
    const c = await makeCustomer(db);
    expect(await codeOf(recordUnmatchedTransfer(db, staffOf(A), { optionId: "usdt_trc20", txid: hash, note: "short" }))).toBe("ZOD");
    const held = await recordUnmatchedTransfer(db, staffOf(A), { optionId: "usdt_trc20", txid: hash, customerRef: c.customer.publicRef, note: "Customer emailed: paid after the request expired." });
    expect(held).toMatchObject({ reason: "unmatched", usdCents: 2_000, customerId: c.customer.id });
    expect(await codeOf(recordUnmatchedTransfer(db, staffOf(B), { optionId: "usdt_trc20", txid: hash, note: "Recording the same transfer twice." }))).toBe("CONFLICT");
    // A transaction that isn't to our wallet, or that's already a credited payment, can't be recorded.
    const elsewhere = txid();
    chain.set(elsewhere, { amountBase: BigInt(5_000_000), to: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t" });
    expect(await codeOf(recordUnmatchedTransfer(db, staffOf(A), { optionId: "usdt_trc20", txid: elsewhere, note: "Not actually sent to us at all." }))).toBe("CONFLICT");
    const paid = await quoted({});
    await recordCryptoPayment(db, staffOf(A), paid.payment.reference, review());
    expect(await codeOf(recordUnmatchedTransfer(db, staffOf(B), { optionId: "usdt_trc20", txid: paid.hash!, note: "This one is already a payment." }))).toBe("CONFLICT");
    // Credit it — the other customer can't be chosen for someone's identified funds.
    const other = await makeCustomer(db);
    expect(await codeOf(resolveHeldFunds(db, staffOf(B), held.id, { action: "credit", customerRef: other.customer.publicRef, note: "Crediting the wrong customer." }))).toBe("CONFLICT");
    await resolveHeldFunds(db, staffOf(B), held.id, { action: "credit", note: "Credited after confirming with the customer by email." });
    expect(await walletSummary(db, c.customer.id)).toMatchObject({ availableCents: 2_000 });
    const list = await listHeldForStaff(db, { status: "all" });
    expect(list.items.find((i) => i.id === held.id)).toMatchObject({ status: "credited", reasonLabel: "Transfer with no matching payment" });
  });

  it("the ledger's held liability always equals the open held items", async () => {
    expect((await reconcile(db)).exceptions.filter((e) => e.code === "crypto_held_mismatch" || e.code === "wallet_total_mismatch" || e.code === "ledger_unbalanced")).toEqual([]);
  });
});

describe("one-step wallet setup (admin-friendly)", () => {
  const post = (body: object) => (setupRoute as unknown as (r: Request, c: unknown) => Promise<Response>)(new Request(`${ORIGIN}/api/admin/payments/crypto/options/setup`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify(body) }), {});

  it("needs both confirmations, all three wallet permissions and a fresh re-authentication", async () => {
    setCrypto(true);
    const body = { ids: ["eth", "bnb_bep20"], addressesMatch: true, controlsWallets: true };
    expect(await codeOf(quickSetupOptions(db, staffOf(owner), { ...body, addressesMatch: false }))).toBe("ZOD");
    expect(await codeOf(quickSetupOptions(db, staffOf(owner), { ...body, controlsWallets: undefined }))).toBe("ZOD");
    expect(await codeOf(quickSetupOptions(db, staffOf(owner), { ...body, ids: ["doge"] }))).toBe("ZOD");
    expect(await codeOf(quickSetupOptions(db, staffOf(owner), { ...body, note: "recovery phrase: abandon abandon" }))).toBe("VALIDATION_FAILED");

    // A finance reviewer has Approve deposits but not Security settings: refused.
    signInAs("staff", A.token);
    await markReauthenticated(db, A.sessionId);
    expect((await post(body)).status).toBe(403);
    // The owner, without a fresh confirmation: asked to re-authenticate.
    signInAs("staff", owner.token);
    const r = await post(body);
    expect(r.status).toBe(403);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe("REAUTH_REQUIRED");
    expect((await db.select().from(cryptoPaymentOptions).where(eq(cryptoPaymentOptions.id, "eth")))[0]!.enabled).toBe(false);
  });

  it("confirms, records the owner's attestation and turns wallets on together, audited under that person", async () => {
    signInAs("staff", owner.token);
    await markReauthenticated(db, owner.sessionId);
    const r = await post({ ids: ["eth", "bnb_bep20"], addressesMatch: true, controlsWallets: true, note: "Checked in my wallet app." });
    expect(r.status).toBe(200);
    const view = (await r.json()) as { options: { id: string; live: boolean }[] };
    expect(view.options.filter((o) => o.live).map((o) => o.id).sort()).toEqual(["bnb_bep20", "eth", "usdt_trc20"]);
    const rows = await db.select().from(cryptoPaymentOptions);
    for (const id of ["eth", "bnb_bep20"]) {
      const row = rows.find((x) => x.id === id)!;
      expect(row).toMatchObject({ enabled: true, addressConfirmedBy: owner.user.id, ownershipVerifiedBy: owner.user.id });
      expect(row.ownershipEvidence).toContain("owner attestation");
      expect(row.ownershipEvidence).toContain("Checked in my wallet app.");
    }
    const audits = await db.select({ a: auditLog.action, by: auditLog.actorUserId }).from(auditLog).where(and(eq(auditLog.targetType, "crypto_payment_option"), eq(auditLog.targetId, "eth")));
    expect(audits.filter((x) => x.by === owner.user.id).map((x) => x.a)).toEqual(expect.arrayContaining(["crypto.address_confirmed", "crypto.ownership_verified", "crypto.option_updated"]));
    // Customers see them straight away.
    expect((await cryptoAvailability(db)).options.map((o) => o.id)).toEqual(expect.arrayContaining(["eth", "bnb_bep20", "usdt_trc20"]));
  });

  it("keeps the two-person rule for an address a non-owner changed, all or nothing", async () => {
    // A finance reviewer changes BTC's address, so they can't confirm it themselves.
    await setOptionAddress(db, staffOf(A), "btc", { address: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4" });
    const before = await db.select().from(cryptoPaymentOptions).where(eq(cryptoPaymentOptions.id, "usdt_bep20"));
    expect(await codeOf(quickSetupOptions(db, staffOf(A), { ids: ["usdt_bep20", "btc"], addressesMatch: true, controlsWallets: true }))).toBe("CONFLICT");
    // The database refuses it too, even written directly.
    expect(await sqlState(db.update(cryptoPaymentOptions).set({ addressConfirmedBy: A.user.id, addressConfirmedAt: new Date() }).where(eq(cryptoPaymentOptions.id, "btc")))).toBe("SV015");
    expect((await optionsForStaff(db, A.user.id)).options.find((o) => o.id === "btc")).toMatchObject({ needsSecondPerson: true });
    // Nothing changed for the wallet listed first either (one transaction).
    expect(await db.select().from(cryptoPaymentOptions).where(eq(cryptoPaymentOptions.id, "usdt_bep20"))).toEqual(before);
    // Switching off still works with a single change, and switches them off for customers.
    await updateOptionSettings(db, staffOf(owner), "eth", { enabled: false });
    await updateOptionSettings(db, staffOf(owner), "bnb_bep20", { enabled: false });
    expect((await cryptoAvailability(db)).options.map((o) => o.id)).toEqual(["usdt_trc20"]);
  });
});

describe("owner changes a receiving address alone (OWNER-ADDR-01)", () => {
  const NEW_BTC = "bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq";
  const post = (id: string, body: object) =>
    (ownerAddressRoute as unknown as (r: Request, c: unknown) => Promise<Response>)(new Request(`${ORIGIN}/api/admin/payments/crypto/options/${id}/owner-address`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });

  it("only an active owner, with the address typed twice, the wallet confirmed and a fresh re-authentication", async () => {
    const body = { address: NEW_BTC, repeat: NEW_BTC, controlsWallet: true, turnOn: true };
    expect(await codeOf(ownerChangeAddress(db, staffOf(A), "btc", body))).toBe("FORBIDDEN");
    expect(await codeOf(ownerChangeAddress(db, staffOf(owner), "btc", { ...body, repeat: "bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4" }))).toBe("VALIDATION_FAILED");
    expect(await codeOf(ownerChangeAddress(db, staffOf(owner), "btc", { ...body, address: "1AKBC7Puuqpp5Voqqbe6kiMETma9aYLQpE", repeat: "1AKBC7Puuqpp5Voqqbe6kiMETma9aYLQpE" }))).toBe("VALIDATION_FAILED"); // bad checksum
    expect(await codeOf(ownerChangeAddress(db, staffOf(owner), "btc", { ...body, controlsWallet: false }))).toBe("ZOD");
    expect(await codeOf(ownerChangeAddress(db, staffOf(owner), "doge", body))).toBe("NOT_FOUND");
    // Route: a finance reviewer lacks Security settings; the owner must re-authenticate first.
    signInAs("staff", A.token);
    await markReauthenticated(db, A.sessionId);
    expect((await post("btc", body)).status).toBe(403);
    signInAs("staff", owner.token);
    const fresh = await makeStaff(db, "owner");
    signInAs("staff", fresh.token);
    const r = await post("btc", body);
    expect(((await r.json()) as { error: { code: string } }).error.code).toBe("REAUTH_REQUIRED");
    expect((await db.select().from(cryptoPaymentOptions).where(eq(cryptoPaymentOptions.id, "btc")))[0]!.address).not.toBe(NEW_BTC);
  });

  it("changes the address and turns it straight on, audited under the owner, and emails every owner", async () => {
    setCrypto(true);
    signInAs("staff", owner.token);
    await markReauthenticated(db, owner.sessionId);
    const r = await post("btc", { address: NEW_BTC, repeat: ` ${NEW_BTC} `, controlsWallet: true, turnOn: true });
    expect(r.status).toBe(200);
    const view = (await r.json()) as { options: { id: string; live: boolean; address: string }[] };
    expect(view.options.find((o) => o.id === "btc")).toMatchObject({ live: true, address: NEW_BTC });
    const [btc] = await db.select().from(cryptoPaymentOptions).where(eq(cryptoPaymentOptions.id, "btc"));
    expect(btc).toMatchObject({ address: NEW_BTC, enabled: true, addressSetBy: owner.user.id, addressConfirmedBy: owner.user.id, ownershipVerifiedBy: owner.user.id });
    const audits = await db.select({ a: auditLog.action, after: auditLog.after }).from(auditLog).where(and(eq(auditLog.targetType, "crypto_payment_option"), eq(auditLog.targetId, "btc"), eq(auditLog.actorUserId, owner.user.id)));
    const via = audits.filter((x) => (x.after as { via?: string } | null)?.via === "owner_change").map((x) => x.a);
    expect(via).toEqual(expect.arrayContaining(["crypto.address_changed", "crypto.address_confirmed", "crypto.ownership_verified", "crypto.option_updated"]));
    const mail = lastEmailTo(owner.user.email)!;
    expect(mail.kind).toBe("wallet_address_changed");
    expect(mail.text).toContain(NEW_BTC);
    expect((await cryptoAvailability(db)).options.map((o) => o.id)).toContain("btc");
    // Same address again: refused.
    expect(await codeOf(ownerChangeAddress(db, staffOf(owner), "btc", { address: NEW_BTC, repeat: NEW_BTC, controlsWallet: true, turnOn: true }))).toBe("CONFLICT");
  });

  it("can leave the new address OFF, ready to switch on with one click", async () => {
    await ownerChangeAddress(db, staffOf(owner), "btc", { address: SEED_RECEIVING_ADDRESSES.btc, repeat: SEED_RECEIVING_ADDRESSES.btc, controlsWallet: true, turnOn: false });
    const [btc] = await db.select().from(cryptoPaymentOptions).where(eq(cryptoPaymentOptions.id, "btc"));
    expect(btc).toMatchObject({ address: SEED_RECEIVING_ADDRESSES.btc, enabled: false, addressConfirmedBy: owner.user.id });
    expect((await cryptoAvailability(db)).options.map((o) => o.id)).not.toContain("btc");
    await updateOptionSettings(db, staffOf(owner), "btc", { enabled: true });
    await updateOptionSettings(db, staffOf(owner), "btc", { enabled: false });
    expect((await cryptoAvailability(db)).options.map((o) => o.id)).toEqual(["usdt_trc20"]);
  });
});

describe("payments workspace list (counts and network filter)", () => {
  it("counts every stage for the same search, and filters by network", async () => {
    const all = await listCryptoForStaff(db, { stage: "all", pageSize: 1 });
    const c = all.counts;
    expect(c.all).toBe(all.total);
    expect(c.review + c.awaiting_payment + c.approved + c.rejected + c.closed).toBe(c.all);
    for (const stage of ["review", "awaiting_payment", "approved", "rejected", "closed"] as const) expect((await listCryptoForStaff(db, { stage, pageSize: 1 })).total, stage).toBe(c[stage]);
    expect(all.approvedCents).toBeGreaterThan(0);
    // Every payment in this file used USDT TRC20, so another network is empty and TRC20 is everything.
    expect((await listCryptoForStaff(db, { stage: "all", option: "btc" })).total).toBe(0);
    expect((await listCryptoForStaff(db, { stage: "all", option: "usdt_trc20" })).total).toBe(c.all);
    expect(await codeOf(listCryptoForStaff(db, { stage: "all", option: "doge" as never }))).toBe("ZOD");
  });
});
