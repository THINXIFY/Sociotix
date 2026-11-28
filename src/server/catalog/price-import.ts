import "server-only";
import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { modelsFor, type PricingModel } from "@/lib/admin-services";
import type { ServiceCategory } from "@/lib/catalog";
import { minimumChargeableQuantity } from "@/lib/money";
import { audit } from "../audit";
import type { Db, Executor } from "../db/client";
import { servicePriceVersions, services } from "../db/schema";
import { PRICING_MODEL } from "../db/schema/enums";

/**
 * DEP-01: move published service prices from one database to another (development → production) without
 * moving anything else. The file holds only the latest price version of each standard catalog service:
 * no customers, staff, orders, wallets, ledger entries, sessions or launch-check evidence.
 *
 * Importing appends new price versions (history is never edited) and never touches the six launch checks, so
 * it can't make a service purchasable. It is all-or-nothing and safe to repeat: identical prices are skipped.
 */

export const PRICE_FILE_FORMAT = "sociotix.service-prices/v1";

const entrySchema = z
  .object({
    serviceId: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    pricingModel: z.enum(PRICING_MODEL),
    costMicros: z.number().int().min(0),
    priceMicros: z.number().int().min(1),
    minQty: z.number().int().min(1).nullable(),
    maxQty: z.number().int().min(1).nullable(),
  })
  .strict();
export type PriceEntry = z.infer<typeof entrySchema>;

const fileSchema = z
  .object({
    format: z.literal(PRICE_FILE_FORMAT),
    exportedAt: z.string().datetime(),
    count: z.number().int().min(0),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    prices: z.array(entrySchema),
  })
  .strict();
export type PriceFile = z.infer<typeof fileSchema>;

const sortEntries = (prices: PriceEntry[]) => [...prices].sort((a, b) => a.serviceId.localeCompare(b.serviceId));

/** Checksum of the entries in a fixed key order, so any edit to the file is detected before import. */
export function priceDigest(prices: PriceEntry[]) {
  const canonical = sortEntries(prices).map((p) => [p.serviceId, p.pricingModel, p.costMicros, p.priceMicros, p.minQty, p.maxQty]);
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

type Latest = { service_id: string; pricing_model: string; cost_micros: string; price_micros: string; min_qty: number | null; max_qty: number | null };

async function latestVersions(db: Executor) {
  const rows = await db.execute<Latest>(sql`
    select distinct on (service_id) service_id, pricing_model, cost_micros::text, price_micros::text, min_qty, max_qty
    from service_price_versions
    order by service_id, effective_from desc, created_at desc`);
  return new Map(rows.rows.map((r) => [r.service_id, r]));
}

/** The latest price of every standard catalog service (custom services exist only in the source database). */
export async function exportPrices(db: Executor, now = new Date()): Promise<PriceFile> {
  const [latest, catalog] = await Promise.all([latestVersions(db), db.select({ id: services.id }).from(services).where(eq(services.origin, "catalog"))]);
  const ids = new Set(catalog.map((s) => s.id));
  const prices = sortEntries(
    [...latest.values()]
      .filter((v) => ids.has(v.service_id))
      .map((v) => entrySchema.parse({ serviceId: v.service_id, pricingModel: v.pricing_model, costMicros: Number(v.cost_micros), priceMicros: Number(v.price_micros), minQty: v.min_qty, maxQty: v.max_qty })),
  );
  return { format: PRICE_FILE_FORMAT, exportedAt: now.toISOString(), count: prices.length, sha256: priceDigest(prices), prices };
}

export class PriceFileError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`Price file rejected: ${problems.join("; ")}`);
    this.name = "PriceFileError";
    this.problems = problems;
  }
}

/** Parses and verifies a price file: format, count, checksum and one entry per service. */
export function parsePriceFile(text: string): PriceFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new PriceFileError(["not valid JSON"]);
  }
  const parsed = fileSchema.safeParse(raw);
  if (!parsed.success) throw new PriceFileError(parsed.error.issues.map((i) => `${i.path.join(".") || "file"}: ${i.message}`));
  const file = parsed.data;
  const problems: string[] = [];
  if (file.count !== file.prices.length) problems.push(`count says ${file.count} but the file has ${file.prices.length} prices`);
  if (priceDigest(file.prices) !== file.sha256) problems.push("checksum does not match (the file was edited or damaged)");
  const seen = new Set<string>();
  for (const p of file.prices) {
    if (seen.has(p.serviceId)) problems.push(`${p.serviceId}: listed twice`);
    seen.add(p.serviceId);
  }
  if (problems.length) throw new PriceFileError(problems);
  return file;
}

function entryProblems(p: PriceEntry, service: { category: string; origin: string; archivedAt: Date | null } | undefined) {
  const out: string[] = [];
  if (!service) return [`${p.serviceId}: no such service (run db:seed first)`];
  if (service.origin !== "catalog") out.push(`${p.serviceId}: not a standard catalog service`);
  if (service.archivedAt) out.push(`${p.serviceId}: archived`);
  if (!modelsFor(service.category as ServiceCategory).includes(p.pricingModel as PricingModel)) out.push(`${p.serviceId}: pricing model ${p.pricingModel} doesn't fit a ${service.category} service`);
  if (p.costMicros > p.priceMicros) out.push(`${p.serviceId}: selling price is below the cost`);
  if (p.minQty !== null && p.maxQty !== null && p.maxQty <= p.minQty) out.push(`${p.serviceId}: maximum must be above the minimum`);
  if (p.pricingModel === "per1000" || p.pricingModel === "unit") {
    const floor = minimumChargeableQuantity(p.pricingModel, p.priceMicros);
    if ((p.minQty ?? 1) < floor) out.push(`${p.serviceId}: the minimum order would cost less than a cent (minimum must be at least ${floor})`);
  }
  return out;
}

const same = (p: PriceEntry, v: Latest | undefined) =>
  !!v && v.pricing_model === p.pricingModel && Number(v.cost_micros) === p.costMicros && Number(v.price_micros) === p.priceMicros && v.min_qty === p.minQty && v.max_qty === p.maxQty;

export interface ImportResult {
  created: string[];
  unchanged: string[];
  purchasableBefore: number;
  purchasableAfter: number;
  dryRun: boolean;
}

const purchasableCount = async (db: Executor) => Number((await db.execute<{ n: string }>(sql`select count(*)::text as n from purchasable_services`)).rows[0]!.n);

/**
 * Applies a verified price file. Every entry is checked against the same rules the admin editor enforces before
 * anything is written; one bad entry rejects the whole file. `dryRun` reports what would change and writes nothing.
 */
export async function importPrices(db: Db, file: PriceFile, options: { dryRun?: boolean; now?: Date } = {}): Promise<ImportResult> {
  const now = options.now ?? new Date();
  return db.transaction(async (tx) => {
    const rows = await tx.select({ id: services.id, category: services.category, origin: services.origin, archivedAt: services.archivedAt }).from(services);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const problems = file.prices.flatMap((p) => entryProblems(p, byId.get(p.serviceId)));
    if (problems.length) throw new PriceFileError(problems);

    const purchasableBefore = await purchasableCount(tx);
    const latest = await latestVersions(tx);
    const result: ImportResult = { created: [], unchanged: [], purchasableBefore, purchasableAfter: purchasableBefore, dryRun: Boolean(options.dryRun) };
    for (const p of file.prices) {
      const before = latest.get(p.serviceId);
      if (same(p, before)) {
        result.unchanged.push(p.serviceId);
        continue;
      }
      result.created.push(p.serviceId);
      if (options.dryRun) continue;
      const [row] = await tx
        .insert(servicePriceVersions)
        .values({ serviceId: p.serviceId, pricingModel: p.pricingModel, costMicros: p.costMicros, priceMicros: p.priceMicros, minQty: p.minQty, maxQty: p.maxQty, effectiveFrom: now, createdBy: null })
        .returning({ id: servicePriceVersions.id });
      await tx
        .update(services)
        .set({ minQty: p.minQty, maxQty: p.maxQty, version: sql`${services.version} + 1`, updatedAt: now })
        .where(eq(services.id, p.serviceId));
      await audit(tx, {
        actorType: "system",
        action: "service.price_versioned",
        targetType: "service",
        targetId: p.serviceId,
        before: before ? { pricingModel: before.pricing_model, priceMicros: Number(before.price_micros), minQty: before.min_qty, maxQty: before.max_qty } : null,
        after: { priceVersionId: row!.id, pricingModel: p.pricingModel, priceMicros: p.priceMicros, minQty: p.minQty, maxQty: p.maxQty, basis: `price import ${file.sha256.slice(0, 12)} (exported ${file.exportedAt})` },
      });
    }
    result.purchasableAfter = await purchasableCount(tx);
    // Prices alone must never open a service for ordering; if they somehow did, nothing is kept.
    if (result.purchasableAfter !== purchasableBefore) throw new PriceFileError([`purchasable services changed from ${purchasableBefore} to ${result.purchasableAfter}`]);
    return result;
  });
}
