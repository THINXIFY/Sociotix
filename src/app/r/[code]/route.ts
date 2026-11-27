import { type NextRequest, NextResponse } from "next/server";
import { clientInfo } from "@/server/auth";
import { getDb } from "@/server/db/client";
import { getEnv } from "@/server/env";
import { logger } from "@/server/log";
import { newVisitorId, openReferralLink, readRefCookie, REF_COOKIE, refCookieOptions, signRefCookie, VISITOR_COOKIE, visitorCookieOptions } from "@/server/referrals/link";

type Ctx = { params: Promise<{ code: string }> };

/**
 * Referral link (REF-01): sociotix.com/r/CODE.
 *
 * Always continues to the fixed /register page: the destination never comes from the request, so this can't be
 * used as an open redirect. A live code is remembered for 30 days unless an earlier, still-valid referral link
 * was opened in this browser (first referrer wins). Unknown, disabled or malformed codes just continue to
 * sign-up without attribution. Nothing here can create or qualify a referral.
 */
export async function GET(request: NextRequest, { params }: Ctx) {
  const { code: raw } = await params;
  const known = request.cookies.get(VISITOR_COOKIE)?.value;
  const visitorId = known && /^[A-Za-z0-9_-]{24}$/.test(known) ? known : newVisitorId();
  let code: string | null = null;
  try {
    code = await openReferralLink(getDb(), raw, visitorId, (await clientInfo()).ipKey);
  } catch (err) {
    // A database problem must never block someone from signing up.
    logger().warn({ error: err instanceof Error ? err.name : "unknown" }, "referral link could not be checked");
  }
  const res = NextResponse.redirect(new URL("/register", getEnv().APP_URL), 303);
  res.headers.set("Cache-Control", "private, no-store, max-age=0");
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  res.headers.set("Referrer-Policy", "no-referrer");
  if (!code) return res;
  if (visitorId !== known) res.cookies.set(VISITOR_COOKIE, visitorId, visitorCookieOptions());
  if (!readRefCookie(request.cookies.get(REF_COOKIE)?.value)) res.cookies.set(REF_COOKIE, signRefCookie(code), refCookieOptions());
  return res;
}
