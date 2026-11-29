import { describe, expect, it } from "vitest";
import { CONTENT_SECURITY_POLICY, PUBLIC_CONTENT_SECURITY_POLICY, PUBLIC_PATHS_SOURCE } from "../../next.config";
import { cleanPageLocation, GTM_CONTAINER_ID, isGtmId, isTrackedPath, parseConsent, PRODUCTION_HOSTS } from "@/lib/analytics";

/* ANALYTICS-01: Google Tag Manager on public pages only, with consent, production host only. */

describe("which pages are tracked", () => {
  it("public pages are; admin, dashboard, sign-in, password, API, dev and referral links are not", () => {
    for (const p of ["/", "/services", "/services/instagram-followers", "/blog/some-post", "/pricing", "/privacy", "/help/what-is-sociotix", "/digital-products/x", "/administrators-guide"]) expect(isTrackedPath(p), p).toBe(true);
    for (const p of ["/admin", "/admin/payments", "/dashboard", "/dashboard/add-funds", "/api/x", "/dev/mailbox", "/login", "/register", "/forgot-password", "/reset-password?token=abc", "/verify-email", "/r/CODE123"]) expect(isTrackedPath(p), p).toBe(false);
  });

  it("the page address never carries a query string or fragment", () => {
    expect(cleanPageLocation("https://sociotix.com", "/services?email=a@b.com&token=x#top")).toBe("https://sociotix.com/services");
    expect(cleanPageLocation("https://sociotix.com", "/")).toBe("https://sociotix.com/");
  });

  it("container id, hosts and the stored consent choice", () => {
    expect(GTM_CONTAINER_ID).toBe("GTM-KDBRZ998");
    expect(isGtmId(GTM_CONTAINER_ID)).toBe(true);
    expect(isGtmId("GTM-<script>")).toBe(false);
    expect(PRODUCTION_HOSTS).toEqual(["sociotix.com", "www.sociotix.com"]);
    expect(parseConsent("granted")).toBe("granted");
    expect(parseConsent("denied")).toBe("denied");
    expect(parseConsent("maybe")).toBeNull();
    expect(parseConsent(null)).toBeNull();
  });
});

describe("Content Security Policy for analytics", () => {
  // Next.js turns `/:path(<re>)` into ^/(<re>)$.
  const re = new RegExp(`^/(${PUBLIC_PATHS_SOURCE.slice("/:path(".length, -1)})$`);

  it("only public paths get the analytics policy", () => {
    for (const p of ["/", "/services", "/blog/a", "/administrators-guide", "/registered-trademarks"]) expect(re.test(p), p).toBe(true);
    for (const p of ["/admin", "/admin/payments", "/dashboard", "/dashboard/add-funds", "/api/admin/settings", "/login", "/register", "/reset-password", "/verify-email", "/forgot-password", "/dev/mailbox", "/r/CODE"]) expect(re.test(p), p).toBe(false);
  });

  it("adds Google's analytics domains to connect-src and img-src only, nothing else changes", () => {
    const d = (csp: string) => Object.fromEntries(csp.split("; ").map((x) => [x.split(" ")[0], x]));
    const strict = d(CONTENT_SECURITY_POLICY);
    const pub = d(PUBLIC_CONTENT_SECURITY_POLICY);
    expect(Object.keys(pub)).toEqual(Object.keys(strict));
    for (const k of Object.keys(strict)) if (k !== "connect-src" && k !== "img-src") expect(pub[k], k).toBe(strict[k]);
    expect(pub["connect-src"]).toContain("https://*.google-analytics.com");
    expect(pub["img-src"]).toContain("https://www.googletagmanager.com");
    expect(strict["connect-src"]).not.toContain("google");
    expect(PUBLIC_CONTENT_SECURITY_POLICY).not.toMatch(/unsafe-inline|unsafe-eval/);
  });
});
