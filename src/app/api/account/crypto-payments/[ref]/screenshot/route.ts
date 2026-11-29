import { requireCustomer } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { route } from "@/server/http";
import { getOwnEvidence } from "@/server/payments/crypto/payments";

const headers = (mime: string, sha256: string) => ({
  "content-type": mime,
  "cache-control": "private, no-store",
  etag: `"${sha256}"`,
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox",
  "cross-origin-resource-policy": "same-origin",
  "x-robots-tag": "noindex",
});

/** The customer's own payment screenshot. Anyone else's is reported as not found. Never cached. */
export const GET = route<{ params: Promise<{ ref: string }> }>(async (_request, { params }) => {
  const actor = await requireCustomer();
  const row = await getOwnEvidence(getDb(), actor.customerId, (await params).ref);
  if (!row) return new Response("Not found", { status: 404, headers: { "cache-control": "private, no-store" } });
  return new Response(new Uint8Array(row.bytes), { headers: headers(row.mime, row.sha256) });
});
