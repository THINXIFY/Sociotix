import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, ClipboardList, Compass, House, LifeBuoy, MessageCircle, Sparkles } from "lucide-react";
import { PlatformTile } from "@/components/brand";
import { Footer } from "@/components/site/footer";
import { Header } from "@/components/site/public-header";
import { PLATFORMS } from "@/lib/catalog";
import { servicePagePath, servicePlatform, SERVICES_PATH } from "@/lib/seo/service-pages";

export const metadata: Metadata = { title: { absolute: "Page not found — Sociotix" }, robots: { index: false, follow: true } };

const POPULAR = ["instagram", "tiktok", "youtube", "facebook", "x", "telegram"];
const popular = POPULAR.map((id) => PLATFORMS.find((p) => p.id === id)).filter((p): p is (typeof PLATFORMS)[number] => Boolean(p && servicePlatform(p.id)));

const PLACES = [
  { href: "/ai-tools", icon: Sparkles, title: "Sociotix AI tools", text: "Captions, hashtags, post ideas and growth plans." },
  { href: "/dashboard/orders", icon: ClipboardList, title: "Track your orders", text: "See progress and delivery time for every order." },
  { href: "/help", icon: LifeBuoy, title: "Help Center", text: "Quick answers about orders, wallet and account." },
  { href: "/help/contact-support", icon: MessageCircle, title: "Contact support", text: "Tell us what you were looking for. We'll help." },
];

/** Branded 404 (status stays 404): a clear message, the two most likely next steps, then popular places to continue. */
export default function NotFound() {
  return (
    <>
      <Header page="other" />
      <main id="main" className="relative overflow-hidden">
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[420px] bg-[radial-gradient(60%_60%_at_50%_0%,rgb(112_71_235/0.12),transparent)] dark:bg-[radial-gradient(60%_60%_at_50%_0%,rgb(112_71_235/0.22),transparent)]" />
        <div className="mx-auto w-full max-w-5xl px-4 pt-14 pb-20 sm:px-6 sm:pt-20">
          <section className="mx-auto max-w-2xl text-center" aria-labelledby="nf-title">
            <p className="inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-[0.74rem] font-semibold text-muted-foreground shadow-xs">
              <Compass className="size-3.5 text-primary" aria-hidden />
              Error 404
            </p>
            <p aria-hidden className="mt-6 bg-gradient-to-b from-primary to-primary/40 bg-clip-text font-heading text-[5.5rem] leading-none font-extrabold tracking-tight text-transparent select-none sm:text-[7.5rem]">
              404
            </p>
            <h1 id="nf-title" className="mt-3 font-heading text-[1.9rem] leading-tight font-extrabold tracking-tight text-balance sm:text-[2.6rem]">
              We couldn&apos;t find that page
            </h1>
            <p className="mx-auto mt-4 max-w-lg text-pretty text-muted-foreground sm:text-lg">
              The link may be mistyped or out of date, or the page has moved. Nothing is wrong with your account. Pick a place below to carry on.
            </p>
            <div className="mt-8 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 sm:mx-auto sm:max-w-md">
              <Link href="/" className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-primary px-6 text-sm font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none">
                <House className="size-4" aria-hidden />
                Go to homepage
              </Link>
              <Link href={SERVICES_PATH} className="inline-flex h-12 items-center justify-center gap-2 rounded-full border bg-card px-6 text-sm font-semibold transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none">
                Browse all services
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            </div>
          </section>

          {popular.length ? (
            <section className="mt-14 sm:mt-16" aria-labelledby="nf-popular">
              <h2 id="nf-popular" className="text-center text-[0.74rem] font-semibold tracking-[0.14em] text-muted-foreground uppercase">
                Popular services
              </h2>
              <ul className="mt-4 grid grid-cols-3 gap-2.5 sm:grid-cols-6 sm:gap-3">
                {popular.map((p) => (
                  <li key={p.id}>
                    <Link
                      href={servicePagePath(p.id)}
                      className="group flex flex-col items-center gap-2 rounded-2xl border bg-card px-2 py-4 text-center transition-all hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none motion-reduce:transition-none motion-reduce:hover:translate-y-0"
                    >
                      <PlatformTile platform={p} size="md" />
                      <span className="text-[0.82rem] font-semibold">{p.name}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="mt-12" aria-labelledby="nf-places">
            <h2 id="nf-places" className="text-center text-[0.74rem] font-semibold tracking-[0.14em] text-muted-foreground uppercase">
              Or go to
            </h2>
            <ul className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {PLACES.map(({ href, icon: Icon, title, text }) => (
                <li key={href}>
                  <Link
                    href={href}
                    className="group flex h-full items-center gap-4 rounded-2xl border bg-card p-4 transition-all hover:border-primary/40 hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:p-5"
                  >
                    <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary dark:bg-primary/20 dark:text-[#c9bcff]">
                      <Icon className="size-5" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{title}</span>
                      <span className="mt-0.5 block text-sm text-muted-foreground">{text}</span>
                    </span>
                    <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary motion-reduce:transition-none" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </main>
      <Footer page="other" />
    </>
  );
}
