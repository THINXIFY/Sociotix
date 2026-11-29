import "server-only";
import { and, asc, count, desc, eq, ilike, isNotNull, isNull, or, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { COUNTRIES, TIMEZONES, validateProfile } from "@/lib/account";
import { cleanChoices, type OnboardingPrefs, type OnboardingState } from "@/lib/onboarding";
import { audit } from "../audit";
import type { Db, Executor } from "../db/client";
import { accountBalances, customerFlags, customerPreferences, customers, ledgerAccounts, orders, users } from "../db/schema";
import { DATE_FORMAT, DISPLAY_CURRENCY } from "../db/schema/enums";
import { AppError, errors } from "../errors";

import { loadReporting } from "../settings/reporting";
import { walletSummary } from "../wallet/wallet";

/**
 * Real customer profiles. Customers read and edit only their own record
 * (the id always comes from the session); staff read through permission
 * checks in the route layer. Nothing here is fabricated: every figure comes
 * from a stored record.
 */

export interface CustomerProfile {
  accountRef: string;
  email: string;
  emailVerified: boolean;
  firstName: string;
  lastName: string;
  displayName: string;
  phone: string;
  country: string;
  accountType: "personal" | "business";
  businessName: string;
  website: string;
  createdAt: string;
}

export async function getOwnProfile(db: Executor, customerId: string): Promise<CustomerProfile> {
  const [row] = await db
    .select({ c: customers, email: users.email, verified: users.emailVerifiedAt })
    .from(customers)
    .innerJoin(users, eq(users.id, customers.userId))
    .where(eq(customers.id, customerId))
    .limit(1);
  if (!row) throw errors.notFound("Your profile");
  const { c } = row;
  return {
    accountRef: c.accountRef,
    email: row.email,
    emailVerified: Boolean(row.verified),
    firstName: c.firstName,
    lastName: c.lastName,
    displayName: c.displayName ?? c.firstName,
    phone: c.phone ?? "",
    country: c.country ?? "",
    accountType: c.accountType === "business" ? "business" : "personal",
    businessName: c.businessName ?? "",
    website: c.website ?? "",
    createdAt: c.createdAt.toISOString(),
  };
}

export const profileInputSchema = z
  .object({
    firstName: z.string().max(80),
    lastName: z.string().max(80),
    displayName: z.string().max(80),
    phone: z.string().max(40).default(""),
    country: z.string().max(80).default(""),
    accountType: z.enum(["personal", "business"]),
    businessName: z.string().max(120).default(""),
    website: z.string().max(200).default(""),
  })
  .strict();

/** Updates the permitted profile fields. Email changes are not allowed here (they need re-verification). */
export async function updateOwnProfile(db: Db, actor: { userId: string; customerId: string }, raw: unknown, client: { ip?: string | null; userAgent?: string | null } = {}) {
  const input = profileInputSchema.parse(raw);
  const current = await getOwnProfile(db, actor.customerId);
  const problems = validateProfile({
    firstName: input.firstName,
    lastName: input.lastName,
    displayName: input.displayName,
    email: current.email,
    phone: input.phone,
    country: input.country,
    timezone: "UTC",
    accountType: input.accountType,
    business: { name: input.businessName, website: input.website, country: input.country, reference: "" },
  });
  const first = Object.entries(problems).find(([, v]) => v);
  if (first) throw new AppError("VALIDATION_FAILED", first[1]!, { details: { field: first[0] === "businessName" ? "businessName" : first[0] } });
  if (input.country && !COUNTRIES.includes(input.country)) throw new AppError("VALIDATION_FAILED", "Choose a country from the list.", { details: { field: "country" } });

  const business = input.accountType === "business";
  await db.transaction(async (tx) => {
    await tx
      .update(customers)
      .set({
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim(),
        displayName: input.displayName.trim(),
        phone: input.phone.trim() || null,
        country: input.country || null,
        accountType: input.accountType,
        businessName: business ? input.businessName.trim() : null,
        website: business ? input.website.trim() || null : null,
        updatedAt: new Date(),
      })
      .where(eq(customers.id, actor.customerId));
    await tx.update(users).set({ name: input.displayName.trim().slice(0, 80), updatedAt: new Date() }).where(eq(users.id, actor.userId));
    await audit(tx, { actorUserId: actor.userId, actorType: "customer", action: "customer.profile_updated", targetType: "customer", targetId: actor.customerId, ip: client.ip, userAgent: client.userAgent });
  });
  return getOwnProfile(db, actor.customerId);
}

/* Preferences --------------------------------------------------------------- */

export const preferencesSchema = z
  .object({
    displayCurrency: z.enum(DISPLAY_CURRENCY),
    timezone: z.string().refine((v) => TIMEZONES.some((t) => t.id === v), "Choose a time zone from the list."),
    dateFormat: z.enum(DATE_FORMAT),
    reduceMotion: z.boolean(),
  })
  .strict();

export async function getPreferences(db: Executor, customerId: string) {
  const [p] = await db.select().from(customerPreferences).where(eq(customerPreferences.customerId, customerId)).limit(1);
  return {
    language: p?.language ?? "en",
    displayCurrency: (p?.displayCurrency ?? "USD") as (typeof DISPLAY_CURRENCY)[number],
    timezone: p?.timezone ?? "UTC",
    dateFormat: (p?.dateFormat ?? "mdy") as (typeof DATE_FORMAT)[number],
    reduceMotion: p?.reduceMotion ?? false,
  };
}

export async function updatePreferences(db: Db, actor: { userId: string; customerId: string }, raw: unknown) {
  const input = preferencesSchema.parse(raw);
  await db
    .insert(customerPreferences)
    .values({ customerId: actor.customerId, ...input })
    .onConflictDoUpdate({ target: customerPreferences.customerId, set: { ...input, updatedAt: new Date() } });
  return getPreferences(db, actor.customerId);
}

/* Onboarding ---------------------------------------------------------------- */

/** The customer's own onboarding choices. No stored row yet means a new customer who hasn't seen the welcome flow. */
export async function getOnboarding(db: Executor, customerId: string): Promise<OnboardingPrefs> {
  const [p] = await db
    .select({ state: customerPreferences.onboarding, interests: customerPreferences.interests, platforms: customerPreferences.platforms })
    .from(customerPreferences)
    .where(eq(customerPreferences.customerId, customerId))
    .limit(1);
  const { interests, platforms } = cleanChoices({ interests: p?.interests, platforms: p?.platforms });
  return { state: (p?.state as OnboardingState | null) ?? null, interests, platforms };
}

export const onboardingSchema = z
  .object({
    /** "complete" saves the choices; "skip" only records that the flow was dismissed. */
    action: z.enum(["complete", "skip"]),
    interests: z.array(z.string().max(20)).max(10).optional(),
    platforms: z.array(z.string().max(40)).max(30).optional(),
  })
  .strict();

/** Saves for the signed-in customer only; the body can't name another account. Skipping keeps any earlier choices. */
export async function saveOnboarding(db: Db, customerId: string, raw: unknown) {
  const input = onboardingSchema.parse(raw);
  const now = new Date();
  if (input.action === "complete") {
    const row = { ...cleanChoices({ interests: input.interests, platforms: input.platforms }), onboarding: "completed", onboardedAt: now };
    await db
      .insert(customerPreferences)
      .values({ customerId, ...row })
      .onConflictDoUpdate({ target: customerPreferences.customerId, set: { ...row, updatedAt: now } });
  } else {
    // Closing the flow later (from Settings) never undoes a finished one.
    await db
      .insert(customerPreferences)
      .values({ customerId, onboarding: "skipped", onboardedAt: now })
      .onConflictDoUpdate({
        target: customerPreferences.customerId,
        set: { onboarding: sql`case when ${customerPreferences.onboarding} = 'completed' then 'completed' else 'skipped' end`, onboardedAt: sql`coalesce(${customerPreferences.onboardedAt}, ${now})`, updatedAt: now },
      });
  }
  return getOnboarding(db, customerId);
}

/* Staff directory ----------------------------------------------------------- */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = z
  .string()
  .regex(DAY, "Use a YYYY-MM-DD date.")
  // Round-trip, because JavaScript quietly turns Feb 31 into Mar 3.
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }, "That date doesn't exist.");

const filterShape = {
  q: z.string().trim().max(80).optional().default(""),
  verified: z.enum(["yes", "no"]).optional(),
  status: z.enum(["active", "locked", "disabled"]).optional(),
  /** Joined on or after this day (in the reporting timezone). */
  from: day.optional(),
  /** Joined on or before this day (in the reporting timezone). */
  to: day.optional(),
  sort: z.enum(["newest", "oldest", "name", "balance", "orders"]).optional().default("newest"),
};
const datesInOrder = (v: { from?: string; to?: string }) => !v.from || !v.to || v.from <= v.to;

export const directoryQuerySchema = z
  .object({
    ...filterShape,
    page: z.coerce.number().int().min(1).max(1000).optional().default(1),
    pageSize: z.coerce.number().int().min(1).max(100).optional().default(20),
  })
  .refine(datesInOrder, { message: "The start date is after the end date.", path: ["from"] });

const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

const balanceSql = sql<number>`coalesce((select b.balance_cents from ${accountBalances} b join ${ledgerAccounts} a on a.id = b.account_id where a.code = 'wallet:' || lower(${customers.id}::text)), 0)::bigint`.mapWith(Number);
const orderCountSql = sql<number>`(select count(*) from ${orders} o where o.customer_id = ${customers.id})::int`.mapWith(Number);
const lastSignInSql = sql<string | null>`(select max(l.at) from audit_log l where l.actor_user_id = ${users.id} and l.action = 'auth.login')`;

type Filters = { q: string; verified?: "yes" | "no"; status?: "active" | "locked" | "disabled"; from?: string; to?: string };

/** The WHERE clause shared by the directory and the export, so a download always matches what's on screen. */
async function directoryWhere(db: Executor, q: Filters) {
  const conds: SQL[] = [];
  for (const term of q.q.split(/\s+/).filter(Boolean).slice(0, 5)) {
    const p = `%${likeEscape(term)}%`;
    conds.push(or(ilike(customers.firstName, p), ilike(customers.lastName, p), ilike(customers.displayName, p), ilike(users.email, p), ilike(customers.publicRef, p), ilike(customers.accountRef, p), ilike(customers.businessName, p), ilike(customers.phone, p))!);
  }
  if (q.verified === "yes") conds.push(isNotNull(users.emailVerifiedAt));
  if (q.verified === "no") conds.push(isNull(users.emailVerifiedAt));
  if (q.status) conds.push(eq(users.status, q.status));
  if (q.from || q.to) {
    // Days are whole days in the reporting timezone (the same days Overview and Reports use).
    const { timezone } = await loadReporting(db);
    if (q.from) conds.push(sql`${customers.createdAt} >= ((${q.from}::date)::timestamp at time zone ${timezone})`);
    if (q.to) conds.push(sql`${customers.createdAt} < ((${q.to}::date + 1)::timestamp at time zone ${timezone})`);
  }
  return conds.length ? and(...conds) : undefined;
}

const orderBy = (sort: z.infer<typeof directoryQuerySchema>["sort"]) =>
  sort === "name"
    ? [asc(customers.firstName), asc(customers.lastName), asc(customers.id)]
    : sort === "oldest"
      ? [asc(customers.createdAt), asc(customers.id)]
      : sort === "balance"
        ? [desc(balanceSql), desc(customers.createdAt)]
        : sort === "orders"
          ? [desc(orderCountSql), desc(customers.createdAt)]
          : [desc(customers.createdAt), desc(customers.id)];

export async function listCustomers(db: Db, raw: z.input<typeof directoryQuerySchema>) {
  const q = directoryQuerySchema.parse(raw);
  const where = await directoryWhere(db, q);
  const [{ total }] = await db.select({ total: count() }).from(customers).innerJoin(users, eq(users.id, customers.userId)).where(where);
  const rows = await db
    .select({
      id: customers.id,
      publicRef: customers.publicRef,
      accountRef: customers.accountRef,
      firstName: customers.firstName,
      lastName: customers.lastName,
      displayName: customers.displayName,
      country: customers.country,
      accountType: customers.accountType,
      createdAt: customers.createdAt,
      email: users.email,
      verified: users.emailVerifiedAt,
      status: users.status,
      balanceCents: balanceSql,
      orderCount: orderCountSql,
      lastSignInAt: lastSignInSql,
    })
    .from(customers)
    .innerJoin(users, eq(users.id, customers.userId))
    .where(where)
    .orderBy(...orderBy(q.sort))
    .limit(q.pageSize)
    .offset((q.page - 1) * q.pageSize);
  return {
    items: rows.map((r) => ({
      publicRef: r.publicRef,
      accountRef: r.accountRef,
      name: r.displayName || `${r.firstName} ${r.lastName}`.trim(),
      email: r.email,
      country: r.country,
      accountType: r.accountType,
      createdAt: r.createdAt.toISOString(),
      emailVerified: Boolean(r.verified),
      status: r.status,
      balanceCents: r.balanceCents,
      orderCount: r.orderCount,
      lastSignInAt: r.lastSignInAt ? new Date(r.lastSignInAt).toISOString() : null,
    })),
    total,
    page: q.page,
    pageSize: q.pageSize,
    pages: Math.max(1, Math.ceil(total / q.pageSize)),
  };
}

/** Headline figures for the directory: all customers, regardless of filters. */
export async function customerStats(db: Db) {
  const [r] = await db
    .execute<{ total: string; verified: string; new30: string; new7: string; with_orders: string; restricted: string; balances: string | null }>(
      sql`select count(*)::text as total,
                 count(*) filter (where u.email_verified_at is not null)::text as verified,
                 count(*) filter (where c.created_at >= now() - interval '30 days')::text as new30,
                 count(*) filter (where c.created_at >= now() - interval '7 days')::text as new7,
                 count(*) filter (where exists (select 1 from orders o where o.customer_id = c.id))::text as with_orders,
                 count(*) filter (where u.status <> 'active')::text as restricted,
                 (select coalesce(sum(b.balance_cents), 0) from account_balances b join ledger_accounts a on a.id = b.account_id where a.code like 'wallet:%')::text as balances
            from customers c join users u on u.id = c.user_id`,
    )
    .then((x) => x.rows);
  return {
    total: Number(r?.total ?? 0),
    verified: Number(r?.verified ?? 0),
    new30: Number(r?.new30 ?? 0),
    new7: Number(r?.new7 ?? 0),
    withOrders: Number(r?.with_orders ?? 0),
    restricted: Number(r?.restricted ?? 0),
    balancesCents: Number(r?.balances ?? 0),
  };
}

/* Export -------------------------------------------------------------------- */

export const EXPORT_MAX_CUSTOMERS = 50_000;
export const exportQuerySchema = z
  .object({ ...filterShape, format: z.enum(["csv", "xlsx", "json"]).default("csv") })
  .refine(datesInOrder, { message: "The start date is after the end date.", path: ["from"] });

export type ExportColumn = { key: string; label: string; kind: "text" | "number" | "money" | "date" | "bool" };
/** Every column in a customer export. Nothing secret (no password hashes, tokens or second-step data). */
export const EXPORT_COLUMNS: ExportColumn[] = [
  { key: "customerId", label: "Customer ID", kind: "text" },
  { key: "accountId", label: "Account ID", kind: "text" },
  { key: "firstName", label: "First name", kind: "text" },
  { key: "lastName", label: "Last name", kind: "text" },
  { key: "displayName", label: "Display name", kind: "text" },
  { key: "email", label: "Email", kind: "text" },
  { key: "emailVerified", label: "Email verified", kind: "bool" },
  { key: "status", label: "Status", kind: "text" },
  { key: "phone", label: "Phone", kind: "text" },
  { key: "country", label: "Country", kind: "text" },
  { key: "accountType", label: "Account type", kind: "text" },
  { key: "businessName", label: "Business name", kind: "text" },
  { key: "website", label: "Website", kind: "text" },
  { key: "walletBalance", label: "Wallet balance (USD)", kind: "money" },
  { key: "orders", label: "Orders", kind: "number" },
  { key: "joinedAt", label: "Joined (UTC)", kind: "date" },
  { key: "emailVerifiedAt", label: "Email verified at (UTC)", kind: "date" },
  { key: "lastSignInAt", label: "Last sign-in (UTC)", kind: "date" },
];
export type ExportRow = Record<string, string | number | boolean | null>;

/** All customers matching the filters, in directory order, for a download. Refuses more than EXPORT_MAX_CUSTOMERS. */
export async function exportCustomers(db: Db, raw: z.input<typeof exportQuerySchema>) {
  const q = exportQuerySchema.parse(raw);
  const where = await directoryWhere(db, q);
  const rows = await db
    .select({
      publicRef: customers.publicRef,
      accountRef: customers.accountRef,
      firstName: customers.firstName,
      lastName: customers.lastName,
      displayName: customers.displayName,
      email: users.email,
      verifiedAt: users.emailVerifiedAt,
      status: users.status,
      phone: customers.phone,
      country: customers.country,
      accountType: customers.accountType,
      businessName: customers.businessName,
      website: customers.website,
      balanceCents: balanceSql,
      orderCount: orderCountSql,
      createdAt: customers.createdAt,
      lastSignInAt: lastSignInSql,
    })
    .from(customers)
    .innerJoin(users, eq(users.id, customers.userId))
    .where(where)
    .orderBy(...orderBy(q.sort))
    .limit(EXPORT_MAX_CUSTOMERS + 1);
  if (rows.length > EXPORT_MAX_CUSTOMERS) throw new AppError("VALIDATION_FAILED", `That's more than ${EXPORT_MAX_CUSTOMERS.toLocaleString("en-US")} customers. Narrow the dates or filters and export in parts.`);
  const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);
  const items: ExportRow[] = rows.map((r) => ({
    customerId: r.publicRef,
    accountId: r.accountRef,
    firstName: r.firstName,
    lastName: r.lastName,
    displayName: r.displayName || `${r.firstName} ${r.lastName}`.trim(),
    email: r.email,
    emailVerified: Boolean(r.verifiedAt),
    status: r.status,
    phone: r.phone,
    country: r.country,
    accountType: r.accountType,
    businessName: r.businessName,
    website: r.website,
    walletBalance: r.balanceCents / 100,
    orders: r.orderCount,
    joinedAt: iso(r.createdAt),
    emailVerifiedAt: iso(r.verifiedAt),
    lastSignInAt: iso(r.lastSignInAt),
  }));
  const { q: search, verified, status, from, to, sort, format } = q;
  return { rows: items, format, filters: { q: search || undefined, verified, status, from, to, sort } };
}

export async function getCustomerForStaff(db: Db, publicRef: string) {
  if (!/^CUS-[A-Z0-9]{1,20}$/.test(publicRef)) return null;
  const [row] = await db.select({ c: customers, u: users }).from(customers).innerJoin(users, eq(users.id, customers.userId)).where(eq(customers.publicRef, publicRef)).limit(1);
  if (!row) return null;
  const { c, u } = row;
  const [wallet, [{ orderCount }], [{ openFlags }], [last]] = await Promise.all([
    walletSummary(db, c.id),
    db.select({ orderCount: count() }).from(orders).where(eq(orders.customerId, c.id)),
    db.select({ openFlags: count() }).from(customerFlags).where(and(eq(customerFlags.customerId, c.id), isNull(customerFlags.resolvedAt))),
    db.execute<{ at: string | null }>(sql`select max(at) as at from audit_log where actor_user_id = ${u.id} and action = 'auth.login'`).then((r) => r.rows),
  ]);
  return {
    publicRef: c.publicRef,
    accountRef: c.accountRef,
    name: c.displayName || `${c.firstName} ${c.lastName}`.trim(),
    firstName: c.firstName,
    lastName: c.lastName,
    email: u.email,
    emailVerified: Boolean(u.emailVerifiedAt),
    status: u.status,
    phone: c.phone,
    country: c.country,
    accountType: c.accountType,
    businessName: c.businessName,
    website: c.website,
    createdAt: c.createdAt.toISOString(),
    lastSignInAt: last?.at ? new Date(last.at).toISOString() : null,
    wallet,
    orderCount,
    openFlags,
  };
}

/* Signed-in customer snapshot ----------------------------------------------- */

/** Everything the live dashboard shell needs for the signed-in customer, from stored records only. */
export async function accountSnapshot(db: Executor, customerId: string) {
  const [profile, wallet, preferences, onboarding, [{ n }]] = await Promise.all([
    getOwnProfile(db, customerId),
    walletSummary(db, customerId),
    getPreferences(db, customerId),
    getOnboarding(db, customerId),
    db.select({ n: count() }).from(orders).where(eq(orders.customerId, customerId)),
  ]);
  return { profile, wallet, preferences, onboarding, orderCount: Number(n) };
}
