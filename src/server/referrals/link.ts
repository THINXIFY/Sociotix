import "server-only";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { ATTRIBUTION_DAYS } from "@/lib/referrals";
import { hmac } from "../auth/crypto";
import { hit } from "../auth/rate-limit";
import { secureCookies } from "../auth/sessions";
import type { Db } from "../db/client";
import { customers, referralCodes, referralLinkVisits, users } from "../db/schema";
import { loadProgram, normalizeCode } from "./referrals";

/*
 * REF-01 referral links: sociotix.com/r/CODE.
 *
 *  - First referrer wins: the link stores the code in a signed, HttpOnly cookie for 30 days, and a later link
 *    doesn't replace a still-valid one. Sign-up uses that code before anything typed into the form.
 *  - The cookie is signed with AUTH_SECRET, so its code and date can't be edited to extend or change attribution.
 *  - Opens are counted per browser (an HMAC of a random first-party id), never as people, with a per-IP limit
 *    so a script can't inflate them. Nothing here decides whether a referral counts.
 */

export const REF_COOKIE = "sv_ref";
export const VISITOR_COOKIE = "sv_rv";
const WINDOW_MS = ATTRIBUTION_DAYS * 86_400_000;

const sign = (payload: string) => hmac(`ref-link:${payload}`).slice(0, 32);

/** `CODE.issuedAtSeconds.signature`. */
export function signRefCookie(code: string, issuedAt = new Date()) {
  const payload = `${code}.${Math.floor(issuedAt.getTime() / 1000)}`;
  return `${payload}.${sign(payload)}`;
}

/** The code in a valid, unexpired referral cookie, or null. */
export function readRefCookie(value: string | undefined | null, now = Date.now()): string | null {
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const [rawCode, issued, signature] = parts as [string, string, string];
  const code = normalizeCode(rawCode);
  if (!code || code !== rawCode || !/^\d{1,12}$/.test(issued)) return null;
  const expected = Buffer.from(sign(`${code}.${issued}`));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const age = now - Number(issued) * 1000;
  return age >= 0 && age <= WINDOW_MS ? code : null;
}

export const refCookieOptions = () => ({ httpOnly: true, secure: secureCookies(), sameSite: "lax" as const, path: "/", maxAge: ATTRIBUTION_DAYS * 86_400 });
export const visitorCookieOptions = () => ({ httpOnly: true, secure: secureCookies(), sameSite: "lax" as const, path: "/r", maxAge: 365 * 86_400 });
export const newVisitorId = () => randomBytes(18).toString("base64url");
const VISITOR_ID = /^[A-Za-z0-9_-]{24}$/;

/**
 * Checks a link's code and counts the open. Returns the code when the link is live (program on, code active,
 * owner active), otherwise null. Over the per-IP limit the open isn't counted, but a live link still works.
 */
export async function openReferralLink(db: Db, rawCode: unknown, visitorId: string, ipKey: string | null | undefined): Promise<string | null> {
  const code = normalizeCode(rawCode);
  if (!code) return null;
  const program = await loadProgram(db);
  if (!program.attributionEnabled || !program.sharingEnabled) return null;
  const [owner] = await db
    .select({ codeId: referralCodes.id })
    .from(referralCodes)
    .innerJoin(customers, eq(customers.id, referralCodes.customerId))
    .innerJoin(users, eq(users.id, customers.userId))
    .where(and(eq(referralCodes.code, code), isNull(referralCodes.disabledAt), eq(users.status, "active")))
    .limit(1);
  if (!owner) return null;
  const counted = VISITOR_ID.test(visitorId) && (await hit(db, "ref-visit-ip", ipKey ?? "unverified", { limit: 60, windowSeconds: 600 })).ok;
  if (counted) {
    await db
      .insert(referralLinkVisits)
      .values({ codeId: owner.codeId, visitorHash: hmac(`ref-visitor:${visitorId}`) })
      .onConflictDoUpdate({ target: [referralLinkVisits.codeId, referralLinkVisits.visitorHash], set: { visits: sql`${referralLinkVisits.visits} + 1`, lastSeenAt: new Date() } });
  }
  return code;
}
