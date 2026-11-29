"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Cookie } from "lucide-react";
import { type AnalyticsConsent, cleanPageLocation, CONSENT_KEY, COOKIE_SETTINGS_EVENT, isGtmId, isTrackedPath, parseConsent, PRODUCTION_HOSTS } from "@/lib/analytics";
import { cn } from "@/lib/utils";

/*
 * Google Tag Manager loader + analytics consent (ANALYTICS-01). Rendered once, from the root layout. See
 * src/lib/analytics.ts for the privacy rules. Page views are pushed as one `virtual_page_view` event per route,
 * including the first, so the container must not also count History Change or the built-in page view
 * (docs/deployment/ANALYTICS.md).
 */

type DataLayer = unknown[];
type GtmWindow = Window & { dataLayer?: DataLayer; __sociotixGtm?: string };

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- the parameters are read through `arguments`
function gtag(..._args: unknown[]) {
  // gtag() must push the `arguments` object itself, as Google's snippet does.
  // eslint-disable-next-line prefer-rest-params
  ((window as GtmWindow).dataLayer ??= []).push(arguments);
}

/** Installs the container once per page load. A second call (or a second copy of this component) does nothing. */
function installGtm(id: string) {
  const w = window as GtmWindow;
  if (w.__sociotixGtm || document.querySelector('script[src*="googletagmanager.com/gtm.js"]')) return;
  w.__sociotixGtm = id;
  w.dataLayer ??= [];
  // Consent Mode v2 defaults before the container loads: analytics only (the visitor accepted it); never ads.
  gtag("consent", "default", { analytics_storage: "granted", ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied", functionality_storage: "denied", personalization_storage: "denied", security_storage: "granted" });
  gtag("set", "ads_data_redaction", true);
  gtag("set", "url_passthrough", false);
  // Google's required initialisation.
  w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
  const s = document.createElement("script");
  s.async = true;
  s.src = `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(id)}`;
  document.head.appendChild(s);
}

function storedConsent(): AnalyticsConsent | null {
  try {
    return parseConsent(window.localStorage.getItem(CONSENT_KEY));
  } catch {
    return null;
  }
}

function storeConsent(value: AnalyticsConsent) {
  try {
    window.localStorage.setItem(CONSENT_KEY, value);
  } catch {
    /* private mode or blocked storage: the choice lasts for this page only */
  }
}

/**
 * Deletes Google Analytics cookies after a visitor withdraws consent (best effort: first-party _ga cookies). These
 * are the only cookie writes in client code, and they only ever expire cookies (tests/unit/boundaries.test.ts).
 */
function clearGaCookies() {
  const host = location.hostname;
  const domains = [host, `.${host}`, `.${host.replace(/^www\./, "")}`];
  for (const c of document.cookie.split(";")) {
    const name = c.split("=")[0]?.trim();
    if (!name || !/^(_ga|_ga_.+|_gid|_gat.*)$/.test(name)) continue;
    for (const d of domains) document.cookie = `${name}=; Path=/; Max-Age=0; Domain=${d}`;
    document.cookie = `${name}=; Path=/; Max-Age=0`;
  }
}

export function TagManager({ containerId }: { containerId: string }) {
  const pathname = usePathname() ?? "/";
  const [consent, setConsent] = React.useState<AnalyticsConsent | null | undefined>(undefined);
  const [allowed, setAllowed] = React.useState(false);
  const [showBanner, setShowBanner] = React.useState(false);
  const lastSent = React.useRef<string | null>(null);
  const tracked = isTrackedPath(pathname);

  // Read the stored choice and the environment after mount (never during prerendering).
  React.useEffect(() => {
    const ok = process.env.NODE_ENV === "production" && isGtmId(containerId) && PRODUCTION_HOSTS.includes(location.hostname);
    const gpc = (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
    const stored = storedConsent();
    const t = window.setTimeout(() => {
      setAllowed(ok);
      setConsent(stored ?? (gpc ? "denied" : null));
    }, 0);
    const reopen = () => setShowBanner(true);
    window.addEventListener(COOKIE_SETTINGS_EVENT, reopen);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener(COOKIE_SETTINGS_EVENT, reopen);
    };
  }, [containerId]);

  // Load on a public page once consent is given; send one page view per route.
  React.useEffect(() => {
    if (!allowed || consent !== "granted") return;
    const w = window as GtmWindow;
    if (!tracked) {
      // Admin, dashboard and sign-in pages: tell any already-loaded Google tags to stop storing or sending.
      if (w.__sociotixGtm) gtag("consent", "update", { analytics_storage: "denied" });
      lastSent.current = null;
      return;
    }
    if (!w.__sociotixGtm) installGtm(containerId);
    else gtag("consent", "update", { analytics_storage: "granted" });
    if (lastSent.current === pathname) return; // no duplicates for the same route
    lastSent.current = pathname;
    w.dataLayer?.push({ event: "virtual_page_view", page_path: pathname, page_location: cleanPageLocation(location.origin, pathname), page_title: document.title });
  }, [allowed, consent, tracked, pathname, containerId]);

  const choose = (value: AnalyticsConsent) => {
    storeConsent(value);
    if (value === "denied") {
      if ((window as GtmWindow).__sociotixGtm) gtag("consent", "update", { analytics_storage: "denied" });
      clearGaCookies();
    }
    setConsent(value);
    setShowBanner(false);
  };

  if (!allowed || !tracked || !(consent === null || showBanner)) return null;
  return <ConsentBanner current={consent ?? null} onChoose={choose} />;
}

function ConsentBanner({ current, onChoose }: { current: AnalyticsConsent | null; onChoose: (v: AnalyticsConsent) => void }) {
  return (
    <div role="region" aria-label="Cookie choice" className="fixed inset-x-3 bottom-3 z-[60] sm:inset-x-auto sm:start-5 sm:bottom-5 sm:w-[26rem] animate-in fade-in slide-in-from-bottom-3 duration-300">
      <div className="rounded-2xl border bg-card/95 p-4 text-sm shadow-xl backdrop-blur supports-[backdrop-filter]:bg-card/85">
        <p className="flex items-center gap-2 font-semibold">
          <Cookie className="size-4 text-primary dark:text-[#c4b5ff]" aria-hidden /> Analytics cookies
        </p>
        <p className="mt-1.5 leading-relaxed text-muted-foreground">
          May we use Google Analytics cookies to see how visitors use our public pages? Never on your account pages, never for ads.{" "}
          <Link href="/privacy#cookies" className="font-medium text-foreground underline underline-offset-2">
            Privacy policy
          </Link>
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => onChoose("denied")} className={cn("h-10 rounded-full border text-sm font-semibold transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none", current === "denied" && "border-primary/50")}>
            Reject
          </button>
          <button type="button" onClick={() => onChoose("granted")} className="h-10 rounded-full bg-primary text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-primary/35 focus-visible:outline-none">
            Accept
          </button>
        </div>
      </div>
    </div>
  );
}

/** "Cookie settings" link for the footer: reopens the choice. Hidden where analytics can't run. */
export function CookieSettingsButton({ className }: { className?: string }) {
  const [visible, setVisible] = React.useState(false);
  React.useEffect(() => {
    const t = window.setTimeout(() => setVisible(process.env.NODE_ENV === "production" && PRODUCTION_HOSTS.includes(location.hostname)), 0);
    return () => window.clearTimeout(t);
  }, []);
  if (!visible) return null;
  return (
    <button type="button" onClick={() => window.dispatchEvent(new Event(COOKIE_SETTINGS_EVENT))} className={className}>
      Cookie settings
    </button>
  );
}
