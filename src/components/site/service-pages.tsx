import Link from "next/link";
import { ArrowRight, ChevronDown, CircleCheck, Eye, Heart, KeyRound, ListChecks, type LucideIcon, Megaphone, MessageCircle, MessagesSquare, Music2, Rocket, SearchCheck, ShieldCheck, Users, UsersRound, Wallet } from "lucide-react";
import { PlatformTile } from "@/components/brand";
import { Eyebrow } from "@/components/site/primitives";
import { CATALOG_TOTALS, CATEGORY_META, CATEGORY_ORDER, platformSummary, type Platform, type Service, type ServiceCategory, servicesFor } from "@/lib/catalog";
import { QUOTED_CATEGORIES } from "@/lib/published-prices";
import { SERVICE_PAGE_PLATFORMS, type ServicePageCopy, SERVICES_HUB, SERVICES_PATH, servicePagePath, SHARED_FAQ } from "@/lib/seo/service-pages";
import { cn } from "@/lib/utils";
import type { PublishedPrice } from "@/server/catalog/catalog";

/*
 * SEO-02 public service pages: /services (hub) and /services/<platform>. Server components only: every word, price
 * and link is in the HTML a crawler receives, and nothing here needs client JavaScript (FAQs are native <details>).
 * Prices and availability come from the database (cached), never from static copy.
 */

type Prices = Record<string, PublishedPrice>;

// Same icons as the homepage (primitives.tsx), defined here because that module is a client module: from a server
// component its plain objects arrive as references, not values.
const CATEGORY_ICONS: Record<ServiceCategory, LucideIcon> = { audience: Users, engagement: Heart, views: Eye, comments: MessageCircle, advertising: Megaphone, promotion: Rocket, messaging: MessagesSquare, seo: SearchCheck, community: UsersRound, music: Music2 };

const wrap = "mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8";
const focus = "focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none";
const primaryBtn = cn("inline-flex h-11 items-center justify-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90", focus);
const ghostBtn = cn("inline-flex h-11 items-center justify-center gap-2 rounded-full border bg-card px-5 text-sm font-semibold transition-colors hover:bg-muted", focus);

/** "$1.24 per 1,000", "Quoted per campaign" or "Price coming soon": never a placeholder number. */
export function priceText(s: Service, p: PublishedPrice | undefined): string {
  if (p) return `$${p.amount < 0.1 ? p.amount.toFixed(3).replace(/0$/, "") : p.amount.toFixed(2)} ${p.unit}`;
  return QUOTED_CATEGORIES.has(s.category) ? "Quoted per campaign" : "Price coming soon";
}

function Breadcrumbs({ items }: { items: { name: string; href?: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="text-sm text-muted-foreground">
      <ol className="flex flex-wrap items-center gap-1.5">
        {items.map((it, i) => (
          <li key={it.name} className="flex items-center gap-1.5">
            {i ? <span aria-hidden>/</span> : null}
            {it.href ? (
              <Link href={it.href} className={cn("rounded-sm hover:text-foreground", focus)}>
                {it.name}
              </Link>
            ) : (
              <span aria-current="page" className="text-foreground">
                {it.name}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

function SectionTitle({ id, eyebrow, title, children }: { id: string; eyebrow: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="max-w-2xl">
      <Eyebrow>{eyebrow}</Eyebrow>
      <h2 id={id} className="mt-3 text-2xl font-bold text-balance sm:text-3xl">
        {title}
      </h2>
      {children ? <p className="mt-3 text-base leading-relaxed text-pretty text-muted-foreground">{children}</p> : null}
    </div>
  );
}

/** Native disclosure list: accessible, crawlable, no client JavaScript. Matches the FAQPage JSON-LD word for word. */
function FaqList({ items }: { items: readonly { q: string; a: string }[] }) {
  return (
    <div className="mt-8 divide-y rounded-2xl border bg-card">
      {items.map((f) => (
        <details key={f.q} className="group px-5 py-1 sm:px-6">
          <summary className={cn("flex cursor-pointer list-none items-center justify-between gap-4 rounded-lg py-4 font-semibold [&::-webkit-details-marker]:hidden", focus)}>
            <h3 className="text-base">{f.q}</h3>
            <ChevronDown className="size-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <p className="pb-5 leading-relaxed text-pretty text-muted-foreground">{f.a}</p>
        </details>
      ))}
    </div>
  );
}

const HOW_STEPS = [
  { title: "Choose a service", body: "Pick the service and add what it needs: a public link and a quantity within its limits, or a short brief for a campaign." },
  { title: "Review and confirm", body: "Check the total before you confirm. Orders are paid from your Sociotix wallet." },
  { title: "A person checks it", body: "Our team reviews every order before work starts, then you follow it from Awaiting review to Completed." },
];

const TRUST = [
  { icon: KeyRound, text: "Public link only. We never ask for your password." },
  { icon: ShieldCheck, text: "Every order is reviewed by a person before work starts." },
  { icon: Wallet, text: "Cancelled or rejected orders are refunded in full to your wallet." },
  { icon: ListChecks, text: "Every status change is recorded on the order." },
];

function HowOrdering({ headingId }: { headingId: string }) {
  return (
    <section aria-labelledby={headingId} className="py-14 sm:py-20">
      <div className={wrap}>
        <SectionTitle id={headingId} eyebrow="How it works" title="How ordering works on Sociotix" />
        <ol className="mt-8 grid gap-4 md:grid-cols-3">
          {HOW_STEPS.map((s, i) => (
            <li key={s.title} className="rounded-2xl border bg-card p-5 sm:p-6">
              <span className="grid size-8 place-items-center rounded-full bg-primary/10 font-heading text-sm font-extrabold text-primary dark:text-[#b9a6ff]">{i + 1}</span>
              <h3 className="mt-4 font-bold">{s.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{s.body}</p>
            </li>
          ))}
        </ol>
        <ul className="mt-6 grid gap-x-6 gap-y-3 sm:grid-cols-2">
          {TRUST.map((t) => (
            <li key={t.text} className="flex items-start gap-2.5 text-sm">
              <t.icon className="mt-0.5 size-4 shrink-0 text-primary dark:text-[#b9a6ff]" aria-hidden />
              {t.text}
            </li>
          ))}
        </ul>
        <p className="mt-6 text-sm text-muted-foreground">
          More detail in the Help Center:{" "}
          <Link href="/help/how-ordering-works" className={cn("font-semibold text-primary hover:underline dark:text-[#b9a6ff]", focus)}>
            how ordering works
          </Link>
          {" and "}
          <Link href="/help/refunds-and-cancellations" className={cn("font-semibold text-primary hover:underline dark:text-[#b9a6ff]", focus)}>
            refunds and cancellations
          </Link>
          .
        </p>
      </div>
    </section>
  );
}

/* ------------------------------------------------ hub ------------------------------------------------ */

export function ServicesHub({ prices }: { prices: Prices }) {
  const priced = Object.keys(prices).length;
  return (
    <>
      <section className="border-b bg-muted/30 pt-10 pb-12 sm:pt-14 sm:pb-16">
        <div className={wrap}>
          <Breadcrumbs items={[{ name: "Home", href: "/" }, { name: "Services" }]} />
          <h1 className="mt-5 max-w-3xl font-heading text-[2rem] leading-[1.1] font-extrabold tracking-tight text-balance sm:text-5xl">{SERVICES_HUB.h1}</h1>
          <p className="mt-4 max-w-2xl text-lg leading-relaxed text-pretty text-muted-foreground">{SERVICES_HUB.intro}</p>
          <ul className="mt-7 flex flex-wrap gap-x-8 gap-y-3 text-sm">
            {(
              [
                [CATALOG_TOTALS.platforms, "platforms"],
                [CATALOG_TOTALS.services, "services listed"],
                [priced, "with published prices"],
              ] as const
            ).map(([n, label]) => (
              <li key={label} className="flex items-baseline gap-1.5">
                <span className="font-heading text-2xl font-extrabold tabular-nums">{n}</span>
                <span className="text-muted-foreground">{label}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-labelledby="what-is-smm-panel" className="pt-14 sm:pt-20">
        <div className={wrap}>
          <div className="rounded-3xl border bg-card p-6 sm:p-8">
            <h2 id="what-is-smm-panel" className="font-heading text-xl font-extrabold sm:text-2xl">
              {SERVICES_HUB.definition.q}
            </h2>
            <p className="mt-3 max-w-3xl text-base leading-relaxed text-pretty text-muted-foreground sm:text-lg">{SERVICES_HUB.definition.a}</p>
          </div>
        </div>
      </section>

      <section aria-labelledby="by-platform" className="py-14 sm:py-20">
        <div className={wrap}>
          <SectionTitle id="by-platform" eyebrow="By platform" title="Choose a platform">
            Each page lists that platform&apos;s services with their prices and availability, explains what the numbers mean there, and answers common questions.
          </SectionTitle>
          <ul className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {SERVICE_PAGE_PLATFORMS.map((p) => {
              const s = platformSummary(p.id);
              return (
                <li key={p.id}>
                  <Link href={servicePagePath(p.id)} className={cn("group flex h-full items-start gap-4 rounded-2xl border bg-card p-4 transition-colors hover:border-primary/30 sm:p-5", focus)}>
                    <PlatformTile platform={p} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="font-bold">{p.name} services</span>
                        <ArrowRight className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
                      </span>
                      <span className="mt-0.5 block text-sm text-muted-foreground">{p.tagline}</span>
                      <span className="mt-2 block text-xs font-medium text-muted-foreground">
                        {s.total} services · {s.categories.map((c) => CATEGORY_META[c].short).join(", ")}
                      </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      </section>

      <HowOrdering headingId="how-ordering" />

      <section aria-labelledby="services-faq" className="pb-16 sm:pb-24">
        <div className={wrap}>
          <SectionTitle id="services-faq" eyebrow="FAQ" title="Questions about SMM panels and Sociotix" />
          <FaqList items={SERVICES_HUB.faq} />
        </div>
      </section>
    </>
  );
}

/* ---------------------------------------------- platform ---------------------------------------------- */

export function PlatformServicesPage({ platform, copy, prices }: { platform: Platform; copy: ServicePageCopy; prices: Prices }) {
  const list = servicesFor(platform.id);
  const groups = CATEGORY_ORDER.map((c) => ({ c, items: list.filter((s) => s.category === c) })).filter((g) => g.items.length);
  const orderable = list.filter((s) => prices[s.id]?.orderable).length;
  const others = SERVICE_PAGE_PLATFORMS.filter((p) => p.id !== platform.id);
  return (
    <>
      <section className="border-b bg-muted/30 pt-10 pb-12 sm:pt-14 sm:pb-16">
        <div className={wrap}>
          <Breadcrumbs items={[{ name: "Home", href: "/" }, { name: "Services", href: SERVICES_PATH }, { name: platform.name }]} />
          <div className="mt-6 flex items-start gap-4 sm:gap-5">
            <PlatformTile platform={platform} size="lg" className="mt-1 hidden sm:grid" />
            <div className="min-w-0">
              <h1 className="max-w-3xl font-heading text-[2rem] leading-[1.1] font-extrabold tracking-tight text-balance sm:text-[2.75rem]">{copy.h1}</h1>
              <p className="mt-4 max-w-2xl text-lg leading-relaxed text-pretty text-muted-foreground">{copy.intro}</p>
            </div>
          </div>
          <p className="mt-6 flex items-center gap-2 text-sm">
            {orderable ? <CircleCheck className="size-4 text-ok" aria-hidden /> : <Eye className="size-4 text-muted-foreground" aria-hidden />}
            <span>
              <span className="font-semibold">
                {list.length} {platform.name} services listed
              </span>
              <span className="text-muted-foreground"> · {orderable ? `${orderable} ready to order` : "ordering opens soon"}</span>
            </span>
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link href="/register" className={primaryBtn}>
              Create a free account <ArrowRight className="size-4" aria-hidden />
            </Link>
            <Link href="/#services" className={ghostBtn}>
              Browse the full catalog
            </Link>
          </div>
        </div>
      </section>

      <section aria-labelledby="platform-services" className="py-14 sm:py-20">
        <div className={wrap}>
          <SectionTitle id="platform-services" eyebrow="Services" title={`Every ${platform.name} service on Sociotix`}>
            Grouped by what each one does. Metric services are priced per 1,000; campaigns are quoted for your goals and budget.
          </SectionTitle>
          <div className="mt-8 space-y-10">
            {groups.map(({ c, items }) => {
              const Icon = CATEGORY_ICONS[c];
              return (
                <div key={c}>
                  <h3 className="flex items-center gap-2 text-sm font-bold tracking-wide text-muted-foreground uppercase">
                    <Icon className="size-4" aria-hidden /> {CATEGORY_META[c].label}
                  </h3>
                  <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {items.map((s) => {
                      const p = prices[s.id];
                      return (
                        <li key={s.id} className="flex flex-col rounded-2xl border bg-card p-4 sm:p-5">
                          <h4 className="font-semibold">{s.name}</h4>
                          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{s.description}</p>
                          <p className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-4 text-sm">
                            <span className={cn("font-semibold tabular-nums", !p && "text-muted-foreground")}>{priceText(s, p)}</span>
                            <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", p?.orderable ? "bg-ok-soft text-ok" : "bg-muted text-muted-foreground")}>{p?.orderable ? "Ready to order" : "Ordering soon"}</span>
                          </p>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <section aria-labelledby="platform-notes" className="border-y bg-muted/30 py-14 sm:py-20">
        <div className={wrap}>
          <SectionTitle id="platform-notes" eyebrow="Good to know" title={`What the numbers mean on ${platform.name}`} />
          <ul className="mt-8 grid gap-4 md:grid-cols-3">
            {copy.notes.map((n) => (
              <li key={n.title} className="rounded-2xl border bg-card p-5 sm:p-6">
                <h3 className="font-bold">{n.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{n.body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <HowOrdering headingId="how-ordering" />

      <section aria-labelledby="platform-faq" className="pb-14 sm:pb-20">
        <div className={wrap}>
          <SectionTitle id="platform-faq" eyebrow="FAQ" title={`${platform.name} services: common questions`} />
          <FaqList items={platformFaq(copy)} />
        </div>
      </section>

      <section aria-labelledby="other-platforms" className="border-t py-14 sm:py-16">
        <div className={wrap}>
          <h2 id="other-platforms" className="text-lg font-bold">
            Services for other platforms
          </h2>
          <ul className="mt-4 flex flex-wrap gap-2">
            {others.map((p) => (
              <li key={p.id}>
                <Link href={servicePagePath(p.id)} className={cn("inline-flex items-center gap-2 rounded-full border bg-card py-1.5 ps-1.5 pe-3.5 text-sm font-medium transition-colors hover:border-primary/30", focus)}>
                  <PlatformTile platform={p} size="xs" />
                  {p.name} services
                </Link>
              </li>
            ))}
            <li>
              <Link href={SERVICES_PATH} className={cn("inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold text-primary hover:underline dark:text-[#b9a6ff]", focus)}>
                All services <ArrowRight className="size-4" aria-hidden />
              </Link>
            </li>
          </ul>
        </div>
      </section>
    </>
  );
}

/** The platform's own questions, then the shared ones: exactly what the page shows, for FAQPage JSON-LD too. */
export const platformFaq = (copy: ServicePageCopy) => [...copy.faq, ...SHARED_FAQ];
