import { type NextRequest, NextResponse } from "next/server";
import { AI_TOOL_BY_SLUG } from "./lib/ai/registry";
import { getArticle } from "./lib/blog";
import { PREVIEW_PRODUCTS } from "./lib/digital-products";
import { HELP_ARTICLE_BY_SLUG } from "./lib/help/articles";
import { servicePlatform } from "./lib/seo/service-pages";
import { resolvePublicSlug } from "./server/blog/posts";
import { getDb } from "./server/db/client";
import { resolvePublicProductSlug } from "./server/digital-products/products";
import { EnvError, getEnv } from "./server/env";
import { AppError } from "./server/errors";

/** A section index's own social image (/<section>/opengraph-image): not a slug, so never refused as one. */
const SECTION_IMAGE = "opengraph-image";

/** Public auth pages that may be indexed (they send their own canonical; still never cached). */
const INDEXABLE_AUTH = new Set(["/login", "/register"]);

/**
 * Optimistic routing only (Next.js 16 Proxy). It looks at whether a session
 * cookie *exists* to redirect early and marks private responses no-store. It
 * is NOT the security boundary: every page, server action and route handler
 * validates the session and permissions against the database itself.
 */

const CUSTOMER_COOKIES = ["sv_session", "__Host-sv_session"];
const STAFF_COOKIES = ["sv_staff", "__Host-sv_staff"];
const ADMIN_PUBLIC = /^\/admin\/(login|setup|mfa)(\/|$)/;

/**
 * A real 404, rendered by the app's not-found page. The app itself only speaks plain HTTP (nginx terminates TLS), but
 * behind nginx `request.url` says https:// (X-Forwarded-Proto). Next 16 serves this rewrite by fetching it from its own
 * port (the proxy's localhost origin never matches the server's 127.0.0.1 one), so an https:// target made it speak TLS
 * to a plain-HTTP port and every unknown slug answered 500 instead of 404.
 */
function notFound(request: NextRequest) {
  const url = request.nextUrl.clone();
  url.protocol = "http:";
  url.pathname = "/__not-found";
  url.search = "";
  return NextResponse.rewrite(url);
}

/** Blog: file articles first; otherwise a live admin post, or an old slug that permanently redirects to its post. */
async function blogRoute(request: NextRequest, pathname: string) {
  const [slug, ...rest] = pathname.slice("/blog/".length).split("/");
  // The blog index's own social image lives at /blog/opengraph-image.
  if (getArticle(slug) || (slug === "opengraph-image" && !rest.length)) return NextResponse.next();
  try {
    const found = await resolvePublicSlug(getDb(), slug);
    if (found?.kind === "live") return NextResponse.next();
    if (found?.kind === "redirect") return NextResponse.redirect(new URL(["/blog", found.slug, ...rest].join("/"), request.url), 308);
  } catch (e) {
    // No database configured means no admin posts; an outage shouldn't turn live posts into 404s (the page decides from its cache).
    if (!(e instanceof EnvError || e instanceof AppError)) return NextResponse.next();
  }
  return notFound(request);
}

/** Digital products: a published product, or a concept page while nothing real is published yet. */
async function productRoute(request: NextRequest, pathname: string) {
  const [slug, ...rest] = pathname.slice("/digital-products/".length).split("/");
  // The marketplace's own social image lives at /digital-products/opengraph-image.
  if (slug === "opengraph-image" && !rest.length) return NextResponse.next();
  try {
    if (await resolvePublicProductSlug(getDb(), slug)) return NextResponse.next();
  } catch (e) {
    // No database configured: only the concept pages exist. An outage shouldn't turn live products into 404s.
    if (!(e instanceof EnvError || e instanceof AppError)) return NextResponse.next();
    if (PREVIEW_PRODUCTS.some((p) => p.id === slug)) return NextResponse.next();
  }
  return notFound(request);
}

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // Development tools (dev mailbox, email previews) are a real 404 everywhere but local development, before any page code runs.
  if (pathname === "/dev" || pathname.startsWith("/dev/")) {
    let development = false;
    try {
      development = getEnv().APP_ENV === "development";
    } catch {
      development = false;
    }
    if (!development) return notFound(request);
  }
  // Public AI pages: unknown tools are a real 404 (streamed pages can't change status later); known ones pass through untouched and stay indexable.
  if (pathname.startsWith("/ai-tools/")) {
    // The first segment names the tool; deeper paths (e.g. its opengraph-image) are resolved, or 404'd, by Next itself.
    const slug = pathname.slice("/ai-tools/".length).split("/")[0];
    // The hub's own social image lives at /ai-tools/opengraph-image (SEO-02: it was refused as an unknown tool).
    if (slug === SECTION_IMAGE) return NextResponse.next();
    return Object.hasOwn(AI_TOOL_BY_SLUG, slug) ? NextResponse.next() : notFound(request);
  }
  // Help articles (5G-A): same rule, so an unknown article is a real 404 on its very first request.
  if (pathname.startsWith("/help/")) {
    const slug = pathname.slice("/help/".length).split("/")[0];
    // The Help Center's own social image lives at /help/opengraph-image (SEO-02: same fix).
    if (slug === SECTION_IMAGE) return NextResponse.next();
    return Object.hasOwn(HELP_ARTICLE_BY_SLUG, slug) ? NextResponse.next() : notFound(request);
  }
  // Service pages (SEO-02): same rule; deeper paths (a platform's opengraph-image) are resolved by Next itself.
  if (pathname.startsWith("/services/")) {
    const slug = pathname.slice("/services/".length).split("/")[0];
    // The hub's own social image lives at /services/opengraph-image.
    if (slug === SECTION_IMAGE) return NextResponse.next();
    return servicePlatform(slug) ? NextResponse.next() : notFound(request);
  }
  // Blog articles: same rule; file drafts count as unknown wherever they aren't previewable (production).
  if (pathname.startsWith("/blog/")) return blogRoute(request, pathname);
  // Digital product pages: same rule; deeper paths (its opengraph-image) are resolved by Next itself.
  if (pathname.startsWith("/digital-products/")) return productRoute(request, pathname);
  const has = (names: string[]) => names.some((n) => request.cookies.has(n));

  if (pathname.startsWith("/dashboard") && !has(CUSTOMER_COOKIES)) {
    const url = new URL("/login", request.url);
    url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }
  if (pathname.startsWith("/admin") && !ADMIN_PUBLIC.test(pathname) && !has(STAFF_COOKIES)) {
    return NextResponse.redirect(new URL("/admin/login", request.url));
  }

  const res = NextResponse.next();
  // Never let a shared cache store a signed-in page or private API response.
  res.headers.set("Cache-Control", "private, no-store, max-age=0");
  // Sign-in and sign-up are public, indexable pages (SEO-02); every other path here stays out of search.
  if (!INDEXABLE_AUTH.has(pathname)) res.headers.set("X-Robots-Tag", "noindex, nofollow");
  res.headers.set("Referrer-Policy", "same-origin");
  return res;
}

export const config = {
  matcher: ["/ai-tools/:path+", "/help/:path+", "/services/:path+", "/blog/:path+", "/digital-products/:path+", "/dashboard/:path*", "/admin/:path*", "/api/account/:path*", "/api/admin/:path*", "/api/social/:path*", "/login", "/register", "/forgot-password", "/reset-password", "/verify-email", "/dev/:path*"],
};
