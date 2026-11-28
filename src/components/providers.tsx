"use client";

import * as React from "react";
import Link from "next/link";
import { ThemeProvider } from "next-themes";
import { MotionConfig } from "motion/react";
import { ArrowRight, Clock3, MessageSquareText, Minus, Plus, X } from "lucide-react";
import { PlatformTile } from "@/components/brand";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { PLATFORM_BY_ID, type ServiceCategory, type ServiceStatus } from "@/lib/catalog";
import { minimumChargeableQuantity } from "@/lib/money";
import { money, priceMicros, quoteTotal, sampleQuantities } from "@/lib/published-prices";
import { cn } from "@/lib/utils";

/** "views" from "Instagram Reels Views": what the customer is counting, for the calculator's wording. */
function unitNoun(title: string) {
  const last = title.trim().split(/\s+/).at(-1)?.toLowerCase() ?? "";
  return /^[a-z]+s$/.test(last) ? last : "units";
}

const parseQty = (raw: string) => {
  const digits = raw.replace(/[,\s_]/g, "");
  return /^\d{1,10}$/.test(digits) ? Number(digits) : null;
};
const fmt = (n: number) => n.toLocaleString("en-US");
/** 10K, 1.5M: short labels for the quick picks. */
const short = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${+(n / 1_000).toFixed(1)}K` : String(n));

const ctaClass =
  "group inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-5 text-[0.95rem] font-semibold whitespace-nowrap text-primary-foreground shadow-[0_8px_20px_-10px_rgb(112_71_235/0.9)] transition-[background-color,box-shadow,translate] duration-200 hover:-translate-y-px hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-primary/35 focus-visible:outline-none active:translate-y-0 motion-reduce:transition-none motion-reduce:hover:translate-y-0";

/**
 * Marketplace service quick-view, built around one flow: choose how many → see the total → continue.
 * Every total is the shared calculation in lib/money (rounded once, half-up), the same one the server charges.
 */
function ServiceQuickView({ info, service, onClose }: { info: PreviewInfo; service: NonNullable<PreviewInfo["service"]>; onClose: () => void }) {
  const platform = PLATFORM_BY_ID[service.platformId];
  const priced = typeof service.amount === "number";
  const noun = unitNoun(info.title);
  const id = React.useId();

  const micros = priced ? priceMicros({ amount: service.amount!, micros: service.micros ?? undefined }) : 0;
  const limits = service.limits ?? null;
  const samples = priced ? sampleQuantities(service.amount!, limits) : [];
  const min = priced ? Math.max(limits?.min ?? 1, minimumChargeableQuantity("per1000", micros)) : 1;
  const max = limits?.max ?? 100_000_000;
  const step = Math.max(min, (samples[0] ?? 1_000) / 10);

  const [raw, setRaw] = React.useState(() => (samples[0] ? fmt(samples[0]) : ""));
  const qty = parseQty(raw);
  const problem = !priced ? null : raw.trim() === "" ? `Enter how many ${noun} you need.` : qty === null || qty < 1 ? "Use whole numbers only." : qty < min ? `The minimum is ${fmt(min)}.` : qty > max ? `The maximum is ${fmt(max)}.` : null;
  const valid = priced && !problem && qty !== null;
  const total = valid ? quoteTotal(micros, qty) : null;
  const set = (n: number) => setRaw(fmt(Math.min(max, Math.max(min, n))));
  const href = info.action ? (valid ? `${info.action.href}&quantity=${qty}` : info.action.href) : null;

  return (
    <DialogContent
      showCloseButton={false}
      className="grid-cols-[minmax(0,1fr)] gap-0 overflow-hidden rounded-[1.5rem] border-border/70 p-0 shadow-[0_24px_64px_-24px_rgb(32_33_39/0.45)] sm:max-w-[30rem] dark:shadow-[0_24px_64px_-20px_rgb(0_0_0/0.8)]"
    >
      <div className="max-h-[calc(100dvh-8rem)] overflow-y-auto">
        {/* Header */}
        <div className="relative px-5 pt-5 sm:px-6 sm:pt-6">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute end-3.5 top-3.5 grid size-9 place-items-center rounded-full text-muted-foreground/80 transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none"
          >
            <X className="size-4" aria-hidden />
          </button>
          <div className="flex items-center gap-3.5 pe-9">
            {platform ? <PlatformTile platform={platform} size="md" className="size-12 shrink-0 rounded-[0.9rem]" /> : null}
            <div className="min-w-0">
              <DialogTitle className="font-heading text-[1.2rem] leading-tight font-extrabold tracking-[-0.02em] text-balance">{info.title}</DialogTitle>
              <p className="mt-1 text-[0.8rem] text-muted-foreground">
                {platform?.name} · {service.category}
              </p>
            </div>
          </div>
          <DialogDescription className="mt-3.5 text-[0.88rem] leading-relaxed text-muted-foreground">{service.description}</DialogDescription>
        </div>

        {priced ? (
          <div className="px-5 pt-5 pb-1 sm:px-6">
            {/* 1. How many */}
            <div className="flex items-baseline justify-between gap-3">
              <label htmlFor={id} className="text-[0.9rem] font-semibold">
                How many {noun} do you need?
              </label>
              <span className="shrink-0 text-[0.8rem] text-muted-foreground tabular-nums">
                {money(service.amount!)} {service.unit}
              </span>
            </div>
            <div className="mt-2.5 flex items-center gap-2">
              <button
                type="button"
                aria-label={`${step === 1 ? "One" : fmt(step)} fewer`}
                disabled={!qty || qty <= min}
                onClick={() => set((qty ?? min) - step)}
                className="grid size-12 shrink-0 place-items-center rounded-xl border bg-card text-foreground transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none disabled:opacity-40"
              >
                <Minus className="size-4" aria-hidden />
              </button>
              <div className="relative min-w-0 flex-1">
                <input
                  id={id}
                  inputMode="numeric"
                  autoComplete="off"
                  value={raw}
                  onChange={(e) => setRaw(e.target.value)}
                  onBlur={() => qty !== null && setRaw(fmt(qty))}
                  aria-invalid={Boolean(problem)}
                  aria-describedby={`${id}-note`}
                  className={cn(
                    "h-12 w-full rounded-xl border bg-card ps-4 pe-16 text-center text-[1.1rem] font-bold tabular-nums outline-none transition-colors focus-visible:border-primary/50 focus-visible:ring-3 focus-visible:ring-primary/15",
                    problem && "border-destructive/50 focus-visible:border-destructive/60 focus-visible:ring-destructive/15",
                  )}
                />
                <span className="pointer-events-none absolute end-3.5 top-1/2 -translate-y-1/2 text-[0.78rem] text-muted-foreground">{noun}</span>
              </div>
              <button
                type="button"
                aria-label={`${fmt(step)} more`}
                disabled={qty !== null && qty >= max}
                onClick={() => set((qty ?? 0) + step)}
                className="grid size-12 shrink-0 place-items-center rounded-xl border bg-card text-foreground transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none disabled:opacity-40"
              >
                <Plus className="size-4" aria-hidden />
              </button>
            </div>
            <div className="mt-2.5 grid grid-cols-3 gap-2" role="group" aria-label="Quick picks">
              {samples.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setRaw(fmt(q))}
                  aria-pressed={qty === q}
                  aria-label={`${fmt(q)} ${noun}`}
                  className={cn(
                    "h-9 rounded-full border text-[0.82rem] font-semibold tabular-nums transition-colors focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none",
                    qty === q ? "border-primary bg-primary text-primary-foreground" : "bg-card text-foreground/80 hover:border-foreground/25",
                  )}
                >
                  {short(q)}
                </button>
              ))}
            </div>

            {/* 2. The total */}
            <div className="mt-4 flex items-end justify-between gap-4 rounded-2xl bg-muted/50 px-4 py-3.5 dark:bg-muted/30">
              <div className="min-w-0">
                <p className="text-[0.8rem] font-medium text-muted-foreground">Your total</p>
                <p id={`${id}-note`} aria-live="polite" className={cn("mt-0.5 text-[0.76rem]", problem ? "font-medium text-destructive" : "text-muted-foreground")}>
                  {problem ?? `${fmt(qty!)} ${noun} × ${money(service.amount!)} ${service.unit}`}
                </p>
              </div>
              <output htmlFor={id} className="shrink-0 font-heading text-[1.75rem] leading-none font-extrabold tracking-tight tabular-nums">
                {total ?? "—"}
              </output>
            </div>
            <p className="mt-2 px-1 text-[0.72rem] text-muted-foreground">
              {limits ? `Order ${fmt(min)} to ${fmt(max)}. ` : ""}This is exactly what you’d be charged.
            </p>
          </div>
        ) : service.quote ? (
          <div className="px-5 pt-5 sm:px-6">
            <p className="flex gap-3 rounded-2xl bg-muted/50 p-4 text-[0.86rem] dark:bg-muted/30">
              <MessageSquareText className="mt-0.5 size-4 shrink-0 text-primary dark:text-[#c4b5ff]" aria-hidden />
              <span>
                <span className="font-semibold">Custom quote.</span> <span className="text-muted-foreground">Priced per campaign around your goals and budget.</span>
              </span>
            </p>
          </div>
        ) : (
          <div className="px-5 pt-5 sm:px-6">
            <p className="flex items-center gap-2 rounded-2xl bg-muted/50 px-4 py-3 text-[0.86rem] font-medium dark:bg-muted/30">
              <span className="size-1.5 rounded-full bg-soon" aria-hidden />
              Pricing coming soon
            </p>
          </div>
        )}

        {/* 3. Continue */}
        <div className="px-5 pt-4 pb-5 sm:px-6 sm:pb-6">
          {info.action && href ? (
            <Link href={href} onClick={onClose} className={ctaClass}>
              {info.action.label}
              {total ? <span className="font-normal opacity-80">· {total}</span> : null}
              <ArrowRight className="size-4 transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none rtl:-scale-x-100" aria-hidden />
            </Link>
          ) : (
            <Button variant="outline" className="h-12 w-full rounded-full" onClick={onClose}>
              Close
            </Button>
          )}
          <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-[0.76rem] text-muted-foreground">
            <Clock3 className="size-3.5 shrink-0" aria-hidden />
            {service.orderable ? "Ready to order." : "Ordering opens soon. Nothing is charged until then."}
          </p>
        </div>
      </div>
    </DialogContent>
  );
}

/* -------------------------------------------------------------------------- */
/*  Preview dialog — stands in for pages that don't exist yet                 */
/* -------------------------------------------------------------------------- */

export interface PreviewInfo {
  title: string;
  description?: string;
  /** Optional next step that leads to a page that already exists. */
  action?: { label: string; href: string };
  /** A catalog service: shows the service quick-view instead of the generic preview. */
  service?: {
    platformId: string;
    category: string;
    description: string;
    price: string | null;
    /** Published price per unit block (e.g. per 1,000); absent when not priced. */
    amount?: number | null;
    /** The exact rate in micro-dollars; example totals are calculated from it. */
    micros?: number | null;
    unit?: string;
    limits?: { min: number; max: number } | null;
    /** Campaign services are quoted per campaign. */
    quote?: boolean;
    orderable?: boolean;
  };
}

const PreviewContext = React.createContext<(info: PreviewInfo) => void>(() => {});

export const usePreview = () => React.useContext(PreviewContext);

function PreviewProvider({ children }: { children: React.ReactNode }) {
  const [info, setInfo] = React.useState<PreviewInfo | null>(null);
  const [open, setOpen] = React.useState(false);

  const show = React.useCallback((next: PreviewInfo) => {
    setInfo(next);
    setOpen(true);
  }, []);

  return (
    <PreviewContext.Provider value={show}>
      {children}
      <Dialog open={open} onOpenChange={setOpen}>
        {info?.service ? (
          <ServiceQuickView key={info.title} info={info} service={info.service} onClose={() => setOpen(false)} />
        ) : (
        <DialogContent className="gap-5 p-6 sm:max-w-md">
          <DialogHeader className="gap-3">
            <span className="grid size-10 place-items-center rounded-xl bg-secondary text-secondary-foreground">
              <Clock3 className="size-5" aria-hidden />
            </span>
            <DialogTitle className="text-lg font-semibold">{info?.title}</DialogTitle>
            <DialogDescription className="leading-relaxed">
              {info?.description ??
                "This part of Sociotix isn't available yet."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="-mx-6 -mb-6 rounded-b-xl px-6">
            {info?.action ? (
              <>
                <Button variant="ghost" className="h-9 rounded-full px-4" onClick={() => setOpen(false)}>
                  Close
                </Button>
                <Link
                  href={info.action.href}
                  onClick={() => setOpen(false)}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  {info.action.label}
                  <ArrowRight className="size-4" aria-hidden />
                </Link>
              </>
            ) : (
              <Button className="h-9 rounded-full px-4" onClick={() => setOpen(false)}>
                Got it
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
        )}
      </Dialog>
    </PreviewContext.Provider>
  );
}

/* -------------------------------------------------------------------------- */
/*  Marketplace filters — shared so other sections can deep-link into them    */
/* -------------------------------------------------------------------------- */

export type CategoryFilter = ServiceCategory | "all";
export type StatusFilter = ServiceStatus | "all";

interface CatalogFilters {
  platform: string;
  category: CategoryFilter;
  status: StatusFilter;
  query: string;
}

interface CatalogFilterContextValue extends CatalogFilters {
  update: (patch: Partial<CatalogFilters>) => void;
  reset: () => void;
  /** Apply filters, then scroll the marketplace into view. */
  explore: (patch?: Partial<CatalogFilters>) => void;
}

const DEFAULT_FILTERS: CatalogFilters = {
  platform: "all",
  category: "all",
  status: "all",
  query: "",
};

const CatalogFilterContext = React.createContext<CatalogFilterContextValue | null>(null);

export function useCatalogFilters() {
  const ctx = React.useContext(CatalogFilterContext);
  if (!ctx) throw new Error("useCatalogFilters must be used inside <Providers>");
  return ctx;
}

function CatalogFilterProvider({ children }: { children: React.ReactNode }) {
  const [filters, setFilters] = React.useState<CatalogFilters>(DEFAULT_FILTERS);

  const value = React.useMemo<CatalogFilterContextValue>(
    () => ({
      ...filters,
      update: (patch) => setFilters((f) => ({ ...f, ...patch })),
      reset: () => setFilters(DEFAULT_FILTERS),
      explore: (patch) => {
        setFilters({ ...DEFAULT_FILTERS, ...patch });
        requestAnimationFrame(() =>
          document.getElementById("services")?.scrollIntoView({ block: "start" }),
        );
      },
    }),
    [filters],
  );

  return <CatalogFilterContext.Provider value={value}>{children}</CatalogFilterContext.Provider>;
}

/* -------------------------------------------------------------------------- */

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem disableTransitionOnChange>
      <MotionConfig reducedMotion="user">
        <PreviewProvider>
          <CatalogFilterProvider>{children}</CatalogFilterProvider>
        </PreviewProvider>
      </MotionConfig>
    </ThemeProvider>
  );
}
