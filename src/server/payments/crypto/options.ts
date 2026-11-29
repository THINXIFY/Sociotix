import "server-only";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { CRYPTO_OPTION_IDS, CRYPTO_OPTIONS, type CryptoOptionId, type CryptoOptionPublic, explorerAddressUrl, isCryptoOptionId } from "@/lib/crypto-payments";
import { audit } from "../../audit";
import type { Db, Executor } from "../../db/client";
import { cryptoPaymentOptions, platformSettings, users } from "../../db/schema";
import { type Env, getEnv } from "../../env";
import { AppError, errors } from "../../errors";
import { checkAddress } from "./addresses";
import type { ChainEndpoints } from "./chain";

/*
 * The five receiving wallets (PAY-CRYPTO-01).
 *
 * Safety rules, enforced here and again in the database:
 *  - only the five fixed options exist; no other coin or network can be added;
 *  - an address must pass its checksum to be stored;
 *  - a changed address is switched off automatically and must be confirmed by a DIFFERENT staff member, and the
 *    wallet's ownership verified again, before it can be enabled;
 *  - customers see an option only when it's enabled AND crypto payments are switched on for the deployment.
 */

type Client = { ip?: string | null; userAgent?: string | null };
type Staff = { userId: string };
export type OptionRow = typeof cryptoPaymentOptions.$inferSelect;

/** The receiving wallets from the owner's PAY-CRYPTO-01 brief. Seeded switched off, unconfirmed and unverified. */
export const SEED_RECEIVING_ADDRESSES: Record<CryptoOptionId, string> = {
  usdt_bep20: "0x2f94b75535eff533378c90f8dda29cf10208b174",
  usdt_trc20: "TGrtArvSNS6SP3ZRyAERJ4FbXR8QqQGXiJ",
  btc: "1AKBC7Puuqpp5Voqqbe6kiMETma9aYLQpF",
  eth: "0x2f94b75535eff533378c90f8dda29cf10208b174",
  bnb_bep20: "0x2f94b75535eff533378c90f8dda29cf10208b174",
};

/** Idempotent: inserts any missing option (never changes an existing one, so staff edits survive every deploy). */
export async function seedCryptoOptions(db: Executor) {
  await db
    .insert(cryptoPaymentOptions)
    .values(
      CRYPTO_OPTION_IDS.map((id, i) => {
        const meta = CRYPTO_OPTIONS[id];
        const check = checkAddress(meta, SEED_RECEIVING_ADDRESSES[id]);
        if (!check.ok) throw new Error(`Seed address for ${id} is invalid: ${check.reason}`);
        return { id, address: check.normalized, enabled: false, minCents: meta.defaultLimitsCents.min, maxCents: meta.defaultLimitsCents.max, confirmations: meta.confirmations.default, sortOrder: i };
      }),
    )
    .onConflictDoNothing({ target: cryptoPaymentOptions.id });
}

export function chainEndpoints(env: Env = getEnv()): ChainEndpoints {
  return { ethereum: env.PAYMENTS_CRYPTO_ETH_RPC_URLS, bsc: env.PAYMENTS_CRYPTO_BSC_RPC_URLS, tron: env.PAYMENTS_CRYPTO_TRON_API_URLS, bitcoin: env.PAYMENTS_CRYPTO_BTC_API_URLS };
}

/** Crypto payments are switched on in this deployment's env file. Invalid configuration means off (fail closed). */
export function cryptoEnvOn(): boolean {
  try {
    return getEnv().PAYMENTS_CRYPTO_ENABLED;
  } catch {
    return false;
  }
}

/** LAUNCH-01 emergency suspension (Launch controls): stops crypto payments at once, without a redeploy. */
export const CRYPTO_SUSPENDED_KEY = "payments.crypto_suspended";

export async function cryptoSuspended(db: Executor): Promise<boolean> {
  const [row] = await db.select({ value: platformSettings.value }).from(platformSettings).where(eq(platformSettings.key, CRYPTO_SUSPENDED_KEY)).limit(1);
  return row?.value === true;
}

/**
 * Crypto payments are live: switched on for the deployment AND not suspended in Launch controls. Anything unreadable
 * means off (fail closed). Payments already in progress can still be reviewed, rejected or held while it's off.
 */
export async function cryptoSwitchedOn(db: Executor): Promise<boolean> {
  if (!cryptoEnvOn()) return false;
  return !(await cryptoSuspended(db).catch(() => true));
}

export function displayAddress(id: CryptoOptionId, address: string) {
  const c = checkAddress(CRYPTO_OPTIONS[id], address);
  return c.ok ? c.display : address;
}

export function toPublic(row: OptionRow): CryptoOptionPublic {
  const meta = CRYPTO_OPTIONS[row.id as CryptoOptionId];
  return { id: meta.id, chain: meta.chain, asset: meta.asset, assetName: meta.assetName, networkLabel: meta.networkLabel, badge: meta.badge, color: meta.color, warning: meta.warning, minCents: row.minCents, maxCents: row.maxCents, confirmations: row.confirmations };
}

export async function listOptions(db: Executor) {
  return db.select().from(cryptoPaymentOptions).orderBy(asc(cryptoPaymentOptions.sortOrder));
}

/** Options customers can pay with right now (empty when crypto payments are switched off). */
export async function availableOptions(db: Executor) {
  if (!(await cryptoSwitchedOn(db))) return [];
  return (await listOptions(db)).filter((o) => o.enabled && isCryptoOptionId(o.id) && checkAddress(CRYPTO_OPTIONS[o.id], o.address).ok);
}

/* Staff -------------------------------------------------------------------- */

async function names(db: Executor, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((v): v is string => Boolean(v)))];
  const out = new Map<string, string>();
  for (const id of wanted) {
    const [u] = await db.select({ name: users.name, email: users.email }).from(users).where(eq(users.id, id)).limit(1);
    if (u) out.set(id, u.name || u.email);
  }
  return out;
}

/** Everything the Receiving wallets screen shows, including why an option can't be enabled yet. */
export async function optionsForStaff(db: Executor, viewerUserId?: string) {
  const rows = await listOptions(db);
  const who = await names(db, rows.flatMap((r) => [r.addressSetBy, r.addressConfirmedBy, r.ownershipVerifiedBy, r.updatedBy]));
  const on = await cryptoSwitchedOn(db);
  return {
    switchedOn: on,
    envOn: cryptoEnvOn(),
    suspended: await cryptoSuspended(db).catch(() => true),
    options: rows.map((r) => {
      const id = r.id as CryptoOptionId;
      const meta = CRYPTO_OPTIONS[id];
      const check = checkAddress(meta, r.address);
      const blockers: string[] = [];
      if (!check.ok) blockers.push(`The stored address is invalid: ${check.reason}`);
      if (!r.addressConfirmedAt) blockers.push(r.addressSetBy && r.addressSetBy === viewerUserId ? "You entered this address, so a different staff member must confirm it." : "A second staff member must confirm this address against the wallet.");
      if (!r.ownershipVerifiedAt) blockers.push("Wallet ownership hasn't been verified yet.");
      if (!on) blockers.push("Crypto payments are switched off for this deployment (PAYMENTS_CRYPTO_ENABLED=false).");
      return {
        id,
        asset: meta.asset,
        assetName: meta.assetName,
        networkLabel: meta.networkLabel,
        badge: meta.badge,
        color: meta.color,
        address: check.ok ? check.display : r.address,
        addressValid: check.ok,
        explorerUrl: explorerAddressUrl(meta.chain, r.address),
        tokenContract: meta.token?.contract ?? null,
        enabled: r.enabled,
        live: r.enabled && on && check.ok,
        minCents: r.minCents,
        maxCents: r.maxCents,
        confirmations: r.confirmations,
        confirmationBounds: meta.confirmations,
        addressSetAt: r.addressSetAt.toISOString(),
        addressSetBy: r.addressSetBy ? (who.get(r.addressSetBy) ?? "Staff") : "Launch brief (seeded)",
        addressSetByMe: Boolean(viewerUserId && r.addressSetBy === viewerUserId),
        confirmed: r.addressConfirmedAt ? { at: r.addressConfirmedAt.toISOString(), by: who.get(r.addressConfirmedBy!) ?? "Staff" } : null,
        ownership: r.ownershipVerifiedAt ? { at: r.ownershipVerifiedAt.toISOString(), by: who.get(r.ownershipVerifiedBy!) ?? "Staff", evidence: r.ownershipEvidence } : null,
        canEnable: blockers.length === 0 || (blockers.length === 1 && !on),
        blockers,
        updatedAt: r.updatedAt.toISOString(),
      };
    }),
  };
}

async function lockOption(tx: Executor, id: string) {
  if (!isCryptoOptionId(id)) throw errors.notFound("That payment option");
  const [row] = await tx.select().from(cryptoPaymentOptions).where(eq(cryptoPaymentOptions.id, id)).for("update").limit(1);
  if (!row) throw errors.notFound("That payment option");
  return row;
}

export const addressSchema = z.object({ address: z.string().trim().min(10).max(120) }).strict();

/** Replace a receiving address (Security settings + re-auth). The option switches off until re-confirmed and re-verified. */
export async function setOptionAddress(db: Db, staff: Staff, id: string, raw: unknown, client: Client = {}) {
  const { address } = addressSchema.parse(raw);
  return db.transaction(async (tx) => {
    const row = await lockOption(tx, id);
    const check = checkAddress(CRYPTO_OPTIONS[row.id as CryptoOptionId], address);
    if (!check.ok) throw new AppError("VALIDATION_FAILED", check.reason, { details: { field: "address" } });
    if (check.normalized === row.address) throw errors.conflict("That's already the receiving address.");
    await tx.update(cryptoPaymentOptions).set({ address: check.normalized, addressSetBy: staff.userId, updatedBy: staff.userId, updatedAt: new Date() }).where(eq(cryptoPaymentOptions.id, row.id));
    await audit(tx, { actorUserId: staff.userId, actorType: "staff", action: "crypto.address_changed", targetType: "crypto_payment_option", targetId: row.id, before: { address: row.address, enabled: row.enabled }, after: { address: check.normalized, enabled: false }, ip: client.ip, userAgent: client.userAgent });
  });
}

/** A different staff member confirms the address against the wallet itself (Approve deposits, MFA-verified session). */
export async function confirmOptionAddress(db: Db, staff: Staff, id: string, raw: unknown, client: Client = {}) {
  const { address } = addressSchema.parse(raw);
  return db.transaction(async (tx) => {
    const row = await lockOption(tx, id);
    const check = checkAddress(CRYPTO_OPTIONS[row.id as CryptoOptionId], address);
    // The confirmer types or pastes the address from the wallet; it must match what's stored, character for character.
    if (!check.ok || check.normalized !== row.address) throw new AppError("VALIDATION_FAILED", "That doesn't match the stored address. Copy it from the wallet itself, not from this page.", { details: { field: "address" } });
    if (row.addressConfirmedAt) throw errors.conflict("This address is already confirmed.");
    if (row.addressSetBy === staff.userId) throw errors.conflict("You entered this address, so a different staff member must confirm it.");
    await tx.update(cryptoPaymentOptions).set({ addressConfirmedBy: staff.userId, addressConfirmedAt: new Date(), updatedBy: staff.userId, updatedAt: new Date() }).where(eq(cryptoPaymentOptions.id, row.id));
    await audit(tx, { actorUserId: staff.userId, actorType: "staff", action: "crypto.address_confirmed", targetType: "crypto_payment_option", targetId: row.id, after: { address: row.address }, ip: client.ip, userAgent: client.userAgent });
  });
}

export const ownershipSchema = z
  .object({
    method: z.enum(["signed_message", "outgoing_test_transfer", "custody_statement"]),
    evidence: z.string().trim().min(10, "Describe the evidence in at least 10 characters.").max(400),
    attest: z.literal(true, { message: "Confirm that you checked this yourself." }),
  })
  .strict();

/** Words that only appear when someone is about to paste wallet secrets. (A 64-hex string is allowed: it's how transaction hashes look.) */
const SECRET_LIKE = /(private[_ -]?key|seed[_ -]?(phrase|words)|mnemonic|recovery[_ -]?(phrase|words)|secret[_ -]?(phrase|key)|xprv|wif[_ -]?key)/i;

/**
 * Records that Sociotix controls the wallet (Security settings + re-auth). Evidence is a description — e.g. a
 * signed message's text and where it was verified, or the hash of an outgoing test transfer. Private keys and seed
 * phrases are never collected: text that looks like one is refused.
 */
export async function verifyOptionOwnership(db: Db, staff: Staff, id: string, raw: unknown, client: Client = {}) {
  const input = ownershipSchema.parse(raw);
  if (SECRET_LIKE.test(input.evidence)) throw new AppError("VALIDATION_FAILED", "Never enter a private key, seed phrase or recovery phrase. Describe the evidence instead (for example, the hash of an outgoing test transfer).", { details: { field: "evidence" } });
  const evidence = `${input.method.replace(/_/g, " ")}: ${input.evidence}`.slice(0, 500);
  return db.transaction(async (tx) => {
    const row = await lockOption(tx, id);
    await tx.update(cryptoPaymentOptions).set({ ownershipVerifiedBy: staff.userId, ownershipVerifiedAt: new Date(), ownershipEvidence: evidence, updatedBy: staff.userId, updatedAt: new Date() }).where(eq(cryptoPaymentOptions.id, row.id));
    await audit(tx, { actorUserId: staff.userId, actorType: "staff", action: "crypto.ownership_verified", targetType: "crypto_payment_option", targetId: row.id, after: { address: row.address, method: input.method }, ip: client.ip, userAgent: client.userAgent });
  });
}

export const settingsSchema = z
  .object({
    minCents: z.number().int().min(100).max(1_000_000).optional(),
    maxCents: z.number().int().min(100).max(1_000_000).optional(),
    confirmations: z.number().int().min(1).max(500).optional(),
    enabled: z.boolean().optional(),
  })
  .strict();

/** Limits, confirmations and availability (Payments: Manage + re-auth). Enabling needs a confirmed, verified wallet. */
export async function updateOptionSettings(db: Db, staff: Staff, id: string, raw: unknown, client: Client = {}) {
  const input = settingsSchema.parse(raw);
  return db.transaction(async (tx) => {
    const row = await lockOption(tx, id);
    const meta = CRYPTO_OPTIONS[row.id as CryptoOptionId];
    const next = { minCents: input.minCents ?? row.minCents, maxCents: input.maxCents ?? row.maxCents, confirmations: input.confirmations ?? row.confirmations, enabled: input.enabled ?? row.enabled };
    if (next.maxCents < next.minCents) throw new AppError("VALIDATION_FAILED", "The maximum must be at least the minimum.", { details: { field: "maxCents" } });
    if (next.confirmations < meta.confirmations.min || next.confirmations > meta.confirmations.max)
      throw new AppError("VALIDATION_FAILED", `${meta.networkLabel} needs between ${meta.confirmations.min} and ${meta.confirmations.max} confirmations.`, { details: { field: "confirmations" } });
    if (next.enabled && !row.enabled) {
      if (!checkAddress(meta, row.address).ok) throw errors.conflict("The stored address is invalid; replace it first.");
      if (!row.addressConfirmedAt) throw errors.conflict("A second staff member must confirm this address before it can be enabled.");
      if (!row.ownershipVerifiedAt) throw errors.conflict("Verify that Sociotix controls this wallet before enabling it.");
    }
    await tx.update(cryptoPaymentOptions).set({ ...next, updatedBy: staff.userId, updatedAt: new Date() }).where(eq(cryptoPaymentOptions.id, row.id));
    await audit(tx, { actorUserId: staff.userId, actorType: "staff", action: "crypto.option_updated", targetType: "crypto_payment_option", targetId: row.id, before: { minCents: row.minCents, maxCents: row.maxCents, confirmations: row.confirmations, enabled: row.enabled }, after: next, ip: client.ip, userAgent: client.userAgent });
  });
}

/* One-step setup -------------------------------------------------------------- */

export const quickSetupSchema = z
  .object({
    ids: z.array(z.enum(CRYPTO_OPTION_IDS)).min(1, "Choose at least one wallet.").max(CRYPTO_OPTION_IDS.length),
    /** "I compared each address with the Receive screen of my own wallet app, and they match." */
    addressesMatch: z.literal(true, { message: "Confirm that each address matches your wallet app." }),
    /** "Sociotix controls these wallets." */
    controlsWallets: z.literal(true, { message: "Confirm that Sociotix controls these wallets." }),
    note: z.string().trim().max(300).optional().default(""),
  })
  .strict();

/**
 * Turns on one or more wallets in a single step, for a staff member who holds all three permissions (Approve
 * deposits, Security settings, Payments: Manage — the owner by default) in a re-authenticated session. For each
 * wallet it records, under that person's name and in the audit log, the same three things as the separate steps:
 * the address was checked against the wallet app, Sociotix controls the wallet (their attestation), and it's enabled.
 * The two-person rule for a CHANGED address still applies: whoever entered an address can't confirm it.
 */
export async function quickSetupOptions(db: Db, staff: Staff, raw: unknown, client: Client = {}) {
  const input = quickSetupSchema.parse(raw);
  if (SECRET_LIKE.test(input.note)) throw new AppError("VALIDATION_FAILED", "Never enter a private key, seed phrase or recovery phrase.", { details: { field: "note" } });
  const ids = [...new Set(input.ids)];
  return db.transaction(async (tx) => {
    const done: string[] = [];
    for (const id of ids) {
      const row = await lockOption(tx, id);
      const meta = CRYPTO_OPTIONS[row.id as CryptoOptionId];
      if (!checkAddress(meta, row.address).ok) throw errors.conflict(`${meta.asset} (${meta.networkLabel}): the stored address is invalid. Replace it first.`);
      if (!row.addressConfirmedAt && row.addressSetBy === staff.userId)
        throw errors.conflict(`${meta.asset} (${meta.networkLabel}): you entered this address, so a different staff member must confirm it.`);
      const now = new Date();
      const set: Partial<typeof cryptoPaymentOptions.$inferInsert> = { enabled: true, updatedBy: staff.userId, updatedAt: now };
      if (!row.addressConfirmedAt) Object.assign(set, { addressConfirmedBy: staff.userId, addressConfirmedAt: now });
      if (!row.ownershipVerifiedAt)
        Object.assign(set, { ownershipVerifiedBy: staff.userId, ownershipVerifiedAt: now, ownershipEvidence: `owner attestation: confirmed in the admin panel that Sociotix controls this wallet.${input.note ? ` Note: ${input.note}` : ""}`.slice(0, 500) });
      await tx.update(cryptoPaymentOptions).set(set).where(eq(cryptoPaymentOptions.id, row.id));
      if (!row.addressConfirmedAt) await audit(tx, { actorUserId: staff.userId, actorType: "staff", action: "crypto.address_confirmed", targetType: "crypto_payment_option", targetId: row.id, after: { address: row.address, via: "quick_setup" }, ip: client.ip, userAgent: client.userAgent });
      if (!row.ownershipVerifiedAt) await audit(tx, { actorUserId: staff.userId, actorType: "staff", action: "crypto.ownership_verified", targetType: "crypto_payment_option", targetId: row.id, after: { address: row.address, method: "owner_attestation", via: "quick_setup" }, ip: client.ip, userAgent: client.userAgent });
      if (!row.enabled) await audit(tx, { actorUserId: staff.userId, actorType: "staff", action: "crypto.option_updated", targetType: "crypto_payment_option", targetId: row.id, before: { enabled: false }, after: { enabled: true, via: "quick_setup" }, ip: client.ip, userAgent: client.userAgent });
      done.push(row.id);
    }
    return done;
  });
}
