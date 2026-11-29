import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Client } from "pg";
import { CRYPTO_OPTION_IDS, CRYPTO_OPTIONS, type CryptoOptionId } from "@/lib/crypto-payments";
import { encrypt } from "@/server/auth/crypto";
import { hashPassword } from "@/server/auth/password";
import { roleByKey } from "@/server/auth/roles";
import { createSession, markReauthenticated } from "@/server/auth/sessions";
import { newTotpSecret } from "@/server/auth/totp";
import { createDb, type Db } from "@/server/db/client";
import { customerPreferences, customers, digitalProducts, mfaFactors, platformSettings, serviceEligibility, servicePriceVersions, staffMembers, users } from "@/server/db/schema";
import { resetEnvCache } from "@/server/env";
import { confirmOptionAddress, SEED_RECEIVING_ADDRESSES, updateOptionSettings, verifyOptionOwnership } from "@/server/payments/crypto/options";
import { approveCryptoPayment, createCryptoPayment, recordCryptoPayment, rejectCryptoPayment, submitCryptoProof } from "@/server/payments/crypto/payments";
import { PREVIEW_CHAIN_FILE } from "@/server/payments/crypto/preview";
import { runMigrations } from "../db/migrate";
import { seedReferenceData } from "../db/seed";
import { fail, loadEnvFiles, requireSafeTarget } from "../db/shared";

/**
 * PAY-CRYPTO-01 local QA preview. Never touches your normal local database or any real environment.
 *
 *   npm run dev:crypto-preview            rebuild the preview database and fixtures
 *   npm run dev:crypto-preview -- --serve then run a second dev server for it on http://localhost:3002
 *
 *  - Uses its own database (`socivanta_crypto_preview`) on the local PostgreSQL from DATABASE_URL (localhost only,
 *    APP_ENV development), dropped and rebuilt each run.
 *  - Crypto is switched on ONLY for the preview process, with fixed rates and fixture blockchain lookups
 *    (PAYMENTS_CRYPTO_PREVIEW_FIXTURES, which the configuration refuses outside development).
 *  - Creates an owner, two finance reviewers and a customer, confirms and enables the five wallets, opens checkout
 *    for one service, and leaves payments in every state: awaiting payment, pending verification, review 2 of 2,
 *    approved (with an overpayment held), and rejected (underpaid, held).
 *  - Session tokens for those accounts go to .local/crypto-preview/sessions.json (git-ignored) for screenshots.
 */

const PREVIEW_DB = "socivanta_crypto_preview";
const PORT = 3002;
const OUT = dirname(PREVIEW_CHAIN_FILE);

function previewUrl() {
  loadEnvFiles();
  const u = new URL(requireSafeTarget("dev:crypto-preview"));
  u.pathname = `/${PREVIEW_DB}`;
  return u;
}

const previewEnv = (url: URL) => ({
  ...process.env,
  DATABASE_URL: url.toString(),
  APP_ENV: "development",
  DEMO_MODE: "false",
  PAYMENTS_CRYPTO_ENABLED: "true",
  // The preview database plays the launched state (commerce lock lifted); it never touches a real environment.
  COMMERCE_LOCK: "false",
  PAYMENTS_CRYPTO_PREVIEW_FIXTURES: "true",
  SOCIOTIX_DIST_DIR: ".next-crypto-preview",
});

async function staff(db: Db, role: string, name: string) {
  const [u] = await db.insert(users).values({ email: `${role}-${randomUUID().slice(0, 6)}@preview.local`, name, passwordHash: await hashPassword(randomUUID()), emailVerifiedAt: new Date(), mfaEnabled: true }).returning();
  const r = (await roleByKey(db, role))!;
  await db.insert(staffMembers).values({ userId: u!.id, roleId: r.id, status: "active" });
  await db.insert(mfaFactors).values({ userId: u!.id, type: "totp", secretCiphertext: encrypt(newTotpSecret()), confirmedAt: new Date() });
  const s = await createSession(db, { userId: u!.id, kind: "staff", mfaVerified: true });
  await markReauthenticated(db, s.id);
  return { userId: u!.id, token: s.token };
}

async function customer(db: Db, first: string, last: string) {
  const [u] = await db.insert(users).values({ email: `customer-${randomUUID().slice(0, 6)}@preview.local`, name: `${first} ${last}`, passwordHash: await hashPassword(randomUUID()), emailVerifiedAt: new Date() }).returning();
  const ref = randomUUID().replace(/-/g, "").slice(0, 8).toUpperCase();
  const [c] = await db.insert(customers).values({ userId: u!.id, publicRef: `CUS-${ref}`, accountRef: `ACC-${ref}`, firstName: first, lastName: last }).returning();
  // Skip the welcome flow so the preview opens straight on the payment screens.
  await db.insert(customerPreferences).values({ customerId: c!.id, onboarding: "existing" });
  const s = await createSession(db, { userId: u!.id, kind: "customer" });
  return { userId: u!.id, customerId: c!.id, token: s.token };
}

const hash = () => randomUUID().replace(/-/g, "").repeat(2);
const evmHash = () => `0x${hash()}`;

async function build() {
  const url = previewUrl();
  Object.assign(process.env, previewEnv(url));
  resetEnvCache();
  const admin = new Client({ connectionString: Object.assign(new URL(url), { pathname: "/postgres" }).toString() });
  await admin.connect();
  await admin.query(`drop database if exists ${PREVIEW_DB} with (force)`);
  await admin.query(`create database ${PREVIEW_DB}`);
  await admin.end();
  await runMigrations(url.toString());
  const db = createDb(url.toString(), { max: 4 });
  try {
    await seedReferenceData(db);
    const owner = await staff(db, "owner", "Preview Owner");
    const a = await staff(db, "finance", "Amira Patel");
    const b = await staff(db, "finance", "Ben Ortiz");
    const cust = await customer(db, "Sara", "Khan");
    const act = { userId: cust.userId, customerId: cust.customerId };

    for (const id of CRYPTO_OPTION_IDS) {
      await confirmOptionAddress(db, { userId: a.userId }, id, { address: SEED_RECEIVING_ADDRESSES[id] });
      await verifyOptionOwnership(db, { userId: owner.userId }, id, { method: "signed_message", evidence: "Preview only: signed message checked in the wallet app.", attest: true });
      await updateOptionSettings(db, { userId: a.userId }, id, { enabled: true });
    }
    // Checkout and one purchasable service — in this preview database only.
    await db.insert(platformSettings).values({ key: "commerce.checkout_enabled", value: true }).onConflictDoUpdate({ target: platformSettings.key, set: { value: true } });
    const now = new Date(Date.now() - 60_000);
    await db.insert(servicePriceVersions).values({ serviceId: "instagram-followers", pricingModel: "per1000", costMicros: 1, priceMicros: 2_500_000, minQty: 100, maxQty: 100_000, effectiveFrom: now });
    await db.insert(serviceEligibility).values({ serviceId: "instagram-followers", policyReviewedAt: now, supplierVerifiedAt: now, fulfillmentVerifiedAt: now, paymentAcceptedAt: now, legalReviewedAt: now, technicalReadyAt: now, activatedAt: now, activatedBy: owner.userId }).onConflictDoUpdate({
      target: serviceEligibility.serviceId,
      set: { policyReviewedAt: now, supplierVerifiedAt: now, fulfillmentVerifiedAt: now, paymentAcceptedAt: now, legalReviewedAt: now, technicalReadyAt: now, activatedAt: now, activatedBy: owner.userId },
    });

    const chain: Record<string, { chain: string; to: string; receivedBase: string; confirmations: number; blockTime: string; otherAsset?: boolean }> = {};
    const png = Buffer.alloc(64);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(png, 0);
    png.writeUInt32BE(13, 8);
    png.write("IHDR", 12, "latin1");
    png.writeUInt32BE(1, 16);
    png.writeUInt32BE(1, 20);
    const shot = (i: number) => Buffer.concat([png, Buffer.from(String(i))]);
    const writeChain = () => (mkdirSync(OUT, { recursive: true }), writeFileSync(PREVIEW_CHAIN_FILE, JSON.stringify(chain, null, 2)));
    const order = (quantity: number) => ({ serviceId: "instagram-followers", quantity, link: "https://instagram.com/sara.preview", details: {} });

    // DIGITAL-PURCHASE-01: two paid, released products (one bought with crypto below), in this preview database only.
    for (const [slug, title, priceCents] of [["creator-caption-pack", "Creator Caption Pack", 1_200], ["brand-kit-starter", "Brand Kit Starter", 2_900]] as const)
      await db
        .insert(digitalProducts)
        .values({ slug, title, shortDescription: "Preview product for checking the purchase flow.", category: "social-templates", productType: "Template", pricing: "paid", priceCents, availability: "available", status: "published", publishedAt: new Date() })
        .onConflictDoNothing();

    const pay = async (optionId: CryptoOptionId, body: { amountCents?: number; order?: ReturnType<typeof order>; product?: { slug: string } }, onChain?: { factor?: number; otherAsset?: boolean }, i = 0) => {
      const { payment } = await createCryptoPayment(db, act, { optionId, ...body }, `preview_${randomUUID().replace(/-/g, "")}`);
      if (!onChain) return payment;
      const meta = CRYPTO_OPTIONS[optionId];
      const txid = meta.chain === "bsc" || meta.chain === "ethereum" ? evmHash() : hash();
      const [int, frac = ""] = payment.cryptoAmount.split(".");
      const expected = BigInt(int! + frac.padEnd(meta.decimals, "0"));
      const received = (expected * BigInt(Math.round((onChain.factor ?? 1) * 10_000))) / BigInt(10_000);
      chain[txid] = { chain: meta.chain, to: SEED_RECEIVING_ADDRESSES[optionId], receivedBase: received.toString(), confirmations: meta.confirmations.default + 5, blockTime: new Date().toISOString(), otherAsset: onChain.otherAsset };
      writeChain();
      await submitCryptoProof(db, act, payment.reference, { txid }, shot(i));
      return payment;
    };
    writeChain();

    await pay("usdt_trc20", { order: order(4_000) }); // awaiting payment, for an order: $10.00
    await pay("btc", { amountCents: 15_000 }); // awaiting payment, wallet top-up
    await pay("usdt_bep20", { amountCents: 5_000 }, { factor: 1 }, 1); // pending verification (review 1)
    const second = await pay("eth", { amountCents: 25_000 }, { factor: 1 }, 2);
    await recordCryptoPayment(db, { userId: a.userId }, second.reference, { screenshotReviewed: true }); // review 2 of 2
    const over = await pay("usdt_trc20", { order: order(8_000) }, { factor: 1.2 }, 3); // approved; 20% overpaid → held
    await recordCryptoPayment(db, { userId: a.userId }, over.reference, { screenshotReviewed: true, acknowledge: ["overpaid"] });
    await approveCryptoPayment(db, { userId: b.userId }, over.reference, { screenshotReviewed: true, acknowledge: ["overpaid"] });
    const under = await pay("bnb_bep20", { amountCents: 6_000 }, { factor: 0.9 }, 4); // underpaid → rejected, held
    await rejectCryptoPayment(db, { userId: a.userId }, under.reference, { reason: "Underpaid by 10%. We're holding what you sent and will return or credit it." });
    await pay("usdt_trc20", { product: { slug: "brand-kit-starter" } }, { factor: 1 }, 5); // pending verification, for a digital product

    writeFileSync(join(OUT, "sessions.json"), JSON.stringify({ port: PORT, customer: cust.token, owner: owner.token, financeA: a.token, financeB: b.token }, null, 2));
    console.log(`✔ Crypto preview ready in ${PREVIEW_DB}: 5 wallets live (preview only), checkout open for instagram-followers, 6 payments in every state.`);
    console.log(`  Sessions for screenshots: ${join(".local", "crypto-preview", "sessions.json")} (git-ignored). Run with --serve to start http://localhost:${PORT}.`);
  } finally {
    await db.$client.end();
  }
}

function serve() {
  const url = previewUrl();
  // Next.js adds the preview's build folder to tsconfig.json when it starts; put the file back when the preview stops.
  const tsconfig = readFileSync("tsconfig.json", "utf8");
  const restore = () => writeFileSync("tsconfig.json", tsconfig);
  const child = spawn(process.platform === "win32" ? "npx.cmd" : "npx", ["next", "dev", "-p", String(PORT)], { env: previewEnv(url), stdio: "inherit", shell: process.platform === "win32" });
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => (restore(), child.kill(sig)));
  child.on("exit", (code) => (restore(), process.exit(code ?? 0)));
}

if (process.argv.includes("--serve")) serve();
else build().catch(fail);
