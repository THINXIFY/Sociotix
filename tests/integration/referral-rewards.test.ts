import { and, eq, sql } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { GET as myReferralsGet } from "@/app/api/account/referrals/route";
import { POST as ruleAction } from "@/app/api/admin/referrals/reward-rules/[id]/route";
import { POST as rulesPost } from "@/app/api/admin/referrals/reward-rules/route";
import { POST as rewardPost } from "@/app/api/admin/referrals/rewards/[id]/route";
import { createDb, type Db } from "@/server/db/client";
import { customerRewardEvents, customerRewards, notifications, referralRewardRules, referrals, sessions, users } from "@/server/db/schema";
import { resetEnvCache } from "@/server/env";
import { AppError } from "@/server/errors";
import { attributeReferral, getOrCreateCode, reviewReferral } from "@/server/referrals/referrals";
import { adminRewards, createRule, evaluateRewards, expireRewards, ownRewards, previewRule, redeemReward, reviewReward, setRuleStatus } from "@/server/referrals/rewards";
import { runMigrations } from "../../scripts/db/migrate";
import { seedReferenceData } from "../../scripts/db/seed";
import { jar, makeCustomer, makeStaff, signInAs } from "./auth-helpers";
import { sqlState } from "./helpers";

vi.mock("next/headers", async () => (await import("./auth-helpers")).jarMock());
vi.mock("next/server", () => ({ connection: async () => {} }));

/* REF-02 referral rewards against a scratch database. */
const scratch = `socivanta_rewards_test_${Date.now()}`;
let db: Db;
let admin: Client;

beforeAll(async () => {
  admin = new Client({ connectionString: inject("adminUrl") });
  await admin.connect();
  await admin.query(`create database ${scratch} encoding 'UTF8' template template0`);
  const u = new URL(inject("adminUrl"));
  u.pathname = `/${scratch}`;
  await runMigrations(u.toString());
  process.env.DATABASE_URL = u.toString();
  resetEnvCache();
  db = createDb(u.toString());
  await seedReferenceData(db);
}, 120_000);
afterAll(async () => {
  await db.$client.end();
  process.env.DATABASE_URL = inject("databaseUrl");
  resetEnvCache();
  await admin.query(`drop database if exists ${scratch} with (force)`);
  await admin.end();
});
beforeEach(() => jar.clear());

const ORIGIN = "http://localhost:3000";
const codeOf = (p: Promise<unknown>) =>
  p.then(
    () => "resolved",
    (e) => (e instanceof AppError ? e.code : `other:${String(e)}`),
  );
const call = (fn: unknown, body: unknown, id?: string) =>
  (fn as (r: Request, c: unknown) => Promise<Response>)(new Request(`${ORIGIN}/api/x`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", origin: ORIGIN } }), { params: Promise.resolve({ id }) });

/** A referrer with `n` qualified referrals (rewards evaluated as in production). */
async function referrerWith(n: number) {
  const referrer = await makeCustomer(db);
  const code = await getOrCreateCode(db, referrer.customer.id);
  const ids: string[] = [];
  for (let i = 0; i < n; i++) ids.push(await addQualified(referrer.customer.id, code));
  return { referrer, code, ids };
}
async function addQualified(referrerCustomerId: string, code?: string) {
  const c = code ?? (await getOrCreateCode(db, referrerCustomerId));
  const friend = await makeCustomer(db);
  await attributeReferral(db, { userId: friend.user.id, customerId: friend.customer.id, email: friend.email }, c, "link");
  const [r] = await db.select().from(referrals).where(eq(referrals.refereeCustomerId, friend.customer.id));
  await db.transaction(async (tx) => {
    await tx.update(referrals).set({ status: "qualified", verifiedAt: new Date(), qualifiedAt: new Date() }).where(eq(referrals.id, r.id));
    await evaluateRewards(tx, referrerCustomerId);
  });
  return r.id;
}
const rewardsOf = (customerId: string) => db.select().from(customerRewards).where(eq(customerRewards.customerId, customerId));
const notesOf = (userId: string) => db.select().from(notifications).where(and(eq(notifications.recipientUserId, userId), eq(notifications.kind, "referral")));
const staffOf = async (role: string) => ({ userId: (await makeStaff(db, role)).user.id });

describe("rules and the reward lock", () => {
  it("starts with the four approved badges live, and nothing else", async () => {
    const live = await db.select().from(referralRewardRules).where(eq(referralRewardRules.status, "active"));
    expect(live.map((r) => [r.key, r.threshold, r.type]).sort((a, b) => Number(a[1]) - Number(b[1]))).toEqual([
      ["first-referral", 1, "badge"],
      ["connector", 5, "badge"],
      ["champion", 10, "badge"],
      ["ambassador", 25, "badge"],
    ]);
  });

  it("drafts premium, discount and credit rules but never switches them on (server and database)", async () => {
    const fin = await staffOf("finance");
    for (const type of ["premium_access", "discount", "credit"] as const) {
      const draft = await createRule(db, fin, { name: `Future ${type}`, type, threshold: 3 });
      expect(draft).toMatchObject({ status: "draft", version: 1, type });
      expect(await codeOf(setRuleStatus(db, fin, draft.id, "activate"))).toBe("CONFLICT");
      expect(await sqlState(db.update(referralRewardRules).set({ status: "active" }).where(eq(referralRewardRules.id, draft.id)))).toBe("23514");
    }
    // No amount, percentage or balance can even be stored.
    const cols = await db.execute<{ column_name: string }>(sql`select column_name from information_schema.columns where table_name in ('referral_reward_rules', 'customer_rewards')`);
    expect(cols.rows.map((c) => c.column_name).join(",")).not.toMatch(/amount|cents|percent|balance|ledger|wallet/);
  });

  it("versions a rule: the new version replaces the live one, earned rewards keep theirs", async () => {
    const fin = await staffOf("finance");
    const { referrer } = await referrerWith(1);
    const [held] = await rewardsOf(referrer.customer.id);
    const v1 = held.ruleId;
    const v2 = await createRule(db, fin, { key: "first-referral", name: "First referral", description: "Version 2 wording.", type: "badge", threshold: 1 });
    expect(v2.version).toBe(2);
    expect(await codeOf(createRule(db, fin, { key: "first-referral", name: "Another", type: "badge", threshold: 1 }))).toBe("CONFLICT"); // one draft per key
    await setRuleStatus(db, fin, v2.id, "activate");
    const versions = await db.select().from(referralRewardRules).where(eq(referralRewardRules.key, "first-referral"));
    expect(Object.fromEntries(versions.map((v) => [v.version, v.status]))).toEqual({ 1: "retired", 2: "active" });
    expect((await rewardsOf(referrer.customer.id))[0].ruleId).toBe(v1);
    const preview = await previewRule(db, v2.id);
    expect(preview.eligibleCustomers).toBeGreaterThanOrEqual(1);
  });
});

describe("earning", () => {
  it("unlocks each milestone once, notifies once, and shows locked ones with what's left", async () => {
    const { referrer } = await referrerWith(5);
    const held = await rewardsOf(referrer.customer.id);
    expect(held.map((r) => [r.ruleKey, r.status]).sort()).toEqual([
      ["connector", "earned"],
      ["first-referral", "earned"],
    ]);
    const titles = (await notesOf(referrer.user.id)).map((n) => n.title).filter((t) => t.startsWith("You unlocked"));
    expect(titles.sort()).toEqual(["You unlocked the Connector badge", "You unlocked the First referral badge"]);
    const mine = await ownRewards(db, referrer.customer.id);
    expect(mine).toMatchObject({ qualified: 5, redemptionEnabled: false, comingLater: ["premium_access", "discount", "credit"] });
    expect(mine.items.find((i) => i.key === "champion")).toMatchObject({ state: "locked", toGo: 5 });
  });

  it("can't grant twice, even when evaluations race", async () => {
    const referrer = await makeCustomer(db);
    const code = await getOrCreateCode(db, referrer.customer.id);
    const friend = await makeCustomer(db);
    await attributeReferral(db, { userId: friend.user.id, customerId: friend.customer.id, email: friend.email }, code, "link");
    await db.update(referrals).set({ status: "qualified", verifiedAt: new Date(), qualifiedAt: new Date() }).where(eq(referrals.refereeCustomerId, friend.customer.id));
    await Promise.all(Array.from({ length: 6 }, () => db.transaction((tx) => evaluateRewards(tx, referrer.customer.id))));
    const held = await rewardsOf(referrer.customer.id);
    expect(held).toHaveLength(1);
    expect(await db.select().from(customerRewardEvents).where(eq(customerRewardEvents.rewardId, held[0].id))).toHaveLength(1);
  });

  it("suspended accounts earn nothing new", async () => {
    const referrer = await makeCustomer(db);
    const code = await getOrCreateCode(db, referrer.customer.id);
    const friend = await makeCustomer(db);
    await attributeReferral(db, { userId: friend.user.id, customerId: friend.customer.id, email: friend.email }, code, "link");
    await db.update(users).set({ status: "disabled" }).where(eq(users.id, referrer.user.id)); // suspended after the sign-up
    await db.transaction(async (tx) => {
      await tx.update(referrals).set({ status: "qualified", verifiedAt: new Date(), qualifiedAt: new Date() }).where(eq(referrals.refereeCustomerId, friend.customer.id));
      await evaluateRewards(tx, referrer.customer.id);
    });
    expect(await rewardsOf(referrer.customer.id)).toHaveLength(0);
  });
});

describe("reversal, review, expiry and redemption", () => {
  it("removes a reward when its referral is rejected, and gives it back when the count recovers", async () => {
    const fin = await staffOf("finance");
    const { referrer, ids } = await referrerWith(1);
    await reviewReferral(db, fin, ids[0], { action: "reject", reason: "Duplicate account found later" });
    let [held] = await rewardsOf(referrer.customer.id);
    expect(held).toMatchObject({ status: "revoked", revokedBy: null, revokeReason: "A qualifying referral was reversed" });
    expect((await notesOf(referrer.user.id)).some((n) => n.title === "First referral was removed")).toBe(true);
    await addQualified(referrer.customer.id);
    [held] = await rewardsOf(referrer.customer.id);
    expect(held).toMatchObject({ status: "earned", revokedAt: null });
  });

  it("a staff removal is final, needs a reason, and only applies once", async () => {
    const fin = await staffOf("finance");
    const { referrer } = await referrerWith(1);
    const [held] = await rewardsOf(referrer.customer.id);
    expect(await codeOf(reviewReward(db, fin, held.id, { action: "revoke", reason: "x" }))).toMatch(/too_small/); // a reason is required
    const results = await Promise.all([codeOf(reviewReward(db, fin, held.id, { action: "revoke", reason: "Same household" })), codeOf(reviewReward(db, fin, held.id, { action: "revoke", reason: "Same household" }))]);
    expect(results.sort()).toEqual(["CONFLICT", "resolved"]);
    await addQualified(referrer.customer.id); // more referrals don't bring a staff-removed reward back
    expect((await rewardsOf(referrer.customer.id)).find((r) => r.ruleKey === "first-referral")).toMatchObject({ status: "revoked", revokeReason: "Same household" });
  });

  it("rules that need a check wait for staff approval", async () => {
    const fin = await staffOf("finance");
    const rule = await createRule(db, fin, { name: "Checked badge", type: "badge", threshold: 2, requiresReview: true });
    await setRuleStatus(db, fin, rule.id, "activate");
    const { referrer } = await referrerWith(2);
    const held = (await rewardsOf(referrer.customer.id)).find((r) => r.ruleKey === rule.key)!;
    expect(held.status).toBe("pending_review");
    await reviewReward(db, fin, held.id, { action: "approve" });
    expect(await codeOf(reviewReward(db, fin, held.id, { action: "approve" }))).toBe("CONFLICT");
    expect((await rewardsOf(referrer.customer.id)).find((r) => r.ruleKey === rule.key)!.status).toBe("earned");
    await setRuleStatus(db, fin, rule.id, "disable");
  });

  it("expires time-limited rewards and never allows redemption", async () => {
    const fin = await staffOf("finance");
    const rule = await createRule(db, fin, { name: "Short-lived badge", type: "badge", threshold: 1, validDays: 7 });
    await setRuleStatus(db, fin, rule.id, "activate");
    const { referrer } = await referrerWith(1);
    const held = (await rewardsOf(referrer.customer.id)).find((r) => r.ruleKey === rule.key)!;
    expect(held.expiresAt).not.toBeNull();
    await db.update(customerRewards).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(customerRewards.id, held.id));
    await expireRewards(db);
    expect((await rewardsOf(referrer.customer.id)).find((r) => r.ruleKey === rule.key)!.status).toBe("expired");
    await setRuleStatus(db, fin, rule.id, "disable");

    const earned = (await rewardsOf(referrer.customer.id)).find((r) => r.status === "earned")!;
    expect(await sqlState(db.update(customerRewards).set({ status: "redeemed", redeemedAt: new Date() }).where(eq(customerRewards.id, earned.id)))).toBe("SV014");
    expect(await codeOf(redeemReward())).toBe("FEATURE_DISABLED");
  });
});

describe("isolation and permissions", () => {
  it("customers see only their own rewards; the API shows no amounts", async () => {
    const a = await referrerWith(1);
    const b = await makeCustomer(db);
    signInAs("customer", b.token);
    const theirs = await (await myReferralsGet(new Request(`${ORIGIN}/api/account/referrals`), {} as never)).json();
    expect(theirs.rewards.items.every((i: { state: string }) => i.state === "locked")).toBe(true);
    expect(JSON.stringify(theirs.rewards)).not.toMatch(/amount|balance|cents|claim/i);
    signInAs("customer", a.referrer.token);
    const mine = await (await myReferralsGet(new Request(`${ORIGIN}/api/account/referrals`), {} as never)).json();
    expect(mine.rewards.items.find((i: { key: string }) => i.key === "first-referral").state).toBe("earned");
  });

  it("View can't change rules or rewards; Manage can, and switching on needs re-authentication", async () => {
    const { referrer } = await referrerWith(1);
    const [held] = await rewardsOf(referrer.customer.id);
    const support = await makeStaff(db, "support"); // Referrals: View
    signInAs("staff", support.token);
    expect((await call(rulesPost, { name: "Nope", type: "badge", threshold: 2 })).status).toBe(403);
    expect((await call(rewardPost, { action: "revoke", reason: "Not allowed" }, held.id)).status).toBe(403);

    const fin = await makeStaff(db, "finance"); // Referrals: Manage
    signInAs("staff", fin.token);
    const created = await call(rulesPost, { name: "Super connector", type: "badge", threshold: 50 });
    expect(created.status).toBe(201);
    const { rule } = await created.json();
    expect((await (await call(ruleAction, { action: "activate" }, rule.id)).json()).error.code).toBe("REAUTH_REQUIRED");
    await db.update(sessions).set({ reauthenticatedAt: new Date() }).where(eq(sessions.id, fin.sessionId));
    expect((await call(ruleAction, { action: "activate" }, rule.id)).status).toBe(200);
    expect((await call(rewardPost, { action: "revoke", reason: "Checked by finance" }, held.id)).status).toBe(200);

    const list = await adminRewards(db, { status: "revoked" });
    expect(list.rewards.some((r) => r.id === held.id && r.revokeReason === "Checked by finance")).toBe(true);
    const customer = await makeCustomer(db);
    signInAs("customer", customer.token);
    expect([401, 403]).toContain((await call(rulesPost, { name: "Nope", type: "badge", threshold: 2 })).status);
  });
});
