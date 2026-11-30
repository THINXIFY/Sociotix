import "server-only";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { CRYPTO_OPTIONS, type CryptoOptionId } from "@/lib/crypto-payments";
import {
  GATE_IDS,
  GATES,
  type GateId,
  type LaunchEventView,
  type LaunchOverview,
  type LaunchRequestAction,
  type LaunchRequestView,
  type LaunchServiceDetail,
  type LaunchServiceRow,
  type LaunchServiceStatus,
  REQUEST_META,
  SIGNOFF_IDS,
  SIGNOFFS,
  type SignoffId,
} from "@/lib/launch";
import { audit } from "../audit";
import { allows, type Permission, type RoleAccess } from "../auth/permissions";
import type { Db, Executor } from "../db/client";
import { launchEvents, launchRequests, platforms, platformSettings, serviceEligibility, services, users } from "../db/schema";
import { getEnv } from "../env";
import { AppError, errors } from "../errors";
import { checkoutEnabled } from "../orders/orders";
import { CRYPTO_SUSPENDED_KEY, cryptoEnvOn, cryptoSuspended, optionsForStaff } from "../payments/crypto/options";
import { nowpaymentsAvailable } from "../payments/nowpayments";
import { reconcile } from "../payments/reconcile";

/*
 * LAUNCH-01: Launch controls. The one place where services are approved and activated and where ordering and
 * crypto payments are opened, suspended or closed. Every rule is enforced here (and the key ones again in the
 * database), whatever the page shows:
 *
 *  - The commerce lock (COMMERCE_LOCK, default on) refuses activating a service, opening checkout and resuming
 *    crypto. It is lifted only at the signed-off launch, together with deploy.conf (the preflight checks both).
 *  - Each of the six service approvals needs written evidence and the right permission (Legal: owner only). The
 *    reviewer and time are recorded; history is append-only (trigger).
 *  - Activation is a separate, owner-only decision. It needs all six approvals, recorded by at least two different
 *    people, a current price, and a listed service. Revoking any approval ends the activation (trigger).
 *  - Opening checkout and resuming crypto need two people: the owner requests, a different staff member approves,
 *    and every blocker is checked again at that moment.
 *  - Making things safer is always one step: suspending a service, closing checkout, suspending crypto.
 *  - Bank transfers, cards and PayPal are never switched on from here.
 *
 * Re-authentication is required by the routes for every change; MFA is required for every staff request.
 */

export interface LaunchActor {
  userId: string;
  roleKey: string;
  access: RoleAccess;
}
type Client = { ip?: string | null; userAgent?: string | null };

export const CHECKOUT_KEY = "commerce.checkout_enabled";
const REQUEST_HOURS = 24;
const MIN_MFA_STAFF = 2;
const MIN_REVIEWERS = 2;

const isOwner = (a: LaunchActor) => a.roleKey === "owner";
const can = (a: LaunchActor, p: Permission) => allows(a.access, p);

export function commerceLocked(): boolean {
  try {
    return getEnv().COMMERCE_LOCK;
  } catch {
    return true;
  }
}

const LOCK_MESSAGE = "The commerce lock is on. It is lifted only at the signed-off launch (COMMERCE_LOCK in deploy.conf and the env file).";

const GATE_COLUMNS = {
  policy: { at: "policyReviewedAt", by: "policyReviewedBy" },
  supplier: { at: "supplierVerifiedAt", by: "supplierVerifiedBy" },
  fulfillment: { at: "fulfillmentVerifiedAt", by: "fulfillmentVerifiedBy" },
  payment: { at: "paymentAcceptedAt", by: "paymentAcceptedBy" },
  legal: { at: "legalReviewedAt", by: "legalReviewedBy" },
  technical: { at: "technicalReadyAt", by: "technicalReadyBy" },
} as const satisfies Record<GateId, { at: keyof typeof serviceEligibility.$inferSelect; by: keyof typeof serviceEligibility.$inferSelect }>;

export function canRecordGate(a: LaunchActor, gate: GateId) {
  const authority = GATES[gate].authority;
  return authority === "owner" ? isOwner(a) : isOwner(a) || can(a, authority);
}

/* Text ------------------------------------------------------------------------------------------------------------ */

const SECRET_LIKE = /(private[_ -]?key|seed[_ -]?(phrase|words)|mnemonic|recovery[_ -]?(phrase|words)|secret[_ -]?key|api[_ -]?key|xprv|password\s*[:=]|bearer\s+\S{12,})/i;

function text(raw: unknown, field: string, min: number, what: string) {
  const v = typeof raw === "string" ? raw.trim().replace(/\s+\n/g, "\n") : "";
  if (v.length < min) throw new AppError("VALIDATION_FAILED", `${what} needs at least ${min} characters.`, { details: { field } });
  if (v.length > 2000) throw new AppError("VALIDATION_FAILED", `${what} can be at most 2,000 characters.`, { details: { field } });
  if (SECRET_LIKE.test(v)) throw new AppError("VALIDATION_FAILED", "Never enter passwords, keys, seed phrases or recovery phrases. Describe the evidence instead.", { details: { field } });
  return v;
}

/* Names ----------------------------------------------------------------------------------------------------------- */

async function names(db: Executor, ids: (string | null | undefined)[]) {
  const wanted = [...new Set(ids.filter((v): v is string => Boolean(v)))];
  const out = new Map<string, string>();
  if (!wanted.length) return out;
  const rows = await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(inArray(users.id, wanted));
  for (const u of rows) out.set(u.id, u.name || u.email);
  return out;
}

/* Services -------------------------------------------------------------------------------------------------------- */

const UNIT: Record<string, string> = { per1000: "per 1,000", unit: "per unit", fixed: "per order", fee: "% fee" };

type Loaded = {
  s: { id: string; name: string; platformId: string; category: string; visible: boolean; draft: boolean; archivedAt: Date | null };
  platformName: string;
  e: typeof serviceEligibility.$inferSelect | null;
  price: { micros: number; model: string } | null;
};

async function loadServices(db: Executor, ids?: string[]): Promise<Loaded[]> {
  if (ids && !ids.length) return [];
  const rows = await db
    .select({
      s: { id: services.id, name: services.name, platformId: services.platformId, category: services.category, visible: services.visible, draft: services.draft, archivedAt: services.archivedAt },
      platformName: platforms.name,
      e: serviceEligibility,
    })
    .from(services)
    .innerJoin(platforms, eq(platforms.id, services.platformId))
    .leftJoin(serviceEligibility, eq(serviceEligibility.serviceId, services.id))
    .where(ids ? inArray(services.id, ids) : isNull(services.archivedAt))
    .orderBy(platforms.sort, services.name);
  const prices = await db.execute<{ service_id: string; price_micros: string; pricing_model: string }>(sql`
    select distinct on (service_id) service_id, price_micros::text, pricing_model from service_price_versions
     where effective_from <= now() ${ids ? sql`and service_id in (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})` : sql``}
     order by service_id, effective_from desc`);
  const byId = new Map(prices.rows.map((p) => [p.service_id, { micros: Number(p.price_micros), model: p.pricing_model }]));
  return rows.map((r) => ({ ...r, price: byId.get(r.s.id) ?? null }));
}

const gateOn = (e: Loaded["e"], g: GateId) => Boolean(e?.[GATE_COLUMNS[g].at]);

function listable(l: Loaded) {
  return l.s.visible && !l.s.draft && !l.s.archivedAt && Boolean(l.price);
}

function statusOf(l: Loaded): LaunchServiceStatus {
  if (l.e?.activatedAt) return "active";
  if (!listable(l)) return "unavailable";
  const n = GATE_IDS.filter((g) => gateOn(l.e, g)).length;
  return n === GATE_IDS.length ? "ready" : n > 0 ? "in_review" : "not_started";
}

function rowOf(l: Loaded): LaunchServiceRow {
  const gates = Object.fromEntries(GATE_IDS.map((g) => [g, gateOn(l.e, g)])) as Record<GateId, boolean>;
  return {
    id: l.s.id,
    name: l.s.name,
    platformId: l.s.platformId,
    platformName: l.platformName,
    category: l.s.category,
    priceUsd: l.price ? l.price.micros / 1_000_000 : null,
    unit: l.price ? (UNIT[l.price.model] ?? null) : null,
    status: statusOf(l),
    approvals: Object.values(gates).filter(Boolean).length,
    gates,
    activatedAt: l.e?.activatedAt?.toISOString() ?? null,
  };
}

function reviewersOf(e: Loaded["e"]) {
  return new Set(GATE_IDS.map((g) => (e ? (e[GATE_COLUMNS[g].by] as string | null) : null)).filter(Boolean)).size;
}

function activationBlockers(l: Loaded): string[] {
  const out: string[] = [];
  if (commerceLocked()) out.push(LOCK_MESSAGE);
  if (l.s.archivedAt) out.push("The service is archived.");
  else if (l.s.draft) out.push("The service is still a draft. Publish it in Services & Pricing first.");
  else if (!l.s.visible) out.push("The service is hidden. Make it visible in Services & Pricing first.");
  if (!l.price) out.push("The service has no selling price yet.");
  const missing = GATE_IDS.filter((g) => !gateOn(l.e, g));
  if (missing.length) out.push(`Approvals still needed: ${missing.map((g) => GATES[g].short).join(", ")}.`);
  else if (reviewersOf(l.e) < MIN_REVIEWERS) out.push(`The six approvals must be recorded by at least ${MIN_REVIEWERS} different people (independent review).`);
  return out;
}

export const serviceListQuery = z.object({
  q: z.string().trim().max(80).optional().default(""),
  platform: z.string().regex(/^[a-z0-9-]{1,40}$/).optional(),
  status: z.enum(["all", "active", "ready", "in_review", "not_started", "unavailable"]).optional().default("all"),
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  pageSize: z.coerce.number().int().min(5).max(100).optional().default(25),
});

export async function listLaunchServices(db: Executor, raw: z.input<typeof serviceListQuery>) {
  const q = serviceListQuery.parse(raw);
  const all = (await loadServices(db)).map(rowOf);
  const needle = q.q.toLowerCase();
  const filtered = all.filter(
    (r) => (!q.platform || r.platformId === q.platform) && (q.status === "all" || r.status === q.status) && (!needle || r.name.toLowerCase().includes(needle) || r.id.includes(needle) || r.platformName.toLowerCase().includes(needle)),
  );
  const pages = Math.max(1, Math.ceil(filtered.length / q.pageSize));
  const page = Math.min(q.page, pages);
  return { items: filtered.slice((page - 1) * q.pageSize, page * q.pageSize), total: filtered.length, page, pages, pageSize: q.pageSize };
}

function eventView(e: typeof launchEvents.$inferSelect, who: Map<string, string>, serviceName: string | null = null): LaunchEventView {
  return { id: e.id, action: e.action, item: e.item, note: e.note, by: e.actorUserId ? (who.get(e.actorUserId) ?? "Staff") : "System", at: e.createdAt.toISOString(), serviceId: e.serviceId, serviceName };
}

export async function getLaunchService(db: Executor, actor: LaunchActor, id: string): Promise<LaunchServiceDetail> {
  const [l] = await loadServices(db, [id]);
  if (!l) throw errors.notFound("That service");
  const history = await db.select().from(launchEvents).where(eq(launchEvents.serviceId, id)).orderBy(desc(launchEvents.createdAt)).limit(100);
  const e = l.e;
  const who = await names(db, [...GATE_IDS.map((g) => (e ? (e[GATE_COLUMNS[g].by] as string | null) : null)), e?.activatedBy, ...history.map((h) => h.actorUserId)]);
  const latestEvidence = new Map<GateId, string>();
  for (const h of history) if (h.action === "approved" && h.item && !latestEvidence.has(h.item as GateId)) latestEvidence.set(h.item as GateId, h.note);
  const blockers = activationBlockers(l);
  const row = rowOf(l);
  return {
    ...row,
    visible: l.s.visible,
    draft: l.s.draft,
    archived: Boolean(l.s.archivedAt),
    gateViews: GATE_IDS.map((g) => {
      const at = e?.[GATE_COLUMNS[g].at] as Date | null | undefined;
      const by = e?.[GATE_COLUMNS[g].by] as string | null | undefined;
      return {
        id: g,
        approved: Boolean(at),
        at: at?.toISOString() ?? null,
        by: at ? (by ? (who.get(by) ?? "Staff") : "Recorded before Launch controls") : null,
        byMe: Boolean(at && by === actor.userId),
        evidence: at ? (latestEvidence.get(g) ?? null) : null,
        canRecord: canRecordGate(actor, g),
      };
    }),
    activatedBy: e?.activatedAt ? (e.activatedBy ? (who.get(e.activatedBy) ?? "Staff") : "Staff") : null,
    reviewers: reviewersOf(e),
    activationBlockers: row.status === "active" ? [] : blockers,
    canActivate: isOwner(actor) && row.status !== "active" && blockers.length === 0,
    canSuspend: row.status === "active" && (isOwner(actor) || can(actor, "services:manage")),
    history: history.map((h) => eventView(h, who, l.s.name)),
  };
}

async function lockEligibility(tx: Executor, serviceId: string) {
  const [svc] = await tx.select({ id: services.id }).from(services).where(eq(services.id, serviceId)).limit(1);
  if (!svc) throw errors.notFound("That service");
  await tx.insert(serviceEligibility).values({ serviceId }).onConflictDoNothing();
  const [row] = await tx.select().from(serviceEligibility).where(eq(serviceEligibility.serviceId, serviceId)).for("update").limit(1);
  return row!;
}

const gateSchema = z.enum(GATE_IDS);

/** Records one of the six approvals with written evidence. Refused when it's already recorded (revoke first). */
export async function recordApproval(db: Db, actor: LaunchActor, serviceId: string, raw: unknown, client: Client = {}) {
  const input = z.object({ gate: gateSchema, evidence: z.unknown() }).parse(raw);
  const gate = input.gate;
  if (!canRecordGate(actor, gate)) throw errors.forbidden(`record the ${GATES[gate].label.toLowerCase()} (needs ${GATES[gate].authorityLabel})`);
  const evidence = text(input.evidence, "evidence", 20, "Evidence");
  await db.transaction(async (tx) => {
    const row = await lockEligibility(tx, serviceId);
    const cols = GATE_COLUMNS[gate];
    if (row[cols.at]) throw errors.conflict(`The ${GATES[gate].label.toLowerCase()} is already recorded. Revoke it first to record it again.`);
    const now = new Date();
    await tx.update(serviceEligibility).set({ [cols.at]: now, [cols.by]: actor.userId, updatedAt: now }).where(eq(serviceEligibility.serviceId, serviceId));
    await tx.insert(launchEvents).values({ serviceId, action: "approved", item: gate, note: evidence, actorUserId: actor.userId });
    await audit(tx, { actorUserId: actor.userId, actorType: "staff", action: "launch.approval_recorded", targetType: "service", targetId: serviceId, after: { gate }, ip: client.ip, userAgent: client.userAgent });
  });
}

/** Revokes an approval with a reason. If the service was active, it is deactivated in the same step (trigger). */
export async function revokeApproval(db: Db, actor: LaunchActor, serviceId: string, raw: unknown, client: Client = {}) {
  const input = z.object({ gate: gateSchema, reason: z.unknown() }).parse(raw);
  const gate = input.gate;
  if (!canRecordGate(actor, gate)) throw errors.forbidden(`revoke the ${GATES[gate].label.toLowerCase()} (needs ${GATES[gate].authorityLabel})`);
  const reason = text(input.reason, "reason", 10, "The reason");
  await db.transaction(async (tx) => {
    const row = await lockEligibility(tx, serviceId);
    const cols = GATE_COLUMNS[gate];
    if (!row[cols.at]) throw errors.conflict(`The ${GATES[gate].label.toLowerCase()} isn't recorded.`);
    const now = new Date();
    await tx.update(serviceEligibility).set({ [cols.at]: null, [cols.by]: null, updatedAt: now }).where(eq(serviceEligibility.serviceId, serviceId));
    await tx.insert(launchEvents).values({ serviceId, action: "revoked", item: gate, note: reason, actorUserId: actor.userId });
    if (row.activatedAt) await tx.insert(launchEvents).values({ serviceId, action: "suspended", note: `Deactivated automatically: the ${GATES[gate].label.toLowerCase()} was revoked.`, actorUserId: actor.userId });
    await audit(tx, { actorUserId: actor.userId, actorType: "staff", action: "launch.approval_revoked", targetType: "service", targetId: serviceId, before: { gate, active: Boolean(row.activatedAt) }, after: { gate: null, active: false }, ip: client.ip, userAgent: client.userAgent });
  });
}

/** Owner only. Every blocker is checked under a row lock, so two tabs can't race past a revocation. */
export async function activateService(db: Db, actor: LaunchActor, serviceId: string, raw: unknown, client: Client = {}) {
  if (!isOwner(actor)) throw errors.forbidden("activate services (owner only)");
  const note = text((raw as { note?: unknown } | null)?.note, "note", 10, "The activation note");
  await db.transaction(async (tx) => {
    await lockEligibility(tx, serviceId);
    const [l] = await loadServices(tx, [serviceId]);
    if (l!.e?.activatedAt) throw errors.conflict("This service is already active.");
    const blockers = activationBlockers(l!);
    if (blockers.length) throw errors.conflict(blockers[0]!);
    const now = new Date();
    await tx.update(serviceEligibility).set({ activatedAt: now, activatedBy: actor.userId, updatedAt: now }).where(eq(serviceEligibility.serviceId, serviceId));
    await tx.insert(launchEvents).values({ serviceId, action: "activated", note, actorUserId: actor.userId });
    await audit(tx, { actorUserId: actor.userId, actorType: "staff", action: "launch.service_activated", targetType: "service", targetId: serviceId, before: { active: false }, after: { active: true }, ip: client.ip, userAgent: client.userAgent });
  });
}

/** Stops sales of one service at once. The approvals stay; re-activating needs the owner again. */
export async function suspendService(db: Db, actor: LaunchActor, serviceId: string, raw: unknown, client: Client = {}) {
  if (!isOwner(actor) && !can(actor, "services:manage")) throw errors.forbidden("suspend services");
  const reason = text((raw as { reason?: unknown } | null)?.reason, "reason", 10, "The reason");
  await db.transaction(async (tx) => {
    const row = await lockEligibility(tx, serviceId);
    if (!row.activatedAt) throw errors.conflict("This service isn't active.");
    await tx.update(serviceEligibility).set({ activatedAt: null, activatedBy: null, updatedAt: new Date() }).where(eq(serviceEligibility.serviceId, serviceId));
    await tx.insert(launchEvents).values({ serviceId, action: "suspended", note: reason, actorUserId: actor.userId });
    await audit(tx, { actorUserId: actor.userId, actorType: "staff", action: "launch.service_suspended", targetType: "service", targetId: serviceId, before: { active: true }, after: { active: false }, ip: client.ip, userAgent: client.userAgent });
  });
}

/* Platform sign-offs ----------------------------------------------------------------------------------------------- */

async function signoffState(db: Executor) {
  const rows = await db
    .select()
    .from(launchEvents)
    .where(inArray(launchEvents.action, ["signoff_recorded", "signoff_revoked"]))
    .orderBy(desc(launchEvents.createdAt), desc(launchEvents.id));
  const latest = new Map<SignoffId, typeof launchEvents.$inferSelect>();
  for (const r of rows) if (r.item && !latest.has(r.item as SignoffId)) latest.set(r.item as SignoffId, r);
  return latest;
}

const signoffSchema = z.enum(SIGNOFF_IDS);

/** Owner only: legal and tax review, and the agreed financial controls. Required before checkout can open. */
export async function recordSignoff(db: Db, actor: LaunchActor, raw: unknown, client: Client = {}) {
  if (!isOwner(actor)) throw errors.forbidden("record launch sign-offs (owner only)");
  const input = z.object({ id: signoffSchema, evidence: z.unknown() }).parse(raw);
  const evidence = text(input.evidence, "evidence", 20, "Evidence");
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('launch.signoffs'))`);
    if ((await signoffState(tx)).get(input.id)?.action === "signoff_recorded") throw errors.conflict(`${SIGNOFFS[input.id].label} is already signed off. Revoke it first to record it again.`);
    await tx.insert(launchEvents).values({ action: "signoff_recorded", item: input.id, note: evidence, actorUserId: actor.userId });
    await audit(tx, { actorUserId: actor.userId, actorType: "staff", action: "launch.signoff_recorded", targetType: "launch", targetId: input.id, ip: client.ip, userAgent: client.userAgent });
  });
}

export async function revokeSignoff(db: Db, actor: LaunchActor, raw: unknown, client: Client = {}) {
  if (!isOwner(actor)) throw errors.forbidden("revoke launch sign-offs (owner only)");
  const input = z.object({ id: signoffSchema, reason: z.unknown() }).parse(raw);
  const reason = text(input.reason, "reason", 10, "The reason");
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('launch.signoffs'))`);
    if ((await signoffState(tx)).get(input.id)?.action !== "signoff_recorded") throw errors.conflict(`${SIGNOFFS[input.id].label} isn't signed off.`);
    await tx.insert(launchEvents).values({ action: "signoff_revoked", item: input.id, note: reason, actorUserId: actor.userId });
    await audit(tx, { actorUserId: actor.userId, actorType: "staff", action: "launch.signoff_revoked", targetType: "launch", targetId: input.id, ip: client.ip, userAgent: client.userAgent });
  });
}

/* Platform state and blockers -------------------------------------------------------------------------------------- */

async function setFlag(tx: Executor, key: string, value: boolean, userId: string) {
  const [row] = await tx.select().from(platformSettings).where(eq(platformSettings.key, key)).for("update").limit(1);
  if (row) await tx.update(platformSettings).set({ value, version: row.version + 1, updatedBy: userId, updatedAt: new Date() }).where(eq(platformSettings.key, key));
  else await tx.insert(platformSettings).values({ key, value, version: 1, updatedBy: userId });
  return row?.value === true;
}

async function mfaReadyStaff(db: Executor) {
  const [r] = (
    await db.execute<{ n: number }>(sql`
      select count(distinct s.user_id)::int as n from staff_members s join users u on u.id = s.user_id
       where s.status = 'active' and u.mfa_enabled and exists (select 1 from mfa_factors f where f.user_id = s.user_id and f.confirmed_at is not null)`)
  ).rows;
  return r?.n ?? 0;
}

async function activeServiceCount(db: Executor) {
  const [r] = (await db.execute<{ n: number }>(sql`select count(*)::int as n from purchasable_services`)).rows;
  return r?.n ?? 0;
}

async function enabledWallets(db: Executor) {
  const [r] = (await db.execute<{ n: number }>(sql`select count(*)::int as n from crypto_payment_options where enabled`)).rows;
  return r?.n ?? 0;
}

type Recon = Awaited<ReturnType<typeof reconcile>>;
/** Exceptions that block opening checkout. Open held funds are expected (they're resolved through Held funds). */
const blockingExceptions = (r: Recon) => r.exceptions.filter((x) => x.code !== "crypto_funds_held");

async function openCheckoutBlockers(db: Db, recon?: Recon | null): Promise<string[]> {
  const out: string[] = [];
  if (commerceLocked()) out.push(LOCK_MESSAGE);
  let bank = true;
  try {
    bank = getEnv().PAYMENTS_BANK_ENABLED;
  } catch {
    /* unreadable configuration: treat as unsafe */
  }
  if (bank) out.push("Bank transfers must stay off (PAYMENTS_BANK_ENABLED=false). Crypto is the only approved payment method.");
  if (!cryptoEnvOn()) out.push("Crypto payments are switched off for this deployment (PAYMENTS_CRYPTO_ENABLED=false), so customers would have no way to pay.");
  else if (await cryptoSuspended(db).catch(() => true)) out.push("Crypto payments are suspended. Resume them first.");
  else if ((await enabledWallets(db)) === 0) out.push("No receiving wallet is enabled. Enable at least one confirmed, ownership-verified wallet.");
  if ((await activeServiceCount(db)) === 0) out.push("No service is active. Activate at least one fully approved service.");
  const signoffs = await signoffState(db);
  for (const id of SIGNOFF_IDS) if (signoffs.get(id)?.action !== "signoff_recorded") out.push(`${SIGNOFFS[id].label} isn't signed off by the owner.`);
  const staff = await mfaReadyStaff(db);
  if (staff < MIN_MFA_STAFF) out.push(`At least ${MIN_MFA_STAFF} active staff members with MFA are needed for two-person payment review (${staff} now).`);
  const r = recon === undefined ? await reconcile(db).catch(() => null) : recon;
  if (!r) out.push("Reconciliation couldn't run. It must pass before checkout opens.");
  else if (blockingExceptions(r).length) out.push(`Reconciliation has ${blockingExceptions(r).length} exception(s) to resolve.`);
  return out;
}

async function resumeCryptoBlockers(db: Executor): Promise<string[]> {
  const out: string[] = [];
  if (commerceLocked()) out.push(LOCK_MESSAGE);
  if (!cryptoEnvOn()) out.push("Crypto payments are switched off for this deployment (PAYMENTS_CRYPTO_ENABLED=false).");
  if (!(await cryptoSuspended(db).catch(() => false))) out.push("Crypto payments aren't suspended.");
  return out;
}

/** Closes ordering at once. Owner or Settings: Manage. Orders already placed are unaffected. */
export async function closeCheckout(db: Db, actor: LaunchActor, raw: unknown, client: Client = {}) {
  if (!isOwner(actor) && !can(actor, "settings:manage")) throw errors.forbidden("close checkout");
  const reason = text((raw as { reason?: unknown } | null)?.reason, "reason", 10, "The reason");
  await db.transaction(async (tx) => {
    const was = await setFlag(tx, CHECKOUT_KEY, false, actor.userId);
    if (!was) throw errors.conflict("Checkout is already closed.");
    await tx.insert(launchEvents).values({ action: "checkout_closed", note: reason, actorUserId: actor.userId });
    await audit(tx, { actorUserId: actor.userId, actorType: "staff", action: "launch.checkout_closed", targetType: "setting", targetId: CHECKOUT_KEY, before: { open: true }, after: { open: false }, ip: client.ip, userAgent: client.userAgent });
  });
}

/** Emergency stop for crypto payments: nothing new can be quoted, verified or credited. Payments: Manage or owner. */
export async function suspendCrypto(db: Db, actor: LaunchActor, raw: unknown, client: Client = {}) {
  if (!isOwner(actor) && !can(actor, "payments:manage")) throw errors.forbidden("suspend crypto payments");
  const reason = text((raw as { reason?: unknown } | null)?.reason, "reason", 10, "The reason");
  await db.transaction(async (tx) => {
    const was = await setFlag(tx, CRYPTO_SUSPENDED_KEY, true, actor.userId);
    if (was) throw errors.conflict("Crypto payments are already suspended.");
    await tx.insert(launchEvents).values({ action: "crypto_suspended", note: reason, actorUserId: actor.userId });
    await audit(tx, { actorUserId: actor.userId, actorType: "staff", action: "launch.crypto_suspended", targetType: "setting", targetId: CRYPTO_SUSPENDED_KEY, before: { suspended: false }, after: { suspended: true }, ip: client.ip, userAgent: client.userAgent });
  });
}

/* Owner launch (LAUNCH-OWNER-01) ------------------------------------------------------------------------------------ */

export const ownerLaunchSchema = z
  .object({
    type: z.literal("owner_launch"),
    /** "Our team has checked these services against each platform's rules and fulfils them ourselves." */
    confirmServices: z.literal(true, { message: "Confirm that your team has checked these services and will fulfil them." }),
    /** "Terms, refunds, privacy and our payment controls are agreed." (records both launch sign-offs) */
    confirmControls: z.literal(true, { message: "Confirm that the legal pages and payment controls are agreed." }),
    note: z.string().trim().max(500).optional().default(""),
  })
  .strict();

/** What must hold for the owner to open ordering alone: payments work, money reconciles, something is for sale. */
async function ownerCheckoutBlockers(db: Db): Promise<string[]> {
  const out: string[] = [];
  if (commerceLocked()) out.push(LOCK_MESSAGE);
  let bank = true;
  try {
    bank = getEnv().PAYMENTS_BANK_ENABLED;
  } catch {
    /* unreadable configuration: treat as unsafe */
  }
  if (bank) out.push("Bank transfers must stay off (PAYMENTS_BANK_ENABLED=false).");
  const manualCrypto = cryptoEnvOn() && !(await cryptoSuspended(db).catch(() => true)) && (await enabledWallets(db)) > 0;
  const gateway = await nowpaymentsAvailable(db).catch(() => false);
  if (!manualCrypto && !gateway) out.push("Customers have no way to add funds: switch on NOWPayments or at least one crypto wallet in Payments first.");
  if ((await activeServiceCount(db)) === 0) out.push("No service can be sold: services need a price and must be visible and published in Services & Pricing.");
  const r = await reconcile(db).catch(() => null);
  if (!r) out.push("Reconciliation couldn't run. It must pass before checkout opens.");
  else if (blockingExceptions(r).length) out.push(`Reconciliation has ${blockingExceptions(r).length} exception(s) to resolve first (Launch controls → Financial readiness).`);
  return out;
}

/**
 * The owner launches alone (in-house fulfilment, single-owner team): records the six approvals for every listed,
 * priced service that isn't active yet, activates them, records the two launch sign-offs, and opens checkout — in
 * one transaction, under the owner's name, with the owner's written confirmation, re-authenticated (route) and
 * audited. The rules that protect money still apply: payments must work and reconciliation must pass. Two-person
 * review stays the path for everyone else, and closing checkout is still one step.
 */
export async function ownerLaunch(db: Db, actor: LaunchActor, raw: unknown, client: Client = {}) {
  if (!isOwner(actor)) throw errors.forbidden("launch ordering alone (owner only)");
  const input = ownerLaunchSchema.parse(raw);
  if (commerceLocked()) throw errors.conflict(LOCK_MESSAGE);
  const note = input.note ? text(input.note, "note", 1, "The note") : "";
  const evidence = (what: string) => `Owner launch: ${what}${note ? ` Note: ${note}` : ""}`.slice(0, 2000);
  const GATE_EVIDENCE: Record<GateId, string> = {
    policy: "the owner confirmed this service was checked against the platform's rules and our acceptable-use policy.",
    supplier: "fulfilled in-house by the Sociotix team (no external supplier).",
    fulfillment: "fulfilled manually by our team from the admin Orders page, with delivery recorded before completion.",
    payment: "paid from the customer's wallet balance (topped up with crypto).",
    legal: "Terms, Refund and Privacy pages published; the owner accepts them for this service.",
    technical: "ordering, wallet charge and the admin fulfilment flow are in place.",
  };

  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('launch.owner'))`);
    const all = await loadServices(tx);
    const targets = all.filter((l) => listable(l) && !l.e?.activatedAt);
    const now = new Date();
    let approvals = 0;
    for (const l of targets) {
      const row = await lockEligibility(tx, l.s.id);
      const set: Record<string, unknown> = { updatedAt: now };
      for (const g of GATE_IDS) {
        const cols = GATE_COLUMNS[g];
        if (row[cols.at]) continue;
        set[cols.at] = now;
        set[cols.by] = actor.userId;
        approvals++;
        await tx.insert(launchEvents).values({ serviceId: l.s.id, action: "approved", item: g, note: evidence(GATE_EVIDENCE[g]), actorUserId: actor.userId });
      }
      set.activatedAt = now;
      set.activatedBy = actor.userId;
      await tx.update(serviceEligibility).set(set).where(eq(serviceEligibility.serviceId, l.s.id));
      await tx.insert(launchEvents).values({ serviceId: l.s.id, action: "activated", note: evidence("activated in the owner launch."), actorUserId: actor.userId });
    }
    const signoffs = await signoffState(tx);
    const signed: SignoffId[] = [];
    for (const id of SIGNOFF_IDS) {
      if (signoffs.get(id)?.action === "signoff_recorded") continue;
      signed.push(id);
      await tx.insert(launchEvents).values({ action: "signoff_recorded", item: id, note: evidence(`${SIGNOFFS[id].label} confirmed by the owner.`), actorUserId: actor.userId });
    }
    let opened = false;
    if (!(await checkoutEnabled(tx))) {
      const blockers = await ownerCheckoutBlockers(tx as unknown as Db);
      if (blockers.length) throw errors.conflict(blockers[0]!);
      await setFlag(tx, CHECKOUT_KEY, true, actor.userId);
      await tx.insert(launchEvents).values({ action: "checkout_opened", note: evidence("ordering opened by the owner."), actorUserId: actor.userId });
      opened = true;
    }
    await audit(tx, {
      actorUserId: actor.userId,
      actorType: "staff",
      action: "launch.owner_launch",
      targetType: "launch",
      targetId: CHECKOUT_KEY,
      after: { servicesActivated: targets.length, approvalsRecorded: approvals, signoffs: signed, checkoutOpened: opened },
      ip: client.ip,
      userAgent: client.userAgent,
    });
    return { servicesActivated: targets.length, checkoutOpened: opened };
  });
}

/* Two-person requests ---------------------------------------------------------------------------------------------- */

const APPROVER: Record<LaunchRequestAction, Permission> = { open_checkout: "settings:manage", resume_crypto: "approveDeposits" };

async function blockersFor(db: Db, action: LaunchRequestAction) {
  if (action === "open_checkout") {
    const out = await openCheckoutBlockers(db);
    if (await checkoutEnabled(db)) out.unshift("Checkout is already open.");
    return out;
  }
  return resumeCryptoBlockers(db);
}

/** Pending requests past their expiry are closed (as cancelled by their requester, with a note). */
async function expireRequests(tx: Executor) {
  await tx.execute(sql`
    update launch_requests set status = 'cancelled', decided_by = requested_by, decided_at = now(), decision_note = 'Expired without a decision.'
     where status = 'pending' and expires_at <= now()`);
}

/** Owner only. Refused while anything blocks the change, so a second person is only asked when it can happen. */
export async function createLaunchRequest(db: Db, actor: LaunchActor, raw: unknown, client: Client = {}) {
  if (!isOwner(actor)) throw errors.forbidden("request launch changes (owner only)");
  const input = z.object({ action: z.enum(["open_checkout", "resume_crypto"]), reason: z.unknown() }).parse(raw);
  const reason = text(input.reason, "reason", 10, "The reason");
  const blockers = await blockersFor(db, input.action);
  if (blockers.length) throw errors.conflict(blockers[0]!);
  return db.transaction(async (tx) => {
    await expireRequests(tx);
    const [pending] = await tx.select({ id: launchRequests.id }).from(launchRequests).where(and(eq(launchRequests.action, input.action), eq(launchRequests.status, "pending"))).limit(1);
    if (pending) throw errors.conflict("A request for this is already waiting for a second approval.");
    const [req] = await tx
      .insert(launchRequests)
      .values({ action: input.action, reason, requestedBy: actor.userId, expiresAt: new Date(Date.now() + REQUEST_HOURS * 3_600_000) })
      .returning({ id: launchRequests.id });
    await tx.insert(launchEvents).values({ action: "request_created", item: input.action, note: reason, actorUserId: actor.userId, requestId: req!.id });
    await audit(tx, { actorUserId: actor.userId, actorType: "staff", action: "launch.request_created", targetType: "launch_request", targetId: req!.id, after: { action: input.action }, ip: client.ip, userAgent: client.userAgent });
    return { id: req!.id };
  });
}

/**
 * The second person. Approving re-checks every blocker under a lock and applies the change in the same transaction;
 * declining needs a note. The requester can only cancel.
 */
export async function decideLaunchRequest(db: Db, actor: LaunchActor, requestId: string, raw: unknown, client: Client = {}) {
  const input = z.object({ decision: z.enum(["approve", "decline", "cancel"]), note: z.unknown().optional() }).parse(raw);
  if (!z.string().uuid().safeParse(requestId).success) throw errors.notFound("That request");
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('launch.requests'))`);
    await expireRequests(tx);
    const [req] = await tx.select().from(launchRequests).where(eq(launchRequests.id, requestId)).for("update").limit(1);
    if (!req) throw errors.notFound("That request");
    if (req.status !== "pending") throw errors.conflict(req.decisionNote === "Expired without a decision." ? "This request expired. The owner can make a new one." : "This request has already been decided.");
    const action = req.action as LaunchRequestAction;
    const mine = req.requestedBy === actor.userId;
    if (input.decision === "cancel") {
      if (!mine) throw errors.forbidden("cancel someone else's request");
      await tx.update(launchRequests).set({ status: "cancelled", decidedBy: actor.userId, decidedAt: new Date(), decisionNote: "Cancelled by the requester." }).where(eq(launchRequests.id, req.id));
      await tx.insert(launchEvents).values({ action: "request_cancelled", item: action, note: "Cancelled by the requester.", actorUserId: actor.userId, requestId: req.id });
      await audit(tx, { actorUserId: actor.userId, actorType: "staff", action: "launch.request_cancelled", targetType: "launch_request", targetId: req.id, ip: client.ip, userAgent: client.userAgent });
      return { status: "cancelled" as const };
    }
    if (mine) throw errors.conflict("You made this request, so a different staff member must approve or decline it.");
    if (!can(actor, APPROVER[action])) throw errors.forbidden(`decide this request (needs ${REQUEST_META[action].approverLabel})`);
    if (input.decision === "decline") {
      const note = text(input.note, "note", 10, "The reason");
      await tx.update(launchRequests).set({ status: "declined", decidedBy: actor.userId, decidedAt: new Date(), decisionNote: note }).where(eq(launchRequests.id, req.id));
      await tx.insert(launchEvents).values({ action: "request_declined", item: action, note, actorUserId: actor.userId, requestId: req.id });
      await audit(tx, { actorUserId: actor.userId, actorType: "staff", action: "launch.request_declined", targetType: "launch_request", targetId: req.id, ip: client.ip, userAgent: client.userAgent });
      return { status: "declined" as const };
    }
    const note = typeof input.note === "string" && input.note.trim() ? text(input.note, "note", 1, "The note") : "Approved.";
    const blockers = await blockersFor(tx as unknown as Db, action);
    if (blockers.length) throw errors.conflict(blockers[0]!);
    const now = new Date();
    await tx.update(launchRequests).set({ status: "approved", decidedBy: actor.userId, decidedAt: now, decisionNote: note }).where(eq(launchRequests.id, req.id));
    if (action === "open_checkout") {
      await setFlag(tx, CHECKOUT_KEY, true, actor.userId);
      await tx.insert(launchEvents).values({ action: "checkout_opened", note: `${req.reason}\n\nApproved: ${note}`.slice(0, 2000), actorUserId: actor.userId, requestId: req.id });
    } else {
      await setFlag(tx, CRYPTO_SUSPENDED_KEY, false, actor.userId);
      await tx.insert(launchEvents).values({ action: "crypto_resumed", note: `${req.reason}\n\nApproved: ${note}`.slice(0, 2000), actorUserId: actor.userId, requestId: req.id });
    }
    await audit(tx, {
      actorUserId: actor.userId,
      actorType: "staff",
      action: action === "open_checkout" ? "launch.checkout_opened" : "launch.crypto_resumed",
      targetType: "launch_request",
      targetId: req.id,
      before: { requestedBy: req.requestedBy },
      after: { approvedBy: actor.userId },
      ip: client.ip,
      userAgent: client.userAgent,
    });
    return { status: "approved" as const };
  });
}

/* Overview -------------------------------------------------------------------------------------------------------- */

export async function launchOverview(db: Db, actor: LaunchActor): Promise<LaunchOverview> {
  const recon = await reconcile(db).catch(() => null);
  const [checkoutOpen, suspended, rows, signoffs, staff, wallets, requests, recent, platformRows, held] = await Promise.all([
    checkoutEnabled(db),
    cryptoSuspended(db).catch(() => true),
    loadServices(db),
    signoffState(db),
    mfaReadyStaff(db),
    optionsForStaff(db, actor.userId),
    (async () => {
      await expireRequests(db);
      return db.select().from(launchRequests).where(eq(launchRequests.status, "pending")).orderBy(launchRequests.requestedAt);
    })(),
    db.select().from(launchEvents).orderBy(desc(launchEvents.createdAt)).limit(30),
    db.select({ id: platforms.id, name: platforms.name }).from(platforms).orderBy(platforms.sort),
    db.execute<{ n: number; cents: string }>(sql`select count(*)::int as n, coalesce(sum(usd_cents), 0)::text as cents from crypto_held_funds where status = 'open'`),
  ]);
  const statusCounts = { total: rows.length, active: 0, ready: 0, inReview: 0, notStarted: 0, unavailable: 0 };
  for (const l of rows) {
    const s = statusOf(l);
    if (s === "active") statusCounts.active++;
    else if (s === "ready") statusCounts.ready++;
    else if (s === "in_review") statusCounts.inReview++;
    else if (s === "not_started") statusCounts.notStarted++;
    else statusCounts.unavailable++;
  }
  const svcName = new Map(rows.map((l) => [l.s.id, l.s.name]));
  const who = await names(db, [...[...signoffs.values()].map((s) => s.actorUserId), ...requests.map((r) => r.requestedBy), ...recent.map((r) => r.actorUserId)]);
  const [openBlockers, resumeBlockers] = await Promise.all([openCheckoutBlockers(db, recon), resumeCryptoBlockers(db)]);
  const requestViews: LaunchRequestView[] = await Promise.all(
    requests.map(async (r) => {
      const action = r.action as LaunchRequestAction;
      const mine = r.requestedBy === actor.userId;
      const decideBlockers = mine ? ["You made this request, so a different staff member must approve it."] : !can(actor, APPROVER[action]) ? [`Needs ${REQUEST_META[action].approverLabel}.`] : await blockersFor(db, action);
      return { id: r.id, action, reason: r.reason, requestedBy: who.get(r.requestedBy) ?? "Staff", requestedAt: r.requestedAt.toISOString(), expiresAt: r.expiresAt.toISOString(), mine, canDecide: !mine && can(actor, APPROVER[action]), decideBlockers };
    }),
  );
  let bankOn = true;
  try {
    bankOn = getEnv().PAYMENTS_BANK_ENABLED;
  } catch {
    /* fail closed */
  }
  return {
    viewer: {
      isOwner: isOwner(actor),
      canManageServices: isOwner(actor) || can(actor, "services:manage"),
      canManagePayments: isOwner(actor) || can(actor, "payments:manage"),
      canApproveDeposits: can(actor, "approveDeposits"),
      canManageSettings: isOwner(actor) || can(actor, "settings:manage"),
    },
    commerceLock: commerceLocked(),
    checkout: { open: checkoutOpen, openBlockers: checkoutOpen ? [] : openBlockers },
    crypto: {
      envOn: cryptoEnvOn(),
      suspended,
      live: cryptoEnvOn() && !suspended,
      resumeBlockers,
      wallets: wallets.options.map((o) => ({
        id: o.id,
        asset: o.asset,
        networkLabel: o.networkLabel,
        badge: o.badge,
        chain: CRYPTO_OPTIONS[o.id as CryptoOptionId].chain,
        address: o.address,
        enabled: o.enabled,
        confirmed: o.confirmed ? { at: o.confirmed.at, by: o.confirmed.by } : null,
        ownership: o.ownership ? { at: o.ownership.at, by: o.ownership.by } : null,
        minCents: o.minCents,
        maxCents: o.maxCents,
        confirmations: o.confirmations,
      })),
      held: { count: held.rows[0]?.n ?? 0, usdCents: Number(held.rows[0]?.cents ?? 0) },
    },
    methods: [
      { id: "crypto", label: "Cryptocurrency (USDT, BTC, ETH, BNB)", state: "planned", note: "The only approved payment method. Manual, verified on the blockchain by two people." },
      { id: "bank", label: "Bank transfer", state: "disabled", note: bankOn ? "Switched on in the env file. It must be switched off: it isn't approved." : "Off. Not approved for launch." },
      { id: "card", label: "Visa / Mastercard", state: "disabled", note: "Off. No card processor is approved or connected." },
      { id: "paypal", label: "PayPal", state: "disabled", note: "Off. Not approved or connected." },
    ],
    services: statusCounts,
    signoffs: SIGNOFF_IDS.map((id) => {
      const s = signoffs.get(id);
      const on = s?.action === "signoff_recorded";
      return { id, recorded: on, at: on ? s!.createdAt.toISOString() : null, by: on && s!.actorUserId ? (who.get(s!.actorUserId) ?? "Staff") : null, evidence: on ? s!.note : null };
    }),
    staff: { mfaReady: staff, needed: MIN_MFA_STAFF },
    ownerLaunch: {
      launchable: rows.filter((l) => listable(l) && !l.e?.activatedAt).length,
      blockers: checkoutOpen ? [] : (await ownerCheckoutBlockers(db)).filter((b) => !b.startsWith("No service can be sold") || rows.every((l) => !listable(l))),
    },
    reconciliation: recon
      ? { ok: blockingExceptions(recon).length === 0, checkedAt: recon.checkedAt, exceptions: recon.exceptions.map((x) => ({ code: x.code, message: x.message, reference: x.reference })), error: null }
      : { ok: false, checkedAt: new Date().toISOString(), exceptions: [], error: "Reconciliation couldn't run." },
    requests: requestViews,
    platforms: platformRows,
    recent: recent.map((e) => eventView(e, who, e.serviceId ? (svcName.get(e.serviceId) ?? e.serviceId) : null)),
  };
}
