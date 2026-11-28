import { and, count, eq, sql } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { exportPrices, importPrices, parsePriceFile, priceDigest, PriceFileError, type PriceFile } from "@/server/catalog/price-import";
import { createDb, type Db } from "@/server/db/client";
import { auditLog, orders, serviceEligibility, servicePriceVersions, services, users } from "@/server/db/schema";
import { runMigrations } from "../../scripts/db/migrate";
import { seedReferenceData } from "../../scripts/db/seed";

/*
 * DEP-01: moving published prices from development to a fresh production database. Two throwaway databases stand
 * in for "development" (priced, with a customer and staff) and "production" (migrated + seeded only).
 */
const stamp = Date.now();
const names = { source: `socivanta_prices_src_test_${stamp}`, target: `socivanta_prices_dst_test_${stamp}` };
let admin: Client;
let source: Db;
let target: Db;

const urlFor = (name: string) => {
  const u = new URL(inject("adminUrl"));
  u.pathname = `/${name}`;
  return u.toString();
};

const PRICES = [
  { serviceId: "instagram-followers", pricingModel: "per1000", costMicros: 4_000_000, priceMicros: 6_250_000, minQty: 100, maxQty: 100_000 },
  { serviceId: "x-post-views", pricingModel: "per1000", costMicros: 20_000, priceMicros: 40_000, minQty: 1_000, maxQty: 1_000_000 },
  { serviceId: "tiktok-video-views", pricingModel: "per1000", costMicros: 300_000, priceMicros: 560_000, minQty: 100, maxQty: 1_000_000 },
] as const;

beforeAll(async () => {
  admin = new Client({ connectionString: inject("adminUrl") });
  await admin.connect();
  for (const n of Object.values(names)) {
    await admin.query(`create database ${n}`);
    await runMigrations(urlFor(n));
  }
  source = createDb(urlFor(names.source));
  target = createDb(urlFor(names.target));
  await seedReferenceData(source);
  await seedReferenceData(target);
  // Development data that must never travel: an account, plus an older price version.
  await source.insert(users).values({ email: `c-${stamp}@example.test`, name: "Dev Customer" });
  const old = new Date(Date.now() - 86_400_000);
  await source.insert(servicePriceVersions).values({ serviceId: "instagram-followers", pricingModel: "per1000", costMicros: 1_000_000, priceMicros: 2_000_000, minQty: 100, maxQty: 100_000, effectiveFrom: old });
  for (const p of PRICES) await source.insert(servicePriceVersions).values({ ...p, effectiveFrom: new Date() });
}, 180_000);

afterAll(async () => {
  await source?.$client.end();
  await target?.$client.end();
  for (const n of Object.values(names)) await admin.query(`drop database if exists ${n} with (force)`);
  await admin.end();
});

const latest = async (db: Db, id: string) =>
  (await db.select().from(servicePriceVersions).where(eq(servicePriceVersions.serviceId, id)).orderBy(sql`${servicePriceVersions.effectiveFrom} desc, ${servicePriceVersions.createdAt} desc`).limit(1))[0];
const reparse = (f: PriceFile) => parsePriceFile(JSON.stringify(f));
const rejects = async (p: Promise<unknown>) =>
  p.then(
    () => [] as string[],
    (e: unknown) => (e instanceof PriceFileError ? e.problems : [`other: ${String(e)}`]),
  );

describe("price export", () => {
  it("exports only the latest price per catalog service, with a checksum", async () => {
    const file = await exportPrices(source);
    expect(file.count).toBe(3);
    expect(file.prices.map((p) => p.serviceId)).toEqual(["instagram-followers", "tiktok-video-views", "x-post-views"]);
    expect(file.prices.find((p) => p.serviceId === "instagram-followers")!.priceMicros).toBe(6_250_000);
    expect(file.sha256).toBe(priceDigest(file.prices));
    // Only price fields: nothing about users, customers, orders, eligibility or staff.
    expect(Object.keys(file.prices[0]!).sort()).toEqual(["costMicros", "maxQty", "minQty", "priceMicros", "pricingModel", "serviceId"]);
    expect(JSON.stringify(file)).not.toMatch(/example\.test|Dev Customer|createdBy|eligib/);
  });
});

describe("price file verification", () => {
  it("rejects edited, miscounted, duplicated or malformed files", async () => {
    const file = await exportPrices(source);
    const edited = { ...file, prices: file.prices.map((p, i) => (i === 0 ? { ...p, priceMicros: p.priceMicros + 1 } : p)) };
    expect(() => reparse(edited)).toThrow(/checksum/);
    expect(() => reparse({ ...file, count: 2 })).toThrow(/count/);
    const dup = [...file.prices, file.prices[0]!];
    expect(() => reparse({ ...file, count: dup.length, prices: dup, sha256: priceDigest(dup) })).toThrow(/listed twice/);
    expect(() => parsePriceFile("{not json")).toThrow(/JSON/);
    expect(() => parsePriceFile(JSON.stringify({ ...file, format: "other" }))).toThrow(PriceFileError);
    expect(() => parsePriceFile(JSON.stringify({ ...file, prices: [{ ...file.prices[0], email: "x@y.z" }] }))).toThrow(PriceFileError);
  });
});

describe("price import into a fresh production database", () => {
  it("dry run reports the plan and writes nothing", async () => {
    const file = reparse(await exportPrices(source));
    const before = (await target.select({ n: count() }).from(servicePriceVersions))[0]!.n;
    const r = await importPrices(target, file, { dryRun: true });
    expect(r).toMatchObject({ dryRun: true, unchanged: [], purchasableBefore: 0, purchasableAfter: 0 });
    expect(r.created).toHaveLength(3);
    expect((await target.select({ n: count() }).from(servicePriceVersions))[0]!.n).toBe(before);
  });

  it("refuses the whole file when any entry breaks a pricing rule, and writes nothing", async () => {
    const good = (await exportPrices(source)).prices;
    const cases: [string, PriceFile["prices"], RegExp][] = [
      ["unknown service", [...good, { ...good[0]!, serviceId: "made-up-service" }], /no such service/],
      ["sub-cent minimum", good.map((p) => (p.serviceId === "x-post-views" ? { ...p, minQty: 100 } : p)), /less than a cent/],
      ["price below cost", good.map((p) => (p.serviceId === "tiktok-video-views" ? { ...p, costMicros: p.priceMicros + 1 } : p)), /below the cost/],
      ["max not above min", good.map((p) => (p.serviceId === "instagram-followers" ? { ...p, maxQty: 100 } : p)), /maximum/],
      ["wrong pricing model", good.map((p) => (p.serviceId === "instagram-followers" ? { ...p, pricingModel: "fixed" as const } : p)), /doesn't fit/],
    ];
    for (const [why, prices, msg] of cases) {
      const problems = await rejects(importPrices(target, { format: "sociotix.service-prices/v1", exportedAt: new Date().toISOString(), count: prices.length, sha256: priceDigest(prices), prices }));
      expect(problems.join("; "), why).toMatch(msg);
    }
    expect((await target.select({ n: count() }).from(servicePriceVersions))[0]!.n).toBe(0);
  });

  it("imports every price as a new version, audits it, and opens nothing for sale", async () => {
    const file = reparse(await exportPrices(source));
    const r = await importPrices(target, file);
    expect(r.created.sort()).toEqual(["instagram-followers", "tiktok-video-views", "x-post-views"]);
    expect(r).toMatchObject({ purchasableBefore: 0, purchasableAfter: 0, dryRun: false });

    for (const p of PRICES) {
      const v = (await latest(target, p.serviceId))!;
      expect({ model: v.pricingModel, cost: v.costMicros, price: v.priceMicros, min: v.minQty, max: v.maxQty }).toEqual({ model: p.pricingModel, cost: p.costMicros, price: p.priceMicros, min: p.minQty, max: p.maxQty });
      expect(v.createdBy).toBeNull();
      const [s] = await target.select({ min: services.minQty, max: services.maxQty }).from(services).where(eq(services.id, p.serviceId));
      expect(s).toEqual({ min: p.minQty, max: p.maxQty });
    }
    const audits = await target.select().from(auditLog).where(and(eq(auditLog.action, "service.price_versioned"), eq(auditLog.actorType, "system")));
    expect(audits).toHaveLength(3);
    expect(String((audits[0]!.after as { basis: string }).basis)).toContain(file.sha256.slice(0, 12));

    // Nothing else came across, and no launch check was recorded.
    expect((await target.select({ n: count() }).from(users))[0]!.n).toBe(0);
    expect((await target.select({ n: count() }).from(orders))[0]!.n).toBe(0);
    const gates = await target.execute<{ n: string }>(sql`select count(*)::text as n from service_eligibility where coalesce(policy_reviewed_at, supplier_verified_at, fulfillment_verified_at, payment_accepted_at, legal_reviewed_at, technical_ready_at) is not null`);
    expect(gates.rows[0]!.n).toBe("0");
    expect((await target.select({ n: count() }).from(serviceEligibility))[0]!.n).toBeGreaterThan(100);
    expect((await target.execute<{ n: string }>(sql`select count(*)::text as n from purchasable_services`)).rows[0]!.n).toBe("0");
  });

  it("is safe to repeat, and a later price change appends a version while keeping history", async () => {
    const file = reparse(await exportPrices(source));
    const again = await importPrices(target, file);
    expect(again.created).toEqual([]);
    expect(again.unchanged).toHaveLength(3);

    const prices = file.prices.map((p) => (p.serviceId === "tiktok-video-views" ? { ...p, priceMicros: 600_000 } : p));
    const r = await importPrices(target, { ...file, prices, sha256: priceDigest(prices) });
    expect(r.created).toEqual(["tiktok-video-views"]);
    const history = await target.select({ price: servicePriceVersions.priceMicros }).from(servicePriceVersions).where(eq(servicePriceVersions.serviceId, "tiktok-video-views"));
    expect(history.map((h) => h.price).sort()).toEqual([560_000, 600_000]);
  });
});
