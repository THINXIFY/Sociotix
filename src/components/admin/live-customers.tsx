"use client";

import * as React from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { BadgeCheck, Braces, CalendarRange, Check, CircleAlert, Copy, Download, FileSpreadsheet, FileText, Mail, RotateCcw, Search, ShieldCheck, ShoppingBag, UserPlus, UsersRound, Wallet, X } from "lucide-react";
import { Pagination } from "@/components/dashboard/shared";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { usd } from "@/lib/demo-account";
import { formatDate, formatDateTime } from "@/lib/i18n";
import { api, ApiError } from "@/lib/live-account";
import { cn } from "@/lib/utils";
import { SelectInput } from "./form";
import { useReauth } from "./reauth";
import { Card } from "./ui";

/*
 * Live customer directory (DEMO_MODE off): registered customers only, with
 * figures read from their stored records — wallet balances from the ledger,
 * order counts from orders, last sign-in from the audit log. Nothing here is
 * estimated or illustrative, and nothing here can change an account.
 *
 * Staff with Customers: Manage can download the list (CSV, Excel or JSON) for
 * any joined-date range; the server asks for a fresh confirmation and records it.
 */

interface Row {
  publicRef: string;
  accountRef: string;
  name: string;
  email: string;
  country: string | null;
  accountType?: string;
  createdAt: string;
  emailVerified: boolean;
  status: string;
  balanceCents: number;
  orderCount: number;
  lastSignInAt: string | null;
}

interface Directory {
  items: Row[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
}

interface Stats {
  total: number;
  verified: number;
  new30: number;
  new7: number;
  withOrders: number;
  restricted: number;
  balancesCents: number;
}

interface Detail {
  publicRef: string;
  accountRef: string;
  name: string;
  firstName: string;
  lastName: string;
  email: string;
  emailVerified: boolean;
  status: string;
  phone: string | null;
  country: string | null;
  accountType: string;
  businessName: string | null;
  website: string | null;
  createdAt: string;
  lastSignInAt: string | null;
  wallet: { currency: string; availableCents: number; pendingCents: number; hasWallet: boolean };
  orderCount: number;
  openFlags: number;
}

type Sort = "newest" | "oldest" | "name" | "balance" | "orders";
type Preset = "" | "today" | "7d" | "30d" | "90d" | "year" | "custom";
type Format = "csv" | "xlsx" | "json";

const SORTS: [Sort, string][] = [
  ["newest", "Newest first"],
  ["oldest", "Oldest first"],
  ["name", "Name A–Z"],
  ["balance", "Highest balance"],
  ["orders", "Most orders"],
];
const PRESETS: [Preset, string][] = [
  ["", "Any time"],
  ["today", "Today"],
  ["7d", "Last 7 days"],
  ["30d", "Last 30 days"],
  ["90d", "Last 90 days"],
  ["year", "This year"],
  ["custom", "Custom dates…"],
];
const PAGE_SIZES = [20, 50, 100];
const cents = (n: number) => usd(n / 100);
const STATUS_LABEL: Record<string, string> = { active: "Active", locked: "Locked", disabled: "Disabled" };
const pill = "inline-flex h-10 items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50";
const dateInput =
  "h-10 w-full rounded-xl border bg-background px-3 text-sm transition-colors outline-none hover:border-foreground/20 focus-visible:border-primary/50 focus-visible:ring-3 focus-visible:ring-primary/15 dark:bg-muted/30 dark:[color-scheme:dark]";

/** Local calendar day as YYYY-MM-DD. */
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function presetRange(p: Preset): { from: string; to: string } {
  const today = new Date();
  const back = (days: number) => ymd(new Date(today.getFullYear(), today.getMonth(), today.getDate() - days));
  switch (p) {
    case "today":
      return { from: ymd(today), to: ymd(today) };
    case "7d":
      return { from: back(6), to: ymd(today) };
    case "30d":
      return { from: back(29), to: ymd(today) };
    case "90d":
      return { from: back(89), to: ymd(today) };
    case "year":
      return { from: `${today.getFullYear()}-01-01`, to: ymd(today) };
    default:
      return { from: "", to: "" };
  }
}
const prettyDay = (s: string) => new Date(`${s}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

function useJson<T>(url: string | null) {
  const [attempt, setAttempt] = React.useState(0);
  const key = url ? `${url}#${attempt}` : null;
  const [state, setState] = React.useState<{ key?: string; data?: T; error?: string }>({});
  React.useEffect(() => {
    if (!url || !key) return;
    let cancelled = false;
    api<T>(url).then(
      (data) => !cancelled && setState({ key, data }),
      (e: Error) => !cancelled && setState({ key, error: e.message }),
    );
    return () => {
      cancelled = true;
    };
  }, [url, key]);
  const loading = Boolean(key) && state.key !== key;
  return { data: state.key === key || loading ? state.data : undefined, error: loading ? undefined : state.error, loading, retry: () => setAttempt((n) => n + 1) };
}

function Initials({ name }: { name: string }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  return (
    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-secondary font-heading text-xs font-bold text-secondary-foreground" aria-hidden>
      {initials || "?"}
    </span>
  );
}

function Verified({ yes }: { yes: boolean }) {
  return yes ? (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-ok">
      <BadgeCheck className="size-3.5" aria-hidden /> Verified
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-xs font-semibold text-soon">
      <CircleAlert className="size-3.5" aria-hidden /> Unverified
    </span>
  );
}

function CopyText({ value, label }: { value: string; label: string }) {
  const [done, setDone] = React.useState(false);
  return (
    <button
      type="button"
      aria-label={done ? "Copied" : label}
      title={label}
      onClick={(e) => {
        e.stopPropagation();
        navigator.clipboard?.writeText(value).then(
          () => {
            setDone(true);
            window.setTimeout(() => setDone(false), 1400);
          },
          () => undefined,
        );
      }}
      className="grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none"
    >
      {done ? <Check className="size-3.5 text-ok" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
    </button>
  );
}

/* -------------------------------------------------------------------------- */

export function LiveCustomers() {
  const params = useSearchParams();
  const pathname = usePathname();
  const [q, setQ] = React.useState(() => params.get("q") ?? "");
  const [query, setQuery] = React.useState(q.trim());
  const [verified, setVerified] = React.useState(() => params.get("verified") ?? "");
  const [status, setStatus] = React.useState(() => params.get("status") ?? "");
  const [from, setFrom] = React.useState(() => params.get("from") ?? "");
  const [to, setTo] = React.useState(() => params.get("to") ?? "");
  const [preset, setPreset] = React.useState<Preset>(() => (params.get("from") || params.get("to") ? "custom" : ""));
  const [sort, setSort] = React.useState<Sort>(() => (SORTS.some(([s]) => s === params.get("sort")) ? (params.get("sort") as Sort) : "newest"));
  const [pageSize, setPageSize] = React.useState(() => (PAGE_SIZES.includes(Number(params.get("size"))) ? Number(params.get("size")) : 20));
  const [page, setPage] = React.useState(1);
  const [openRef, setOpenRef] = React.useState<string | null>(() => params.get("customer"));
  const [exporting, setExporting] = React.useState(false);

  React.useEffect(() => {
    const t = window.setTimeout(() => {
      setQuery(q.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(t);
  }, [q]);

  // Filters and the open customer live in the URL, so a link reopens the same view.
  React.useEffect(() => {
    if (pathname !== "/admin/customers") return;
    const u = new URLSearchParams();
    if (query) u.set("q", query);
    if (verified) u.set("verified", verified);
    if (status) u.set("status", status);
    if (from) u.set("from", from);
    if (to) u.set("to", to);
    if (sort !== "newest") u.set("sort", sort);
    if (pageSize !== 20) u.set("size", String(pageSize));
    if (openRef) u.set("customer", openRef);
    const qs = u.toString();
    window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
  }, [pathname, query, verified, status, from, to, sort, pageSize, openRef]);

  const badRange = Boolean(from && to && from > to);
  const filterParams = new URLSearchParams();
  if (query) filterParams.set("q", query);
  if (verified) filterParams.set("verified", verified);
  if (status) filterParams.set("status", status);
  if (!badRange && from) filterParams.set("from", from);
  if (!badRange && to) filterParams.set("to", to);
  const listParams = new URLSearchParams(filterParams);
  listParams.set("sort", sort);
  listParams.set("page", String(page));
  listParams.set("pageSize", String(pageSize));
  const list = useJson<Directory>(`/api/admin/customers?${listParams}`);
  const stats = useJson<{ stats: Stats; canExport: boolean }>("/api/admin/customers/stats");
  const filtered = Boolean(query || verified || status || from || to);

  const choosePreset = (p: Preset) => {
    setPreset(p);
    if (p !== "custom") {
      const r = presetRange(p);
      setFrom(r.from);
      setTo(r.to);
    }
    setPage(1);
  };
  const reset = () => {
    setQ("");
    setQuery("");
    setVerified("");
    setStatus("");
    setFrom("");
    setTo("");
    setPreset("");
    setPage(1);
  };

  const chips: { key: string; label: string; clear: () => void }[] = [];
  if (query) chips.push({ key: "q", label: `“${query}”`, clear: () => (setQ(""), setQuery("")) });
  if (verified) chips.push({ key: "v", label: verified === "yes" ? "Verified" : "Unverified", clear: () => setVerified("") });
  if (status) chips.push({ key: "s", label: STATUS_LABEL[status] ?? status, clear: () => setStatus("") });
  if (from || to)
    chips.push({
      key: "d",
      label: preset && preset !== "custom" ? `Joined: ${PRESETS.find(([p]) => p === preset)?.[1]}` : `Joined ${from ? prettyDay(from) : "…"} – ${to ? prettyDay(to) : "today"}`,
      clear: () => (setFrom(""), setTo(""), setPreset("")),
    });

  const s = stats.data?.stats;
  const canExport = Boolean(stats.data?.canExport);

  return (
    <div className="mx-auto max-w-[96rem] px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-[0.8rem] font-medium text-muted-foreground">People</p>
          <h1 className="mt-1.5 font-heading text-[1.6rem] leading-tight font-extrabold tracking-tight sm:text-[1.9rem]">Customers</h1>
          <p className="mt-1 max-w-2xl text-[0.95rem] text-muted-foreground">Every registered customer, with balances from the ledger and orders as recorded. Viewing a customer never changes their account.</p>
        </div>
        {canExport ? (
          <button type="button" onClick={() => setExporting(true)} className={cn(pill, "bg-primary text-primary-foreground hover:bg-primary/90")}>
            <Download className="size-4" aria-hidden /> Export customers
          </button>
        ) : null}
      </header>

      {/* Headline figures: always the whole customer base, whatever the filters. */}
      <ul className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5" aria-label="Customer summary">
        {[
          { label: "Total customers", value: s ? s.total.toLocaleString("en-US") : null, hint: s ? `${s.restricted ? `${s.restricted} locked or disabled` : "All active"}` : "", Icon: UsersRound, onClick: reset },
          { label: "New this week", value: s ? s.new7.toLocaleString("en-US") : null, hint: s ? `${s.new30.toLocaleString("en-US")} in the last 30 days` : "", Icon: UserPlus, onClick: () => choosePreset("7d") },
          { label: "Email verified", value: s ? (s.total ? `${Math.round((s.verified / s.total) * 100)}%` : "—") : null, hint: s ? `${s.verified.toLocaleString("en-US")} of ${s.total.toLocaleString("en-US")}` : "", Icon: ShieldCheck, onClick: () => (setVerified("no"), setPage(1)), action: "Show unverified" },
          { label: "Have ordered", value: s ? s.withOrders.toLocaleString("en-US") : null, hint: s && s.total ? `${Math.round((s.withOrders / s.total) * 100)}% of customers` : "", Icon: ShoppingBag, onClick: () => (setSort("orders"), setPage(1)), action: "Sort by orders" },
          { label: "Held in wallets", value: s ? cents(s.balancesCents) : null, hint: "Owed to customers, not revenue", Icon: Wallet, onClick: () => (setSort("balance"), setPage(1)), action: "Sort by balance" },
        ].map((t) => (
          <li key={t.label} className="last:col-span-2 md:last:col-span-1">
            <button
              type="button"
              onClick={t.onClick}
              title={t.action}
              className="flex h-full w-full flex-col items-start rounded-2xl border bg-card p-4 text-start transition-colors hover:border-primary/30 hover:bg-muted/30 focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none"
            >
              <span className="flex w-full items-center justify-between gap-2 text-xs font-semibold text-muted-foreground">
                {t.label}
                <t.Icon className="size-4 text-primary dark:text-[#c4b5ff]" aria-hidden />
              </span>
              {t.value === null ? (
                <span className="mt-2 h-7 w-20 animate-pulse rounded bg-muted motion-reduce:animate-none" aria-hidden />
              ) : (
                <span className="mt-1.5 font-heading text-[1.45rem] leading-tight font-extrabold tabular-nums">{t.value}</span>
              )}
              <span className="mt-0.5 text-xs text-muted-foreground">{t.hint || " "}</span>
            </button>
          </li>
        ))}
      </ul>

      <Card className="mt-6 overflow-hidden" aria-busy={list.loading || undefined}>
        <div className="space-y-3 p-4 sm:p-5">
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
            <div className="relative flex-1">
              <label htmlFor="cus-search" className="sr-only">
                Search customers
              </label>
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <input
                id="cus-search"
                type="search"
                value={q}
                maxLength={80}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search name, email, phone or ID"
                autoComplete="off"
                className="h-10 w-full rounded-xl border bg-background ps-9 text-sm transition-colors outline-none hover:border-foreground/20 focus-visible:border-primary/50 focus-visible:ring-3 focus-visible:ring-primary/15 dark:bg-muted/30"
              />
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:flex">
              <SelectInput aria-label="Joined" value={preset} onChange={(e) => choosePreset(e.target.value as Preset)} className="h-10 lg:w-40">
                {PRESETS.map(([p, l]) => (
                  <option key={p || "any"} value={p}>
                    {p === "" ? "Joined: any time" : l}
                  </option>
                ))}
              </SelectInput>
              <SelectInput aria-label="Email verification" value={verified} onChange={(e) => (setVerified(e.target.value), setPage(1))} className="h-10 lg:w-40">
                <option value="">Any verification</option>
                <option value="yes">Verified</option>
                <option value="no">Unverified</option>
              </SelectInput>
              <SelectInput aria-label="Account status" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} className="h-10 lg:w-36">
                <option value="">Any status</option>
                <option value="active">Active</option>
                <option value="locked">Locked</option>
                <option value="disabled">Disabled</option>
              </SelectInput>
              <SelectInput aria-label="Sort" value={sort} onChange={(e) => (setSort(e.target.value as Sort), setPage(1))} className="h-10 lg:w-40">
                {SORTS.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </SelectInput>
            </div>
          </div>

          {preset === "custom" ? (
            <div className="flex flex-wrap items-end gap-2 rounded-xl bg-muted/40 p-3">
              <CalendarRange className="mb-2.5 size-4 text-muted-foreground" aria-hidden />
              <label className="min-w-36 flex-1 sm:flex-none">
                <span className="mb-1 block text-xs font-semibold text-muted-foreground">Joined from</span>
                <input type="date" value={from} max={to || undefined} onChange={(e) => (setFrom(e.target.value), setPage(1))} className={dateInput} />
              </label>
              <label className="min-w-36 flex-1 sm:flex-none">
                <span className="mb-1 block text-xs font-semibold text-muted-foreground">Joined to</span>
                <input type="date" value={to} min={from || undefined} onChange={(e) => (setTo(e.target.value), setPage(1))} className={dateInput} />
              </label>
              {badRange ? (
                <p role="alert" className="mb-2.5 text-xs font-semibold text-destructive">
                  The start date is after the end date.
                </p>
              ) : (
                <p className="mb-2.5 text-xs text-muted-foreground">Whole days in the reporting timezone (Settings).</p>
              )}
            </div>
          ) : null}

          {chips.length ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {chips.map((c) => (
                <span key={c.key} className="inline-flex h-7 items-center gap-1 rounded-full bg-secondary ps-3 pe-1 text-xs font-semibold text-secondary-foreground">
                  {c.label}
                  <button type="button" onClick={() => (c.clear(), setPage(1))} aria-label={`Remove filter ${c.label}`} className="grid size-5 place-items-center rounded-full hover:bg-foreground/10">
                    <X className="size-3" aria-hidden />
                  </button>
                </span>
              ))}
              <button type="button" onClick={reset} className="ms-1 text-xs font-semibold text-primary hover:underline dark:text-[#c4b5ff]">
                Clear all
              </button>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 sm:px-5">
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {list.data ? `${list.data.total.toLocaleString("en-US")} customer${list.data.total === 1 ? "" : "s"}${filtered ? " match" : ""}` : " "}
          </p>
          <div className="flex items-center gap-3">
            {canExport && list.data?.total ? (
              <button type="button" onClick={() => setExporting(true)} className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline dark:text-[#c4b5ff]">
                <Download className="size-3.5" aria-hidden /> Export {filtered ? "these" : "all"}
              </button>
            ) : null}
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              Rows
              <SelectInput aria-label="Rows per page" value={String(pageSize)} onChange={(e) => (setPageSize(Number(e.target.value)), setPage(1))} size="sm" className="w-20">
                {PAGE_SIZES.map((n) => (
                  <option key={n} value={String(n)}>
                    {n}
                  </option>
                ))}
              </SelectInput>
            </label>
          </div>
        </div>

        {list.error ? (
          <div role="alert" className="flex flex-col items-center border-t px-6 py-14 text-center">
            <p className="font-heading text-lg font-bold">Customers didn&apos;t load</p>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">{list.error}</p>
            <button type="button" onClick={list.retry} className={cn(pill, "mt-5 border bg-card hover:bg-muted")}>
              <RotateCcw className="size-4" aria-hidden /> Try again
            </button>
          </div>
        ) : !list.data ? (
          <div className="space-y-2 border-t p-4 sm:p-5" aria-label="Loading customers">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-14 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
            ))}
          </div>
        ) : list.data.items.length === 0 ? (
          <div className="flex flex-col items-center border-t px-6 py-14 text-center">
            <span className="grid size-12 place-items-center rounded-2xl bg-secondary text-primary" aria-hidden>
              <UsersRound className="size-5" />
            </span>
            <p className="mt-4 font-heading text-lg font-bold">{filtered ? "No customers match" : "No customers yet"}</p>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">{filtered ? "Try a different search or clear the filters." : "Customers appear here as soon as they register."}</p>
            {filtered ? (
              <button type="button" onClick={reset} className={cn(pill, "mt-5 border bg-card hover:bg-muted")}>
                Clear filters
              </button>
            ) : null}
          </div>
        ) : (
          <>
            <div className="hidden lg:block">
              <table className="w-full table-fixed text-sm">
                <caption className="sr-only">Customers</caption>
                <thead className="border-y bg-muted/40 text-[0.68rem] tracking-wider text-muted-foreground uppercase">
                  <tr>
                    <th scope="col" className="py-2.5 ps-5 text-start font-bold">Customer</th>
                    <th scope="col" className="w-40 px-3 py-2.5 text-start font-bold">ID &amp; joined</th>
                    <th scope="col" className="w-32 px-3 py-2.5 text-start font-bold">Country</th>
                    <th scope="col" className="w-32 px-3 py-2.5 text-start font-bold">Status</th>
                    <th scope="col" className="w-20 px-3 py-2.5 text-end font-bold">Orders</th>
                    <th scope="col" className="w-28 px-3 py-2.5 text-end font-bold">Wallet</th>
                    <th scope="col" className="w-40 py-2.5 ps-4 pe-5 text-start font-bold">Last sign-in</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {list.data.items.map((c) => (
                    <tr key={c.publicRef} onClick={() => setOpenRef(c.publicRef)} className={cn("group/row cursor-pointer transition-colors hover:bg-muted/40", openRef === c.publicRef && "bg-secondary/30")}>
                      <td className="py-3 ps-5">
                        <div className="flex items-center gap-3">
                          <Initials name={c.name} />
                          <span className="min-w-0 flex-1">
                            <button type="button" onClick={(e) => (e.stopPropagation(), setOpenRef(c.publicRef))} className="block max-w-full truncate text-start font-semibold group-hover/row:text-primary focus-visible:underline focus-visible:outline-none">
                              {c.name}
                              {c.accountType === "business" ? <span className="ms-1.5 rounded bg-muted px-1 py-0.5 align-middle text-[0.62rem] font-bold text-muted-foreground uppercase">Business</span> : null}
                            </button>
                            <span className="flex items-center gap-1">
                              <span className="truncate text-[0.8rem] text-muted-foreground">{c.email}</span>
                              <span className="opacity-0 transition-opacity group-hover/row:opacity-100 focus-within:opacity-100">
                                <CopyText value={c.email} label={`Copy ${c.email}`} />
                              </span>
                            </span>
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <span className="block font-mono text-[0.78rem] font-medium">{c.publicRef}</span>
                        <span className="block text-xs whitespace-nowrap text-muted-foreground">Joined {formatDate(c.createdAt, { year: true })}</span>
                      </td>
                      <td className="truncate px-3 py-3 text-[0.8rem]">{c.country || <span className="text-muted-foreground">—</span>}</td>
                      <td className="px-3 py-3">
                        <Verified yes={c.emailVerified} />
                        {c.status !== "active" ? <span className="block text-xs font-semibold text-destructive">{STATUS_LABEL[c.status] ?? c.status}</span> : null}
                      </td>
                      <td className="px-3 py-3 text-end font-semibold tabular-nums">{c.orderCount}</td>
                      <td className={cn("px-3 py-3 text-end font-semibold tabular-nums", !c.balanceCents && "text-muted-foreground")}>{cents(c.balanceCents)}</td>
                      <td className="py-3 ps-4 pe-5 text-[0.8rem] text-muted-foreground">{c.lastSignInAt ? formatDateTime(c.lastSignInAt) : "Never"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className="divide-y border-t lg:hidden" aria-label="Customers">
              {list.data.items.map((c) => (
                <li key={c.publicRef}>
                  <button type="button" onClick={() => setOpenRef(c.publicRef)} className="flex w-full items-start gap-3 px-4 py-4 text-start transition-colors hover:bg-muted/40 sm:px-5">
                    <Initials name={c.name} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-start justify-between gap-3">
                        <span className="min-w-0">
                          <span className="block truncate font-semibold">{c.name}</span>
                          <span className="block truncate text-[0.8rem] text-muted-foreground">{c.email}</span>
                        </span>
                        <span className="shrink-0 text-end font-semibold tabular-nums">{cents(c.balanceCents)}</span>
                      </span>
                      <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                        <span className="font-mono">{c.publicRef}</span>
                        <Verified yes={c.emailVerified} />
                        <span>
                          {c.orderCount} order{c.orderCount === 1 ? "" : "s"}
                        </span>
                        <span>Joined {formatDate(c.createdAt, { year: true })}</span>
                        {c.country ? <span>{c.country}</span> : null}
                        {c.status !== "active" ? <span className="font-semibold text-destructive">{STATUS_LABEL[c.status] ?? c.status}</span> : null}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {list.data.pages > 1 ? <Pagination page={page} pageCount={list.data.pages} total={list.data.total} pageSize={pageSize} label="Customer pages" onPage={setPage} /> : null}
          </>
        )}
      </Card>

      <CustomerSheet publicRef={openRef} onClose={() => setOpenRef(null)} />
      {canExport ? (
        <ExportDialog
          open={exporting}
          onClose={() => setExporting(false)}
          current={{ q: query, verified, status, from: badRange ? "" : from, to: badRange ? "" : to, preset, sort }}
          filtered={filtered}
        />
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Export                                                                    */
/* -------------------------------------------------------------------------- */

const FORMATS: { id: Format; label: string; hint: string; Icon: typeof FileText }[] = [
  { id: "xlsx", label: "Excel", hint: ".xlsx · real dates and numbers, filters on", Icon: FileSpreadsheet },
  { id: "csv", label: "CSV", hint: ".csv · Google Sheets, Mailchimp, any tool", Icon: FileText },
  { id: "json", label: "JSON", hint: ".json · for developers and integrations", Icon: Braces },
];
const COLUMNS = "Customer ID, account ID, first, last and display name, email, verified, status, phone, country, account type, business name, website, wallet balance, orders, joined, verified at, last sign-in";

function ExportDialog({
  open,
  onClose,
  current,
  filtered,
}: {
  open: boolean;
  onClose: () => void;
  current: { q: string; verified: string; status: string; from: string; to: string; preset: Preset; sort: Sort };
  filtered: boolean;
}) {
  const [format, setFormat] = React.useState<Format>("xlsx");
  const [scope, setScope] = React.useState<"filters" | "all">("filters");
  const [preset, setPreset] = React.useState<Preset>("");
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [message, setMessage] = React.useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const { guard, dialog } = useReauth();

  // Each time it opens, start from what's on screen.
  const [wasOpen, setWasOpen] = React.useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setScope(filtered ? "filters" : "all");
      setPreset(current.from || current.to ? (current.preset === "" ? "custom" : current.preset) : "");
      setFrom(current.from);
      setTo(current.to);
      setMessage(null);
    }
  }

  const badRange = Boolean(from && to && from > to);
  const params = new URLSearchParams();
  if (scope === "filters") {
    if (current.q) params.set("q", current.q);
    if (current.verified) params.set("verified", current.verified);
    if (current.status) params.set("status", current.status);
  }
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  params.set("sort", current.sort);
  const countParams = new URLSearchParams(params);
  countParams.set("pageSize", "1");
  const count = useJson<Directory>(open && !badRange ? `/api/admin/customers?${countParams}` : null);
  const total = count.data?.total;
  const otherFilters = Boolean(current.q || current.verified || current.status);

  const choosePreset = (p: Preset) => {
    setPreset(p);
    if (p !== "custom") {
      const r = presetRange(p);
      setFrom(r.from);
      setTo(r.to);
    }
  };

  const download = async () => {
    setBusy(true);
    setMessage(null);
    const url = `/api/admin/customers/export?${new URLSearchParams({ ...Object.fromEntries(params), format })}`;
    try {
      let rows = 0;
      await guard(async () => {
        let res: Response;
        try {
          res = await fetch(url, { credentials: "same-origin", cache: "no-store" });
        } catch {
          throw new ApiError(0, "NETWORK", "We couldn't reach Sociotix. Check your connection and try again.");
        }
        if (!res.ok) {
          const e = ((await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null)?.error;
          throw new ApiError(res.status, e?.code ?? "INTERNAL", e?.message ?? "The export didn't work. Please try again.");
        }
        const blob = await res.blob();
        rows = Number(res.headers.get("x-export-rows") ?? 0);
        const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? `customers.${format}`;
        const href = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = href;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(href), 10_000);
      });
      setMessage({ tone: "ok", text: `Downloaded ${rows.toLocaleString("en-US")} customer${rows === 1 ? "" : "s"}. The export is recorded in the audit log.` });
    } catch (e) {
      setMessage({ tone: "error", text: e instanceof Error ? e.message : "The export didn't work." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => !o && !busy && onClose()}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-lg">
          <div className="border-b px-5 py-4">
            <DialogTitle className="font-heading text-lg font-bold">Export customers</DialogTitle>
            <DialogDescription className="mt-0.5 text-sm text-muted-foreground">Download names, emails and account details. You&apos;ll confirm your password and PIN or code first.</DialogDescription>
          </div>
          <div className="space-y-5 px-5 py-4">
            <fieldset>
              <legend className="mb-2 text-sm font-semibold">File format</legend>
              <div className="grid gap-2 sm:grid-cols-3">
                {FORMATS.map((f) => (
                  <label
                    key={f.id}
                    className={cn(
                      "flex cursor-pointer flex-col gap-1 rounded-xl border p-3 transition-colors has-focus-visible:ring-3 has-focus-visible:ring-primary/30",
                      format === f.id ? "border-primary/60 bg-primary/[0.06] dark:bg-primary/15" : "hover:bg-muted/50",
                    )}
                  >
                    <input type="radio" name="export-format" value={f.id} checked={format === f.id} onChange={() => setFormat(f.id)} className="sr-only" />
                    <span className="flex items-center gap-2 text-sm font-semibold">
                      <f.Icon className={cn("size-4", format === f.id ? "text-primary dark:text-[#c4b5ff]" : "text-muted-foreground")} aria-hidden /> {f.label}
                    </span>
                    <span className="text-xs leading-snug text-muted-foreground">{f.hint}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div>
              <label htmlFor="export-joined" className="mb-2 block text-sm font-semibold">
                Customers who joined
              </label>
              <SelectInput id="export-joined" value={preset} onChange={(e) => choosePreset(e.target.value as Preset)} className="h-10">
                {PRESETS.map(([p, l]) => (
                  <option key={p || "any"} value={p}>
                    {l}
                  </option>
                ))}
              </SelectInput>
              {preset === "custom" ? (
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <label>
                    <span className="mb-1 block text-xs font-semibold text-muted-foreground">From</span>
                    <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className={dateInput} />
                  </label>
                  <label>
                    <span className="mb-1 block text-xs font-semibold text-muted-foreground">To</span>
                    <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className={dateInput} />
                  </label>
                </div>
              ) : null}
              {badRange ? (
                <p role="alert" className="mt-1.5 text-xs font-semibold text-destructive">
                  The start date is after the end date.
                </p>
              ) : (
                <p className="mt-1.5 text-xs text-muted-foreground">Whole days in the reporting timezone. Dates inside the file are in UTC.</p>
              )}
            </div>

            {otherFilters ? (
              <fieldset>
                <legend className="mb-2 text-sm font-semibold">Search and filters</legend>
                <div className="space-y-1.5">
                  {(
                    [
                      ["filters", "Only customers matching the current search and filters"],
                      ["all", "Ignore them: everyone in the date range"],
                    ] as const
                  ).map(([v, l]) => (
                    <label key={v} className="flex cursor-pointer items-center gap-2.5 text-sm">
                      <input type="radio" name="export-scope" checked={scope === v} onChange={() => setScope(v)} className="size-4 accent-[var(--primary)]" />
                      {l}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}

            <details className="rounded-xl bg-muted/40 px-3.5 py-2.5 text-xs">
              <summary className="cursor-pointer font-semibold">Columns included (18)</summary>
              <p className="mt-1.5 leading-relaxed text-muted-foreground">{COLUMNS}. Never passwords, sign-in codes or payment details.</p>
            </details>

            {message ? (
              <p role={message.tone === "error" ? "alert" : "status"} className={cn("rounded-xl px-3.5 py-2.5 text-sm font-medium", message.tone === "error" ? "bg-destructive/[0.07] text-destructive" : "bg-ok-soft text-ok")}>
                {message.text}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-muted/30 px-5 py-3.5">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {badRange ? "Fix the dates to continue." : total === undefined ? "Counting…" : <><span className="font-semibold text-foreground">{total.toLocaleString("en-US")}</span> customer{total === 1 ? "" : "s"} will be exported</>}
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={onClose} disabled={busy} className={cn(pill, "h-9 border bg-card hover:bg-muted")}>
                {message?.tone === "ok" ? "Done" : "Cancel"}
              </button>
              <button type="button" onClick={download} disabled={busy || badRange || !total} className={cn(pill, "h-9 bg-primary text-primary-foreground hover:bg-primary/90")}>
                <Download className="size-4" aria-hidden /> {busy ? "Preparing…" : `Download ${FORMATS.find((f) => f.id === format)!.label}`}
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      {dialog}
    </>
  );
}

/* -------------------------------------------------------------------------- */
/*  Customer details                                                          */
/* -------------------------------------------------------------------------- */

function CustomerSheet({ publicRef, onClose }: { publicRef: string | null; onClose: () => void }) {
  const detail = useJson<{ customer: Detail }>(publicRef ? `/api/admin/customers/${encodeURIComponent(publicRef)}` : null);
  const c = detail.data?.customer;
  const rows = (pairs: [string, React.ReactNode][]) => (
    <dl className="divide-y rounded-xl border text-sm">
      {pairs.map(([k, v]) => (
        <div key={k} className="flex items-start justify-between gap-4 px-3.5 py-2.5">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="min-w-0 text-end font-medium break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );

  return (
    <Sheet open={Boolean(publicRef)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" showCloseButton={false} className="w-full gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[34rem]">
        <div className="flex items-start gap-3 border-b px-5 py-4 sm:px-6">
          {c ? <Initials name={c.name} /> : null}
          <div className="min-w-0 flex-1">
            <SheetTitle className="font-heading text-lg leading-tight font-bold">{c?.name ?? "Customer"}</SheetTitle>
            <SheetDescription className="mt-0.5 font-mono text-[0.8rem]">{publicRef}</SheetDescription>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none">
            <X className="size-4" aria-hidden />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6" aria-busy={detail.loading || undefined}>
          {detail.error ? (
            <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
              <p className="font-semibold">This customer didn&apos;t load.</p>
              <p className="mt-0.5 text-muted-foreground">{detail.error}</p>
              <button type="button" onClick={detail.retry} className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-full border bg-card px-3.5 text-sm font-semibold hover:bg-muted">
                <RotateCcw className="size-3.5" aria-hidden /> Try again
              </button>
            </div>
          ) : !c ? (
            <div className="space-y-3" aria-label="Loading customer">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-24 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
              ))}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                <a href={`mailto:${c.email}`} className="inline-flex h-9 items-center gap-1.5 rounded-full border bg-card px-3.5 text-sm font-semibold hover:bg-muted">
                  <Mail className="size-4" aria-hidden /> Email customer
                </a>
                <a href={`/admin/orders?q=${encodeURIComponent(c.publicRef)}`} className="inline-flex h-9 items-center gap-1.5 rounded-full border bg-card px-3.5 text-sm font-semibold hover:bg-muted">
                  View orders
                </a>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  ["Wallet", cents(c.wallet.availableCents)],
                  ["Pending", cents(c.wallet.pendingCents)],
                  ["Orders", String(c.orderCount)],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-xl border p-3">
                    <p className="text-xs text-muted-foreground">{k}</p>
                    <p className="mt-1 font-heading text-lg font-bold tabular-nums">{v}</p>
                  </div>
                ))}
              </div>
              <section aria-label="Contact">
                <h3 className="mb-2 text-sm font-bold">Contact</h3>
                {rows([
                  [
                    "Email",
                    <span key="e" className="inline-flex items-center gap-1">
                      {c.email} <CopyText value={c.email} label="Copy email" />
                    </span>,
                  ],
                  ["Verification", <Verified key="v" yes={c.emailVerified} />],
                  ["Phone", c.phone ? <span key="p" className="inline-flex items-center gap-1">{c.phone} <CopyText value={c.phone} label="Copy phone" /></span> : "Not provided"],
                  ["Country", c.country || "Not provided"],
                ])}
              </section>
              <section aria-label="Account">
                <h3 className="mb-2 text-sm font-bold">Account</h3>
                {rows([
                  ["Account ID", <span key="a" className="font-mono text-[0.8rem]">{c.accountRef}</span>],
                  ["Status", STATUS_LABEL[c.status] ?? c.status],
                  ["Type", c.accountType === "business" ? `Business${c.businessName ? ` · ${c.businessName}` : ""}` : "Personal"],
                  ...(c.website ? ([["Website", c.website]] as [string, React.ReactNode][]) : []),
                  ["Joined", formatDateTime(c.createdAt)],
                  ["Last sign-in", c.lastSignInAt ? formatDateTime(c.lastSignInAt) : "Never"],
                  ["Open flags", String(c.openFlags)],
                ])}
              </section>
              <p className="text-xs text-muted-foreground">Read-only. Balances change only through recorded ledger entries; nobody can edit them here.</p>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
