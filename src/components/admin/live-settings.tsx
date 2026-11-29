"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowRight,
  Bitcoin,
  Bot,
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Copy,
  CreditCard,
  Landmark,
  Lock,
  type LucideIcon,
  Package,
  Pencil,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Wallet,
  X,
} from "lucide-react";
import { api, ApiError } from "@/lib/live-account";
import { cn } from "@/lib/utils";
import { SelectInput } from "./form";
import { useReauth } from "./reauth";

/*
 * Live Platform Settings (Phase 5H-B). Reads GET /api/admin/settings. Only
 * reporting preferences are editable (Settings: Manage + re-authentication);
 * everything else is shown read-only with a link to where it's managed.
 *
 * Layout: an "at a glance" readiness strip (what still needs attention), a
 * searchable, scroll-tracked section list, and one card per section.
 */

type Settings = {
  can: { manage: boolean; staff: boolean };
  general: { appUrl: string; environment: string; demoMode: boolean; reporting: { timezone: string; defaultRange: string; version: number; updatedAt: string | null; label: string } };
  orders: { checkoutEnabled: boolean; catalog: { total: number; visible: number; priced: number; purchasable: number }; providers: { ready: number; total: number } };
  financial: {
    revenuePolicy: "deferred" | "on_completion";
    paymentMethods: { id: string; name: string; configured: boolean; accepting: boolean }[];
    cryptoWallets?: { total: number; enabled: number; ready: number };
  };
  integrations: {
    ai: { generationLive: boolean; generationEnabled: boolean; reason: string | null; emergencyPaused: boolean; providersVerified: number; providersTotal: number; keys: { total: number; active: number } };
    email: boolean;
    social: { connections: number; publishing: number };
  };
  security: {
    staffSession: { absoluteHours: number; idleMinutes: number };
    customerSession: { absoluteDays: number; idleDays: number };
    reauthMinutes: number;
    staffMfaRequired: boolean;
    staff: { role: string; active: number; withMfa: number }[] | null;
    recent: { id: string; label: string; actor: string; at: string }[];
  };
};

/** ok: working · attention: blocks launch or needs a person · off: optional and off · info: a plain value. */
type Tone = "ok" | "attention" | "off" | "info";

type RowSpec = {
  key: string;
  label: string;
  hint?: string;
  value: React.ReactNode;
  /** Plain-text version of the value, for search. */
  text?: string;
  tone?: Tone;
  href?: string;
  linkLabel?: string;
  copy?: string;
};

type Block = { key: string; keywords: string; node: React.ReactNode };

type Section = {
  id: string;
  label: string;
  icon: LucideIcon;
  title: string;
  description: string;
  editable?: boolean;
  rows: RowSpec[];
  blocks?: Block[];
  /** Blocks rendered before the rows (e.g. the editable form). */
  lead?: Block[];
};

const RANGES = [
  ["today", "Today"],
  ["7d", "Last 7 days"],
  ["30d", "Last 30 days"],
  ["90d", "Last 90 days"],
] as const;
const btn =
  "inline-flex h-9 items-center justify-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-colors duration-200 focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50";
const primaryText = "text-primary dark:text-[#c4b5ff]";
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const TONE: Record<Tone, { pill: string; Icon: LucideIcon | null }> = {
  ok: { pill: "bg-ok-soft text-ok dark:bg-ok-soft", Icon: CircleCheck },
  attention: { pill: "bg-soon-soft text-soon dark:bg-soon-soft", Icon: CircleAlert },
  off: { pill: "bg-off-soft text-off dark:bg-off-soft", Icon: CircleDashed },
  info: { pill: "", Icon: null },
};

function timeZoneGroups() {
  let all: string[] = [];
  try {
    all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  } catch {
    all = [];
  }
  const groups = new Map<string, string[]>();
  for (const z of all) {
    if (z === "UTC") continue;
    const region = z.includes("/") ? z.split("/")[0] : "Other";
    groups.set(region, [...(groups.get(region) ?? []), z]);
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}

function relative(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.round(diff / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d} day${d === 1 ? "" : "s"} ago`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function LiveAdminSettings() {
  const [data, setData] = React.useState<Settings | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [checkedAt, setCheckedAt] = React.useState<Date | null>(null);
  const [n, setN] = React.useState(0);
  const [q, setQ] = React.useState("");
  const reload = () => {
    setLoading(true);
    setN((x) => x + 1);
  };

  React.useEffect(() => {
    let cancelled = false;
    api<Settings>("/api/admin/settings").then(
      (d) => {
        if (cancelled) return;
        setData(d);
        setError(null);
        setCheckedAt(new Date());
        setLoading(false);
      },
      (e: unknown) => {
        if (cancelled) return;
        setError(e instanceof ApiError || e instanceof Error ? e.message : "Settings couldn't be loaded.");
        setLoading(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [n]);

  const onSaved = React.useCallback((reporting: Partial<Settings["general"]["reporting"]>) => {
    setData((cur) => (cur ? { ...cur, general: { ...cur.general, reporting: { ...cur.general.reporting, ...reporting } } } : cur));
  }, []);

  return (
    <div className="mx-auto max-w-[96rem] px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[0.8rem] font-medium text-muted-foreground">Administration</p>
          <h1 className="mt-1.5 font-heading text-[1.6rem] leading-tight font-extrabold tracking-tight sm:text-[1.9rem]">Platform settings</h1>
          <p className="mt-1 max-w-2xl text-[0.95rem] text-muted-foreground">How Sociotix is set up right now, what still needs attention, and where each setting is changed.</p>
        </div>
        <div className="flex items-center gap-3">
          {checkedAt ? (
            <span className="text-xs text-muted-foreground" aria-live="polite">
              Checked {checkedAt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
            </span>
          ) : null}
          <button type="button" onClick={reload} disabled={loading} className={cn(btn, "border bg-card hover:bg-muted")}>
            <RefreshCw className={cn("size-3.5", loading && "animate-spin motion-reduce:animate-none")} aria-hidden /> Refresh
          </button>
        </div>
      </header>

      {error && !data ? (
        <div role="alert" className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-destructive/30 bg-destructive/[0.05] p-4 text-sm">
          <span>
            <span className="font-semibold">Settings couldn&apos;t be loaded.</span> <span className="text-muted-foreground">{error}</span>
          </span>
          <button type="button" onClick={reload} className={cn(btn, "border bg-card hover:bg-muted")}>
            Try again
          </button>
        </div>
      ) : !data ? (
        <div aria-busy="true" className="mt-6 space-y-4">
          <span className="sr-only">Loading settings…</span>
          <div className="h-36 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />
          <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
            <div className="hidden h-72 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none lg:block" />
            <div className="h-96 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />
          </div>
        </div>
      ) : (
        <Body d={data} q={q} setQ={setQ} onSaved={onSaved} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Building the sections from the read model                           */
/* ------------------------------------------------------------------ */

function buildSections(d: Settings, onSaved: (r: Partial<Settings["general"]["reporting"]>) => void): Section[] {
  const ai = d.integrations.ai;
  const wallets = d.financial.cryptoWallets;
  const cryptoOn = d.financial.paymentMethods.some((m) => m.id === "crypto" && m.accepting);
  const staffTotal = d.security.staff?.reduce((a, s) => a + s.active, 0) ?? 0;
  const staffMissing = d.security.staff?.reduce((a, s) => a + Math.max(0, s.active - s.withMfa), 0) ?? 0;

  return [
    {
      id: "general",
      label: "General",
      icon: Settings2,
      title: "General",
      description: "Platform details and how reports present dates.",
      editable: true,
      lead: [{ key: "reporting", keywords: "reporting preferences timezone time zone default date range overview reports", node: <ReportingForm d={d} onSaved={onSaved} /> }],
      rows: [
        { key: "url", label: "Site address", hint: "APP_URL: used in emails and referral links.", value: <span className="font-mono text-[0.8rem]">{d.general.appUrl}</span>, text: d.general.appUrl, copy: d.general.appUrl },
        { key: "env", label: "Environment", value: d.general.environment, tone: "info" },
        {
          key: "demo",
          label: "Demo records",
          hint: "When on, admin pages show illustrative data instead of live records.",
          value: d.general.demoMode ? "On" : "Off · live records",
          tone: d.general.demoMode ? "attention" : "ok",
        },
      ],
    },
    {
      id: "orders",
      label: "Orders & services",
      icon: Package,
      title: "Orders & services",
      description: "Current readiness. Each change is made, and reviewed, in its own workspace.",
      rows: [
        {
          key: "checkout",
          label: "Checkout",
          hint: "When closed, customers can browse but can't order or buy. Opened from Launch controls with a second approval.",
          value: d.orders.checkoutEnabled ? "Open" : "Closed",
          tone: d.orders.checkoutEnabled ? "ok" : "attention",
          href: "/admin/launch",
          linkLabel: "Launch controls",
        },
        {
          key: "services",
          label: "Orderable services",
          hint: `Visible, priced and passing every eligibility check. ${d.orders.catalog.visible} visible · ${d.orders.catalog.priced} priced.`,
          value: `${d.orders.catalog.purchasable} of ${d.orders.catalog.total}`,
          tone: d.orders.catalog.purchasable ? "ok" : "attention",
          href: "/admin/services",
          linkLabel: "Services & pricing",
        },
        {
          key: "providers",
          label: "Fulfilment providers",
          hint: "Enabled and supplier-reviewed.",
          value: d.orders.providers.ready ? `${d.orders.providers.ready} of ${d.orders.providers.total} ready` : d.orders.providers.total ? `0 of ${d.orders.providers.total} ready` : "None added",
          tone: d.orders.providers.ready ? "ok" : "attention",
          href: "/admin/providers",
          linkLabel: "Providers",
        },
      ],
    },
    {
      id: "financial",
      label: "Payments & finance",
      icon: Landmark,
      title: "Payments & finance",
      description: "How customers pay, and the accounting policy. The policy changes only through an approved release.",
      lead: [
        {
          key: "methods",
          keywords: `payment methods deposit ${d.financial.paymentMethods.map((m) => m.name).join(" ")} crypto wallets`,
          node: <PaymentMethods methods={d.financial.paymentMethods} wallets={wallets} />,
        },
      ],
      rows: [
        ...(cryptoOn && wallets
          ? [
              {
                key: "wallets",
                label: "Crypto receiving wallets",
                hint: `Shown to customers only when enabled. ${wallets.ready} of ${wallets.total} have a confirmed address and verified ownership.`,
                value: `${wallets.enabled} of ${wallets.total} enabled`,
                tone: (wallets.enabled === wallets.total && wallets.total > 0 ? "ok" : "attention") as Tone,
                href: "/admin/payments",
                linkLabel: "Wallets",
              },
            ]
          : []),
        {
          key: "revenue",
          label: "Revenue recognition",
          hint:
            d.financial.revenuePolicy === "deferred"
              ? "Deferred: completed orders aren't recognised as revenue yet. Set by REVENUE_RECOGNITION_POLICY."
              : "On completion: an order becomes revenue when it's completed with delivery evidence.",
          value: d.financial.revenuePolicy === "deferred" ? "Deferred" : "On completion",
          tone: "info",
        },
      ],
      blocks: [{ key: "glossary", keywords: "money figures recognised revenue order value wallet funding liabilities glossary", node: <Glossary /> }],
    },
    {
      id: "integrations",
      label: "AI & integrations",
      icon: Bot,
      title: "AI & integrations",
      description: "Actual readiness, checked now. Nothing here switches an integration on.",
      rows: [
        {
          key: "email",
          label: "Email delivery",
          hint: "Needed for verification, password and payment emails.",
          value: d.integrations.email ? "Configured" : "Not configured",
          tone: d.integrations.email ? "ok" : "attention",
        },
        {
          key: "ai",
          label: "AI generation",
          hint: ai.emergencyPaused ? "Paused by the emergency switch." : (ai.reason ?? undefined),
          value: ai.emergencyPaused ? "Paused" : ai.generationLive ? "Live" : "Off",
          tone: ai.emergencyPaused ? "attention" : ai.generationLive ? "ok" : "off",
          href: "/admin/ai",
          linkLabel: "AI management",
        },
        {
          key: "ai-providers",
          label: "AI providers",
          hint: `${plural(ai.keys.active, "active key")} saved. Key values are never shown.`,
          value: ai.providersVerified ? `${ai.providersVerified} of ${ai.providersTotal} verified` : "None verified",
          tone: ai.providersVerified ? "ok" : "off",
          href: "/admin/ai",
          linkLabel: "AI management",
        },
        {
          key: "social",
          label: "Social connections",
          hint: "Networks customers can connect.",
          value: d.integrations.social.connections ? `${d.integrations.social.connections} enabled` : "Off",
          tone: d.integrations.social.connections ? "ok" : "off",
        },
        {
          key: "publishing",
          label: "External publishing",
          hint: "Separate from internal automations.",
          value: d.integrations.social.publishing ? plural(d.integrations.social.publishing, "network") : "Off",
          tone: d.integrations.social.publishing ? "ok" : "off",
        },
      ],
    },
    {
      id: "security",
      label: "Security & staff",
      icon: ShieldCheck,
      title: "Security & staff",
      description: "Sign-in and session rules enforced by the server.",
      rows: [
        {
          key: "2fa",
          label: "Staff two-step verification",
          hint: "Every staff account needs a 5-digit PIN or an authenticator app after the password. Each person chooses in Account & security.",
          value: "Required",
          tone: "ok",
          href: "/admin/account",
          linkLabel: "My account",
        },
        ...(d.security.staff
          ? [
              {
                key: "staff",
                label: "Active staff",
                hint: d.security.staff.map((s) => `${s.role}: ${s.active}`).join(" · ") || "No active staff.",
                value: staffMissing ? `${plural(staffTotal, "person", "people")} · ${staffMissing} without two-step` : plural(staffTotal, "person", "people"),
                tone: (staffMissing ? "attention" : "ok") as Tone,
                href: "/admin/staff",
                linkLabel: "Staff & permissions",
              },
            ]
          : []),
        { key: "staff-session", label: "Staff sessions", hint: `Signed out after ${d.security.staffSession.idleMinutes} minutes without activity.`, value: `${d.security.staffSession.absoluteHours} hours at most`, tone: "info" },
        { key: "reauth", label: "Sensitive changes", hint: "Settings, payments and payouts ask for your password and PIN or code again.", value: `Re-confirm every ${d.security.reauthMinutes} min`, tone: "info" },
        { key: "customer-session", label: "Customer sessions", hint: `Signed out after ${d.security.customerSession.idleDays} days without activity.`, value: `${d.security.customerSession.absoluteDays} days at most`, tone: "info" },
      ],
      blocks: [{ key: "recent", keywords: `recent administrative changes audit history ${d.security.recent.map((r) => `${r.label} ${r.actor}`).join(" ")}`, node: <RecentChanges items={d.security.recent} /> }],
    },
  ];
}

/** The handful of things an admin checks first. Each links to its row. */
function glance(d: Settings) {
  const accepting = d.financial.paymentMethods.filter((m) => m.accepting).length;
  const missing = d.security.staff?.reduce((a, s) => a + Math.max(0, s.active - s.withMfa), 0) ?? 0;
  const items: { key: string; section: string; label: string; value: string; ok: boolean; Icon: LucideIcon }[] = [
    { key: "checkout", section: "orders", label: "Checkout", value: d.orders.checkoutEnabled ? "Open" : "Closed", ok: d.orders.checkoutEnabled, Icon: Package },
    { key: "services", section: "orders", label: "Orderable services", value: String(d.orders.catalog.purchasable), ok: d.orders.catalog.purchasable > 0, Icon: Package },
    { key: "providers", section: "orders", label: "Providers", value: d.orders.providers.ready ? `${d.orders.providers.ready} ready` : "None ready", ok: d.orders.providers.ready > 0, Icon: Package },
    { key: "payments", section: "financial", label: "Payment methods", value: `${accepting} accepting`, ok: accepting > 0, Icon: Wallet },
    { key: "email", section: "integrations", label: "Email delivery", value: d.integrations.email ? "Configured" : "Not set up", ok: d.integrations.email, Icon: Bot },
  ];
  if (d.security.staff) items.push({ key: "staff", section: "security", label: "Staff two-step", value: missing ? `${missing} missing` : "Everyone", ok: missing === 0, Icon: ShieldCheck });
  if (d.general.demoMode) items.push({ key: "demo", section: "general", label: "Demo records", value: "On", ok: false, Icon: Settings2 });
  return items;
}

/* ------------------------------------------------------------------ */
/* Page body                                                            */
/* ------------------------------------------------------------------ */

const matches = (q: string, ...parts: (string | undefined)[]) => {
  if (!q) return true;
  const hay = parts.filter(Boolean).join(" ").toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
};

function Body({ d, q, setQ, onSaved }: { d: Settings; q: string; setQ: (q: string) => void; onSaved: (r: Partial<Settings["general"]["reporting"]>) => void }) {
  const sections = React.useMemo(() => buildSections(d, onSaved), [d, onSaved]);
  const [active, setActive] = React.useState(sections[0].id);
  const [flash, setFlash] = React.useState<string | null>(null);

  // Filtered view: a section shows when its title, a row or a block matches.
  const visible = sections
    .map((s) => {
      const titleHit = matches(q, s.title, s.description);
      const rows = titleHit ? s.rows : s.rows.filter((r) => matches(q, r.label, r.hint, r.text ?? (typeof r.value === "string" ? r.value : undefined), r.linkLabel));
      const lead = titleHit ? s.lead : s.lead?.filter((b) => matches(q, b.keywords));
      const blocks = titleHit ? s.blocks : s.blocks?.filter((b) => matches(q, b.keywords));
      return { ...s, rows, lead, blocks, empty: !rows.length && !lead?.length && !blocks?.length };
    })
    .filter((s) => !s.empty);

  // Scroll-spy: highlight the section nearest the top of the viewport.
  React.useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const els = sections.map((s) => document.getElementById(s.id)).filter((e): e is HTMLElement => Boolean(e));
    const io = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setActive(top.target.id);
      },
      { rootMargin: "-96px 0px -55% 0px" },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [sections, q]);

  const go = (section: string, row?: string) => {
    setQ("");
    setActive(section);
    requestAnimationFrame(() => {
      const target = (row && document.getElementById(`row-${row}`)) || document.getElementById(section);
      target?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: row ? "center" : "start" });
      if (row) {
        setFlash(row);
        window.setTimeout(() => setFlash(null), 1600);
      }
    });
  };

  const attentionIn = (s: Section) => s.rows.filter((r) => r.tone === "attention").length;
  const items = glance(d);
  const todo = items.filter((i) => !i.ok).length;

  return (
    <>
      <Glance items={items} todo={todo} onGo={go} />

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <aside className="min-w-0">
          <div className="space-y-3 lg:sticky lg:top-20">
            <label className="relative block">
              <span className="sr-only">Find a setting</span>
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Find a setting…"
                className="h-10 w-full rounded-xl border bg-card pr-9 pl-9 text-sm outline-none placeholder:text-muted-foreground/70 focus-visible:border-primary/50 focus-visible:ring-3 focus-visible:ring-primary/15 dark:bg-muted/30 [&::-webkit-search-cancel-button]:hidden"
              />
              {q ? (
                <button type="button" onClick={() => setQ("")} aria-label="Clear search" className="absolute top-1/2 right-2 grid size-6 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground">
                  <X className="size-3.5" aria-hidden />
                </button>
              ) : null}
            </label>
            <nav aria-label="Settings sections">
              <ul className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1 lg:mx-0 lg:flex-col lg:overflow-visible lg:px-0">
                {sections.map((s) => {
                  const count = attentionIn(s);
                  const on = active === s.id && !q;
                  return (
                    <li key={s.id} className="shrink-0">
                      <a
                        href={`#${s.id}`}
                        onClick={(e) => {
                          e.preventDefault();
                          go(s.id);
                        }}
                        aria-current={on ? "true" : undefined}
                        className={cn(
                          "flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-semibold whitespace-nowrap transition-colors focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none",
                          on ? cn("bg-primary/[0.09] dark:bg-primary/20", primaryText) : "text-muted-foreground hover:bg-muted hover:text-foreground",
                        )}
                      >
                        <s.icon className="size-4 shrink-0" aria-hidden />
                        <span className="flex-1">{s.label}</span>
                        {count ? (
                          <span className="grid h-5 min-w-5 place-items-center rounded-full bg-soon-soft px-1.5 text-[0.68rem] font-bold text-soon" title={`${count} need attention`}>
                            {count}
                            <span className="sr-only"> need attention</span>
                          </span>
                        ) : null}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </nav>
            <p className="hidden text-xs leading-relaxed text-muted-foreground lg:block">
              <Pencil className="mr-1 inline size-3" aria-hidden />
              Editable here: reporting preferences. Everything else links to the page where it&apos;s changed.
            </p>
          </div>
        </aside>

        <div className="min-w-0 max-w-4xl space-y-6">
          {q && !visible.length ? (
            <div className="rounded-2xl border border-dashed p-8 text-center">
              <p className="font-semibold">No settings match &ldquo;{q}&rdquo;</p>
              <p className="mt-1 text-sm text-muted-foreground">Try a broader word, like &ldquo;payment&rdquo;, &ldquo;email&rdquo; or &ldquo;session&rdquo;.</p>
              <button type="button" onClick={() => setQ("")} className={cn(btn, "mt-4 border bg-card hover:bg-muted")}>
                Clear search
              </button>
            </div>
          ) : null}
          {visible.map((s) => (
            <SectionCard key={s.id} s={s} attention={attentionIn(s)}>
              {s.lead?.map((b) => <div key={b.key}>{b.node}</div>)}
              {s.rows.map((r) => (
                <Row key={r.key} r={r} flash={flash === r.key} />
              ))}
              {s.blocks?.map((b) => <div key={b.key}>{b.node}</div>)}
            </SectionCard>
          ))}
        </div>
      </div>
    </>
  );
}

function Glance({ items, todo, onGo }: { items: ReturnType<typeof glance>; todo: number; onGo: (section: string, row?: string) => void }) {
  return (
    <section aria-labelledby="glance-h" className="mt-6 rounded-2xl border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className={cn("grid size-8 place-items-center rounded-full", todo ? "bg-soon-soft text-soon" : "bg-ok-soft text-ok")} aria-hidden>
          {todo ? <CircleAlert className="size-4" /> : <Check className="size-4" />}
        </span>
        <h2 id="glance-h" className="font-heading text-base font-bold">
          {todo ? `${plural(todo, "thing")} to look at` : "Everything important is set up"}
        </h2>
        <span className="text-sm text-muted-foreground">{todo ? "Select one to jump to it." : "Customers can find, pay for and receive what they order."}</span>
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {items.map((i) => (
          <li key={i.key}>
            <button
              type="button"
              onClick={() => onGo(i.section, i.key)}
              className={cn(
                "group flex h-full w-full flex-col items-start gap-1 rounded-xl border p-3 text-left transition-colors focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none",
                i.ok ? "hover:bg-muted/60" : "border-soon/30 bg-soon-soft/50 hover:bg-soon-soft",
              )}
            >
              <span className="flex w-full items-center justify-between gap-2 text-xs font-semibold text-muted-foreground">
                {i.label}
                {i.ok ? <CircleCheck className="size-3.5 text-ok" aria-label="OK" /> : <CircleAlert className="size-3.5 text-soon" aria-label="Needs attention" />}
              </span>
              <span className={cn("text-[0.95rem] font-bold", !i.ok && "text-soon")}>{i.value}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SectionCard({ s, attention, children }: { s: Section; attention: number; children: React.ReactNode }) {
  const Icon = s.icon;
  return (
    <section id={s.id} aria-labelledby={`${s.id}-h`} className="scroll-mt-24 overflow-hidden rounded-2xl border bg-card">
      <div className="flex items-start gap-3 border-b bg-muted/25 p-4 sm:p-5">
        <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl bg-primary/[0.08] dark:bg-primary/20", primaryText)} aria-hidden>
          <Icon className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id={`${s.id}-h`} className="font-heading text-base font-bold">
              {s.title}
            </h2>
            {s.editable ? (
              <span className={cn("inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[0.68rem] font-semibold", primaryText)}>
                <Pencil className="size-3" aria-hidden /> Has editable settings
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[0.68rem] font-semibold text-muted-foreground">
                <Lock className="size-3" aria-hidden /> View here, change elsewhere
              </span>
            )}
            {attention ? <span className="rounded-full bg-soon-soft px-2 py-0.5 text-[0.68rem] font-semibold text-soon">{attention} need attention</span> : null}
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground">{s.description}</p>
        </div>
      </div>
      <div className="divide-y">{children}</div>
    </section>
  );
}

function StatusValue({ tone = "info", children }: { tone?: Tone; children: React.ReactNode }) {
  const t = TONE[tone];
  if (tone === "info") return <span className="text-sm font-semibold">{children}</span>;
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold", t.pill)}>
      {t.Icon ? <t.Icon className="size-3.5" aria-hidden /> : null}
      {children}
    </span>
  );
}

function CopyButton({ value }: { value: string }) {
  const [done, setDone] = React.useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard?.writeText(value).then(
          () => {
            setDone(true);
            window.setTimeout(() => setDone(false), 1500);
          },
          () => undefined,
        );
      }}
      className="inline-flex h-8 items-center gap-1.5 rounded-full border bg-card px-3 text-xs font-semibold hover:bg-muted focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none"
    >
      {done ? <Check className="size-3.5 text-ok" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
      {done ? "Copied" : "Copy"}
    </button>
  );
}

function Row({ r, flash }: { r: RowSpec; flash?: boolean }) {
  return (
    <div id={`row-${r.key}`} className={cn("grid scroll-mt-28 gap-2 px-4 py-3.5 transition-colors duration-700 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-6 sm:px-5", flash && "bg-primary/[0.07]")}>
      <div className="min-w-0">
        <p className="text-sm font-semibold">{r.label}</p>
        {r.hint ? <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{r.hint}</p> : null}
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2 sm:justify-end">
        <span className="min-w-0 break-all">
          <StatusValue tone={r.tone}>{r.value}</StatusValue>
        </span>
        {r.copy ? <CopyButton value={r.copy} /> : null}
        {r.href ? (
          <Link
            href={r.href}
            className={cn(
              "inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold transition-colors focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none",
              r.tone === "attention" ? "bg-primary text-primary-foreground hover:bg-primary/90" : cn("border bg-card hover:bg-muted", primaryText),
            )}
          >
            {r.linkLabel ?? "Manage"} <ArrowRight className="size-3" aria-hidden />
          </Link>
        ) : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Blocks                                                               */
/* ------------------------------------------------------------------ */

const METHOD_ICON: Record<string, LucideIcon> = { bank: Landmark, crypto: Bitcoin, card: CreditCard, paypal: Wallet };

function PaymentMethods({ methods, wallets }: { methods: Settings["financial"]["paymentMethods"]; wallets?: Settings["financial"]["cryptoWallets"] }) {
  return (
    <div className="px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold">Payment methods</p>
        <Link href="/admin/payments" className={cn("inline-flex items-center gap-1 text-xs font-semibold hover:underline", primaryText)}>
          Open Payments <ArrowRight className="size-3" aria-hidden />
        </Link>
      </div>
      <ul className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {methods.map((m) => {
          const Icon = METHOD_ICON[m.id] ?? Wallet;
          const detail = m.id === "crypto" && m.accepting && wallets ? `${wallets.enabled} of ${wallets.total} wallets enabled` : m.accepting ? "Customers can pay with this" : "Not offered to customers";
          return (
            <li key={m.id} className={cn("flex items-center gap-3 rounded-xl border p-3", m.accepting ? "border-ok/25 bg-ok-soft/40" : "bg-muted/30")}>
              <span className={cn("grid size-9 shrink-0 place-items-center rounded-lg", m.accepting ? "bg-ok-soft text-ok" : "bg-muted text-muted-foreground")} aria-hidden>
                <Icon className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold">{m.name}</p>
                <p className="truncate text-xs text-muted-foreground">{detail}</p>
              </div>
              <StatusValue tone={m.accepting ? "ok" : "off"}>{m.accepting ? "On" : "Off"}</StatusValue>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Glossary() {
  return (
    <details className="group px-4 py-3.5 sm:px-5">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded text-sm font-semibold focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
        How the money figures differ
        <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
        {[
          ["Recognised revenue", "Completed orders under the recognition policy, net of refunds. The only figure that is earned income."],
          ["Order value", "The gross price of orders placed, including open and cancelled ones. Not revenue."],
          ["Wallet funding", "Deposits credited to customer wallets. Money held for customers, not revenue."],
          ["Liabilities", "Wallet balances and payments for orders not yet delivered: money still owed to customers."],
        ].map(([t, x]) => (
          <div key={t}>
            <dt className="font-medium">{t}</dt>
            <dd className="text-xs leading-relaxed text-muted-foreground">{x}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function RecentChanges({ items }: { items: Settings["security"]["recent"] }) {
  const initials = (name: string) =>
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join("") || "S";
  return (
    <div className="px-4 py-4 sm:px-5">
      <p className="text-sm font-semibold">Recent administrative changes</p>
      {items.length ? (
        <ol className="mt-3 space-y-3">
          {items.map((r) => (
            <li key={r.id} className="flex items-start gap-3 text-sm">
              <span className={cn("grid size-7 shrink-0 place-items-center rounded-full bg-primary/10 text-[0.65rem] font-bold", primaryText)} aria-hidden>
                {initials(r.actor)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium">{r.label}</p>
                <p className="text-xs text-muted-foreground">
                  {r.actor} ·{" "}
                  <time dateTime={r.at} title={new Date(r.at).toLocaleString("en-US")}>
                    {relative(r.at)}
                  </time>
                </p>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">Nothing recorded yet.</p>
      )}
    </div>
  );
}

function ReportingForm({ d, onSaved }: { d: Settings; onSaved: (r: Partial<Settings["general"]["reporting"]>) => void }) {
  const saved = d.general.reporting;
  const [value, setValue] = React.useState({ timezone: saved.timezone, defaultRange: saved.defaultRange });
  const [status, setStatus] = React.useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = React.useState(false);
  // Rendered only after the client fetch, so reading the clock here can't cause a hydration mismatch.
  const [now, setNow] = React.useState<Date | null>(() => new Date());
  const { guard, dialog } = useReauth();
  const groups = React.useMemo(() => timeZoneGroups(), []);
  const dirty = value.timezone !== saved.timezone || value.defaultRange !== saved.defaultRange;

  React.useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  let localNow = "";
  try {
    localNow = now ? now.toLocaleString("en-US", { timeZone: value.timezone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "";
  } catch {
    localNow = "";
  }

  const save = async () => {
    setBusy(true);
    setStatus(null);
    try {
      let out: { reporting: Settings["general"]["reporting"] } | null = null;
      await guard(async () => {
        out = await api("/api/admin/settings/reporting", { method: "POST", body: JSON.stringify({ value, version: saved.version }) });
      });
      if (out) onSaved((out as { reporting: Settings["general"]["reporting"] }).reporting);
      setStatus({ tone: "ok", text: "Saved. Overview and Reports now use these preferences." });
    } catch (e) {
      setStatus({ tone: "error", text: e instanceof ApiError || e instanceof Error ? e.message : "That didn't save." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={cn("px-4 py-4 sm:px-5", dirty && "bg-soon-soft/30")}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-semibold">Reporting preferences</p>
        <span className={cn("rounded-full px-2 py-0.5 text-[0.68rem] font-semibold", d.can.manage ? cn("bg-primary/10", primaryText) : "bg-muted text-muted-foreground")}>{d.can.manage ? "Editable" : "View only"}</span>
        {dirty ? <span className="rounded-full bg-soon-soft px-2 py-0.5 text-[0.68rem] font-semibold text-soon">Unsaved changes</span> : null}
      </div>
      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">Report days start at midnight in this timezone, including across daylight-saving changes. Stored times and CSV exports stay in UTC.</p>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="set-tz" className="mb-1 block text-xs font-semibold text-muted-foreground">
            Reporting timezone
          </label>
          <SelectInput id="set-tz" value={value.timezone} onChange={(e) => setValue((v) => ({ ...v, timezone: e.target.value }))} disabled={!d.can.manage || busy}>
            <option value="UTC">UTC</option>
            {groups.map(([region, zones]) => (
              <optgroup key={region} label={region}>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z.replace(/_/g, " ")}
                  </option>
                ))}
              </optgroup>
            ))}
          </SelectInput>
          {localNow ? <p className="mt-1 text-xs text-muted-foreground">It&apos;s {localNow} there now.</p> : null}
        </div>
        <div>
          <label htmlFor="set-range" className="mb-1 block text-xs font-semibold text-muted-foreground">
            Default date range
          </label>
          <SelectInput id="set-range" value={value.defaultRange} onChange={(e) => setValue((v) => ({ ...v, defaultRange: e.target.value }))} disabled={!d.can.manage || busy}>
            {RANGES.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </SelectInput>
          <p className="mt-1 text-xs text-muted-foreground">What Overview and Reports open with.</p>
        </div>
      </div>
      {d.can.manage ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={save} disabled={!dirty || busy} className={cn(btn, "bg-primary text-primary-foreground hover:bg-primary/90")}>
            {busy ? "Saving…" : "Save preferences"}
          </button>
          <button type="button" onClick={() => setValue({ timezone: saved.timezone, defaultRange: saved.defaultRange })} disabled={!dirty || busy} className={cn(btn, "border bg-card hover:bg-muted")}>
            Discard
          </button>
          <span className="text-xs text-muted-foreground">
            Currently {saved.label}
            {saved.updatedAt ? ` · last changed ${new Date(saved.updatedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}` : " · default"}
          </span>
        </div>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">Changing these needs Settings: Manage.</p>
      )}
      {status ? (
        <p role={status.tone === "error" ? "alert" : "status"} className={cn("mt-2 text-sm", status.tone === "error" ? "text-destructive" : "text-ok")}>
          {status.text}
        </p>
      ) : null}
      {dialog}
    </div>
  );
}
