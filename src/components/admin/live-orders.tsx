"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Menu } from "@base-ui/react/menu";
import { BadgeCheck, Check, ChevronDown, CircleAlert, CircleCheck, ClipboardList, Inbox, Lock, MessageSquareWarning, PackageOpen, Play, RefreshCw, RotateCcw, Search, Send, X } from "lucide-react";
import { PlatformTile } from "@/components/brand";
import { PLATFORM_BY_ID, PLATFORMS } from "@/lib/catalog";
import { DueChip } from "@/components/dashboard/countdown";
import { OrderBadge } from "@/components/dashboard/live-orders";
import { Pagination } from "@/components/dashboard/shared";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { usd } from "@/lib/demo-account";
import { formatDateTime } from "@/lib/i18n";
import { api, ApiError } from "@/lib/live-account";
import { ORDER_STATUS_META, type OrderPaymentStatus, type OrderRevenueStatus, type OrderStatus, PAYMENT_STATUS_META, REVENUE_STATUS_META } from "@/lib/orders";
import { cn } from "@/lib/utils";
import { inputClass, SelectInput, TextArea, TextInput } from "./form";
import { menuItem, menuPopup } from "./menu";
import { useReauth } from "./reauth";
import { Card } from "./ui";

/*
 * Live Admin Orders (DEMO_MODE off). Real orders and a manual fulfilment
 * workflow. The server enforces every rule — Orders: Manage, re-auth for
 * money-moving steps, the order state machine and its ledger postings. The
 * page offers one primary next step and keeps the rest under More.
 */

const cents = (n: number) => usd(n / 100);

interface Row {
  reference: string;
  customer: { publicRef: string; name: string; email: string };
  service: { name: string; platformId: string; platform: string };
  quantity: number;
  totalCents: number;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
  assignee: string | null;
  /** The latest delivered count the team recorded, if any. */
  delivered: number | null;
  /** The latest delivery estimate (ISO), if one was set. */
  eta: string | null;
  placedAt: string;
}
interface ListResponse {
  items: Row[];
  total: number;
  pages: number;
  queues: { review: number; needsInfo: number; ready: number; inProgress: number; completed: number; closed: number };
  checkoutEnabled: boolean;
  can: { manage: boolean };
}
interface Detail {
  reference: string;
  customer: { publicRef: string; accountRef: string; name: string; email: string };
  service: { id: string; name: string; platform: string; category: string };
  snapshot: Record<string, unknown>;
  quantity: number;
  link: string | null;
  details: Record<string, string>;
  totalCents: number;
  status: OrderStatus;
  statusReason: string | null;
  paymentStatus: OrderPaymentStatus;
  revenueStatus: OrderRevenueStatus;
  ledger: { debitEntryId: string | null; releaseEntryId: string | null; recognitionEntryId: string | null };
  fulfillment: { method: string | null; reference: string | null; assignee: string | null; assignedToMe: boolean; startedAt: string | null; completedAt: string | null };
  placedAt: string;
  events: { type: string; label: string; by: string; data: Record<string, unknown>; at: string }[];
  notes: { id: string; body: string; at: string; by: string }[];
  next: { id: "approve" | "start" | "complete" | "await_customer" | "none"; label: string };
  blockers: string[];
}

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
  return { data: state.data, error: loading ? undefined : state.error, loading, reload: () => setAttempt((n) => n + 1) };
}

/** The five stages an order goes through, as cards that also filter the list. */
const STAGES = [
  { id: "pending_review", label: "New", hint: "Check and accept", icon: Inbox, tone: "text-soon bg-soon-soft", key: "review" },
  { id: "needs_customer_action", label: "Needs customer", hint: "Waiting for their reply", icon: MessageSquareWarning, tone: "text-destructive bg-destructive/10", key: "needsInfo" },
  { id: "queued", label: "Accepted", hint: "Start when you begin", icon: BadgeCheck, tone: "text-primary bg-secondary", key: "ready" },
  { id: "in_progress", label: "In progress", hint: "Post updates", icon: RefreshCw, tone: "text-primary bg-secondary", key: "inProgress" },
  { id: "completed", label: "Completed", hint: "Delivered", icon: CircleCheck, tone: "text-ok bg-ok-soft", key: "completed" },
] as const;

const VIEWS: [string, string][] = [
  ["open", "Open"],
  ["completed", "Completed"],
  ["closed", "Cancelled & failed"],
  ["all", "All orders"],
];

/** "5 min ago", "3 h ago", "2 d ago", then the date. */
function ago(iso: string) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d < 7 ? `${d} d ago` : formatDateTime(iso);
}

/** What the team does next for an order, in two or three words (with a delivery bar while it's in progress). */
function NextHint({ r }: { r: Row }) {
  const due = r.eta && ["queued", "in_progress", "partial"].includes(r.status) ? <DueChip eta={r.eta} /> : null;
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <NextStep r={r} />
      {due}
    </span>
  );
}

function NextStep({ r }: { r: Row }) {
  if ((r.status === "in_progress" || r.status === "partial") && r.delivered !== null && r.quantity) {
    const pct = Math.min(100, Math.round((r.delivered / r.quantity) * 100));
    return (
      <span className="flex min-w-0 items-center gap-2" title={`${r.delivered.toLocaleString("en-US")} of ${r.quantity.toLocaleString("en-US")} delivered`}>
        <span className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
          <span className="block h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
        </span>
        <span className="text-xs font-semibold tabular-nums">{pct}%</span>
      </span>
    );
  }
  const hint: Partial<Record<OrderStatus, [string, string]>> = {
    pending_review: ["Accept", "bg-soon-soft text-soon"],
    queued: ["Start work", "bg-secondary text-secondary-foreground"],
    in_progress: ["Post update", "bg-secondary text-secondary-foreground"],
    partial: ["Post update", "bg-secondary text-secondary-foreground"],
    needs_customer_action: ["Waiting for customer", "bg-muted text-muted-foreground"],
  };
  const h = hint[r.status];
  return h ? <span className={cn("inline-flex h-6 items-center rounded-full px-2.5 text-[0.72rem] font-semibold whitespace-nowrap", h[1])}>{h[0]}</span> : <span className="hidden text-xs text-muted-foreground lg:inline">—</span>;
}

export function LiveAdminOrders() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const status = params.get("status") ?? "open";
  const assigned = params.get("assigned") ?? "";
  const platform = params.get("platform") ?? "";
  const sort = params.get("sort") ?? "newest";
  const openRef = params.get("order");
  const [q, setQ] = React.useState(params.get("q") ?? "");
  const [query, setQuery] = React.useState(q.trim());
  const [page, setPage] = React.useState(1);
  const [version, setVersion] = React.useState(0);

  const href = React.useCallback(
    (patch: Record<string, string | null>) => {
      const u = new URLSearchParams(params.toString());
      for (const [k, v] of Object.entries(patch)) {
        if (v) u.set(k, v);
        else u.delete(k);
      }
      const s = u.toString();
      return s ? `${pathname}?${s}` : pathname;
    },
    [params, pathname],
  );
  React.useEffect(() => {
    const t = window.setTimeout(() => {
      setQuery(q.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(t);
  }, [q]);

  const lp = new URLSearchParams({ sort, page: String(page), pageSize: "20", v: String(version) });
  if (status && status !== "all") lp.set("status", status); // "all" = no status filter
  if (assigned) lp.set("assigned", assigned);
  if (platform) lp.set("platform", platform);
  if (query) lp.set("q", query);
  const list = useJson<ListResponse>(`/api/admin/orders?${lp}`);
  const d = list.data;
  const filter = (patch: Record<string, string | null>) => {
    setPage(1);
    router.replace(href(patch), { scroll: false });
  };
  const filtered = Boolean(query || assigned || platform || sort !== "newest");
  const clear = () => {
    setQ("");
    filter({ q: null, assigned: null, platform: null, sort: null });
  };
  const viewName = STAGES.find((x) => x.id === status)?.label ?? VIEWS.find(([v]) => v === status)?.[1] ?? "Open";

  return (
    <div className="mx-auto max-w-[96rem] px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-heading text-[1.6rem] leading-tight font-extrabold tracking-tight sm:text-[1.9rem]">Orders</h1>
          <p className="mt-1 max-w-2xl text-[0.95rem] text-muted-foreground">Every customer order, from new to delivered. Open one to accept it, start work, post updates and mark it delivered.</p>
        </div>
        {d ? (
          <span className={cn("inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold", d.checkoutEnabled ? "bg-ok-soft text-ok" : "bg-muted text-muted-foreground")}>
            {d.checkoutEnabled ? <CircleCheck className="size-3.5" aria-hidden /> : <Lock className="size-3.5" aria-hidden />}
            {d.checkoutEnabled ? "Taking orders" : "Ordering is closed"}
          </span>
        ) : null}
      </header>

      {/* The five stages: counts at a glance, and one tap to see just those orders. */}
      <div role="group" aria-label="Order stages" className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        {STAGES.map((st) => {
          const n = d?.queues[st.key];
          const on = status === st.id;
          return (
            <button
              key={st.id}
              type="button"
              onClick={() => filter({ status: on ? null : st.id })}
              aria-pressed={on}
              className={cn("group flex flex-col rounded-2xl border bg-card p-4 text-start transition-[border-color,box-shadow] last:col-span-2 hover:border-primary/40 hover:shadow-soft sm:last:col-span-1", on && "border-primary/60 ring-2 ring-primary/15")}
            >
              <span className="flex items-center justify-between gap-2">
                <span className={cn("grid size-8 place-items-center rounded-lg", st.tone)} aria-hidden>
                  <st.icon className="size-4" />
                </span>
                <span className="font-heading text-[1.6rem] leading-none font-extrabold tabular-nums">{n ?? <span className="inline-block h-7 w-8 animate-pulse rounded bg-muted motion-reduce:animate-none" />}</span>
              </span>
              <span className="mt-3 text-sm font-bold">{st.label}</span>
              <span className="text-xs text-muted-foreground">{st.hint}</span>
            </button>
          );
        })}
      </div>

      <Card className="mt-5 overflow-hidden" aria-busy={list.loading || undefined}>
        <div className="space-y-3 p-4 sm:p-5">
          <div role="group" aria-label="Show" className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1">
            {VIEWS.map(([v, l]) => {
              const on = status === v || (v === "open" && !params.get("status"));
              return (
                <button key={v} type="button" onClick={() => filter({ status: v === "open" ? null : v })} aria-pressed={on} className={cn("inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors", on ? "border-foreground bg-foreground text-background" : "bg-card hover:bg-muted")}>
                  {l}
                  {v === "completed" && d ? <span className="text-xs opacity-60">{d.queues.completed}</span> : null}
                  {v === "closed" && d ? <span className="text-xs opacity-60">{d.queues.closed}</span> : null}
                </button>
              );
            })}
          </div>
          <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
            <div className="relative flex-1">
              <label htmlFor="ord-search" className="sr-only">
                Search orders
              </label>
              <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <input id="ord-search" type="search" value={q} maxLength={80} onChange={(e) => setQ(e.target.value)} placeholder="Search order ID, customer, email, service or link" className={cn(inputClass, "h-10 ps-9")} />
            </div>
            <div className="grid grid-cols-3 gap-2 lg:flex">
              <SelectInput aria-label="Platform" value={platform} onChange={(e) => filter({ platform: e.target.value || null })} className="h-10 lg:w-40">
                <option value="">All platforms</option>
                {PLATFORMS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </SelectInput>
              <SelectInput aria-label="Assigned to" value={assigned} onChange={(e) => filter({ assigned: e.target.value || null })} className="h-10 lg:w-40">
                <option value="">Anyone</option>
                <option value="me">Mine</option>
                <option value="unassigned">Not assigned</option>
              </SelectInput>
              <SelectInput aria-label="Sort" value={sort} onChange={(e) => filter({ sort: e.target.value === "newest" ? null : e.target.value })} className="h-10 lg:w-36">
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="amount">Largest first</option>
              </SelectInput>
            </div>
          </div>
          {d ? (
            <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span>
                <b className="text-foreground tabular-nums">{d.total}</b> {status === "all" ? "" : `${viewName.toLowerCase()} `}order{d.total === 1 ? "" : "s"}
                {query ? <> matching “{query}”</> : null}
              </span>
              {filtered ? (
                <button type="button" onClick={clear} className="inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs font-semibold hover:bg-muted">
                  <X className="size-3" aria-hidden /> Clear filters
                </button>
              ) : null}
            </p>
          ) : null}
        </div>
        {list.error ? (
          <div role="alert" className="flex flex-col items-center border-t px-6 py-12 text-center">
            <p className="font-semibold">Orders didn&apos;t load</p>
            <p className="mt-1 text-sm text-muted-foreground">{list.error}</p>
            <button type="button" onClick={list.reload} className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-full border px-4 text-sm font-semibold hover:bg-muted">
              <RotateCcw className="size-3.5" aria-hidden /> Try again
            </button>
          </div>
        ) : !d ? (
          <div className="space-y-2 border-t p-4 sm:p-5" aria-label="Loading orders">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
            ))}
          </div>
        ) : d.items.length === 0 ? (
          <div className="flex flex-col items-center border-t px-6 py-14 text-center">
            <span className="grid size-12 place-items-center rounded-2xl bg-secondary text-primary" aria-hidden>
              <PackageOpen className="size-5" />
            </span>
            <p className="mt-4 font-heading text-lg font-bold">{filtered ? "No orders match" : `No ${viewName.toLowerCase()} orders`}</p>
            <p className="mt-1 max-w-sm text-sm text-muted-foreground">{filtered ? "Try another search or clear the filters." : d.checkoutEnabled ? "New orders appear here as soon as customers place them." : "Ordering is closed, so customers can't place orders yet."}</p>
          </div>
        ) : (
          <>
            <div className="hidden grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_6rem_9rem_9rem_7rem] gap-4 border-t bg-muted/30 px-5 py-2 text-[0.7rem] font-bold tracking-wider text-muted-foreground uppercase lg:grid">
              <span>Order</span>
              <span>Customer</span>
              <span className="text-end">Amount</span>
              <span>Status</span>
              <span>Next</span>
              <span>Placed</span>
            </div>
            <ul className="divide-y border-t" aria-label="Orders">
              {d.items.map((r) => {
                const pf = PLATFORM_BY_ID[r.service.platformId];
                return (
                  <li key={r.reference}>
                    <button
                      type="button"
                      onClick={() => router.push(href({ order: r.reference }), { scroll: false })}
                      className={cn("grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3.5 text-start transition-colors hover:bg-muted/40 sm:px-5 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_6rem_9rem_9rem_7rem]", openRef === r.reference && "bg-secondary/30")}
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        {pf ? <PlatformTile platform={pf} size="sm" className="size-9 shrink-0 rounded-lg" /> : null}
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-semibold">{r.service.name}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {r.quantity.toLocaleString("en-US")} · <span className="font-mono">{r.reference}</span>
                          </span>
                        </span>
                      </span>
                      <span className="text-end font-heading font-bold tabular-nums lg:hidden">{cents(r.totalCents)}</span>
                      <span className="hidden min-w-0 lg:block">
                        <span className="block truncate text-sm">{r.customer.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">{r.assignee ? `With ${r.assignee}` : r.customer.email}</span>
                      </span>
                      <span className="hidden text-end font-heading font-bold tabular-nums lg:block">{cents(r.totalCents)}</span>
                      <span className="flex items-center gap-2 lg:block">
                        <OrderBadge status={r.status} staff />
                        <span className="lg:hidden">
                          <NextHint r={r} />
                        </span>
                      </span>
                      <span className="hidden lg:block">
                        <NextHint r={r} />
                      </span>
                      <span className="justify-self-end text-xs text-muted-foreground lg:justify-self-start" title={formatDateTime(r.placedAt)}>
                        {ago(r.placedAt)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {d.pages > 1 ? <Pagination page={page} pageCount={d.pages} total={d.total} pageSize={20} label="Order pages" onPage={setPage} /> : null}
          </>
        )}
      </Card>

      <OrderDrawer key={openRef ?? "none"} reference={openRef} canManage={Boolean(d?.can.manage)} onClose={() => router.push(href({ order: null }), { scroll: false })} onChanged={() => setVersion((v) => v + 1)} />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Drawer                                                                    */
/* -------------------------------------------------------------------------- */

type Form = "none" | "info" | "reject" | "cancel" | "fail" | "start" | "progress" | "complete";

function OrderDrawer({ reference, canManage, onClose, onChanged }: { reference: string | null; canManage: boolean; onClose: () => void; onChanged: () => void }) {
  const detail = useJson<{ order: Detail }>(reference ? `/api/admin/orders/${encodeURIComponent(reference)}` : null);
  const [fresh, setFresh] = React.useState<Detail | null>(null);
  const o = fresh ?? detail.data?.order ?? null;
  const staff = useJson<{ staff: { userId: string; name: string }[] }>(reference && canManage ? "/api/admin/orders/assignees" : null);
  const { guard, dialog } = useReauth();
  const [form, setForm] = React.useState<Form>("none");
  const [etaHours, setEtaHours] = React.useState(24);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);

  const act = async (action: string, body: object, message: string) => {
    setBusy(true);
    setError(null);
    try {
      await guard(async () => {
        const res = await api<{ order: Detail }>(`/api/admin/orders/${encodeURIComponent(reference!)}/${action}`, { method: "POST", body: JSON.stringify(body) });
        setFresh(res.order);
        setForm("none");
        setDone(message);
        onChanged();
      });
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };

  const s = o?.status;
  // Accept and start in one click: approve, then start (the order is assigned to you and its ID is the reference).
  const acceptAndStart = async () => {
    setBusy(true);
    setError(null);
    try {
      await guard(async () => {
        await api<{ order: Detail }>(`/api/admin/orders/${encodeURIComponent(reference!)}/approve`, { method: "POST", body: "{}" });
        const res = await api<{ order: Detail }>(`/api/admin/orders/${encodeURIComponent(reference!)}/start`, { method: "POST", body: JSON.stringify({ etaHours }) });
        setFresh(res.order);
        setForm("none");
        setDone("Accepted and started. The customer now sees it's in progress.");
        onChanged();
      });
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };
  type Btn = { label: string; icon: typeof Play; run: () => void };
  const primary: Btn | null =
    !o || !canManage
      ? null
      : s === "pending_review"
        ? { label: "Accept & start work", icon: Play, run: acceptAndStart }
        : s === "queued"
          ? { label: "Start work", icon: Play, run: () => act("start", { etaHours }, "Started. The customer sees it's in progress, with the delivery countdown.") }
          : s === "in_progress" || s === "partial"
            ? { label: "Mark as delivered", icon: CircleCheck, run: () => setForm("complete") }
            : null;
  const secondary: Btn | null =
    !o || !canManage
      ? null
      : s === "pending_review"
        ? { label: "Accept only", icon: BadgeCheck, run: () => act("approve", { etaHours }, "Accepted. The customer sees the delivery countdown.") }
        : s === "in_progress" || s === "partial"
          ? { label: "Post update", icon: Send, run: () => setForm("progress") }
          : null;
  const more: { label: string; run: () => void; danger?: boolean }[] = [];
  if (o && canManage) {
    if (s === "pending_review" || s === "queued") more.push({ label: "Ask the customer for information", run: () => setForm("info") });
    if (s === "queued") more.push({ label: "Start with an internal reference…", run: () => setForm("start") });
    if (s === "pending_review" || s === "needs_customer_action") more.push({ label: "Reject and return funds", run: () => setForm("reject"), danger: true });
    if (s === "pending_review" || s === "needs_customer_action" || s === "queued") more.push({ label: "Cancel and return funds", run: () => setForm("cancel"), danger: true });
    if (s === "queued" || s === "in_progress" || s === "partial") more.push({ label: "Mark failed", run: () => setForm("fail"), danger: true });
  }
  const delivered = o ? latestDelivered(o) : null;
  const eta = o ? latestEta(o) : null;

  return (
    <Sheet open={Boolean(reference)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" showCloseButton={false} className="w-full gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[40rem]">
        <div className="flex items-start gap-3 border-b px-5 py-4 sm:px-6">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary text-primary" aria-hidden>
            <ClipboardList className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <SheetTitle className="font-heading text-lg leading-tight font-bold">{o ? `${o.service.name} · ${cents(o.totalCents)}` : "Order"}</SheetTitle>
            <SheetDescription className="mt-0.5 flex flex-wrap items-center gap-2 text-sm">
              <span className="font-mono text-[0.8rem]">{reference}</span>
              {o ? <OrderBadge status={o.status} staff /> : null}
            </SheetDescription>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground">
            <X className="size-4" aria-hidden />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6" aria-busy={detail.loading || undefined}>
          {detail.error ? (
            <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm">
              {detail.error}
            </p>
          ) : !o ? (
            <div className="space-y-3" aria-label="Loading order">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-24 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
              ))}
            </div>
          ) : (
            <>
              <div role="status" aria-live="polite" className="empty:hidden">
                {done ? (
                  <p className="flex items-center gap-2 rounded-xl border border-ok/30 bg-ok-soft/60 px-3.5 py-2.5 text-sm">
                    <CircleCheck className="size-4 text-ok" aria-hidden /> {done}
                  </p>
                ) : null}
              </div>

              <section aria-label="Next step" className="rounded-2xl border p-4">
                <StaffStepper status={o.status} />
                <p className="mt-4 font-heading text-base font-bold">{o.next.label}</p>
                <p className="mt-0.5 text-sm text-muted-foreground">{ORDER_STATUS_META[o.status].staffExplain}</p>
                {delivered !== null && (s === "in_progress" || s === "partial" || s === "completed") ? <DeliveredBar delivered={delivered} quantity={o.quantity} className="mt-3" /> : null}
                {eta && (s === "queued" || s === "in_progress" || s === "partial") ? (
                  <p className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                    <span className="text-muted-foreground">Promised by {formatDateTime(eta)}</span>
                    <DueChip eta={eta} />
                  </p>
                ) : null}
                {canManage && (s === "pending_review" || s === "queued") ? <EtaPicker value={etaHours} onChange={setEtaHours} className="mt-4" /> : null}
                {o.statusReason ? <p className="mt-2 rounded-xl bg-muted/60 px-3 py-2 text-sm">{o.statusReason}</p> : null}
                {o.blockers.map((b) => (
                  <p key={b} className="mt-2 flex gap-2 text-sm">
                    <CircleAlert className="mt-0.5 size-4 shrink-0 text-soon" aria-hidden />
                    {b}
                  </p>
                ))}
                {!canManage ? <p className="mt-3 text-xs text-muted-foreground">Your role can view orders but not change them.</p> : null}
                {primary || secondary || more.length ? (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {primary ? (
                      <button type="button" disabled={busy} onClick={primary.run} className="inline-flex h-11 items-center gap-2 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-[0_10px_24px_-14px_rgb(112_71_235/0.8)] hover:bg-primary/90 disabled:opacity-60">
                        <primary.icon className="size-4" aria-hidden /> {busy ? "Working…" : primary.label}
                      </button>
                    ) : null}
                    {secondary ? (
                      <button type="button" disabled={busy} onClick={secondary.run} className="inline-flex h-11 items-center gap-2 rounded-full border px-4 text-sm font-semibold hover:bg-muted disabled:opacity-60">
                        <secondary.icon className="size-4" aria-hidden /> {secondary.label}
                      </button>
                    ) : null}
                    {more.length ? (
                      <Menu.Root>
                        <Menu.Trigger className="inline-flex h-11 items-center gap-1.5 rounded-full border px-4 text-sm font-semibold hover:bg-muted data-popup-open:bg-muted">
                          More <ChevronDown className="size-4" aria-hidden />
                        </Menu.Trigger>
                        <Menu.Portal>
                          <Menu.Positioner side="bottom" align="start" sideOffset={6} className="z-[60]">
                            <Menu.Popup className={cn(menuPopup, "w-64")}>
                              {more.map((m) => (
                                <Menu.Item key={m.label} className={cn(menuItem, m.danger && "text-destructive")} onClick={m.run}>
                                  {m.label}
                                </Menu.Item>
                              ))}
                            </Menu.Popup>
                          </Menu.Positioner>
                        </Menu.Portal>
                      </Menu.Root>
                    ) : null}
                  </div>
                ) : null}
              </section>

              {form !== "none" ? (
                <ActionForm
                  form={form}
                  busy={busy}
                  error={error}
                  onCancel={() => (setForm("none"), setError(null))}
                  onSubmit={(action, body, message) => act(action, body, message)}
                  total={o.totalCents}
                  quantity={o.quantity}
                  link={o.link}
                  delivered={delivered}
                />
              ) : error ? (
                <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-sm">
                  {error}
                </p>
              ) : null}

              <section aria-label="Order">
                <h3 className="mb-2 text-sm font-bold">Order</h3>
                <dl className="divide-y rounded-xl border text-sm">
                  {[
                    ["Customer", `${o.customer.name} · ${o.customer.publicRef}`],
                    ["Email", o.customer.email],
                    ["Service", `${o.service.platform} · ${o.service.name} (${o.service.category})`],
                    ["Quantity", o.quantity.toLocaleString("en-US")],
                    ["Target", o.link ?? "—"],
                    ...Object.entries(o.details).map(([k, v]) => [k[0].toUpperCase() + k.slice(1), v]),
                    ["Unit price (frozen)", `${usd(Number(o.snapshot.unitPriceMicros ?? 0) / 1_000_000)} ${String(o.snapshot.unit ?? "")}`],
                    ["Total", `${cents(o.totalCents)} USD`],
                    ["Placed", formatDateTime(o.placedAt)],
                  ].map(([k, v]) => (
                    <div key={k} className="flex items-start justify-between gap-4 px-3.5 py-2.5">
                      <dt className="text-muted-foreground">{k}</dt>
                      <dd className="min-w-0 text-end font-medium break-words">{v}</dd>
                    </div>
                  ))}
                </dl>
              </section>

              <section aria-label="Money">
                <h3 className="mb-2 text-sm font-bold">Payment &amp; revenue</h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="rounded-xl border p-3 text-sm">
                    <p className="font-semibold">{PAYMENT_STATUS_META[o.paymentStatus].label}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{PAYMENT_STATUS_META[o.paymentStatus].explain}</p>
                  </div>
                  <div className="rounded-xl border p-3 text-sm">
                    <p className="font-semibold">Revenue · {REVENUE_STATUS_META[o.revenueStatus].label}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">{REVENUE_STATUS_META[o.revenueStatus].explain}</p>
                  </div>
                </div>
              </section>

              <section aria-label="Fulfilment">
                <h3 className="mb-2 text-sm font-bold">Fulfilment</h3>
                <dl className="divide-y rounded-xl border text-sm">
                  {[
                    ["Method", o.fulfillment.method === "manual" ? "Manual (staff)" : "Not set"],
                    ["Assigned to", o.fulfillment.assignee ? `${o.fulfillment.assignee}${o.fulfillment.assignedToMe ? " (you)" : ""}` : "Unassigned"],
                    ["Internal reference", o.fulfillment.reference ?? "—"],
                    ["Started", o.fulfillment.startedAt ? formatDateTime(o.fulfillment.startedAt) : "—"],
                    ["Completed", o.fulfillment.completedAt ? formatDateTime(o.fulfillment.completedAt) : "—"],
                  ].map(([k, v]) => (
                    <div key={k} className="flex items-start justify-between gap-4 px-3.5 py-2.5">
                      <dt className="text-muted-foreground">{k}</dt>
                      <dd className="min-w-0 text-end font-medium break-words">{v}</dd>
                    </div>
                  ))}
                </dl>
                {canManage && staff.data && !["completed", "cancelled", "rejected", "failed", "refunded", "needs_customer_action"].includes(o.status) ? (
                  <label className="mt-2 flex items-center gap-2 text-sm">
                    <span className="shrink-0 text-muted-foreground">Assign to</span>
                    <SelectInput aria-label="Assign to" value="" onChange={(e) => e.target.value && act("assign", { assigneeUserId: e.target.value }, "Assignment updated.")} className="h-9 flex-1">
                      <option value="">Choose a staff member…</option>
                      {staff.data.staff.map((m) => (
                        <option key={m.userId} value={m.userId}>
                          {m.name}
                        </option>
                      ))}
                    </SelectInput>
                  </label>
                ) : null}
                <p className="mt-2 text-xs text-muted-foreground">Fulfilled by your team. Nothing is sent to an outside provider.</p>
              </section>

              <section aria-label="Activity">
                <h3 className="mb-2 text-sm font-bold">Activity</h3>
                <ol className="space-y-3 border-s ps-4">
                  {o.events.map((ev, i) => (
                    <li key={i} className="relative text-sm">
                      <span className="absolute -start-[1.3rem] top-1.5 size-2 rounded-full bg-primary" aria-hidden />
                      <p className="font-semibold">{ev.label}</p>
                      {typeof ev.data.customerMessage === "string" ? <p className="text-muted-foreground">“{ev.data.customerMessage}”</p> : null}
                      {typeof ev.data.delivered === "number" ? <p className="text-muted-foreground">Delivered: {ev.data.delivered.toLocaleString("en-US")} of {o.quantity.toLocaleString("en-US")}</p> : null}
                      {typeof ev.data.eta === "string" ? <p className="text-muted-foreground">Delivery by {formatDateTime(ev.data.eta)}</p> : null}
                      {typeof ev.data.note === "string" && ev.data.note ? <p className="text-muted-foreground">{ev.data.note}</p> : null}
                      {typeof ev.data.evidenceNote === "string" ? <p className="text-muted-foreground">Evidence: {ev.data.evidenceNote}</p> : null}
                      {typeof ev.data.evidenceUrl === "string" && ev.data.evidenceUrl ? (
                        <a href={ev.data.evidenceUrl} target="_blank" rel="noreferrer noopener" className="break-all text-primary underline">
                          {ev.data.evidenceUrl}
                        </a>
                      ) : null}
                      {typeof ev.data.fulfillmentRef === "string" ? <p className="text-muted-foreground">Ref {ev.data.fulfillmentRef}</p> : null}
                      <p className="text-xs text-muted-foreground">
                        {ev.by} · {formatDateTime(ev.at)}
                      </p>
                    </li>
                  ))}
                </ol>
              </section>

              <Notes reference={o.reference} notes={o.notes} canAdd={canManage} onAdded={setFresh} />
            </>
          )}
        </div>
        {dialog}
      </SheetContent>
    </Sheet>
  );
}

function ActionForm({
  form,
  busy,
  error,
  total,
  quantity,
  link,
  delivered,
  onCancel,
  onSubmit,
}: {
  form: Exclude<Form, "none">;
  busy: boolean;
  error: string | null;
  total: number;
  quantity: number;
  link: string | null;
  delivered: number | null;
  onCancel: () => void;
  onSubmit: (action: string, body: object, message: string) => void;
}) {
  const qty = quantity.toLocaleString("en-US");
  const [text, setText] = React.useState(form === "complete" ? `Delivered ${qty}${link ? ` to ${link}` : ""}.` : "");
  const [url, setUrl] = React.useState("");
  const [count, setCount] = React.useState(form === "complete" ? String(quantity) : delivered !== null ? String(delivered) : "");
  const [checked, setChecked] = React.useState(false);
  const [newEta, setNewEta] = React.useState<number | null>(null);
  const n = count.trim() === "" ? undefined : Number(count.replace(/[,\s]/g, ""));
  const countOk = n === undefined || (Number.isInteger(n) && n >= 0 && n <= quantity);
  const cfg = {
    info: { title: "Ask the customer for information", field: "Message to the customer", min: 10, action: "request-info", key: "message", button: "Send request", done: "Sent to the customer. The order waits for their update." },
    reject: { title: "Reject this order", field: "Reason (shown to the customer)", min: 10, action: "reject", key: "reason", button: `Reject and return ${cents(total)}`, done: `Rejected. ${cents(total)} was returned to the customer's wallet.` },
    cancel: { title: "Cancel this order", field: "Reason (shown to the customer)", min: 10, action: "cancel", key: "reason", button: `Cancel and return ${cents(total)}`, done: `Canceled. ${cents(total)} was returned to the customer's wallet.` },
    fail: { title: "Mark this order failed", field: "Reason (shown to the customer)", min: 10, action: "fail", key: "reason", button: "Mark failed", done: "Marked failed. If work had started, the payment is held for refund review." },
    start: { title: "Start work with an internal reference", field: "Internal reference (only your team sees it)", min: 2, action: "start", key: "fulfillmentRef", button: "Start work", done: "Started. The customer now sees it's in progress." },
    progress: { title: "Post an update for the customer", field: "Message to the customer (optional)", min: 0, action: "progress", key: "note", button: "Post update", done: "Update posted. The customer sees it in their order." },
    complete: { title: "Mark as delivered", field: "What was delivered (only your team sees it)", min: 5, action: "complete", key: "evidenceNote", button: "Mark as delivered", done: "Delivered. The customer sees it as completed." },
  }[form];
  const ready =
    countOk &&
    (form === "progress" ? n !== undefined || text.trim().length >= 3 || newEta !== null : text.trim().length >= cfg.min) &&
    (form !== "complete" || checked);
  const body =
    form === "complete"
      ? { evidenceNote: text.trim(), evidenceUrl: url.trim(), delivered: n ?? quantity, checks: { deliveredAsOrdered: checked, verifiedOnTarget: checked } }
      : form === "progress"
        ? { note: text.trim(), evidenceUrl: url.trim(), ...(n !== undefined ? { delivered: n } : {}), ...(newEta !== null ? { etaHours: newEta } : {}) }
        : { [cfg.key]: text.trim() };
  const danger = form === "reject" || form === "cancel" || form === "fail";
  const pct = n !== undefined && quantity ? Math.round((n / quantity) * 100) : null;
  return (
    <form className={cn("space-y-3 rounded-2xl border p-4", danger ? "border-destructive/30" : "border-primary/30")} onSubmit={(e) => (e.preventDefault(), ready && onSubmit(cfg.action, body, cfg.done))}>
      <p className="flex items-center gap-2 font-semibold">
        {form === "info" ? <MessageSquareWarning className="size-4 text-primary" aria-hidden /> : null}
        {cfg.title}
      </p>
      {form === "progress" || form === "complete" ? (
        <div>
          <label className="block text-sm font-medium" htmlFor="delivered-count">
            {form === "complete" ? "Delivered in total" : "Delivered so far"} <span className="text-muted-foreground">(of {qty})</span>
          </label>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <TextInput id="delivered-count" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value)} placeholder="e.g. 500" className="w-36 tabular-nums" aria-invalid={!countOk || undefined} />
            {form === "progress"
              ? [25, 50, 75].map((p) => (
                  <button key={p} type="button" onClick={() => setCount(String(Math.round((quantity * p) / 100)))} className="h-9 rounded-full border px-3 text-xs font-semibold hover:bg-muted">
                    {p}%
                  </button>
                ))
              : null}
            {pct !== null && countOk ? <span className="text-xs font-semibold text-muted-foreground tabular-nums">{pct}%</span> : null}
          </div>
          {!countOk ? <p className="mt-1 text-xs font-medium text-destructive">Enter a whole number from 0 to {qty}.</p> : null}
        </div>
      ) : null}
      <label className="block text-sm font-medium">
        {cfg.field}
        {form === "start" ? (
          <TextInput value={text} maxLength={80} onChange={(e) => setText(e.target.value)} className="mt-1" placeholder="e.g. Ali 01-Dec" />
        ) : (
          <TextArea value={text} maxLength={500} rows={form === "progress" ? 2 : 3} onChange={(e) => setText(e.target.value)} className="mt-1" placeholder={form === "progress" ? "e.g. Delivery is going well; the rest arrives within 24 hours." : undefined} />
        )}
      </label>
      {form === "progress" ? (
        newEta === null ? (
          <button type="button" onClick={() => setNewEta(24)} className="text-sm font-semibold text-primary hover:underline">
            Change the delivery time
          </button>
        ) : (
          <EtaPicker value={newEta} onChange={setNewEta} label="New delivery time (from now)" />
        )
      ) : null}
      {form === "complete" ? (
        <>
          <label className="block text-sm font-medium">
            Proof link (optional)
            <TextInput value={url} maxLength={500} onChange={(e) => setUrl(e.target.value)} className="mt-1" placeholder="https:// screenshot or post" />
          </label>
          <label className="flex items-start gap-2.5 rounded-xl bg-muted/50 p-3 text-sm">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} className="mt-0.5 size-4 accent-primary" />I checked the target: it was delivered as ordered.
          </label>
        </>
      ) : null}
      {danger || form === "complete" ? <p className="text-xs text-muted-foreground">You may be asked for your password and PIN to confirm.</p> : null}
      {error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="h-10 rounded-full border px-4 text-sm font-semibold hover:bg-muted">
          Back
        </button>
        <button type="submit" disabled={!ready || busy} className={cn("h-10 rounded-full px-5 text-sm font-semibold text-white disabled:opacity-50", danger ? "bg-destructive hover:bg-destructive/90" : "bg-primary hover:bg-primary/90")}>
          {busy ? "Saving…" : cfg.button}
        </button>
      </div>
    </form>
  );
}

/** Where the order is, for staff: New → Accepted → Working → Delivered. */
function StaffStepper({ status }: { status: OrderStatus }) {
  const closed = ["cancelled", "rejected", "failed", "refunded"].includes(status);
  const at: Record<string, number> = { pending_review: 0, needs_customer_action: 0, queued: 1, in_progress: 2, partial: 2, completed: 4 };
  const current = at[status] ?? 0;
  const steps = ["New", "Accepted", "Working", "Delivered"];
  if (closed) return <p className="rounded-xl bg-muted/60 px-3 py-2 text-sm font-semibold">Closed: {ORDER_STATUS_META[status].label}</p>;
  return (
    <ol className="grid grid-cols-4 gap-1.5" aria-label="Order steps">
      {steps.map((label, i) => {
        const done = i < current;
        const on = i === current;
        return (
          <li key={label} className="min-w-0">
            <span className={cn("block h-1.5 rounded-full", done || on ? "bg-primary" : "bg-border", on && status !== "completed" && "bg-primary/60")} aria-hidden />
            <span className={cn("mt-1.5 flex items-center gap-1 truncate text-[0.72rem] font-semibold", done ? "text-foreground" : on ? "text-primary" : "text-muted-foreground")}>
              {done ? <Check className="size-3 shrink-0" strokeWidth={3} aria-hidden /> : null}
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** "1,200 of 5,000 delivered" with a bar, from the team's own updates. */
function DeliveredBar({ delivered, quantity, className }: { delivered: number; quantity: number; className?: string }) {
  const pct = quantity ? Math.min(100, Math.round((delivered / quantity) * 100)) : 0;
  return (
    <div className={className}>
      <div className="flex items-baseline justify-between text-sm">
        <span>
          <b className="tabular-nums">{delivered.toLocaleString("en-US")}</b> <span className="text-muted-foreground">of {quantity.toLocaleString("en-US")} delivered</span>
        </span>
        <span className="text-xs font-bold tabular-nums">{pct}%</span>
      </div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Delivered">
        <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** The latest delivery estimate on the order (accepting, starting or an update can set it). */
function latestEta(o: Detail): string | null {
  let eta: string | null = null;
  for (const ev of o.events) if (typeof ev.data.eta === "string") eta = ev.data.eta;
  return eta;
}

const ETA_PRESETS: [number, string][] = [
  [6, "6 hours"],
  [12, "12 hours"],
  [24, "24 hours"],
  [48, "2 days"],
  [72, "3 days"],
  [168, "7 days"],
];

/** How long until delivery: one tap on a common time, or a custom number of hours or days (up to 30 days). */
function EtaPicker({ value, onChange, label = "Delivery time (the customer sees a countdown)", className }: { value: number; onChange: (h: number) => void; label?: string; className?: string }) {
  const preset = ETA_PRESETS.some(([h]) => h === value);
  const [custom, setCustom] = React.useState(!preset);
  const [unit, setUnit] = React.useState<"hours" | "days">(value % 24 === 0 && value >= 24 ? "days" : "hours");
  const shown = unit === "days" ? value / 24 : value;
  return (
    <fieldset className={className}>
      <legend className="text-sm font-semibold">{label}</legend>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {ETA_PRESETS.map(([h, l]) => (
          <button key={h} type="button" aria-pressed={!custom && value === h} onClick={() => (setCustom(false), onChange(h))} className={cn("h-9 rounded-full border px-3 text-xs font-semibold transition-colors", !custom && value === h ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}>
            {l}
          </button>
        ))}
        <button type="button" aria-pressed={custom} onClick={() => setCustom(true)} className={cn("h-9 rounded-full border px-3 text-xs font-semibold transition-colors", custom ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted")}>
          Custom
        </button>
      </div>
      {custom ? (
        <div className="mt-2 flex items-center gap-2">
          <TextInput
            inputMode="numeric"
            aria-label="Delivery time"
            value={String(shown)}
            onChange={(e) => {
              const v = Math.max(1, Math.min(unit === "days" ? 30 : 720, Number(e.target.value.replace(/\D/g, "")) || 1));
              onChange(unit === "days" ? v * 24 : v);
            }}
            className="h-9 w-20 tabular-nums"
          />
          <SelectInput aria-label="Unit" value={unit} onChange={(e) => {
            const u = e.target.value as "hours" | "days";
            setUnit(u);
            onChange(u === "days" ? Math.max(1, Math.round(value / 24)) * 24 : value);
          }} className="h-9 w-28">
            <option value="hours">hours</option>
            <option value="days">days</option>
          </SelectInput>
        </div>
      ) : null}
    </fieldset>
  );
}

/** The latest delivered count recorded on the order (progress updates or delivery). */
function latestDelivered(o: Detail): number | null {
  let n: number | null = null;
  for (const ev of o.events) if (typeof ev.data.delivered === "number") n = ev.data.delivered;
  return n;
}

function Notes({ reference, notes, canAdd, onAdded }: { reference: string; notes: Detail["notes"]; canAdd: boolean; onAdded: (d: Detail) => void }) {
  const [body, setBody] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ order: Detail }>(`/api/admin/orders/${encodeURIComponent(reference)}/notes`, { method: "POST", body: JSON.stringify({ body: body.trim() }) });
      onAdded(res.order);
      setBody("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The note wasn't saved.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-label="Internal notes">
      <h3 className="mb-2 text-sm font-bold">Internal notes</h3>
      {notes.length ? (
        <ul className="space-y-2">
          {notes.map((n) => (
            <li key={n.id} className="rounded-xl bg-muted/50 px-3.5 py-2.5 text-sm">
              <p className="whitespace-pre-wrap">{n.body}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {n.by} · {formatDateTime(n.at)}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No notes.</p>
      )}
      {canAdd ? (
        <form onSubmit={add} className="mt-3 space-y-2">
          <TextArea value={body} maxLength={1000} onChange={(e) => setBody(e.target.value)} placeholder="Add a note for the team (never passwords, codes or card numbers)" aria-label="New note" />
          {error ? <p role="alert" className="text-sm font-medium text-destructive">{error}</p> : null}
          <div className="flex justify-end">
            <button type="submit" disabled={!body.trim() || busy} className="h-9 rounded-full border px-4 text-sm font-semibold hover:bg-muted disabled:opacity-50">
              {busy ? "Saving…" : "Add note"}
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
