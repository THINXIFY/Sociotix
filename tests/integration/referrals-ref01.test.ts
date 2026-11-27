import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { registerAction } from "@/app/(auth)/actions";
import { POST as adminOnePost } from "@/app/api/admin/referrals/[id]/route";
import { GET as linkGet } from "@/app/r/[code]/route";
import { verifyEmail } from "@/server/auth/accounts";
import { createDb, type Db } from "@/server/db/client";
import { customers, notifications, platformSettings, referralEvents, referralLinkVisits, referrals, users } from "@/server/db/schema";
import { resetEnvCache } from "@/server/env";
import { AppError } from "@/server/errors";
import { readRefCookie, REF_COOKIE, signRefCookie, VISITOR_COOKIE } from "@/server/referrals/link";
import { adminReferrals, attributeReferral, expireStaleReferrals, getOrCreateCode, markReferralVerified, ownReferralSummary, PROGRAM_KEY, reviewReferral } from "@/server/referrals/referrals";
import { runMigrations } from "../../scripts/db/migrate";
import { seedReferenceData } from "../../scripts/db/seed";
import { jar, lastEmailTo, makeCustomer, makeStaff, PASSWORD, signInAs, tokenFrom, uniqueEmail } from "./auth-helpers";
import { sqlState } from "./helpers";

vi.mock("next/headers", async () => (await import("./auth-helpers")).jarMock());

/* REF-01: referral links, first-referrer attribution, qualification, expiry and notifications. Scratch database. */
const scratch = `socivanta_ref01_test_${Date.now()}`;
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
async function person(first = "Test", last = "Customer") {
  const c = await makeCustomer(db);
  await db.update(customers).set({ firstName: first, lastName: last }).where(eq(customers.id, c.customer.id));
  return c;
}
const open = (code: string, cookies: Record<string, string> = {}) =>
  linkGet(new NextRequest(`${ORIGIN}/r/${encodeURIComponent(code)}`, { headers: { cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ") } }), { params: Promise.resolve({ code }) });
const setCookie = (res: Response, name: string) => res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(";")[0].slice(name.length + 1) ?? null;
async function referredPair(flagsFree = true) {
  const referrer = await person("Riya", "Shah");
  const code = await getOrCreateCode(db, referrer.customer.id);
  const friend = await person("Ada", "Lovelace");
  await attributeReferral(db, { userId: friend.user.id, customerId: friend.customer.id, email: friend.email }, code, "link", flagsFree ? {} : {});
  const r = (await db.select().from(referrals).where(eq(referrals.refereeCustomerId, friend.customer.id)))[0];
  return { referrer, friend, code, id: r.id };
}
const notesFor = (userId: string) => db.select().from(notifications).where(eq(notifications.recipientUserId, userId));
const setProgram = async (value: Record<string, boolean>) => {
  await db.delete(platformSettings).where(eq(platformSettings.key, PROGRAM_KEY));
  await db.insert(platformSettings).values({ key: PROGRAM_KEY, value, version: 1 });
};

describe("referral links (/r/CODE)", () => {
  it("continues only to /register, remembers a live code in a signed cookie and counts opens per browser", async () => {
    const owner = await person();
    const code = await getOrCreateCode(db, owner.customer.id);
    const res = await open(code);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(`${ORIGIN}/register`);
    expect(res.headers.get("cache-control")).toMatch(/no-store/);
    expect(res.headers.get("x-robots-tag")).toMatch(/noindex/);
    const ref = setCookie(res, REF_COOKIE)!;
    const visitor = setCookie(res, VISITOR_COOKIE)!;
    expect(readRefCookie(ref)).toBe(code);
    expect(res.headers.getSetCookie().find((c) => c.startsWith(REF_COOKIE))).toMatch(/HttpOnly/i);

    await open(code, { [VISITOR_COOKIE]: visitor }); // same browser again
    await open(code); // another browser
    const s = await ownReferralSummary(db, owner.customer.id);
    expect(s.counts).toMatchObject({ linkOpens: 3, browsers: 2, joined: 0 });
    // Opens never create referrals, and no IP or raw browser id is stored.
    const rows = await db.select().from(referralLinkVisits);
    expect(rows.every((r) => /^[0-9a-f]{64}$/.test(r.visitorHash) && r.visitorHash !== visitor)).toBe(true);
  });

  it("can't be used as an open redirect, and unknown or paused codes set nothing", async () => {
    for (const bad of ["//evil.example", "https:%2F%2Fevil.example", "SV-NOTREAL1", "x", "../../admin"]) {
      const res = await open(bad);
      expect(res.status).toBe(303);
      expect(res.headers.get("location")).toBe(`${ORIGIN}/register`);
      expect(res.headers.getSetCookie()).toEqual([]);
    }
    const owner = await person();
    const code = await getOrCreateCode(db, owner.customer.id);
    await setProgram({ attributionEnabled: true, sharingEnabled: false, autoQualify: true });
    expect((await open(code)).headers.getSetCookie()).toEqual([]);
    await db.delete(platformSettings).where(eq(platformSettings.key, PROGRAM_KEY));
  });

  it("keeps the first referrer: a later link doesn't replace a still-valid one", async () => {
    const a = await getOrCreateCode(db, (await person()).customer.id);
    const b = await getOrCreateCode(db, (await person()).customer.id);
    const first = setCookie(await open(a), REF_COOKIE)!;
    const second = await open(b, { [REF_COOKIE]: first });
    expect(setCookie(second, REF_COOKIE)).toBeNull();
    // An expired cookie is replaced.
    const old = signRefCookie(a, new Date(Date.now() - 31 * 86_400_000));
    expect(readRefCookie(setCookie(await open(b, { [REF_COOKIE]: old }), REF_COOKIE))).toBe(b);
  });

  it("rejects tampered and expired cookies", () => {
    const good = signRefCookie("SV-ABCDEFGH");
    expect(readRefCookie(good)).toBe("SV-ABCDEFGH");
    const [, issued, sig] = good.split(".");
    expect(readRefCookie(`SV-ZZZZZZZZ.${issued}.${sig}`)).toBeNull(); // another code
    expect(readRefCookie(`SV-ABCDEFGH.${Number(issued) + 86_400}.${sig}`)).toBeNull(); // pushed date
    expect(readRefCookie(signRefCookie("SV-ABCDEFGH", new Date(Date.now() - 31 * 86_400_000)))).toBeNull(); // > 30 days
    expect(readRefCookie(signRefCookie("SV-ABCDEFGH", new Date(Date.now() + 3_600_000)))).toBeNull(); // from the future
    for (const junk of ["", "a.b", "a.b.c.d", "sv-abcdefgh.1.x"]) expect(readRefCookie(junk)).toBeNull();
  });
});

describe("sign-up attribution", () => {
  const form = (email: string, ref = "", via = "") => {
    const fd = new FormData();
    fd.set("name", "New Person");
    fd.set("email", email);
    fd.set("password", PASSWORD);
    if (ref) fd.set("ref", ref);
    if (via) fd.set("refVia", via);
    return fd;
  };
  const viaOf = async (email: string) => {
    const [u] = await db.select({ id: customers.id }).from(customers).innerJoin(users, eq(users.id, customers.userId)).where(eq(users.email, email));
    return (await db.select().from(referrals).where(eq(referrals.refereeCustomerId, u.id)))[0] ?? null;
  };

  it("records the remembered link as 'link', clears the cookie, and a mismatching 'link' claim becomes 'code'", async () => {
    const referrer = await person();
    const code = await getOrCreateCode(db, referrer.customer.id);
    jar.set(REF_COOKIE, signRefCookie(code));
    const email = uniqueEmail("linked");
    expect(await registerAction({}, form(email, code, "link"))).toMatchObject({ done: true });
    expect(await viaOf(email)).toMatchObject({ referrerCustomerId: referrer.customer.id, via: "link" });
    expect(jar.has(REF_COOKIE)).toBe(false);

    const other = await getOrCreateCode(db, (await person()).customer.id);
    jar.set(REF_COOKIE, signRefCookie(code));
    const email2 = uniqueEmail("typed");
    await registerAction({}, form(email2, other, "link")); // claims "link" for a code the browser never opened
    expect(await viaOf(email2)).toMatchObject({ via: "code" });

    // Sign-up answers the same with no referral at all.
    expect(await registerAction({}, form(uniqueEmail("plain")))).toMatchObject({ done: true });
  });

  it("notifies the referrer without naming the new person, once", async () => {
    const { referrer, friend, id } = await referredPair();
    const notes = await notesFor(referrer.user.id);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ kind: "referral", link: "/dashboard/referrals", dedupeKey: `referral-joined:${id}` });
    expect(`${notes[0].title} ${notes[0].body}`).not.toMatch(new RegExp(`Ada|Lovelace|${friend.email}`));
  });
});

describe("qualification", () => {
  it("qualifies automatically on email confirmation and notifies the referrer once", async () => {
    const referrer = await person();
    const code = await getOrCreateCode(db, referrer.customer.id);
    const email = uniqueEmail("auto");
    await registerAction({}, (() => {
      const fd = new FormData();
      fd.set("name", "Auto Person");
      fd.set("email", email);
      fd.set("password", PASSWORD);
      fd.set("ref", code);
      return fd;
    })());
    const token = tokenFrom(lastEmailTo(email)!.text)!;
    await verifyEmail(db, token);
    await markReferralVerified(db, (await db.select().from(users).where(eq(users.email, email)))[0].id); // a repeat is a no-op
    const s = await ownReferralSummary(db, referrer.customer.id);
    expect(s.counts).toMatchObject({ joined: 1, qualified: 1, pending: 0 });
    expect(s.history[0]).toMatchObject({ stage: "qualified" });
    const notes = await notesFor(referrer.user.id);
    expect(notes.map((n) => n.title).sort()).toEqual(["A referral qualified", "Someone joined with your referral", "You unlocked the First referral badge"]); // REF-02 milestone
  });

  it("sends flagged referrals, or all when auto-qualify is off, to review instead", async () => {
    const { friend, id } = await referredPair();
    await db.update(referrals).set({ flags: ["same_network"] }).where(eq(referrals.id, id));
    await markReferralVerified(db, friend.user.id);
    expect((await db.select().from(referrals).where(eq(referrals.id, id)))[0].status).toBe("pending");

    await setProgram({ attributionEnabled: true, sharingEnabled: true, autoQualify: false });
    const second = await referredPair();
    await markReferralVerified(db, second.friend.user.id);
    expect((await db.select().from(referrals).where(eq(referrals.id, second.id)))[0].status).toBe("pending");
    await db.delete(platformSettings).where(eq(platformSettings.key, PROGRAM_KEY));
  });

  it("staff qualify only confirmed, active accounts, exactly once; a qualified referral can be rejected", async () => {
    const staff = { userId: (await makeStaff(db, "finance")).user.id };
    const unconfirmed = await referredPair();
    expect(await codeOf(reviewReferral(db, staff, unconfirmed.id, { action: "qualify" }))).toBe("CONFLICT");

    const p = await referredPair();
    await db.update(referrals).set({ flags: ["similar_email"] }).where(eq(referrals.id, p.id));
    await markReferralVerified(db, p.friend.user.id); // → under review
    await db.update(users).set({ status: "disabled" }).where(eq(users.id, p.friend.user.id));
    expect(await codeOf(reviewReferral(db, staff, p.id, { action: "qualify" }))).toBe("CONFLICT");
    await db.update(users).set({ status: "active" }).where(eq(users.id, p.friend.user.id));

    const results = await Promise.all([codeOf(reviewReferral(db, staff, p.id, { action: "qualify" })), codeOf(reviewReferral(db, staff, p.id, { action: "qualify" }))]);
    expect(results.sort()).toEqual(["CONFLICT", "resolved"]);
    expect((await db.select().from(referralEvents).where(and(eq(referralEvents.referralId, p.id), eq(referralEvents.type, "qualified")))).length).toBe(1);
    expect((await notesFor(p.referrer.user.id)).filter((n) => n.title === "A referral qualified")).toHaveLength(1);

    await reviewReferral(db, staff, p.id, { action: "reject", reason: "Duplicate account found later" });
    const after = (await db.select().from(referrals).where(eq(referrals.id, p.id)))[0];
    expect(after).toMatchObject({ status: "ineligible", qualifiedAt: null, ineligibleReason: "Duplicate account found later" });
  });

  it("the database refuses 'qualified' without a confirmed email, and rewards stay locked", async () => {
    const { id } = await referredPair();
    expect(await sqlState(db.update(referrals).set({ status: "qualified", qualifiedAt: new Date() }).where(eq(referrals.id, id)))).toBe("SV014");
    expect(await sqlState(db.update(referrals).set({ status: "qualified", verifiedAt: new Date() }).where(eq(referrals.id, id)))).toBe("SV014"); // no qualified date
    await db.update(referrals).set({ status: "qualified", verifiedAt: new Date(), qualifiedAt: new Date() }).where(eq(referrals.id, id));
    expect(await sqlState(db.execute(sql`insert into referral_rewards (referral_id, amount_cents) values (${id}, 500)`))).toBe("SV014");
    expect((await ownReferralSummary(db, (await db.select().from(referrals).where(eq(referrals.id, id)))[0].referrerCustomerId)).rewardsEnabled).toBe(false);
  });
});

describe("expiry, isolation and permissions", () => {
  it("expires referrals not confirmed within 30 days, including a late confirmation", async () => {
    const stale = await referredPair();
    await db.update(referrals).set({ attributedAt: new Date(Date.now() - 31 * 86_400_000) }).where(eq(referrals.id, stale.id));
    await expireStaleReferrals(db);
    await expireStaleReferrals(db); // idempotent
    const row = (await db.select().from(referrals).where(eq(referrals.id, stale.id)))[0];
    expect(row).toMatchObject({ status: "ineligible", ineligibleReason: "Email not confirmed within 30 days of signing up" });
    expect((await db.select().from(referralEvents).where(and(eq(referralEvents.referralId, stale.id), eq(referralEvents.type, "expired")))).length).toBe(1);
    expect((await ownReferralSummary(db, stale.referrer.customer.id)).history[0]).toMatchObject({ stage: "rejected" });

    const late = await referredPair();
    await db.update(referrals).set({ attributedAt: new Date(Date.now() - 31 * 86_400_000) }).where(eq(referrals.id, late.id));
    await markReferralVerified(db, late.friend.user.id);
    expect((await db.select().from(referrals).where(eq(referrals.id, late.id)))[0].status).toBe("ineligible");
  });

  it("each customer sees only their own referrals and link opens", async () => {
    const a = await referredPair();
    const b = await person();
    await getOrCreateCode(db, b.customer.id);
    await open(a.code);
    const mine = await ownReferralSummary(db, b.customer.id);
    expect(mine.counts).toMatchObject({ linkOpens: 0, joined: 0 });
    expect(mine.history).toEqual([]);
    expect((await ownReferralSummary(db, a.referrer.customer.id)).counts.linkOpens).toBe(1);
  });

  it("only Referrals: Manage may qualify through the admin API; staff see link totals", async () => {
    const p = await referredPair();
    await markReferralVerified(db, p.friend.user.id); // qualifies automatically
    const q = await referredPair();
    await db.update(referrals).set({ flags: ["high_volume"] }).where(eq(referrals.id, q.id));
    await markReferralVerified(db, q.friend.user.id); // → under review
    const call = (token: string, kind: "staff" | "customer") => {
      signInAs(kind, token);
      return adminOnePost(new Request(`${ORIGIN}/api/admin/referrals/${q.id}`, { method: "POST", body: JSON.stringify({ action: "qualify" }), headers: { "content-type": "application/json", origin: ORIGIN } }), { params: Promise.resolve({ id: q.id }) });
    };
    expect((await call((await makeStaff(db, "support")).token, "staff")).status).toBe(403);
    expect([401, 403]).toContain((await call(p.referrer.token, "customer")).status);
    expect((await call((await makeStaff(db, "finance")).token, "staff")).status).toBe(200);
    const list = await adminReferrals(db, { status: "qualified" });
    expect(list.referrals.map((r) => r.id)).toEqual(expect.arrayContaining([p.id, q.id]));
    expect(list.totals).toMatchObject({ linkOpens: expect.any(Number), browsers: expect.any(Number) });
    expect(randomUUID()).not.toBe(q.id);
  });
});
