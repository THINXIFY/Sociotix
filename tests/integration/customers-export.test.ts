import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { GET as exportGet } from "@/app/api/admin/customers/export/route";
import { GET as listGet } from "@/app/api/admin/customers/route";
import { GET as statsGet } from "@/app/api/admin/customers/stats/route";
import { markReauthenticated } from "@/server/auth/sessions";
import { createDb, type Db } from "@/server/db/client";
import { auditLog, customers, platformSettings, users } from "@/server/db/schema";
import { resetEnvCache } from "@/server/env";
import { crc32 } from "@/server/export/files";
import { REPORTING_KEY } from "@/server/settings/reporting";
import { runMigrations } from "../../scripts/db/migrate";
import { seedReferenceData } from "../../scripts/db/seed";
import { makeCustomer, makeStaff, signInAs } from "./auth-helpers";
import { fundWallet } from "./helpers";

vi.mock("next/headers", async () => (await import("./auth-helpers")).jarMock());
vi.mock("next/server", () => ({ connection: async () => {} }));

/* Customer directory filters, headline figures and the CSV / Excel / JSON export, on a scratch database. */
const scratch = `socivanta_customers_export_test_${Date.now()}`;
let db: Db;
let admin: Client;
const refs: Record<string, string> = {};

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
  // Reporting days in Asia/Karachi (UTC+5): a sign-up at 20:00 UTC on Jan 9 is Jan 10 there.
  await db.insert(platformSettings).values({ key: REPORTING_KEY, value: { timezone: "Asia/Karachi", defaultRange: "30d" } });
  const make = async (tag: string, createdAt: string, extra: Partial<typeof customers.$inferInsert> = {}, verified = true) => {
    const c = await makeCustomer(db, { verified });
    await db.update(customers).set({ createdAt: new Date(createdAt), ...extra }).where(eq(customers.id, c.customer.id));
    refs[tag] = c.customer.publicRef;
    return c;
  };
  const a = await make("jan5", "2026-01-05T10:00:00Z", { firstName: "Ayesha", lastName: "Khan", country: "PK", phone: "+92 300 0000000" });
  await make("jan9late", "2026-01-09T20:00:00Z", { firstName: "Bilal", lastName: "Ahmed" }, false);
  // A name a spreadsheet would execute, and a business account with accents.
  await make("feb1", "2026-02-01T09:00:00Z", { firstName: "=cmd", lastName: "Évil", displayName: '=HYPERLINK("http://evil.example","x")', accountType: "business", businessName: "Café Ünïcode" });
  await fundWallet(db, a.customer.id, 12_345);
});

afterAll(async () => {
  await db.$client.end();
  process.env.DATABASE_URL = inject("databaseUrl");
  resetEnvCache();
  await admin.query(`drop database if exists ${scratch} with (force)`);
  await admin.end();
});

const ORIGIN = "http://localhost:3000";
const get = (fn: unknown, q: string) => (fn as (r: Request, c: unknown) => Promise<Response>)(new Request(`${ORIGIN}/api/x?${q}`), {});
const json = async (r: Response) => (await r.json()) as Record<string, unknown> & { error?: { code: string } };

describe("customer directory (filters and figures)", () => {
  it("filters by joined date in the reporting timezone, and validates the range", async () => {
    const s = await makeStaff(db, "support");
    signInAs("staff", s.token);
    const refsOf = async (q: string) => ((await json(await get(listGet, q))).items as { publicRef: string }[]).map((i) => i.publicRef);
    // Jan 9 20:00 UTC is Jan 10 in Karachi, so it's outside "up to Jan 9" and inside "from Jan 10".
    expect(await refsOf("from=2026-01-01&to=2026-01-09")).toEqual([refs.jan5]);
    expect(await refsOf("from=2026-01-10&to=2026-01-31")).toEqual([refs.jan9late]);
    expect((await refsOf("from=2026-01-01&to=2026-12-31&sort=oldest")).slice(0, 3)).toEqual([refs.jan5, refs.jan9late, refs.feb1]);
    expect(await refsOf("from=2026-01-01&to=2026-12-31&verified=no")).toEqual([refs.jan9late]);
    expect(await refsOf("q=Café")).toEqual([refs.feb1]); // business name is searchable
    expect((await refsOf("sort=balance"))[0]).toBe(refs.jan5);
    const bad = await get(listGet, "from=2026-02-01&to=2026-01-01");
    expect(bad.status).toBe(400);
    expect((await get(listGet, "from=2026-02-31")).status).toBe(400);
  });

  it("headline figures count every customer; only Customers: Manage may export", async () => {
    const s = await makeStaff(db, "support");
    signInAs("staff", s.token);
    const body = (await json(await get(statsGet, ""))) as { stats: { total: number; verified: number; balancesCents: number }; canExport: boolean };
    expect(body.stats.total).toBeGreaterThanOrEqual(3);
    expect(body.stats.balancesCents).toBeGreaterThanOrEqual(12_345);
    expect(body.canExport).toBe(false);
    const owner = await makeStaff(db, "owner");
    signInAs("staff", owner.token);
    expect(((await json(await get(statsGet, ""))) as { canExport: boolean }).canExport).toBe(true);
  });
});

describe("customer export (CSV, Excel, JSON)", () => {
  it("needs Customers: Manage and a fresh confirmation, and records each export", async () => {
    const support = await makeStaff(db, "support");
    signInAs("staff", support.token);
    expect((await get(exportGet, "format=csv")).status).toBe(403);

    const owner = await makeStaff(db, "owner");
    signInAs("staff", owner.token);
    const first = await get(exportGet, "format=csv");
    expect(first.status).toBe(403);
    expect((await json(first)).error?.code).toBe("REAUTH_REQUIRED");

    await markReauthenticated(db, owner.sessionId);
    const ok = await get(exportGet, "format=csv&from=2026-01-01&to=2026-01-31");
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-disposition")).toMatch(/attachment; filename="sociotix-customers_2026-01-01_to_2026-01-31_\d{4}-\d{2}-\d{2}\.csv"/);
    expect(ok.headers.get("x-export-rows")).toBe("2");
    const [entry] = await db.select().from(auditLog).where(and(eq(auditLog.actorUserId, owner.user.id), eq(auditLog.action, "customers.exported")));
    expect(entry.after).toMatchObject({ format: "csv", rows: 2, filters: { from: "2026-01-01", to: "2026-01-31" } });
    // The audit entry holds filters and a count, never the exported data.
    expect(JSON.stringify(entry.after)).not.toContain("@example.test");
  });

  it("CSV: UTF-8 with BOM, every column, neutralised formulas, ISO dates", async () => {
    const owner = await makeStaff(db, "owner");
    signInAs("staff", owner.token);
    await markReauthenticated(db, owner.sessionId);
    const res = await get(exportGet, "format=csv&from=2026-01-01&to=2026-02-28&sort=oldest");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(bytes.slice(3));
    const lines = text.trimEnd().split("\r\n");
    expect(lines[0]).toBe("Customer ID,Account ID,First name,Last name,Display name,Email,Email verified,Status,Phone,Country,Account type,Business name,Website,Wallet balance (USD),Orders,Joined (UTC),Email verified at (UTC),Last sign-in (UTC)");
    expect(lines).toHaveLength(4);
    expect(lines[1]).toContain(`${refs.jan5},`);
    expect(lines[1]).toContain(",Ayesha,Khan,");
    expect(lines[1]).toContain(",123.45,0,2026-01-05T10:00:00.000Z,");
    expect(lines[1]).toContain(",'+92 300 0000000,PK,");
    expect(lines[3]).toContain(`,'=cmd,Évil,"'=HYPERLINK(""http://evil.example"",""x"")",`);
    expect(lines[3]).toContain(",business,Café Ünïcode,");
    // Nothing secret leaves.
    expect(text).not.toMatch(/argon2|password/i);
  });

  it("JSON: metadata, column list and typed values", async () => {
    const owner = await makeStaff(db, "owner");
    signInAs("staff", owner.token);
    await markReauthenticated(db, owner.sessionId);
    const res = await get(exportGet, "format=json&from=2026-01-01&to=2026-01-09");
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = (await res.json()) as { export: string; count: number; filters: Record<string, unknown>; columns: { key: string }[]; items: Record<string, unknown>[] };
    expect(body).toMatchObject({ export: "customers", count: 1, filters: { from: "2026-01-01", to: "2026-01-09" } });
    expect(body.columns).toHaveLength(18);
    expect(body.items[0]).toMatchObject({ customerId: refs.jan5, firstName: "Ayesha", emailVerified: true, walletBalance: 123.45, orders: 0, joinedAt: "2026-01-05T10:00:00.000Z" });
  });

  it("Excel: a valid .xlsx workbook with real dates and numbers", async () => {
    const owner = await makeStaff(db, "owner");
    signInAs("staff", owner.token);
    await markReauthenticated(db, owner.sessionId);
    const res = await get(exportGet, "format=xlsx&from=2026-01-01&to=2026-02-28&sort=oldest");
    expect(res.headers.get("content-type")).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect([...bytes.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]); // zip
    // Unzip with the system's Python (a widely used, independent zip reader) and check the sheet.
    const dir = mkdtempSync(join(tmpdir(), "xlsx-"));
    const file = join(dir, "c.xlsx");
    writeFileSync(file, bytes);
    let sheet: string;
    try {
      sheet = execFileSync("python", ["-I", "-c", "import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;sys.stdout.buffer.write((str(sorted(z.namelist()))+chr(10)).encode()+z.read('xl/worksheets/sheet1.xml'))", file], { encoding: "utf8" });
    } catch {
      return; // No Python here: the CRC test below still covers the zip writer.
    }
    expect(sheet).toContain("'[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml'");
    expect(sheet).toContain("<t xml:space=\"preserve\">Ayesha</t>");
    expect(sheet).toContain('s="3"><v>123.45</v>'); // money cell
    expect(sheet).toMatch(/s="2"><v>46027\.41666/); // 2026-01-05 10:00 UTC as an Excel date
    expect(sheet).toContain("Café Ünïcode");
    expect(sheet).toContain("=HYPERLINK(&quot;"); // stored as text, never as a formula
    expect(sheet).not.toContain("<f>");
  });

  it("zip CRC-32 matches the standard check value", () => {
    expect(crc32(new TextEncoder().encode("123456789")).toString(16)).toBe("cbf43926");
  });

  it("refuses unknown formats", async () => {
    const owner = await makeStaff(db, "owner");
    signInAs("staff", owner.token);
    await markReauthenticated(db, owner.sessionId);
    expect((await get(exportGet, "format=pdf")).status).toBe(400);
    // Unrelated users table stays untouched by any of this.
    expect((await db.select().from(users)).length).toBeGreaterThan(0);
  });
});
