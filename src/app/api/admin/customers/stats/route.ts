import { requireStaff } from "@/server/auth";
import { allows } from "@/server/auth/permissions";
import { customerStats } from "@/server/customers/customers";
import { getDb } from "@/server/db/client";
import { privateJson, route } from "@/server/http";

/** Headline customer figures (Customers: View), plus whether this person may export. */
export const GET = route(async () => {
  const actor = await requireStaff("customers:view");
  return privateJson({ stats: await customerStats(getDb()), canExport: allows(actor.context.access!, "customers:manage") });
});
