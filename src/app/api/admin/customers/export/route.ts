import { clientInfo, requireStaff } from "@/server/auth";
import { hit } from "@/server/auth/rate-limit";
import { requireRecentReauth } from "@/server/auth/staff";
import { audit } from "@/server/audit";
import { EXPORT_COLUMNS, exportCustomers } from "@/server/customers/customers";
import { getDb } from "@/server/db/client";
import { AppError } from "@/server/errors";
import { toCsv, toJson, toXlsx } from "@/server/export/files";
import { route } from "@/server/http";

const RATE = { limit: 10, windowSeconds: 600 };
const TYPES = {
  csv: "text/csv; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  json: "application/json; charset=utf-8",
} as const;

/**
 * Download customers as CSV, Excel or JSON, with the same filters as the directory plus a joined-date range.
 * A bulk copy of personal data, so: Customers: Manage, a fresh password + PIN/code confirmation, a per-person
 * rate limit, a size cap, and an audit entry (filters and row count, never the data itself).
 */
export const GET = route(async (request) => {
  const actor = await requireStaff("customers:manage");
  requireRecentReauth(actor.context.session);
  const db = getDb();
  const params = Object.fromEntries([...new URL(request.url).searchParams.entries()].filter(([, v]) => v !== ""));
  const limit = await hit(db, "customer-export", actor.userId, RATE);
  if (!limit.ok) throw new AppError("RATE_LIMITED", `You've exported customers several times recently. Please try again in ${Math.ceil(limit.retryAfter / 60)} minutes.`);
  const { rows, format, filters } = await exportCustomers(db, params);

  const stamp = new Date().toISOString().slice(0, 10);
  const range = filters.from || filters.to ? `_${filters.from ?? "start"}_to_${filters.to ?? stamp}` : "";
  const filename = `sociotix-customers${range}_${stamp}.${format}`;
  const generatedAt = new Date().toISOString();
  const body =
    format === "xlsx"
      ? toXlsx("Customers", EXPORT_COLUMNS, rows)
      : format === "json"
        ? toJson({ export: "customers", generatedAt, timezoneOfDates: "UTC", filters }, EXPORT_COLUMNS, rows)
        : toCsv(EXPORT_COLUMNS, rows);

  const client = await clientInfo();
  await audit(db, { actorUserId: actor.userId, actorType: "staff", action: "customers.exported", targetType: "customer", targetId: null, after: { format, filters, rows: rows.length }, ip: client.ip, userAgent: client.userAgent });

  return new Response(body as BodyInit, {
    headers: {
      "content-type": TYPES[format],
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "x-export-rows": String(rows.length),
    },
  });
});
