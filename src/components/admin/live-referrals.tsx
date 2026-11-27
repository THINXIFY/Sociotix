"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, BadgeCheck, Ban, Flag, History, Lock, type LucideIcon, MousePointerClick, RotateCcw, Search, ShieldAlert, ShieldCheck, SlidersHorizontal, Trophy, UserPlus, Users, X } from "lucide-react";
import { ConfirmDialog } from "@/components/dashboard/account-ui";
import { formatDateTime } from "@/lib/i18n";
import { api, ApiError } from "@/lib/live-account";
import { type AdminReferralRow, EVENT_LABEL, FLAG_LABEL, type ProgramSettings, REFERRAL_STATUS_META, REJECT_REASONS, type ReferralFlag, type ReferralStatus } from "@/lib/referrals";
import { cn } from "@/lib/utils";
import { SelectInput } from "./form";
import { RewardsPanel } from "./referral-rewards";
import { useReauth } from "./reauth";

/*
 * Admin Referrals (5G-B, REF-01, REF-02): summary cards, then four tabs: Referrals (review sign-ups), Rewards
 * (reward rules and customers' rewards), Settings (program switches) and History (audit). The server enforces
 * Referrals: View / Manage, re-authentication for sensitive changes and the audit trail. Nothing moves money.
 */

interface ListResponse {
  referrals: AdminReferralRow[];
  totals: { all: number; signedUp: number; pending: number; qualified: number; ineligible: number; flagged: number; verified: number; linkOpens: number; browsers: number };
  program: ProgramSettings & { version: number };
  can: { manage: boolean };
}
interface Detail {
  id: string;
  status: ReferralStatus;
  via: string;
  code: string | null;
  codeActive: boolean;
  flags: ReferralFlag[];
  ineligibleReason: string | null;
  attributedAt: string;
  verifiedAt: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
  policy: string;
  referrer: { ref: string; name: string; email: string; totalReferrals: number };
  referee: { ref: string; name: string; email: string; joinedAt: string };
  events: { type: string; data: Record<string, unknown>; actor: string; at: string }[];
}
// "program" stays the URL value for Settings so existing links keep working.
const TABS = [
  ["referrals", "Referrals", Users],
  ["rewards", "Rewards", Trophy],
  ["program", "Settings", SlidersHorizontal],
  ["history", "History", History],
] as const;
type Tab = (typeof TABS)[number][0];
const FILTERS = [
  ["all", "All", "all"],
  ["pending", "Needs review", "pending"],
  ["flagged", "Flagged", "flagged"],
  ["signed_up", "Signed up", "signedUp"],
  ["qualified", "Qualified", "qualified"],
  ["ineligible", "Rejected", "ineligible"],
] as const;
const STATUS_TONE: Record<ReferralStatus, string> = {
  signed_up: "bg-secondary text-secondary-foreground",
  pending: "bg-soon-soft text-soon",
  qualified: "bg-ok-soft text-ok",
  ineligible: "bg-off-soft text-off",
};
const message = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : "That didn't work.");
const btn = "inline-flex h-9 items-center justify-center gap-1.5 rounded-full px-3.5 text-sm font-semibold transition-colors duration-200 focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50";
const quietBtn = cn(btn, "border bg-card hover:bg-muted");
const primaryBtn = cn(btn, "bg-primary text-primary-foreground hover:bg-primary/90");
const field = "w-full rounded-xl border bg-background px-3 text-sm transition-colors outline-none placeholder:text-muted-foreground/70 hover:border-foreground/20 focus-visible:border-primary/50 focus-visible:ring-3 focus-visible:ring-primary/15 aria-invalid:border-destructive/60 dark:bg-muted/30";

function useJson<T>(url: string | null) {
  const [n, setN] = React.useState(0);
  const key = url ? `${url}#${n}` : null;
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
  return { data: state.data, error: state.key === key ? state.error : undefined, loading: Boolean(key) && state.key !== key, reload: () => setN((x) => x + 1), set: (data: T) => setState({ key: key ?? undefined, data }) };
}

function Chip({ status }: { status: ReferralStatus }) {
  return <span className={cn("inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-[0.72rem] font-semibold whitespace-nowrap", STATUS_TONE[status])}>{REFERRAL_STATUS_META[status].label}</span>;
}

function Failed({ error, retry }: { error: string; retry: () => void }) {
  return (
    <div role="alert" className="p-5 text-sm">
      <p className="font-semibold">This couldn&apos;t be loaded.</p>
      <p className="mt-1 text-muted-foreground">{error}</p>
      <button type="button" onClick={retry} className={cn(quietBtn, "mt-3")}>
        Try again
      </button>
    </div>
  );
}

function Kpi({ icon: Icon, label, value, note, tone, onClick, className }: { icon: LucideIcon; label: string; value: number | undefined; note?: string; tone?: "ok" | "warn"; onClick?: () => void; className?: string }) {
  const body = (
    <>
      <span className="flex items-center gap-2 text-[0.8rem] font-medium text-muted-foreground">
        <span className={cn("grid size-7 place-items-center rounded-lg", tone === "ok" ? "bg-ok-soft text-ok" : tone === "warn" ? "bg-soon-soft text-soon" : "bg-primary/[0.08] text-primary dark:bg-primary/20 dark:text-[#c4b5ff]")} aria-hidden>
          <Icon className="size-3.5" />
        </span>
        {label}
      </span>
      <span className="mt-2 block font-heading text-[1.6rem] leading-none font-extrabold tabular-nums">{value ?? "–"}</span>
      {note ? <span className="mt-1 block text-[0.75rem] text-muted-foreground">{note}</span> : null}
    </>
  );
  const cls = cn("flex min-w-0 flex-col items-start justify-start rounded-2xl border bg-card p-4 text-start", className);
  return onClick ? (
    <button type="button" onClick={onClick} className={cn(cls, "transition-colors hover:border-primary/40 focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none")}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function LiveAdminReferrals() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tab = (TABS.some(([id]) => id === params.get("tab")) ? params.get("tab") : "referrals") as Tab;
  const openId = params.get("referral");
  const go = (patch: Record<string, string | null>) => {
    const u = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) u.set(k, v);
      else u.delete(k);
    }
    const s = u.toString();
    router.push(s ? `${pathname}?${s}` : pathname, { scroll: false });
  };
  const [filter, setFilter] = React.useState<(typeof FILTERS)[number][0]>("all");
  const [q, setQ] = React.useState("");
  const [query, setQuery] = React.useState("");
  React.useEffect(() => {
    const t = window.setTimeout(() => setQuery(q.trim()), 250);
    return () => window.clearTimeout(t);
  }, [q]);
  const qs = new URLSearchParams({ status: filter });
  if (query) qs.set("q", query);
  const list = useJson<ListResponse>(`/api/admin/referrals?${qs}`);
  const d = list.data;

  return (
    <div className="mx-auto max-w-[96rem] px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[0.8rem] font-medium text-muted-foreground">Growth</p>
          <h1 className="font-heading mt-1.5 text-[1.6rem] leading-tight font-extrabold tracking-tight sm:text-[1.9rem]">Referrals</h1>
          <p className="mt-1 max-w-2xl text-[0.95rem] text-pretty text-muted-foreground">Customers invite friends with their link. A referral counts once the friend confirms their email.</p>
        </div>
        <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-ok-soft px-3 text-[0.78rem] font-semibold text-ok">
          <Lock className="size-3.5" aria-hidden /> No money moves: badges only
        </span>
      </header>

      <section aria-label="Summary" className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Kpi icon={MousePointerClick} label="Link opens" value={d?.totals.linkOpens} note={d ? `${d.totals.browsers} ${d.totals.browsers === 1 ? "browser" : "browsers"}` : undefined} className="col-span-2 md:col-span-1" />
        <Kpi icon={UserPlus} label="Sign-ups" value={d?.totals.all} />
        <Kpi icon={BadgeCheck} label="Qualified" value={d?.totals.qualified} tone="ok" />
        <Kpi icon={ShieldAlert} label="Needs review" value={d?.totals.pending} tone={d && d.totals.pending > 0 ? "warn" : undefined} onClick={() => (setFilter("pending"), go({ tab: null, referral: null }))} />
        <Kpi icon={Flag} label="Flagged" value={d?.totals.flagged} tone={d && d.totals.flagged > 0 ? "warn" : undefined} onClick={() => (setFilter("flagged"), go({ tab: null, referral: null }))} />
      </section>

      <div className="mt-6 grid grid-cols-4 gap-1 rounded-full border bg-card p-1 sm:inline-flex" role="tablist" aria-label="Referral sections">
        {TABS.map(([id, label, Icon]) => (
          <button key={id} type="button" role="tab" id={`tab-${id}`} aria-selected={tab === id} aria-controls={`panel-${id}`} onClick={() => go({ tab: id === "referrals" ? null : id, referral: null })} className={cn("inline-flex h-9 min-w-0 items-center justify-center gap-1.5 rounded-full px-2 text-[0.8rem] font-semibold whitespace-nowrap sm:px-4 sm:text-sm transition-colors focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none sm:flex-none", tab === id ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
            <Icon className="hidden size-4 sm:block" aria-hidden /> {label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="mt-4">
        {tab === "referrals" ? (
          <div className={cn("grid grid-cols-1 items-start gap-4", openId && "lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)]")}>
            <section aria-label="Referral list" className={cn("min-w-0 overflow-hidden rounded-2xl border bg-card", openId && "hidden lg:block")}>
              <div className="flex flex-col gap-3 border-b p-3 sm:p-4 xl:flex-row xl:items-center xl:justify-between">
                <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Filter">
                  {FILTERS.map(([id, label, key]) => (
                    <button key={id} type="button" role="radio" aria-checked={filter === id} onClick={() => setFilter(id)} className={cn("inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[0.8rem] font-semibold whitespace-nowrap transition-colors focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none", filter === id ? "border-primary bg-primary/[0.08] text-primary dark:bg-primary/20 dark:text-[#c4b5ff]" : "border-transparent bg-muted text-muted-foreground hover:text-foreground")}>
                      {label}
                      {d ? <span className="rounded-full bg-background/70 px-1.5 text-[0.7rem] tabular-nums dark:bg-black/20">{d.totals[key]}</span> : null}
                    </button>
                  ))}
                </div>
                <div className="relative xl:w-80">
                  <label htmlFor="ar-search" className="sr-only">
                    Search referrals
                  </label>
                  <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  <input id="ar-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} maxLength={80} placeholder="Search code, email or customer" className={cn(field, "h-9 ps-9")} />
                </div>
              </div>
              {list.error ? (
                <Failed error={list.error} retry={list.reload} />
              ) : !d ? (
                <div aria-busy="true" className="space-y-2 p-3">
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="h-14 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
                  ))}
                </div>
              ) : d.referrals.length === 0 ? (
                <div className="px-5 py-14 text-center text-sm">
                  <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-primary/[0.08] text-primary dark:bg-primary/20 dark:text-[#c4b5ff]" aria-hidden>
                    <Users className="size-5" />
                  </span>
                  <p className="mt-3 font-semibold">{query || filter !== "all" ? "No referrals match" : "No referrals yet"}</p>
                  <p className="mx-auto mt-1 max-w-sm text-muted-foreground">{query || filter !== "all" ? "Try another filter or clear the search." : "Referrals appear here when someone signs up with a customer's link or code."}</p>
                  {query || filter !== "all" ? (
                    <button type="button" onClick={() => (setFilter("all"), setQ(""))} className={cn(quietBtn, "mt-4")}>
                      Show all referrals
                    </button>
                  ) : null}
                </div>
              ) : (
                <>
                  {/* Column headings (wide screens, list without an open referral). */}
                  <div className={cn("hidden grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_7rem] gap-3 border-b bg-surface px-4 py-2 text-[0.72rem] font-semibold tracking-wide text-muted-foreground uppercase", !openId && "md:grid")}>
                    <span>Friend</span>
                    <span>Referred by</span>
                    <span>Code</span>
                    <span>Joined</span>
                    <span className="text-end">Status</span>
                  </div>
                  <ul className="max-h-[42rem] divide-y overflow-y-auto">
                    {d.referrals.map((r) => (
                      <li key={r.id}>
                        <button type="button" onClick={() => go({ referral: r.id })} aria-current={openId === r.id ? "true" : undefined} className={cn("grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3 text-start transition-colors hover:bg-muted/60 focus-visible:bg-muted focus-visible:outline-none", !openId && "md:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_7rem]", openId === r.id && "bg-primary/[0.06] dark:bg-primary/15")}>
                          <span className="flex min-w-0 items-center gap-2.5">
                            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-xs font-bold" aria-hidden>
                              {(r.referee.name || r.referee.email).charAt(0).toUpperCase()}
                            </span>
                            <span className="min-w-0">
                              <span className="block truncate text-sm font-semibold">{r.referee.name || r.referee.email}</span>
                              <span className="block truncate text-xs text-muted-foreground">{r.referee.email}</span>
                            </span>
                          </span>
                          <span className={cn("justify-self-end", !openId && "md:order-last")}>
                            <Chip status={r.status} />
                          </span>
                          <span className={cn("col-span-2 min-w-0 truncate ps-[2.625rem] text-xs text-muted-foreground", !openId && "md:col-span-1 md:ps-0 md:text-sm md:text-foreground")}>
                            <span className={cn(!openId && "md:hidden")}>Referred by </span>
                            {r.referrer.name}
                          </span>
                          <span className={cn("hidden truncate font-mono text-xs text-muted-foreground", !openId && "md:block")}>{r.code ?? "—"}</span>
                          <span className={cn("hidden text-xs text-muted-foreground", !openId && "md:block")}>{formatDateTime(r.attributedAt)}</span>
                          {r.flags.length ? (
                            <span className={cn("col-span-2 flex flex-wrap gap-1 ps-[2.625rem]", !openId && "md:col-span-5 md:ps-[2.625rem]")}>
                              {r.flags.map((f) => (
                                <span key={f} className="inline-flex items-center gap-1 rounded-md bg-soon-soft px-1.5 py-0.5 text-[0.7rem] font-semibold text-soon">
                                  <Flag className="size-3" aria-hidden /> {FLAG_LABEL[f].label}
                                </span>
                              ))}
                            </span>
                          ) : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
            {openId ? (
              <section aria-label="Referral detail" className="min-w-0 rounded-2xl border bg-card lg:sticky lg:top-24">
                <ReferralDetail key={openId} id={openId} canManage={Boolean(d?.can.manage)} onBack={() => go({ referral: null })} onChanged={list.reload} />
              </section>
            ) : null}
          </div>
        ) : tab === "rewards" ? (
          <RewardsPanel canManage={Boolean(d?.can.manage)} />
        ) : tab === "program" ? (
          d ? <Program program={d.program} canManage={d.can.manage} onSaved={list.reload} /> : list.error ? <Failed error={list.error} retry={list.reload} /> : <div className="h-48 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />
        ) : (
          <AuditHistory />
        )}
      </div>
    </div>
  );
}

function ReferralDetail({ id, canManage, onBack, onChanged }: { id: string; canManage: boolean; onBack: () => void; onChanged: () => void }) {
  const res = useJson<{ referral: Detail }>(`/api/admin/referrals/${id}`);
  const [busy, setBusy] = React.useState(false);
  const [status, setStatus] = React.useState("");
  const [rejecting, setRejecting] = React.useState(false);
  const [reason, setReason] = React.useState<string>(REJECT_REASONS[0]);
  const [other, setOther] = React.useState("");
  const r = res.data?.referral;

  const act = async (body: Record<string, unknown>, done: string) => {
    setBusy(true);
    setStatus("");
    try {
      res.set(await api<{ referral: Detail }>(`/api/admin/referrals/${id}`, { method: "POST", body: JSON.stringify(body) }));
      setStatus(done);
      onChanged();
      return true;
    } catch (e) {
      setStatus(message(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (res.error) return <Failed error={res.error} retry={res.reload} />;
  if (!r)
    return (
      <div aria-busy="true" className="space-y-3 p-5">
        <div className="h-6 w-48 animate-pulse rounded bg-muted motion-reduce:animate-none" />
        <div className="h-32 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
      </div>
    );
  const rejectReason = reason === "Other" ? other.trim() : reason;

  return (
    <div className="p-4 sm:p-5">
      <button type="button" onClick={onBack} className={cn(quietBtn, "mb-3 h-8 px-3 text-[0.8rem]")}>
        <ArrowLeft className="size-4 lg:hidden" aria-hidden />
        <X className="hidden size-4 lg:block" aria-hidden />
        <span className="lg:hidden">All referrals</span>
        <span className="hidden lg:inline">Close</span>
      </button>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-bold">{r.referee.name || r.referee.email}</h2>
          <p className="text-sm text-muted-foreground">
            Signed up {formatDateTime(r.attributedAt)} via {r.via === "link" ? "referral link" : "entered code"}
          </p>
        </div>
        <Chip status={r.status} />
      </div>

      <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Party title="Referred customer" p={r.referee} extra={r.verifiedAt ? `Email confirmed ${formatDateTime(r.verifiedAt)}` : "Email not confirmed"} />
        <Party title="Referrer" p={r.referrer} extra={`${r.referrer.totalReferrals} referral${r.referrer.totalReferrals === 1 ? "" : "s"} in total`} />
        <div className="rounded-xl border p-3 text-sm">
          <dt className="text-xs font-semibold text-muted-foreground">Code</dt>
          <dd className="mt-0.5 font-mono font-semibold">{r.code ?? "—"}</dd>
          <dd className="text-xs text-muted-foreground">{r.code ? (r.codeActive ? "Still active" : "Replaced by the customer") : ""}</dd>
        </div>
        <div className="rounded-xl border p-3 text-sm">
          <dt className="text-xs font-semibold text-muted-foreground">Review</dt>
          <dd className="mt-0.5 font-semibold">{r.reviewedAt ? `By ${r.reviewedBy ?? "staff"}` : "Not reviewed by staff yet"}</dd>
          <dd className="text-xs text-muted-foreground">{r.reviewedAt ? formatDateTime(r.reviewedAt) : `Joined via ${r.via === "link" ? "referral link" : "typed code"}`}</dd>
        </div>
      </dl>

      <section aria-labelledby="signals-h" className="mt-5">
        <h3 id="signals-h" className="flex items-center gap-1.5 text-sm font-bold">
          <ShieldAlert className="size-4 text-muted-foreground" aria-hidden /> Review signals
        </h3>
        {r.flags.length ? (
          <ul className="mt-2 space-y-2">
            {r.flags.map((f) => (
              <li key={f} className="rounded-xl border border-soon/30 bg-soon-soft/40 p-3 text-sm">
                <p className="font-semibold">{FLAG_LABEL[f]?.label ?? f}</p>
                <p className="text-muted-foreground">{FLAG_LABEL[f]?.detail}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1.5 flex items-center gap-1.5 text-sm text-muted-foreground">
            <ShieldCheck className="size-4 text-ok" aria-hidden /> No signals found at sign-up.
          </p>
        )}
        {r.ineligibleReason ? (
          <p className="mt-2 text-sm">
            <span className="font-semibold">Rejection reason:</span> {r.ineligibleReason}
          </p>
        ) : null}
      </section>

      <section aria-label="Review actions" className="mt-5 flex flex-wrap gap-2 border-t pt-4">
        {canManage ? (
          <>
            {r.status === "signed_up" ? (
              <button type="button" disabled={busy} onClick={() => act({ action: "review" }, "Marked for review.")} className={quietBtn}>
                <ShieldAlert className="size-4" aria-hidden /> Mark for review
              </button>
            ) : null}
            {r.status === "signed_up" || r.status === "pending" ? (
              <button type="button" disabled={busy || !r.verifiedAt} aria-describedby={r.verifiedAt ? undefined : "qualify-note"} onClick={() => act({ action: "qualify" }, "Qualified. The referrer has been notified.")} className={quietBtn}>
                <BadgeCheck className="size-4" aria-hidden /> Qualify
              </button>
            ) : null}
            {r.status === "signed_up" || r.status === "pending" || r.status === "qualified" ? (
              <button type="button" disabled={busy} onClick={() => setRejecting(true)} className={cn(quietBtn, "text-destructive")}>
                <Ban className="size-4" aria-hidden /> Reject
              </button>
            ) : null}
            {r.status === "pending" || r.status === "ineligible" ? (
              <button type="button" disabled={busy} onClick={() => act({ action: "restore" }, "Restored to signed up.")} className={quietBtn}>
                <RotateCcw className="size-4" aria-hidden /> Restore
              </button>
            ) : null}
            {(r.status === "signed_up" || r.status === "pending") && !r.verifiedAt ? (
              <p id="qualify-note" className="w-full text-xs text-muted-foreground">
                Qualifying needs the referred person to confirm their email first.
              </p>
            ) : null}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">You can view referrals. Reviewing them needs Referrals: Manage.</p>
        )}
        <p role="status" aria-live="polite" className="w-full text-sm">
          {status}
        </p>
      </section>

      <section aria-labelledby="events-h" className="mt-5">
        <h3 id="events-h" className="flex items-center gap-1.5 text-sm font-bold">
          <History className="size-4 text-muted-foreground" aria-hidden /> History
        </h3>
        <ol className="mt-2 space-y-2 border-s ps-4">
          {r.events.map((e, i) => (
            <li key={i} className="text-sm">
              <p className="font-medium">
                {EVENT_LABEL[e.type] ?? e.type}
                {typeof e.data.reason === "string" ? <span className="font-normal text-muted-foreground"> — {e.data.reason}</span> : null}
              </p>
              <p className="text-xs text-muted-foreground">
                {e.actor} · {formatDateTime(e.at)}
              </p>
            </li>
          ))}
        </ol>
      </section>

      <ConfirmDialog
        open={rejecting}
        onOpenChange={(o) => !busy && setRejecting(o)}
        title="Reject this referral?"
        tone="danger"
        icon={Ban}
        description="The referrer will see it as not eligible. You can restore it later. The reason is kept in the history."
        confirmLabel={busy ? "Rejecting…" : "Reject referral"}
        onConfirm={async () => {
          if (rejectReason.length < 4) return setStatus("Give a short reason (at least 4 characters).");
          if (await act({ action: "reject", reason: rejectReason }, "Referral rejected.")) setRejecting(false);
        }}
      >
        <div className="space-y-2">
          <label htmlFor="rej-reason" className="text-sm font-semibold">
            Reason
          </label>
          <SelectInput id="rej-reason" value={reason} onChange={(e) => setReason(e.target.value)}>
            {REJECT_REASONS.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </SelectInput>
          {reason === "Other" ? <input aria-label="Describe the reason" value={other} onChange={(e) => setOther(e.target.value)} maxLength={300} className={cn(field, "h-10")} placeholder="Describe the reason" /> : null}
        </div>
      </ConfirmDialog>
    </div>
  );
}

function Party({ title, p, extra }: { title: string; p: { ref: string; name: string; email: string }; extra: string }) {
  return (
    <div className="min-w-0 rounded-xl border p-3 text-sm">
      <dt className="text-xs font-semibold text-muted-foreground">{title}</dt>
      <dd className="mt-0.5 truncate font-semibold">{p.name || "—"}</dd>
      <dd className="truncate text-muted-foreground">{p.email}</dd>
      <dd className="text-xs text-muted-foreground">
        {p.ref} · {extra}
      </dd>
    </div>
  );
}

function Program({ program, canManage, onSaved }: { program: ProgramSettings & { version: number }; canManage: boolean; onSaved: () => void }) {
  const { guard, dialog } = useReauth();
  const [value, setValue] = React.useState<ProgramSettings>({ attributionEnabled: program.attributionEnabled, sharingEnabled: program.sharingEnabled, autoQualify: program.autoQualify });
  const [status, setStatus] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const dirty = value.attributionEnabled !== program.attributionEnabled || value.sharingEnabled !== program.sharingEnabled || value.autoQualify !== program.autoQualify;
  const save = async () => {
    setBusy(true);
    setStatus("");
    try {
      await guard(() => api("/api/admin/referrals/program", { method: "POST", body: JSON.stringify({ ...value, version: program.version }) }).then(() => undefined));
      setStatus("Program settings saved.");
      onSaved();
    } catch (e) {
      setStatus(message(e));
    } finally {
      setBusy(false);
    }
  };
  const rows: { key: keyof ProgramSettings; title: string; body: string }[] = [
    { key: "sharingEnabled", title: "Referral sharing", body: "Customers can see and copy their referral link and code." },
    { key: "attributionEnabled", title: "Sign-up attribution", body: "New sign-ups with a valid link or code are recorded as referrals." },
    { key: "autoQualify", title: "Qualify automatically", body: "A referral with no review signals qualifies as soon as the person confirms their email. Off: every one waits for staff review." },
  ];
  return (
    <section aria-labelledby="program-h" className="max-w-3xl rounded-2xl border bg-card">
      <div className="border-b px-4 py-3.5">
        <h2 id="program-h" className="font-bold">
          Program settings
        </h2>
        <p className="text-sm text-muted-foreground">Changes need Referrals: Manage and a recent sign-in confirmation. Each change is audited.</p>
      </div>
      <ul className="divide-y">
        {rows.map((r) => (
          <li key={r.key} className="flex items-start justify-between gap-4 px-4 py-3.5">
            <div className="min-w-0">
              <p id={`p-${r.key}`} className="font-semibold">
                {r.title}
              </p>
              <p className="text-sm text-muted-foreground">{r.body}</p>
            </div>
            <button type="button" role="switch" aria-checked={value[r.key]} aria-labelledby={`p-${r.key}`} disabled={!canManage || busy} onClick={() => setValue((v) => ({ ...v, [r.key]: !v[r.key] }))} className={cn("relative mt-1 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none disabled:opacity-50", value[r.key] ? "bg-primary" : "bg-muted-foreground/30")}>
              <span className={cn("inline-block size-5 rounded-full bg-white shadow transition-transform motion-reduce:transition-none", value[r.key] ? "translate-x-5.5" : "translate-x-0.5")} />
            </button>
          </li>
        ))}
        <li className="flex items-start justify-between gap-4 px-4 py-3.5">
          <div className="min-w-0">
            <p className="font-semibold">Rewards</p>
            <p className="text-sm text-muted-foreground">Locked off. Turning rewards on needs approved rules, eligibility and accounting controls, and a separate reviewed release.</p>
          </div>
          <span className="mt-1 inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-muted px-2.5 text-[0.72rem] font-semibold text-muted-foreground">
            <Lock className="size-3" aria-hidden /> Off
          </span>
        </li>
      </ul>
      <div className="flex flex-wrap items-center gap-3 border-t px-4 py-3">
        <button type="button" onClick={save} disabled={!canManage || !dirty || busy} className={primaryBtn}>
          {busy ? "Saving…" : "Save changes"}
        </button>
        <p role="status" aria-live="polite" className="text-sm">
          {status}
        </p>
      </div>
      {dialog}
    </section>
  );
}

const AUDIT_LABEL: Record<string, string> = {
  "referral.attributed": "Referral recorded at sign-up",
  "referral.code_regenerated": "Customer replaced their code",
  "referral.marked_review": "Marked for review",
  "referral.rejected": "Referral rejected",
  "referral.restored": "Referral restored",
  "referral.policy_drafted": "Reward rule drafted",
  "referral.policy_retired": "Reward rule retired",
  "referral.program_saved": "Program settings changed",
  "referral.qualified": "Referral qualified",
  "referral.reward_granted": "Reward unlocked",
  "referral.reward_restored": "Reward unlocked again",
  "referral.reward_revoked": "Reward removed",
  "referral.reward_approved": "Reward approved",
  "referral.reward_rule_drafted": "Reward rule drafted",
  "referral.reward_rule_edited": "Reward rule edited",
  "referral.reward_rule_activated": "Reward rule switched on",
  "referral.reward_rule_disabled": "Reward rule turned off",
};

function AuditHistory() {
  const res = useJson<{ entries: { id: string; action: string; actor: string; targetType: string; targetId: string | null; at: string }[] }>("/api/admin/referrals/audit");
  return (
    <section aria-labelledby="audit-h" className="rounded-2xl border bg-card">
      <div className="border-b px-4 py-3.5">
        <h2 id="audit-h" className="font-bold">
          Audit history
        </h2>
        <p className="text-sm text-muted-foreground">The latest 100 referral program actions, from the platform audit log.</p>
      </div>
      {res.error ? (
        <Failed error={res.error} retry={res.reload} />
      ) : !res.data ? (
        <div className="m-4 h-32 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
      ) : res.data.entries.length === 0 ? (
        <p className="px-4 py-10 text-center text-sm text-muted-foreground">Nothing recorded yet.</p>
      ) : (
        <ul className="divide-y">
          {res.data.entries.map((e) => (
            <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-4 py-2.5 text-sm">
              <span className="min-w-0 font-medium">{AUDIT_LABEL[e.action] ?? e.action}</span>
              <span className="text-xs text-muted-foreground">
                {e.actor} · {formatDateTime(e.at)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
