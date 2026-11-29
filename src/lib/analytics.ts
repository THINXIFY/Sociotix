/**
 * Google Tag Manager for the public website (ANALYTICS-01). Shared by the root layout (server) and the loader
 * (client). Privacy rules, all enforced in the browser before anything reaches Google:
 *
 *  - production builds on the production host only;
 *  - nothing loads until the visitor accepts analytics cookies (Global Privacy Control counts as "no");
 *  - public pages only: admin, the customer dashboard, sign-in/registration/password pages, API and dev routes are
 *    never tracked, and Google's own tags are told to stop (consent denied) while the visitor is on one;
 *  - the page address sent is the path only, with query string and fragment removed (they can carry tokens or
 *    emails), and no user data is ever pushed to the data layer.
 */

/** The Sociotix container. Public by design: it appears in every tracked page. */
export const GTM_CONTAINER_ID = "GTM-KDBRZ998";
export const isGtmId = (id: string) => /^GTM-[A-Z0-9]{4,12}$/.test(id);

/** Analytics runs only on the live site, never on localhost, previews or staging copies of a production build. */
export const PRODUCTION_HOSTS: readonly string[] = ["sociotix.com", "www.sociotix.com"];

/** Path prefixes that are never tracked (exact segment match). */
export const UNTRACKED_PREFIXES = ["/admin", "/dashboard", "/api", "/dev", "/login", "/register", "/forgot-password", "/reset-password", "/verify-email", "/r"] as const;

export function isTrackedPath(pathname: string): boolean {
  const p = pathname.split(/[?#]/)[0] || "/";
  return !UNTRACKED_PREFIXES.some((prefix) => p === prefix || p.startsWith(`${prefix}/`));
}

/** The page address as sent to analytics: origin + path, never a query string or fragment. */
export function cleanPageLocation(origin: string, pathname: string): string {
  return `${origin}${pathname.split(/[?#]/)[0] || "/"}`;
}

/** Browser-storage key that remembers the analytics choice (stays on this device; never sent anywhere). */
export const CONSENT_KEY = "sv_consent";
export type AnalyticsConsent = "granted" | "denied";

export function parseConsent(raw: string | null | undefined): AnalyticsConsent | null {
  return raw === "granted" || raw === "denied" ? raw : null;
}

/** Fired by "Cookie settings" links to reopen the choice. */
export const COOKIE_SETTINGS_EVENT = "sociotix:cookie-settings";

/** Google's domains that the tag and Google Analytics 4 load from or send to (Content Security Policy). */
export const ANALYTICS_CSP = {
  script: ["https://www.googletagmanager.com"],
  connect: ["https://www.googletagmanager.com", "https://*.google-analytics.com", "https://*.analytics.google.com"],
  img: ["https://www.googletagmanager.com", "https://*.google-analytics.com"],
} as const;
