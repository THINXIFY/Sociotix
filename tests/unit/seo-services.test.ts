import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { generateMetadata as platformMetadata } from "@/app/services/[platform]/page";
import { metadata as servicesMetadata } from "@/app/services/page";
import { metadata as homeMetadata } from "@/app/page";
import manifest from "@/app/manifest";
import { platformFaq, priceText } from "@/components/site/service-pages";
import { PLATFORMS, SERVICES, servicesFor } from "@/lib/catalog";
import { llmsTxt } from "@/lib/seo/llms";
import { faqPage, graph, organization, service, serializeJsonLd } from "@/lib/seo/schema";
import { SERVICE_PAGE_PLATFORMS, servicePageCopy, servicePagePath, servicePlatform, SERVICES_HUB, SHARED_FAQ } from "@/lib/seo/service-pages";

/*
 * SEO-02: the public service pages, structured data, llms.txt, icons and social cards.
 * Copy rules: no promised results, no "real/organic" audiences, no "buy" claims while ordering is closed, no
 * invented platform facts, and unique titles and descriptions sized for search results.
 */

const saved = { APP_URL: process.env.APP_URL };
afterEach(() => {
  if (saved.APP_URL === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = saved.APP_URL;
});

const all = SERVICE_PAGE_PLATFORMS.map((p) => ({ p, copy: servicePageCopy(p.id)! }));
const text = (c: NonNullable<ReturnType<typeof servicePageCopy>>) => [c.title, c.description, c.h1, c.intro, ...c.notes.flatMap((n) => [n.title, n.body]), ...c.faq.flatMap((f) => [f.q, f.a])].join("\n");

describe("service pages: coverage and metadata", () => {
  it("every catalog platform has exactly one page, and unknown ids have none", () => {
    expect(SERVICE_PAGE_PLATFORMS.map((p) => p.id)).toEqual(PLATFORMS.map((p) => p.id));
    expect(servicePlatform("myspace")).toBeNull();
    expect(servicePlatform("__proto__")).toBeNull();
    expect(servicePageCopy("constructor")).toBeNull();
  });

  it("titles and descriptions are unique and sized for search results", async () => {
    const titles = all.map(({ copy }) => copy.title);
    const descriptions = all.map(({ copy }) => copy.description);
    expect(new Set([...titles, SERVICES_HUB.title, String((homeMetadata.title as { absolute: string }).absolute)]).size).toBe(titles.length + 2);
    expect(new Set(descriptions).size).toBe(descriptions.length);
    for (const { p, copy } of all) {
      expect(copy.title.length, p.id).toBeLessThanOrEqual(66);
      expect(copy.description.length, p.id).toBeGreaterThanOrEqual(120);
      expect(copy.description.length, p.id).toBeLessThanOrEqual(175);
      expect(copy.title, p.id).toContain(p.id === "music" ? "Spotify" : p.id === "website" ? "Website" : p.name.split(" ")[0]);
      const m = await platformMetadata({ params: Promise.resolve({ platform: p.id }) });
      expect(m.alternates?.canonical).toBe(servicePagePath(p.id));
      expect(m.openGraph).toMatchObject({ url: servicePagePath(p.id) });
      expect(m.twitter).toMatchObject({ card: "summary_large_image" });
    }
    expect(servicesMetadata.alternates?.canonical).toBe("/services");
    expect(SERVICES_HUB.description.length).toBeLessThanOrEqual(200);
  });

  it("each page has its own notes and questions, plus the shared honesty answers", () => {
    const questions = all.flatMap(({ copy }) => copy.faq.map((f) => f.q));
    expect(new Set(questions).size).toBe(questions.length);
    for (const { p, copy } of all) {
      expect(copy.notes.length, p.id).toBeGreaterThanOrEqual(3);
      expect(copy.faq.length, p.id).toBeGreaterThanOrEqual(3);
      expect(platformFaq(copy).slice(-SHARED_FAQ.length)).toEqual(SHARED_FAQ);
      expect(servicesFor(p.id).length, p.id).toBeGreaterThan(0);
    }
  });
});

describe("service pages: honest copy", () => {
  const banned = /\bguarantee(d|s)?\b(?![^.]*\b(n't|not|no)\b)|real (followers|views|likes|members)|organic (followers|growth)|instant (delivery|results)|100%|cheapest|best smm|\bbuy\b|go viral|boost your (rank|ranking)|non-drop|lifetime refill/i;
  it("never promises results, real audiences or speed, and never says 'buy' while ordering is closed", () => {
    for (const { p, copy } of all) {
      for (const line of text(copy).split("\n")) {
        // "aren't guaranteed" / "No ... guarantee" are the honest forms; positive promises fail.
        const positive = /\bguarantee/i.test(line) && !/(n't|not|\bno\b|never|nobody|no one)[^.]*guarantee|guarantee[^.]*\?/i.test(line);
        expect(positive, `${p.id}: ${line}`).toBe(false);
        expect(line.replace(/\bguarantee\w*/gi, ""), `${p.id}: ${line}`).not.toMatch(banned);
      }
    }
    for (const f of SERVICES_HUB.faq) expect(f.a.replace(/\bguarantee\w*/gi, "")).not.toMatch(banned);
  });

  it("says 'never your password' and keeps the shared caveats", () => {
    expect(SHARED_FAQ.map((f) => f.q)).toEqual(["Are results guaranteed?", "When can I place an order?"]);
    expect(SHARED_FAQ[0].a).toMatch(/aren't guaranteed/);
    expect(SERVICES_HUB.definition.a).toMatch(/never your password/);
  });

  it("shows a price only when one is published; campaigns are quoted, never invented", () => {
    const followers = SERVICES.find((s) => s.id === "instagram-followers")!;
    const ads = SERVICES.find((s) => s.id === "instagram-advertising-campaigns")!;
    expect(priceText(followers, undefined)).toBe("Price coming soon");
    expect(priceText(ads, undefined)).toBe("Quoted per campaign");
    expect(priceText(followers, { amount: 6.25, micros: 6_250_000, currency: "USD", unit: "per 1,000", min: 100, max: 10000, orderable: false })).toBe("$6.25 per 1,000");
    expect(priceText(followers, { amount: 0.084, micros: 84_000, currency: "USD", unit: "per 1,000", min: 100, max: 10000, orderable: false })).toBe("$0.084 per 1,000");
  });
});

describe("structured data (SEO-02)", () => {
  it("Service nodes carry no offers, prices or ratings; Organization has its logo and contact point", () => {
    process.env.APP_URL = "https://sociotix.com";
    const json = JSON.stringify(graph(organization(), service({ path: "/services/instagram", name: "Instagram services", description: "x", serviceType: "Instagram marketing services", platform: "Instagram" }), faqPage([{ q: "q", a: "a" }])));
    expect(json).not.toMatch(/offers|"price"|aggregateRating|review/i);
    expect(json).toContain('"provider":{"@id":"https://sociotix.com/#organization"}');
    const org = organization() as { logo: { url: string }; contactPoint: unknown };
    expect(org.logo.url).toBe("https://sociotix.com/icon-512.png");
    expect(org.contactPoint).toMatchObject({ "@type": "ContactPoint", email: "hello@sociotix.com" });
    expect(serializeJsonLd(org)).not.toMatch(/localhost/);
  });
});

describe("llms.txt", () => {
  it("maps the public site on the configured origin and never lists private areas", () => {
    process.env.APP_URL = "https://sociotix.com";
    const body = llmsTxt();
    expect(body.startsWith("# Sociotix\n\n> ")).toBe(true);
    for (const p of SERVICE_PAGE_PLATFORMS) expect(body).toContain(`(https://sociotix.com/services/${p.id})`);
    expect(body).toContain("(https://sociotix.com/help)");
    expect(body).not.toMatch(/localhost|\/dashboard|\/admin|\/api\/|\/dev\//);
    expect(body).toMatch(/never asks for passwords/);
    expect(body).toMatch(/not guaranteed/);
  });
});

describe("icons and manifest", () => {
  it("ships any + maskable icons, and the Apple icon is opaque (iOS turns transparency black)", () => {
    const m = manifest();
    expect(m.icons?.map((i) => `${i.src} ${i.purpose}`)).toEqual(["/icon-192.png any", "/icon-512.png any", "/icon-maskable-512.png maskable"]);
    expect(m.id).toBe("/");
    const png = (f: string) => readFileSync(`public/${f}`);
    // PNG IHDR: width/height at bytes 16–23, colour type at byte 25 (2 = RGB, 6 = RGBA).
    const ihdr = (b: Buffer) => ({ w: b.readUInt32BE(16), h: b.readUInt32BE(20), type: b[25] });
    expect(ihdr(png("icon-maskable-512.png"))).toEqual({ w: 512, h: 512, type: 2 });
    expect(ihdr(png("apple-touch-icon.png"))).toEqual({ w: 180, h: 180, type: 2 });
    expect(ihdr(png("icon-512.png"))).toMatchObject({ w: 512, h: 512, type: 6 });
    expect(ihdr(png("icon-192.png"))).toMatchObject({ w: 192, h: 192, type: 6 });
  });
});

describe("proxy: slugs and section social images", () => {
  it("passes known platforms and each section's own opengraph-image, and 404s unknown slugs", async () => {
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    const go = async (path: string) => {
      const res = await proxy(new NextRequest(`https://sociotix.com${path}`));
      return res.headers.get("x-middleware-rewrite")?.includes("/__not-found") ? "404" : res.headers.get("x-middleware-next") === "1" ? "next" : "other";
    };
    // These three were refused as unknown slugs before SEO-02 (/ai-tools and /help returned 500 in production).
    for (const p of ["/services/opengraph-image", "/ai-tools/opengraph-image", "/help/opengraph-image"]) expect(await go(p), p).toBe("next");
    expect(await go("/services/instagram")).toBe("next");
    expect(await go("/services/instagram/opengraph-image")).toBe("next");
    expect(await go("/services/myspace")).toBe("404");
    expect(await go("/services/__proto__")).toBe("404");
  });
});

describe("search engine verification and auth indexing (SEO-02)", () => {
  it("emits the Google Search Console meta tag on every page from the root layout", async () => {
    const { siteVerification } = await import("@/lib/seo/site");
    expect(siteVerification()).toMatchObject({ google: "wnqCouxANeD3OrvqBf8Pz5DsYsK4b5U0rpMJhVMMPaA" });
    expect(readFileSync("src/app/layout.tsx", "utf8")).toMatch(/verification: siteVerification()/);
  });

  it("indexes /login and /register with one canonical each; token pages and private areas stay out", async () => {
    const { metadata: login } = await import("@/app/(auth)/login/page");
    const { metadata: register } = await import("@/app/(auth)/register/page");
    const { metadata: auth } = await import("@/app/(auth)/layout");
    expect(login).toMatchObject({ robots: { index: true, follow: true }, alternates: { canonical: "/login" } });
    expect(register).toMatchObject({ robots: { index: true, follow: true }, alternates: { canonical: "/register" } });
    expect(auth.robots).toEqual({ index: false, follow: false }); // forgot / reset password, verify email
    const { NextRequest } = await import("next/server");
    const { proxy } = await import("@/proxy");
    const header = async (p: string) => (await proxy(new NextRequest(`https://sociotix.com${p}`))).headers.get("x-robots-tag");
    expect(await header("/login")).toBeNull();
    expect(await header("/register")).toBeNull();
    for (const p of ["/forgot-password", "/reset-password", "/verify-email", "/admin/login"]) expect(await header(p), p).toBe("noindex, nofollow");
  });
});

describe("IndexNow (SEO-02)", () => {
  it("plans a full resend weekly and otherwise only new URLs", async () => {
    const { planSubmission, FULL_RESUBMIT_MS } = await import("@/server/seo/indexnow");
    const now = new Date("2026-12-10T00:00:00Z");
    const a = "https://sociotix.com/", b = "https://sociotix.com/services", c = "https://sociotix.com/services/instagram";
    expect(planSubmission([a, b, a], null, now)).toEqual({ urls: [a, b], full: true });
    const recent = { urls: [a, b], fullAt: new Date(now.getTime() - 60_000).toISOString() };
    expect(planSubmission([a, b, c], recent, now)).toEqual({ urls: [c], full: false });
    expect(planSubmission([a, b], recent, now)).toEqual({ urls: [], full: false });
    const stale = { urls: [a, b], fullAt: new Date(now.getTime() - FULL_RESUBMIT_MS).toISOString() };
    expect(planSubmission([a, b], stale, now)).toEqual({ urls: [a, b], full: true });
  });

  it("reads only the site's own URLs from the sitemap, and the key is stable 32-char hex", async () => {
    const { sitemapUrls, indexNowKey } = await import("@/server/seo/indexnow");
    const xml = "<urlset><url><loc>https://sociotix.com/</loc></url><url><loc>https://sociotix.com/a?x=1&amp;y=2</loc></url><url><loc>https://evil.example/</loc></url></urlset>";
    expect(sitemapUrls(xml, "https://sociotix.com")).toEqual(["https://sociotix.com/", "https://sociotix.com/a?x=1&y=2"]);
    expect(indexNowKey()).toMatch(/^[0-9a-f]{32}$/);
    expect(indexNowKey()).toBe(indexNowKey());
  });

  it("serves the key file only in production", async () => {
    vi.resetModules();
    vi.doMock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
    const { GET } = await import("@/app/indexnow-key.txt/route");
    vi.doUnmock("next/server");
    expect((await GET()).status).toBe(404); // the test environment isn't production
  });
});
