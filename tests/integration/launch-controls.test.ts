import { eq, sql } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { POST as launchRoute } from "@/app/api/admin/launch/route";
import { POST as serviceRoute } from "@/app/api/admin/launch/services/[id]/route";
import { loadStaffAccess } from "@/server/auth";
import { createDb, type Db } from "@/server/db/client";
import { auditLog, cryptoPaymentOptions, launchEvents, launchRequests, platformSettings, serviceEligibility, servicePriceVersions } from "@/server/db/schema";
import { resetEnvCache } from "@/server/env";
import { AppError } from "@/server/errors";
import {
  activateService,
  closeCheckout,
  createLaunchRequest,
  decideLaunchRequest,
  getLaunchService,
  type LaunchActor,
  launchOverview,
  listLaunchServices,
  ownerLaunch,
  recordApproval,
  recordSignoff,
  revokeApproval,
  revokeSignoff,
  suspendCrypto,
  suspendService,
} from "@/server/launch/controls";
import { cryptoAvailability } from "@/server/payments/crypto/payments";
import { setNowpaymentsSwitch } from "@/server/payments/nowpayments";
import { getEnv } from "@/server/env";
import { runMigrations } from "../../scripts/db/migrate";
import { seedReferenceData } from "../../scripts/db/seed";
import { makeStaff, signInAs } from "./auth-helpers";
import { sqlState } from "./helpers";

/*
 * LAUNCH-01 in its own scratch database (activations, open checkout and crypto switches exist only there). The
 * commerce lock is on by default; tests lift it only through the env, as the signed-off launch would.
 */

vi.mock("next/headers", async () => (await import("./auth-helpers")).jarMock());
vi.mock("next/server", () => ({ connection: async () => {} }));

let db: Db;
let admin: Client;
const scratch = `socivanta_launch_test_${Date.now()}`;
const SVC = "instagram-followers";
const ORIGIN = "http://localhost:3000";
const EVIDENCE = "Reviewed on 29 Nov with a real test order; delivered as described.";

type Staff = Awaited<ReturnType<typeof makeStaff>>;
let owner: Staff, adminStaff: Staff, finance: Staff, orders: Staff, support: Staff;
const actor = async (s: Staff, roleKey: string): Promise<LaunchActor> => ({ userId: s.user.id, roleKey, access: (await loadStaffAccess(db, s.staffId))! });
let O: LaunchActor, AD: LaunchActor, F: LaunchActor, OR: LaunchActor, SU: LaunchActor;

const codeOf = (p: Promise<unknown>) =>
  p.then(
    () => "resolved",
    (e) => (e instanceof AppError ? e.code : e?.name === "ZodError" ? "ZOD" : `other:${String(e)}`),
  );
const messageOf = (p: Promise<unknown>) => p.then(() => "resolved", (e) => String(e?.message));
const env = (vars: Record<string, string | undefined>) => {
  for (const [k, v] of Object.entries(vars)) if (v === undefined) delete process.env[k];
  else process.env[k] = v;
  resetEnvCache();
};
const unlock = () => env({ COMMERCE_LOCK: "false", PAYMENTS_CRYPTO_ENABLED: "true" });
const lock = () => env({ COMMERCE_LOCK: undefined, PAYMENTS_CRYPTO_ENABLED: undefined });
const purchasable = async (id = SVC) => (await db.execute<{ n: number }>(sql`select count(*)::int as n from purchasable_services where service_id = ${id}`)).rows[0]!.n;
const SIGNOFF_TEST_IDS = ["legal_tax", "financial_controls"] as const;
const checkoutOn = async () => (await db.select().from(platformSettings).where(eq(platformSettings.key, "commerce.checkout_enabled")))[0]?.value === true;

/** Five approvals by `a`, Legal by the owner (the only role that may record it). */
async function approveAll(id = SVC, a: LaunchActor = OR) {
  for (const gate of ["policy", "supplier", "fulfillment", "technical"] as const) await recordApproval(db, a, id, { gate, evidence: EVIDENCE });
  await recordApproval(db, F, id, { gate: "payment", evidence: "Crypto top-ups cover this; price $1.20 per 1,000 leaves a 40% margin." });
  await recordApproval(db, O, id, { gate: "legal", evidence: "Owner and adviser confirmed this service is lawful and covered by the Terms." });
}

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
  for (const serviceId of [SVC, "tiktok-followers"]) await db.insert(servicePriceVersions).values({ serviceId, pricingModel: "per1000", costMicros: 700_000, priceMicros: 1_200_000, minQty: 100, maxQty: 100_000, effectiveFrom: new Date(Date.now() - 60_000) });
  [owner, adminStaff, finance, orders, support] = await Promise.all([makeStaff(db, "owner"), makeStaff(db, "admin"), makeStaff(db, "finance"), makeStaff(db, "orders"), makeStaff(db, "support")]);
  [O, AD, F, OR, SU] = await Promise.all([actor(owner, "owner"), actor(adminStaff, "admin"), actor(finance, "finance"), actor(orders, "orders"), actor(support, "support")]);
});
afterAll(async () => {
  lock();
  await db.$client.end();
  process.env.DATABASE_URL = inject("databaseUrl");
  resetEnvCache();
  await admin.query(`drop database if exists ${scratch} with (force)`);
  await admin.end();
}, 120_000);

describe("the commerce lock (default)", () => {
  it("is on by default; nothing is purchasable or open after migration", async () => {
    lock();
    expect(getEnv().COMMERCE_LOCK).toBe(true);
    const o = await launchOverview(db, O);
    expect(o.commerceLock).toBe(true);
    expect(o.checkout.open).toBe(false);
    expect(o.checkout.openBlockers.join(" ")).toMatch(/commerce lock is on/);
    expect(o.services.active).toBe(0);
    expect(o.methods.filter((m) => m.state !== "disabled").map((m) => m.id)).toEqual(["crypto"]);
    expect((await db.execute<{ n: number }>(sql`select count(*)::int as n from purchasable_services`)).rows[0]!.n).toBe(0);
  });

  it("approvals can be prepared under the lock, but activation, opening checkout and resuming crypto are refused", async () => {
    lock();
    await approveAll();
    const d = await getLaunchService(db, O, SVC);
    expect(d.status).toBe("ready");
    expect(d.canActivate).toBe(false);
    expect(d.activationBlockers[0]).toMatch(/commerce lock is on/);
    expect(await messageOf(activateService(db, O, SVC, { note: "Launch day activation" }))).toMatch(/commerce lock is on/);
    expect(await messageOf(createLaunchRequest(db, O, { action: "open_checkout", reason: "Launch day: open ordering" }))).toMatch(/commerce lock is on/);
    expect(await purchasable()).toBe(0);
  });
});

describe("service approvals", () => {
  const ID = "tiktok-followers";
  it("need the right permission: Legal is owner-only, Payment needs Payments: Manage, Supplier needs Providers: Manage", async () => {
    expect(await codeOf(recordApproval(db, AD, ID, { gate: "legal", evidence: EVIDENCE }))).toBe("FORBIDDEN");
    expect(await codeOf(recordApproval(db, OR, ID, { gate: "payment", evidence: EVIDENCE }))).toBe("FORBIDDEN");
    expect(await codeOf(recordApproval(db, F, ID, { gate: "supplier", evidence: EVIDENCE }))).toBe("FORBIDDEN");
    expect(await codeOf(recordApproval(db, SU, ID, { gate: "policy", evidence: EVIDENCE }))).toBe("FORBIDDEN");
    expect(await codeOf(recordApproval(db, O, ID, { gate: "legal", evidence: EVIDENCE }))).toBe("resolved");
  });

  it("need real written evidence and refuse anything that looks like a secret", async () => {
    expect(await codeOf(recordApproval(db, OR, ID, { gate: "policy", evidence: "ok" }))).toBe("VALIDATION_FAILED");
    expect(await codeOf(recordApproval(db, OR, ID, { gate: "policy", evidence: "Supplier api key: abcdefghijklmnopqrstuvwxyz123456" }))).toBe("VALIDATION_FAILED");
    expect(await codeOf(recordApproval(db, OR, ID, { gate: "nope", evidence: EVIDENCE }))).toBe("ZOD");
  });

  it("record the reviewer, time and evidence, and can't be recorded twice", async () => {
    await recordApproval(db, OR, ID, { gate: "policy", evidence: EVIDENCE });
    expect(await codeOf(recordApproval(db, OR, ID, { gate: "policy", evidence: EVIDENCE }))).toBe("CONFLICT");
    const d = await getLaunchService(db, OR, ID);
    const policy = d.gateViews.find((g) => g.id === "policy")!;
    expect(policy).toMatchObject({ approved: true, by: "Test orders", byMe: true, evidence: EVIDENCE });
    expect(policy.at).toBeTruthy();
    expect(d.status).toBe("in_review");
    expect((await db.select().from(auditLog).where(eq(auditLog.action, "launch.approval_recorded"))).length).toBeGreaterThan(0);
  });

  it("the launch history is append-only", async () => {
    const [e] = await db.select().from(launchEvents).limit(1);
    expect(await sqlState(db.update(launchEvents).set({ note: "changed" }).where(eq(launchEvents.id, e!.id)))).toBe("SV001");
    expect(await sqlState(db.delete(launchEvents).where(eq(launchEvents.id, e!.id)))).toBe("SV001");
  });

  it("the database never keeps an activation without all six approvals", async () => {
    await db.update(serviceEligibility).set({ activatedAt: new Date() }).where(eq(serviceEligibility.serviceId, ID));
    const [row] = await db.select().from(serviceEligibility).where(eq(serviceEligibility.serviceId, ID));
    expect(row!.activatedAt).toBeNull(); // cleared by the trigger; the CHECK refuses it on insert
    await db.execute(sql`alter table service_eligibility disable trigger service_eligibility_deactivate`);
    try {
      expect(await sqlState(db.update(serviceEligibility).set({ activatedAt: new Date() }).where(eq(serviceEligibility.serviceId, ID)))).toBe("23514");
    } finally {
      await db.execute(sql`alter table service_eligibility enable trigger service_eligibility_deactivate`);
    }
  });

  it("search, platform and status filters", async () => {
    const tiktok = await listLaunchServices(db, { platform: "tiktok", pageSize: 100 });
    expect(tiktok.items.length).toBeGreaterThan(0);
    expect(tiktok.items.every((r) => r.platformId === "tiktok")).toBe(true);
    const ready = await listLaunchServices(db, { status: "ready" });
    expect(ready.items.map((r) => r.id)).toEqual([SVC]);
    const found = await listLaunchServices(db, { q: "tiktok followers" });
    expect(found.items.some((r) => r.id === ID)).toBe(true);
  });
});

describe("after the signed-off launch lifts the lock", () => {
  it("activation is owner-only and needs two different reviewers", async () => {
    unlock();
    expect(await codeOf(activateService(db, AD, SVC, { note: "Activation by an admin" }))).toBe("FORBIDDEN");
    // A service approved by the owner alone (one reviewer) can't be activated.
    const SOLO = "youtube-video-views";
    await db.insert(servicePriceVersions).values({ serviceId: SOLO, pricingModel: "per1000", costMicros: 1, priceMicros: 2_000_000, minQty: 100, maxQty: 1000, effectiveFrom: new Date(Date.now() - 60_000) });
    for (const gate of ["policy", "supplier", "fulfillment", "payment", "legal", "technical"] as const) await recordApproval(db, O, SOLO, { gate, evidence: EVIDENCE });
    expect(await messageOf(activateService(db, O, SOLO, { note: "Solo activation attempt" }))).toMatch(/at least 2 different people/);
    expect(await purchasable(SOLO)).toBe(0);

    await activateService(db, O, SVC, { note: "Launch: first service goes live" });
    expect(await purchasable()).toBe(1);
    expect(await codeOf(activateService(db, O, SVC, { note: "Launch: first service goes live" }))).toBe("CONFLICT");
    expect((await getLaunchService(db, O, SVC)).status).toBe("active");
  });

  it("revoking any approval deactivates at once, and re-approving doesn't silently re-open sales", async () => {
    await revokeApproval(db, OR, SVC, { gate: "technical", reason: "Order form broke after an update." });
    expect(await purchasable()).toBe(0);
    const d = await getLaunchService(db, O, SVC);
    expect(d.status).toBe("in_review");
    expect(d.history.slice(0, 2).map((h) => h.action).sort()).toEqual(["revoked", "suspended"]);
    await recordApproval(db, OR, SVC, { gate: "technical", evidence: EVIDENCE });
    expect(await purchasable()).toBe(0);
    expect((await getLaunchService(db, O, SVC)).status).toBe("ready");
    await activateService(db, O, SVC, { note: "Re-activated after the fix" });
    expect(await purchasable()).toBe(1);
  });

  it("suspending a service is one step for Services: Manage, with a reason", async () => {
    expect(await codeOf(suspendService(db, SU, SVC, { reason: "Supplier outage reported" }))).toBe("FORBIDDEN");
    expect(await codeOf(suspendService(db, OR, SVC, { reason: "no" }))).toBe("VALIDATION_FAILED");
    await suspendService(db, OR, SVC, { reason: "Supplier outage reported" });
    expect(await purchasable()).toBe(0);
    await activateService(db, O, SVC, { note: "Supplier is back; re-activated" });
  });

  it("opening checkout lists every blocker, and needs the owner's request plus a second person's approval", async () => {
    const before = await launchOverview(db, O);
    const text = before.checkout.openBlockers.join(" ");
    expect(text).toMatch(/No receiving wallet is enabled/);
    expect(text).toMatch(/Legal and tax review isn't signed off/);
    expect(text).toMatch(/Financial controls isn't signed off/);
    expect(text).not.toMatch(/commerce lock/);
    expect(await messageOf(createLaunchRequest(db, O, { action: "open_checkout", reason: "Launch day: open ordering" }))).toMatch(/No receiving wallet/);

    // Clear the blockers the way the launch would (wallet confirmed + verified + enabled; owner sign-offs).
    const now = new Date();
    await db.update(cryptoPaymentOptions).set({ addressConfirmedBy: finance.user.id, addressConfirmedAt: now, ownershipVerifiedBy: owner.user.id, ownershipVerifiedAt: now, ownershipEvidence: "Outgoing test transfer hash recorded." }).where(eq(cryptoPaymentOptions.id, "usdt_trc20"));
    await db.update(cryptoPaymentOptions).set({ enabled: true }).where(eq(cryptoPaymentOptions.id, "usdt_trc20"));
    expect(await codeOf(recordSignoff(db, AD, { id: "legal_tax", evidence: "Adviser confirmed crypto acceptance is permitted." }))).toBe("FORBIDDEN");
    await recordSignoff(db, O, { id: "legal_tax", evidence: "Adviser confirmed crypto acceptance is permitted; Terms updated." });
    await recordSignoff(db, O, { id: "financial_controls", evidence: "Limits $5-$5,000; daily review by finance; held funds within 3 days." });
    expect(await codeOf(recordSignoff(db, O, { id: "legal_tax", evidence: "Recorded a second time by mistake." }))).toBe("CONFLICT");

    expect(await codeOf(createLaunchRequest(db, AD, { action: "open_checkout", reason: "Admin tries to open" }))).toBe("FORBIDDEN");
    const { id } = await createLaunchRequest(db, O, { action: "open_checkout", reason: "Launch day: open ordering" });
    expect(await codeOf(createLaunchRequest(db, O, { action: "open_checkout", reason: "Launch day: open ordering" }))).toBe("CONFLICT");
    expect(await checkoutOn()).toBe(false);
    // The requester can't approve their own request; Finance lacks Settings: Manage.
    expect(await messageOf(decideLaunchRequest(db, O, id, { decision: "approve" }))).toMatch(/different staff member/);
    expect(await codeOf(decideLaunchRequest(db, F, id, { decision: "approve" }))).toBe("FORBIDDEN");
    expect(await sqlState(db.update(launchRequests).set({ status: "approved", decidedBy: owner.user.id, decidedAt: new Date() }).where(eq(launchRequests.id, id)))).toBe("23514");

    expect(await decideLaunchRequest(db, AD, id, { decision: "approve", note: "Checked the blockers list with the owner." })).toEqual({ status: "approved" });
    expect(await checkoutOn()).toBe(true);
    expect(await codeOf(decideLaunchRequest(db, AD, id, { decision: "decline", note: "Too late to decline now" }))).toBe("CONFLICT");
    expect(await sqlState(db.update(launchRequests).set({ decisionNote: "rewritten" }).where(eq(launchRequests.id, id)))).toBe("SV016");
    expect(await sqlState(db.delete(launchRequests).where(eq(launchRequests.id, id)))).toBe("SV016");
    expect((await db.select().from(auditLog).where(eq(auditLog.action, "launch.checkout_opened"))).length).toBe(1);
  });

  it("approval re-checks blockers at that moment: a sign-off revoked meanwhile stops it", async () => {
    await closeCheckout(db, O, { reason: "Re-test the two-person flow" });
    const { id } = await createLaunchRequest(db, O, { action: "open_checkout", reason: "Re-open after the test" });
    await revokeSignoff(db, O, { id: "financial_controls", reason: "Limits being revised" });
    expect(await messageOf(decideLaunchRequest(db, AD, id, { decision: "approve" }))).toMatch(/Financial controls/);
    expect(await checkoutOn()).toBe(false);
    await decideLaunchRequest(db, AD, id, { decision: "decline", note: "Wait for the revised limits." });
    await recordSignoff(db, O, { id: "financial_controls", evidence: "Revised limits agreed: $5-$3,000; daily review." });
  });

  it("closing checkout is one step for Settings: Manage or the owner", async () => {
    const { id } = await createLaunchRequest(db, O, { action: "open_checkout", reason: "Open again for real" });
    await decideLaunchRequest(db, AD, id, { decision: "approve" });
    expect(await codeOf(closeCheckout(db, F, { reason: "Finance wants it closed" }))).toBe("FORBIDDEN");
    await closeCheckout(db, AD, { reason: "Emergency: supplier outage" });
    expect(await checkoutOn()).toBe(false);
    expect(await codeOf(closeCheckout(db, AD, { reason: "Emergency: supplier outage" }))).toBe("CONFLICT");
  });

  it("crypto emergency suspension is immediate; resuming needs the owner and Approve deposits", async () => {
    expect((await cryptoAvailability(db)).open).toBe(true);
    expect(await codeOf(suspendCrypto(db, SU, { reason: "Suspicious transfers seen" }))).toBe("FORBIDDEN");
    await suspendCrypto(db, F, { reason: "Suspicious transfers seen" });
    const off = await cryptoAvailability(db);
    expect(off.open).toBe(false);
    expect(off.options).toEqual([]);
    // Opening checkout is blocked while crypto is suspended.
    expect((await launchOverview(db, O)).checkout.openBlockers.join(" ")).toMatch(/suspended/);
    const { id } = await createLaunchRequest(db, O, { action: "resume_crypto", reason: "Investigated; transfers were legitimate." });
    expect(await codeOf(decideLaunchRequest(db, OR, id, { decision: "approve" }))).toBe("FORBIDDEN");
    await decideLaunchRequest(db, F, id, { decision: "approve", note: "Reviewed the transfers with the owner." });
    expect((await cryptoAvailability(db)).open).toBe(true);
    // The env switch still wins: off in the env file means off, whatever Launch controls says.
    env({ PAYMENTS_CRYPTO_ENABLED: undefined });
    expect((await cryptoAvailability(db)).open).toBe(false);
    unlock();
  });

  it("an expired request can't be approved", async () => {
    await suspendCrypto(db, F, { reason: "Second drill of the suspension" });
    const { id } = await createLaunchRequest(db, O, { action: "resume_crypto", reason: "Resume after the second drill" });
    await db.execute(sql`alter table launch_requests disable trigger launch_requests_change`);
    await db.execute(sql`update launch_requests set expires_at = now() - interval '1 minute' where id = ${id}`);
    await db.execute(sql`alter table launch_requests enable trigger launch_requests_change`);
    expect(await messageOf(decideLaunchRequest(db, F, id, { decision: "approve" }))).toMatch(/expired/);
    const { id: again } = await createLaunchRequest(db, O, { action: "resume_crypto", reason: "Resume after the second drill" });
    await decideLaunchRequest(db, F, again, { decision: "approve" });
  });

  it("a price change on an active service deactivates it until the owner activates it again", async () => {
    const { getAdminService, updateService } = await import("@/server/catalog/catalog");
    const rec = (await getAdminService(db, SVC))!;
    expect(await purchasable()).toBe(1);
    await updateService(db, { userId: owner.user.id, canChangePrices: true }, SVC, { ...rec, pricing: { ...rec.pricing, price: 1.5 } }, rec.version);
    expect(await purchasable()).toBe(0);
    expect((await getLaunchService(db, O, SVC)).history[0]!.note).toMatch(/price or limits changed/);
  });
});

describe("routes", () => {
  it("every change needs a fresh re-authentication; viewers without Services: View are refused", async () => {
    const call = (h: typeof launchRoute, body: unknown) => h(new Request(`${ORIGIN}/api/admin/launch`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify(body) }), {} as never);
    signInAs("staff", owner.token);
    const r = await call(launchRoute, { type: "suspend_crypto", reason: "Route test without reauth" });
    expect(r.status).toBe(403);
    expect((await r.json()).error.code).toBe("REAUTH_REQUIRED");
    const s = await serviceRoute(new Request(`${ORIGIN}/api/admin/launch/services/${SVC}`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify({ type: "activate", note: "Route activation test" }) }), { params: Promise.resolve({ id: SVC }) } as never);
    expect((await s.json()).error.code).toBe("REAUTH_REQUIRED");
  });
});

describe("owner launch (LAUNCH-OWNER-01): one owner, in-house fulfilment", () => {
  const confirm = { type: "owner_launch", confirmServices: true, confirmControls: true } as const;
  const NP = { NOWPAYMENTS_API_KEY: "TEST-API-KEY-FIXTURE", NOWPAYMENTS_IPN_SECRET: "test-ipn-secret-0123456789", NOWPAYMENTS_SANDBOX: "true" };

  it("is owner-only, needs both confirmations, and respects the commerce lock", async () => {
    lock();
    expect(await codeOf(ownerLaunch(db, AD, confirm))).toBe("FORBIDDEN");
    expect(await codeOf(ownerLaunch(db, O, { ...confirm, confirmControls: false }))).toBe("ZOD");
    expect(await codeOf(ownerLaunch(db, O, confirm))).toBe("CONFLICT");
  });

  it("activates every listed, priced service, signs off and opens checkout in one step, under the owner's name", async () => {
    unlock();
    env(NP);
    await setNowpaymentsSwitch(db, { userId: owner.user.id }, { enabled: true });
    if (await checkoutOn()) await closeCheckout(db, O, { reason: "Reset before the owner launch test." });
    for (const id of SIGNOFF_TEST_IDS) if ((await launchOverview(db, O)).signoffs.find((x) => x.id === id)?.recorded) await revokeSignoff(db, O, { id, reason: "Reset before the owner launch test." });
    const before = await launchOverview(db, O);
    expect(before.ownerLaunch.blockers).toEqual([]);
    const result = await ownerLaunch(db, O, { ...confirm, note: "Launch day." });
    expect(result.checkoutOpened).toBe(true);
    expect(await checkoutOn()).toBe(true);
    for (const id of [SVC, "tiktok-followers"]) expect(await purchasable(id)).toBe(1);
    const [e] = await db.select().from(serviceEligibility).where(eq(serviceEligibility.serviceId, "tiktok-followers"));
    expect(e).toMatchObject({ activatedBy: owner.user.id, supplierVerifiedBy: owner.user.id });
    const after = await launchOverview(db, O);
    expect(after.signoffs.every((x) => x.recorded)).toBe(true);
    expect(after.checkout.open).toBe(true);
    const audits = await db.select().from(auditLog).where(eq(auditLog.action, "launch.owner_launch"));
    expect(audits.at(-1)!.after).toMatchObject({ checkoutOpened: true });
    // Running it again changes nothing.
    expect(await ownerLaunch(db, O, confirm)).toEqual({ servicesActivated: 0, checkoutOpened: false });
    // Closing is still one step.
    await closeCheckout(db, O, { reason: "Closing after the owner launch test." });
    expect(await checkoutOn()).toBe(false);
    env({ NOWPAYMENTS_API_KEY: undefined, NOWPAYMENTS_IPN_SECRET: undefined, NOWPAYMENTS_SANDBOX: undefined });
  });
});
