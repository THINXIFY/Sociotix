import type { Metadata, Viewport } from "next";
import { Suspense } from "react";
import { Inter, Manrope, Noto_Sans_Arabic } from "next/font/google";
import { TagManager } from "@/components/analytics/tag-manager";
import { PlatformIconSprite } from "@/components/brand-sprite";
import { Providers } from "@/components/providers";
import { GTM_CONTAINER_ID } from "@/lib/analytics";
import { SITE, siteOrigin, siteVerification } from "@/lib/seo/site";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  display: "swap",
});

const manrope = Manrope({
  variable: "--font-manrope",
  subsets: ["latin"],
  display: "swap",
});

/** Arabic and Urdu in the dashboard. Not preloaded: the browser only fetches it when those scripts appear. */
const arabic = Noto_Sans_Arabic({
  variable: "--font-arabic",
  subsets: ["arabic"],
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  // Canonical, Open Graph and sitemap URLs resolve against APP_URL (never localhost in production).
  metadataBase: new URL(siteOrigin()),
  applicationName: SITE.name,
  title: `${SITE.name} — ${SITE.tagline}`,
  description:
    "Discover social media services across all major platforms. Explore solutions, manage orders, and track progress from one dashboard.",
  openGraph: { type: "website", siteName: SITE.name, locale: SITE.locale },
  // favicon.ico (16/32/48) is picked up from this folder; these add sharper PNGs and the home-screen icon.
  icons: {
    icon: [
      { url: "/favicon-32x32.png", type: "image/png", sizes: "32x32" },
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
    ],
    apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
  },
  twitter: { card: "summary_large_image" },
  // SEO-02: Search Console and Bing Webmaster Tools meta-tag verification. The codes are public (they're in every
  // page's HTML), so the Google one for sociotix.com is built in; an env value (read at build time) overrides it.
  verification: siteVerification(),
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#F8F9FC" },
    { media: "(prefers-color-scheme: dark)", color: "#0E0F13" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      suppressHydrationWarning
      className={`${inter.variable} ${manrope.variable} ${arabic.variable} h-full`}
    >
      {/* Browser extensions (e.g. ColorZilla's cz-shortcut-listen) inject attributes on <body> before hydration. */}
      <body className="min-h-full" suppressHydrationWarning>
        <PlatformIconSprite />
        <Providers>{children}</Providers>
        {/* ANALYTICS-01: Google Tag Manager, production host + consent + public pages only (src/lib/analytics.ts). */}
        {/* It reads the current path, so it needs its own Suspense boundary (renders nothing on the server). */}
        <Suspense fallback={null}>
          <TagManager containerId={GTM_CONTAINER_ID} />
        </Suspense>
      </body>
    </html>
  );
}
