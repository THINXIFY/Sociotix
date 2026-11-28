"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowDownRight, ArrowRight, ArrowUpRight, CalendarRange, Check, CircleCheck, CircleDashed, ExternalLink, Flag, Inbox, type LucideIcon, Package, PenLine, RefreshCw, ShieldAlert, Tag, UserPlus, Users, Wallet } from "lucide-react";
import { useViewer } from "@/components/auth/viewer";
import { type Compared, type OverviewResponse, RANGE_PRESETS, type RangePreset, type SeriesPoint } from "@/lib/admin-overview";
import { api, ApiError } from "@/lib/live-account";
import { ORDER_STATUS_META, type OrderStatus } from "@/lib/orders";
import { cn } from "@/lib/utils";

/*
 * Live Admin Overview (Phase 5H-A, redesigned in DEP-02). Everything comes from GET /api/admin/overview, which only
 * returns the sections this viewer's role may see. Nothing is polled; Refresh fetches again. All periods are UTC days.
 *
 * Layout, top to bottom: a greeting with a one-line summary → quick actions → what needs action now (only when
 * something does) → four key numbers with 30-day trend lines → one tabbed trend chart beside the launch checklist
 * (until every step is done) → order insights (once orders exist) → recent activity beside money and AI. Each card
 * carries one short line of context at most; details live on the linked pages.
 */

export const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: Math.abs(cents) >= 1_000_000 ? 0 : 2 }).format(cents / 100);
export const num = (v: number) => new Intl.NumberFormat("en-US").format(v);
const compact = (v: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(v);
export const micros = (m: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: m < 10_000_000 ? 4 : 2 }).format(m / 1_000_000);
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
const when = (iso: string) => {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
};
export const bucketLabel = (iso: string, unit: "hour" | "day", tz = "UTC") =>
  unit === "hour" ? new Date(iso).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz }) : new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: tz });
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
const card = "min-w-0 rounded-2xl border bg-card";
const focus = "focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none";
const btn = cn("inline-flex h-9 items-center justify-center gap-1.5 rounded-full px-3.5 text-sm font-semibold transition-colors duration-200 disabled:pointer-events-none disabled:opacity-50", focus);
const linkText = "font-semibold text-primary hover:underline dark:text-[#b9a6ff]";

export function LiveAdminOverview() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  // No ?range= means the saved default range, which the server applies.
  const urlPreset = (RANGE_PRESETS.some(([id]) => id === params.get("range")) ? params.get("range") : null) as RangePreset | null;
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const [draft, setDraft] = React.useState({ from, to });
  const [n, setN] = React.useState(0);
  const qs = new URLSearchParams(urlPreset ? { range: urlPreset } : {});
  if (urlPreset === "custom") {
    qs.set("from", from);
    qs.set("to", to);
  }
  const url = urlPreset === "custom" && (!from || !to) ? null : `/api/admin/overview?${qs}`;
  const key = url ? `${url}#${n}` : null;
  const [state, setState] = React.useState<{ key?: string; data?: OverviewResponse; error?: string }>({});
  React.useEffect(() => {
    if (!url || !key) return;
    let cancelled = false;
    api<OverviewResponse>(url).then(
      (data) => !cancelled && setState({ key, data }),
      (e: unknown) => !cancelled && setState((s) => ({ ...s, key, error: e instanceof ApiError || e instanceof Error ? e.message : "The overview couldn't be loaded." })),
    );
    return () => {
      cancelled = true;
    };
  }, [url, key]);
  const loading = Boolean(key) && state.key !== key;
  const d = state.data;
  const preset = urlPreset ?? d?.range.preset ?? null;
  const go = (patch: Record<string, string | null>) => {
    const u = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) u.set(k, v);
      else u.delete(k);
    }
    router.replace(`${pathname}?${u}`, { scroll: false });
  };
  const today = new Date().toLocaleDateString("en-CA", { timeZone: d?.range.timezone ?? "UTC" });
  const viewer = useViewer();
  const firstName = viewer?.name.trim().split(/\s+/)[0] ?? "";

  return (
    <div className="mx-auto max-w-[88rem] px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <p className="text-sm font-medium text-muted-foreground">Overview</p>
          {/* The greeting uses the browser's clock, so it renders only after the data loads (client-side), never on the server. */}
          <h1 className="mt-1 font-heading text-[1.6rem] leading-tight font-extrabold tracking-tight sm:text-[1.85rem]">
            {d ? (
              <>
                {greeting(new Date().getHours())}
                {firstName ? `, ${firstName}` : ""}
              </>
            ) : (
              <span className="inline-block h-[1.2em] w-64 max-w-full animate-pulse rounded-lg bg-muted align-middle motion-reduce:animate-none" aria-label="Overview" />
            )}
          </h1>
          <p className="mt-1.5 text-[0.95rem] text-muted-foreground" aria-live="polite">
            {d ? summary(d) : "Loading your overview…"}
          </p>
        </div>
        <div className="flex min-w-0 flex-col gap-2 lg:items-end">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex min-w-0 gap-0.5 overflow-x-auto rounded-full border bg-card p-1" role="radiogroup" aria-label="Date range">
              {RANGE_PRESETS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={preset === id}
                  onClick={() => (id === "custom" ? go({ range: "custom", from: draft.from || d?.range.from || null, to: draft.to || d?.range.to || null }) : go({ range: id, from: null, to: null }))}
                  className={cn("inline-flex h-8 shrink-0 items-center rounded-full px-2.5 text-[0.8rem] font-semibold whitespace-nowrap transition-colors sm:px-3", focus, preset === id ? "bg-graphite text-white dark:bg-white dark:text-graphite" : "text-muted-foreground hover:bg-muted hover:text-foreground")}
                >
                  {label}
                </button>
              ))}
            </div>
            <button type="button" onClick={() => setN((x) => x + 1)} disabled={loading || !url} className={cn(btn, "size-10 shrink-0 border bg-card px-0 hover:bg-muted")} aria-label="Refresh overview" title="Refresh">
              <RefreshCw className={cn("size-4", loading && "animate-spin motion-reduce:animate-none")} aria-hidden />
            </button>
          </div>
          {preset === "custom" ? (
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                go({ range: "custom", from: draft.from, to: draft.to });
              }}
            >
              <label className="text-xs font-semibold text-muted-foreground">
                From
                <input type="date" required max={today} value={draft.from || from} onChange={(e) => setDraft((x) => ({ ...x, from: e.target.value }))} className="mt-1 block h-9 rounded-xl border bg-background px-2.5 text-sm text-foreground dark:bg-muted/30" />
              </label>
              <label className="text-xs font-semibold text-muted-foreground">
                To
                <input type="date" required max={today} value={draft.to || to} onChange={(e) => setDraft((x) => ({ ...x, to: e.target.value }))} className="mt-1 block h-9 rounded-xl border bg-background px-2.5 text-sm text-foreground dark:bg-muted/30" />
              </label>
              <button type="submit" className={cn(btn, "bg-primary text-primary-foreground hover:bg-primary/90")}>
                Apply
              </button>
            </form>
          ) : null}
          {d ? (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <CalendarRange className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">
                {d.range.label} · Updated {time(d.generatedAt)}
              </span>
            </p>
          ) : null}
        </div>
      </header>

      <QuickActions sections={viewer?.sections ?? []} />

      {state.error && state.key === key ? (
        <div role="alert" className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive/[0.05] p-4 text-sm">
          <span>
            <span className="font-semibold">The overview couldn&apos;t be loaded.</span> <span className="text-muted-foreground">{state.error}</span>
          </span>
          <button type="button" onClick={() => setN((x) => x + 1)} className={cn(btn, "border bg-card hover:bg-muted")}>
            Try again
          </button>
        </div>
      ) : null}

      {!d ? <Skeleton /> : <Dashboard d={d} stale={loading} />}
    </div>
  );
}

function Skeleton() {
  const b = "animate-pulse rounded-2xl bg-muted motion-reduce:animate-none";
  return (
    <div className="mt-6 space-y-5" aria-busy="true">
      <span className="sr-only">Loading the overview…</span>
      <div className={cn("h-14", b)} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={cn("h-28", b)} />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className={cn("h-80 lg:col-span-2", b)} />
        <div className={cn("h-80", b)} />
      </div>
    </div>
  );
}

function Dashboard({ d, stale }: { d: OverviewResponse; stale: boolean }) {
  const periodWord = d.range.preset === "today" ? "today" : "in this period";
  const noOrdersYet = d.orders ? d.orders.total === 0 : false;
  const steps = launchSteps(d);
  const showGuide = steps.length > 0 && steps.some((s) => !s.done);
  return (
    <div className={cn("mt-6 space-y-6 transition-opacity", stale && "opacity-60")} aria-busy={stale}>
      <Attention d={d} />

      {/* Key numbers: one value, one short line and a small trend line each. */}
      {d.customers || d.orders || d.finance ? (
        <section aria-label="Key figures" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {d.customers ? <Kpi icon={Users} label="Customers" value={num(d.customers.total)} hint={`${num(d.customers.new.value)} new ${periodWord}`} delta={d.customers.new} href="/admin/customers" series={d.customers.series} /> : null}
          {d.orders ? <Kpi icon={Package} label="Orders" value={num(d.orders.placed.value)} hint={`${num(d.orders.total)} all time`} delta={d.orders.placed} href="/admin/orders" series={d.orders.series} /> : null}
          {d.finance ? (
            <Kpi
              icon={CircleCheck}
              label="Revenue"
              value={money(d.finance.revenueCents.value)}
              hint={d.finance.revenuePolicy === "deferred" ? "Recognition deferred by policy" : `${plural(d.finance.recognizedOrders, "completed order")}`}
              delta={d.finance.revenueCents}
              href="/admin/payments"
              accent
            />
          ) : null}
          {d.finance ? <Kpi icon={Wallet} label="Wallet deposits" value={money(d.finance.fundingCents.value)} hint={`${plural(d.finance.fundingCount, "deposit")} · not revenue`} delta={d.finance.fundingCents} href="/admin/payments" series={d.finance.fundingSeries} /> : null}
        </section>
      ) : null}

      {/* Trend chart beside the launch checklist, which disappears once every step is done. */}
      {d.orders || d.customers || d.finance || showGuide ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {d.orders || d.customers || d.finance ? <Trends d={d} className={showGuide ? "lg:col-span-2" : "lg:col-span-3"} /> : null}
          {showGuide ? <LaunchGuide steps={steps} checkoutOff={d.services ? !d.services.checkoutEnabled : false} /> : null}
        </div>
      ) : null}

      {/* Order insights: one quiet line until the first order exists. */}
      {d.orders ? (
        noOrdersYet ? (
          <div className={cn(card, "flex items-center gap-3 px-4 py-3.5 text-sm text-muted-foreground")}>
            <CircleDashed className="size-4 shrink-0" aria-hidden />
            Order insights (status, top services, platforms) appear here once the first order is placed.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Panel title="Order status" aside={periodWord === "today" ? "Today" : "This period"}>
              <HBars empty="No orders in this period." items={d.orders.byStatus.map((s) => ({ key: s.status, label: ORDER_STATUS_META[s.status as OrderStatus]?.label ?? s.status, value: s.count, href: `/admin/orders?status=${s.status}` }))} format={num} />
            </Panel>
            <Panel title="Top services" aside={periodWord === "today" ? "Today" : "This period"}>
              {d.orders.topServices.length ? (
                <ol className="space-y-2.5">
                  {d.orders.topServices.slice(0, 5).map((s, i) => (
                    <li key={s.id} className="flex items-center gap-3">
                      <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-muted text-xs font-bold tabular-nums">{i + 1}</span>
                      <span className="min-w-0 flex-1 truncate text-sm font-medium" title={s.name}>
                        {s.name}
                      </span>
                      <span className="shrink-0 text-sm font-semibold tabular-nums">{num(s.orders)}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <Quiet text="No orders in this period." />
              )}
            </Panel>
            <Panel title="By platform" aside={periodWord === "today" ? "Today" : "This period"}>
              <HBars empty="No orders in this period." items={d.orders.platforms.map((p) => ({ key: p.name, label: p.name, value: p.orders }))} format={num} />
            </Panel>
          </div>
        )
      ) : null}

      {/* Activity beside money and AI. */}
      {d.activity || d.finance || d.ai ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 lg:items-start">
          {d.activity ? <Activity items={d.activity} className={d.finance || d.ai ? "lg:col-span-2" : "lg:col-span-3"} /> : null}
          {d.finance || d.ai ? (
            <div className="flex min-w-0 flex-col gap-4">
              {d.finance ? <MoneyCard f={d.finance} orderValueCents={d.orders?.valueCents.value ?? null} /> : null}
              {d.ai ? <AiCard ai={d.ai} periodWord={periodWord} /> : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export const greeting = (hour: number) => (hour < 5 ? "Good evening" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening");

type AttentionItem = { icon: LucideIcon; label: string; count: number; href: string };

/** Work queues the viewer's role can see, in priority order. */
function attentionItems(d: OverviewResponse): AttentionItem[] {
  const items: AttentionItem[] = [];
  if (d.orders) items.push({ icon: Package, label: "orders to review", count: d.orders.queues.review, href: "/admin/orders?status=pending_review" });
  if (d.finance) items.push({ icon: Wallet, label: "deposits to verify", count: d.finance.depositsAwaitingReview, href: "/admin/payments?status=under_review" });
  if (d.support) items.push({ icon: Inbox, label: "tickets need a reply", count: d.support.needsReply, href: "/admin/support" });
  if (d.providers) items.push({ icon: ShieldAlert, label: "uncertain supplier outcomes", count: d.providers.unknownOutcomes, href: "/admin/providers" });
  if (d.referrals) items.push({ icon: Flag, label: "flagged referrals", count: d.referrals.flaggedOpen, href: "/admin/referrals" });
  return items;
}

/** One sentence under the greeting: what happened in the period and whether anything is waiting. */
export function summary(d: OverviewResponse): string {
  const span = d.range.preset === "today" ? "today" : "in this period";
  const signups = d.customers?.new.value;
  const orders = d.orders?.placed.value;
  const parts: string[] = [];
  if (signups !== undefined && orders !== undefined && !signups && !orders) parts.push(`No new sign-ups or orders ${span} yet.`);
  else {
    const bits = [signups !== undefined ? plural(signups, "new sign-up") : null, orders !== undefined ? plural(orders, "order") : null].filter(Boolean);
    if (bits.length) parts.push(`${bits.join(" and ")} ${span}.`);
  }
  const items = attentionItems(d);
  if (items.length) {
    const due = items.reduce((s, i) => s + i.count, 0);
    parts.push(due ? `${plural(due, "item")} ${due === 1 ? "needs" : "need"} your attention.` : "Nothing needs your attention.");
  }
  return parts.join(" ");
}

/** Shortcuts to the most frequent jobs, limited to the sections this role can open. */
function QuickActions({ sections }: { sections: string[] }) {
  const actions: { section: string; label: string; href: string; icon: LucideIcon }[] = [
    { section: "services", label: "Edit prices", href: "/admin/services", icon: Tag },
    { section: "customers", label: "Customers", href: "/admin/customers", icon: Users },
    { section: "support", label: "Support inbox", href: "/admin/support", icon: Inbox },
    { section: "blog", label: "Write a post", href: "/admin/blog/new", icon: PenLine },
    { section: "staff", label: "Invite staff", href: "/admin/staff", icon: UserPlus },
  ];
  const pill = cn("relative inline-flex h-9 shrink-0 items-center gap-2 rounded-full border bg-card px-3.5 text-sm font-medium whitespace-nowrap transition-colors hover:border-primary/30 hover:bg-primary/[0.04]", focus);
  return (
    <nav aria-label="Quick actions" className="-mx-4 mt-5 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <ul className="flex gap-2">
        {actions
          .filter((a) => sections.includes(a.section))
          .map((a) => (
            <li key={a.href}>
              <Link href={a.href} className={pill}>
                <a.icon className="size-4 text-primary dark:text-[#b9a6ff]" aria-hidden />
                {a.label}
              </Link>
            </li>
          ))}
        <li>
          <a href="/" target="_blank" rel="noopener" className={pill}>
            <ExternalLink className="size-4 text-primary dark:text-[#b9a6ff]" aria-hidden />
            View website
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </li>
      </ul>
    </nav>
  );
}

/** Only what needs a person now; nothing at all when every queue is empty (the summary line says so). */
function Attention({ d }: { d: OverviewResponse }) {
  const due = attentionItems(d).filter((i) => i.count > 0);
  if (!due.length) return null;
  return (
    <section aria-labelledby="needs-attention" className={cn(card, "border-soon/40 bg-soon-soft/40 p-3 sm:p-4")}>
      <h2 id="needs-attention" className="px-1 text-sm font-bold">
        Needs your attention
      </h2>
      <ul className="mt-2.5 flex flex-wrap gap-2">
        {due.map((i) => (
          <li key={i.label}>
            <Link href={i.href} className={cn("inline-flex items-center gap-2 rounded-full border bg-card py-1.5 ps-1.5 pe-3 text-sm transition-colors hover:border-soon/60", focus)}>
              <span className="grid h-6 min-w-6 place-items-center rounded-full bg-soon px-1.5 text-xs font-bold text-white tabular-nums">{num(i.count)}</span>
              {i.label}
              <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Kpi({ icon: Icon, label, value, hint, delta, href, accent, series }: { icon: LucideIcon; label: string; value: string; hint: string; delta?: Compared; href: string; accent?: boolean; series?: SeriesPoint[] }) {
  return (
    <Link href={href} className={cn(card, "group relative flex flex-col overflow-hidden p-4 transition-[border-color,box-shadow] duration-200 hover:border-primary/30 hover:shadow-[0_14px_30px_-24px_rgb(112_71_235/0.8)] sm:p-5", focus)}>
      {accent ? <span aria-hidden className="absolute inset-x-0 top-0 h-0.5 bg-lime" /> : null}
      <span className="flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-muted-foreground">
          <Icon className="size-4 shrink-0" aria-hidden />
          <span className="truncate">{label}</span>
        </span>
        <TrendChip c={delta} />
      </span>
      <span className="mt-3 flex items-end justify-between gap-3">
        <span className="min-w-0 truncate font-heading text-[1.4rem] leading-none font-extrabold tracking-tight tabular-nums sm:text-[1.75rem]">{value}</span>
        {series ? <Sparkline series={series} /> : null}
      </span>
      <span className="mt-2 truncate text-xs text-muted-foreground">{hint}</span>
    </Link>
  );
}

/**
 * Tiny trend line for a key number (decorative: the tabbed chart below has the same data with axes, tooltips and a
 * table). Hidden on the narrowest screens and when there is no history yet.
 */
function Sparkline({ series }: { series: SeriesPoint[] }) {
  const pts = series.filter((p) => !p.beforeData);
  if (pts.length < 2) return null;
  const w = 96;
  const h = 32;
  const max = Math.max(...pts.map((p) => p.value), 1);
  const xy = pts.map((p, i) => [(i / (pts.length - 1)) * w, h - 2 - (p.value / max) * (h - 4)] as const);
  const line = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="hidden h-8 w-20 shrink-0 text-primary min-[420px]:block sm:w-24 dark:text-[#9277f4]" aria-hidden focusable="false">
      <path d={`${line} L${w} ${h} L0 ${h} Z`} fill="currentColor" opacity={0.1} />
      <path d={line} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Small "+12%" chip, shown only when there is an earlier period to compare with. */
function TrendChip({ c }: { c?: Compared }) {
  if (!c || c.previous === null || c.previous === 0) return null;
  const pct = ((c.value - c.previous) / Math.abs(c.previous)) * 100;
  const flat = Math.abs(pct) < 0.5;
  const up = pct >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  const text = `${up ? "+" : "−"}${Math.abs(pct) >= 100 ? Math.round(Math.abs(pct)) : Math.abs(pct).toFixed(1)}%`;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[0.7rem] font-semibold tabular-nums", flat ? "bg-muted text-muted-foreground" : up ? "bg-ok-soft text-ok" : "bg-destructive/10 text-destructive")} title="Compared with the previous period">
      <Icon className="size-3" aria-hidden />
      {text}
      <span className="sr-only"> compared with the previous period</span>
    </span>
  );
}

type TrendTab = { id: string; label: string; total: string; series: SeriesPoint[]; format: (v: number) => string; axis?: (v: number) => string };

/** One chart card with a tab per series instead of a card per series. */
function Trends({ d, className }: { d: OverviewResponse; className?: string }) {
  const tabs: TrendTab[] = [];
  if (d.orders) tabs.push({ id: "orders", label: "Orders", total: num(d.orders.placed.value), series: d.orders.series, format: num });
  if (d.customers) tabs.push({ id: "signups", label: "Sign-ups", total: num(d.customers.new.value), series: d.customers.series, format: num });
  if (d.finance) tabs.push({ id: "deposits", label: "Deposits", total: money(d.finance.fundingCents.value), series: d.finance.fundingSeries, format: (c) => money(c), axis: (c) => `$${compact(c / 100)}` });
  const [active, setActive] = React.useState(tabs[0]?.id);
  const tab = tabs.find((t) => t.id === active) ?? tabs[0];
  if (!tab) return null;
  return (
    <section aria-label="Trends" className={cn(card, "flex flex-col p-4 sm:p-5", className)}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-0.5 rounded-full bg-muted p-1" role="tablist" aria-label="Chart">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`trend-tab-${t.id}`}
              aria-selected={t.id === tab.id}
              aria-controls="trend-panel"
              onClick={() => setActive(t.id)}
              className={cn("h-8 rounded-full px-3 text-[0.8rem] font-semibold transition-colors", focus, t.id === tab.id ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
            >
              {t.label}
            </button>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">
          <span className="font-heading text-lg font-extrabold text-foreground tabular-nums">{tab.total}</span> {d.range.preset === "today" ? "today" : "this period"}
        </p>
      </div>
      <div id="trend-panel" role="tabpanel" aria-labelledby={`trend-tab-${tab.id}`} className="grid min-w-0 flex-1">
        <Bars key={tab.id} tz={d.range.timezone} series={tab.series} unit={d.range.unit} label={tab.label} format={tab.format} axis={tab.axis} />
      </div>
    </section>
  );
}

type Step = { id: string; label: string; done: boolean; href: string; detail: string; progress?: number };

/**
 * The launch steps the overview can verify from real records, in the order they are usually done. Each step ticks
 * itself off from data, never by hand. Opening checkout stays a deliberate decision after the launch sign-off.
 */
export function launchSteps(d: OverviewResponse): Step[] {
  const steps: Step[] = [];
  const s = d.services;
  if (s) {
    const left = s.total - s.priced;
    steps.push({ id: "price", label: "Price every service", done: left <= 0, href: "/admin/services?pricing=unpriced", detail: left > 0 ? `${num(s.priced)} of ${num(s.total)} priced · ${plural(left, "service")} left` : `All ${num(s.total)} priced`, progress: s.total ? s.priced / s.total : 0 });
  }
  if (d.finance) steps.push({ id: "payments", label: "Add a payment method", done: d.finance.paymentMethods.configured > 0, href: "/admin/payments", detail: d.finance.paymentMethods.configured ? `${num(d.finance.paymentMethods.configured)} active` : "How customers fund their wallet" });
  if (d.providers) steps.push({ id: "suppliers", label: "Connect a supplier", done: d.providers.ready > 0, href: "/admin/providers", detail: d.providers.ready ? `${num(d.providers.ready)} ready` : "Who delivers the orders" });
  if (s) {
    steps.push({ id: "checks", label: "Pass the launch checks", done: s.purchasable > 0, href: "/admin/services?purchase=not_enabled", detail: s.purchasable ? `${plural(s.purchasable, "service")} ready to sell` : "Every check signed off per service" });
    steps.push({ id: "checkout", label: "Open checkout", done: s.checkoutEnabled, href: "/admin/settings", detail: s.checkoutEnabled ? "Customers can order" : "Last step, after the launch sign-off" });
  }
  return steps;
}

/** A short to-do list with progress. The first open step is highlighted as "Next". */
function LaunchGuide({ steps, checkoutOff }: { steps: Step[]; checkoutOff: boolean }) {
  const doneCount = steps.filter((s) => s.done).length;
  const next = steps.find((s) => !s.done);
  return (
    <section aria-labelledby="launch-guide" className={cn(card, "flex flex-col p-4 sm:p-5")}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="launch-guide" className="text-sm font-bold">
          Launch checklist
        </h2>
        <span className="text-xs font-semibold text-muted-foreground tabular-nums">
          {doneCount} of {steps.length} done
        </span>
      </div>
      <span className="mt-3 block h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Launch progress" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={doneCount}>
        <span className="block h-full rounded-full bg-primary transition-[width]" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
      </span>
      <ol className="mt-3 space-y-1">
        {steps.map((s, i) => {
          const isNext = s === next;
          return (
            <li key={s.id}>
              <Link href={s.href} className={cn("group -mx-2 flex items-start gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-muted/60", focus, isNext && "bg-primary/[0.05] hover:bg-primary/[0.08]")}>
                <span
                  className={cn("mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-[0.7rem] font-bold tabular-nums", s.done ? "bg-ok text-white" : isNext ? "bg-primary text-primary-foreground" : "border-2 border-border text-muted-foreground")}
                  aria-hidden
                >
                  {s.done ? <Check className="size-3.5" strokeWidth={3} /> : i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cn("flex items-center gap-2 text-sm font-semibold", s.done && "font-medium text-muted-foreground")}>
                    {s.label}
                    {isNext ? <span className="rounded-full bg-primary px-1.5 py-px text-[0.65rem] font-bold tracking-wide text-primary-foreground uppercase">Next</span> : null}
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{s.detail}</span>
                  {s.progress !== undefined && !s.done ? (
                    <span className="mt-1.5 block h-1 overflow-hidden rounded-full bg-muted" aria-hidden>
                      <span className="block h-full rounded-full bg-primary/60" style={{ width: `${Math.round(s.progress * 100)}%` }} />
                    </span>
                  ) : null}
                </span>
                <span className="sr-only">{s.done ? " (done)" : " (to do)"}</span>
                <ArrowRight className="mt-1 size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden />
              </Link>
            </li>
          );
        })}
      </ol>
      {checkoutOff ? <p className="mt-auto pt-3 text-xs text-muted-foreground">Until then, customers can browse the catalog but can&apos;t order.</p> : null}
    </section>
  );
}

type ActivityItem = NonNullable<OverviewResponse["activity"]>[number];

/** Recent actions, with runs of the same action (e.g. 59 price updates from one import) folded into one line. */
function Activity({ items, className }: { items: ActivityItem[]; className?: string }) {
  const groups: (ActivityItem & { count: number })[] = [];
  for (const a of items) {
    const last = groups.at(-1);
    if (last && last.label === a.label && last.area === a.area && last.actor === a.actor) last.count += 1;
    else groups.push({ ...a, count: 1 });
  }
  return (
    <section aria-labelledby="recent-activity" className={cn(card, "p-4 sm:p-5", className)}>
      <h2 id="recent-activity" className="text-sm font-bold">
        Recent activity
      </h2>
      {groups.length ? (
        <ul className="mt-2 divide-y">
          {groups.slice(0, 8).map((a) => (
            <li key={a.id}>
              <Link href={a.href} className={cn("-mx-2 flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-muted/60", focus)}>
                <span className="size-2 shrink-0 rounded-full bg-primary/70" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-sm">
                  <span className="font-medium">{a.label}</span>
                  {a.count > 1 ? <span className="ms-1.5 rounded-full bg-muted px-1.5 py-0.5 text-xs font-semibold text-muted-foreground tabular-nums">×{num(a.count)}</span> : null}
                  <span className="text-muted-foreground"> · {a.actor}</span>
                </span>
                <time dateTime={a.at} className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {when(a.at)}
                </time>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <Quiet text="Nothing has been recorded yet." />
      )}
    </section>
  );
}

/** Ledger figures, kept apart from deposits: wallet money is owed to customers and is not revenue. */
function MoneyCard({ f, orderValueCents }: { f: NonNullable<OverviewResponse["finance"]>; orderValueCents: number | null }) {
  const rows: [string, string, string][] = [
    ["Revenue to date", "Completed orders, net of refunds", money(f.revenueLifetimeCents)],
    ...(orderValueCents === null ? [] : ([["Orders placed", "Gross value · not revenue", money(orderValueCents)]] as [string, string, string][])),
    ["Awaiting delivery", "Paid, not yet delivered", money(f.committedToOrdersCents)],
    ["Wallet balances", `Owed to ${plural(f.fundedCustomers, "customer")}`, money(f.walletLiabilitiesCents)],
  ];
  return (
    <section aria-labelledby="money" className={cn(card, "p-4 sm:p-5")}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="money" className="text-sm font-bold">
          Money
        </h2>
        <Link href="/admin/payments" className={cn("text-xs", linkText)}>
          Payments
        </Link>
      </div>
      <dl className="mt-2 divide-y text-sm">
        {rows.map(([label, hint, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-3 py-2">
            <dt className="min-w-0">
              <span className="block">{label}</span>
              <span className="block text-xs text-muted-foreground">{hint}</span>
            </dt>
            <dd className="shrink-0 font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function AiCard({ ai, periodWord }: { ai: NonNullable<OverviewResponse["ai"]>; periodWord: string }) {
  const gen = ai.emergencyPaused ? { label: "Paused", ok: false, warn: true } : ai.generation.live ? { label: "Live", ok: true, warn: false } : { label: "Off", ok: false, warn: false };
  const rows: [string, string, boolean, boolean][] = [
    ["AI generation", gen.label, gen.ok, gen.warn],
    ["Verified AI providers", ai.providersActive ? `${ai.providersActive} of ${ai.providersTotal}` : "None", ai.providersActive > 0, false],
    ["Automation runs", ai.automation.runs ? `${num(ai.automation.runs)}${ai.automation.failed ? ` · ${num(ai.automation.failed)} failed` : ""}` : "None", ai.automation.runs > 0 && !ai.automation.failed, ai.automation.failed > 0],
    ["Social publishing", ai.publishingProviders ? plural(ai.publishingProviders, "network") : "Off", ai.publishingProviders > 0, false],
  ];
  return (
    <section aria-labelledby="ai-automation" className={cn(card, "p-4 sm:p-5")}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="ai-automation" className="text-sm font-bold">
          AI &amp; automation
        </h2>
        <Link href="/admin/ai" className={cn("text-xs", linkText)}>
          Manage
        </Link>
      </div>
      <ul className="mt-2 space-y-2 text-sm">
        {rows.map(([label, value, ok, warn]) => (
          <li key={label} className="flex items-center gap-2.5">
            <StatusDot ok={ok} warn={warn} />
            <span className="min-w-0 flex-1 truncate">{label}</span>
            <span className={cn("shrink-0 font-semibold tabular-nums", !ok && !warn && "text-muted-foreground")}>{value}</span>
          </li>
        ))}
      </ul>
      {ai.requests || ai.errors || ai.estimatedCostMicros ? (
        <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">
          {plural(ai.requests, "request")} {periodWord} · {plural(ai.errors, "error")} · {micros(ai.estimatedCostMicros)} estimated. From Sociotix&apos;s records, not provider invoices.
        </p>
      ) : null}
    </section>
  );
}

function Quiet({ text }: { text: string }) {
  return (
    <p className="mt-2 flex items-center gap-2 py-3 text-sm text-muted-foreground">
      <CircleDashed className="size-4 shrink-0" aria-hidden />
      {text}
    </p>
  );
}

/* Shared with the Reports page (live-reports.tsx): keep these signatures stable. */

export function Panel({ title, aside, className, children }: { title: string; aside?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return (
    <div className={cn(card, "flex flex-col p-4 sm:p-5", className)}>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-sm font-bold">{title}</h3>
        {aside ? <span className="text-xs text-muted-foreground">{aside}</span> : null}
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

export function Delta({ c }: { c: Compared }) {
  if (c.previous === null) return <span className="text-muted-foreground">No earlier data to compare</span>;
  if (c.previous === 0) return <span className="text-muted-foreground">{c.value === 0 ? "None in either period" : "None in the previous period"}</span>;
  const pct = ((c.value - c.previous) / Math.abs(c.previous)) * 100;
  const up = pct >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("inline-flex items-center gap-0.5 font-semibold", Math.abs(pct) < 0.5 ? "text-muted-foreground" : up ? "text-ok" : "text-destructive")}>
      <Icon className="size-3.5" aria-hidden />
      {up ? "+" : "−"}
      {Math.abs(pct) >= 100 ? Math.round(Math.abs(pct)) : Math.abs(pct).toFixed(1)}%<span className="font-normal text-muted-foreground"> vs previous period</span>
    </span>
  );
}

/** Single-series column chart: hover/focus tooltip per bar, buckets before the first record shown as "no history", and a table alternative. */
export function Bars({ series, unit, label, format, axis = (v) => compact(v), tz = "UTC" }: { series: SeriesPoint[]; unit: "hour" | "day"; label: string; format: (v: number) => string; axis?: (v: number) => string; tz?: string }) {
  const max = Math.max(0, ...series.map((p) => p.value));
  const top = max === 0 ? 1 : niceCeil(max);
  const total = series.reduce((s, p) => s + p.value, 0);
  const hasHistory = series.some((p) => !p.beforeData);
  const tick = (i: number) => i === 0 || i === series.length - 1 || (series.length > 8 && i === Math.floor((series.length - 1) / 2));
  if (!hasHistory) return <Empty text="No records exist for this period yet." />;
  return (
    <div>
      <div className="flex gap-2">
        <div className="flex h-44 w-10 shrink-0 flex-col justify-between text-end text-[0.68rem] text-muted-foreground tabular-nums" aria-hidden>
          <span>{axis(top)}</span>
          <span>{axis(top / 2)}</span>
          <span>{axis(0)}</span>
        </div>
        <div className="relative min-w-0 flex-1">
          <div className="pointer-events-none absolute inset-0 flex flex-col justify-between" aria-hidden>
            <span className="border-t border-dashed border-border" />
            <span className="border-t border-dashed border-border" />
            <span className="border-t border-border" />
          </div>
          <div className="relative flex h-44 items-end gap-[2px]" role="img" aria-label={`${label}: ${format(total)} across ${series.length} ${unit === "hour" ? "hours" : "days"}, peaking at ${format(max)}.`}>
            {series.map((p) => {
              const h = (p.value / top) * 100;
              return (
                <div key={p.t} className="group relative flex h-full min-w-0 flex-1 items-end justify-center">
                  {p.beforeData ? (
                    <span className="h-px w-full bg-[repeating-linear-gradient(90deg,var(--border)_0_3px,transparent_3px_6px)]" />
                  ) : (
                    <span className={cn("w-full max-w-7 rounded-t-[4px] bg-primary transition-opacity group-hover:opacity-80", p.value === 0 && "h-px rounded-none bg-border")} style={p.value ? { height: `max(${h}%, 3px)` } : undefined} />
                  )}
                  <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 rounded-lg bg-graphite px-2 py-1 text-[0.7rem] whitespace-nowrap text-white shadow-lg group-hover:block dark:bg-white dark:text-graphite">
                    {bucketLabel(p.t, unit, tz)} · {p.beforeData ? "no history yet" : format(p.value)}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="mt-1.5 flex text-[0.68rem] text-muted-foreground" aria-hidden>
            {series.map((p, i) => (
              <span key={p.t} className={cn("min-w-0 flex-1 whitespace-nowrap", i === series.length - 1 ? "text-end" : i === 0 ? "text-start" : "text-center")}>
                {tick(i) ? bucketLabel(p.t, unit, tz) : ""}
              </span>
            ))}
          </div>
        </div>
      </div>
      <details className="mt-3 text-xs">
        <summary className="cursor-pointer font-semibold text-muted-foreground hover:text-foreground">View as table</summary>
        <div className="mt-2 max-h-48 overflow-auto rounded-lg border">
          <table className="w-full text-start">
            <thead className="sticky top-0 bg-muted text-muted-foreground">
              <tr>
                <th scope="col" className="px-2 py-1 text-start font-semibold">
                  {unit === "hour" ? "Hour" : "Day"}
                </th>
                <th scope="col" className="px-2 py-1 text-end font-semibold">
                  {label}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {series.map((p) => (
                <tr key={p.t}>
                  <td className="px-2 py-1">{bucketLabel(p.t, unit, tz)}</td>
                  <td className="px-2 py-1 text-end tabular-nums">{p.beforeData ? "No history" : format(p.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

const niceCeil = (v: number) => {
  const p = 10 ** Math.floor(Math.log10(v));
  const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
};

export function HBars({ items, format, empty }: { items: { key: string; label: string; value: number; href?: string }[]; format: (v: number) => string; empty: string }) {
  if (!items.length) return <Empty text={empty} />;
  const max = Math.max(...items.map((i) => i.value), 1);
  return (
    <ul className="space-y-2.5">
      {items.map((i) => {
        const inner = (
          <>
            <span className="flex items-baseline justify-between gap-2 text-sm">
              <span className="min-w-0 truncate">{i.label}</span>
              <span className="shrink-0 font-semibold tabular-nums">{format(i.value)}</span>
            </span>
            <span className="mt-1 block h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span className="block h-full rounded-full bg-primary" style={{ width: `${Math.max((i.value / max) * 100, 2)}%` }} />
            </span>
          </>
        );
        return (
          <li key={i.key}>
            {i.href ? (
              <Link href={i.href} className="-mx-1.5 block rounded-lg px-1.5 py-0.5 transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none">
                {inner}
              </Link>
            ) : (
              inner
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function Empty({ text }: { text: string }) {
  return (
    <div className="grid min-h-32 place-items-center rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">
      <span className="flex flex-col items-center gap-1.5">
        <CircleDashed className="size-5" aria-hidden />
        {text}
      </span>
    </div>
  );
}

export function StatusDot({ ok, warn }: { ok: boolean; warn?: boolean }) {
  return <span className={cn("size-2 shrink-0 rounded-full", ok ? "bg-ok" : warn ? "bg-soon" : "bg-off")} aria-hidden />;
}
