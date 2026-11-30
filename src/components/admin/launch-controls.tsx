"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Ban,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  Clock3,
  FileCheck2,
  History,
  Landmark,
  Lock,
  LockOpen,
  Power,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { Pagination } from "@/components/dashboard/shared";
import { CryptoIcon } from "@/components/dashboard/wallet-ui";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { usd } from "@/lib/demo-account";
import { formatDateTime } from "@/lib/i18n";
import {
  GATES,
  type GateId,
  type LaunchEventView,
  type LaunchOverview,
  type LaunchRequestAction,
  type LaunchServiceDetail,
  type LaunchServiceRow,
  type LaunchServiceStatus,
  REQUEST_META,
  SERVICE_STATUS_META,
  SIGNOFFS,
} from "@/lib/launch";
import { api, ApiError } from "@/lib/live-account";
import { cn } from "@/lib/utils";
import { inputClass, SelectInput, TextArea } from "./form";
import { useReauth } from "./reauth";
import { Card } from "./ui";

/*
 * Launch controls (LAUNCH-01). One page for everything that decides whether customers can pay and order: the six
 * approvals and activation of each service, ordering and checkout, crypto activation and emergency suspension, and
 * financial readiness. The server enforces every rule (permissions, owner-only steps, two people, the commerce lock,
 * re-authentication); this page explains them and offers only the steps the viewer can actually take.
 */

const primaryBtn = "inline-flex h-10 items-center justify-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-primary/35 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50";
const outlineBtn = "inline-flex h-10 items-center justify-center gap-2 rounded-full border bg-card px-4 text-sm font-semibold hover:bg-muted focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50";
const dangerBtn = "inline-flex h-10 items-center justify-center gap-2 rounded-full border border-destructive/40 bg-destructive/5 px-4 text-sm font-semibold text-destructive hover:bg-destructive/10 focus-visible:ring-3 focus-visible:ring-destructive/30 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50";
const cents = (n: number) => usd(n / 100);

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
  return { data: state.data, error: loading ? undefined : state.error, loading, reload: () => setAttempt((n) => n + 1), set: (data: T) => setState({ key: key ?? undefined, data }) };
}

/* -------------------------------------------------------------------------- */
/*  Reason / evidence dialog                                                  */
/* -------------------------------------------------------------------------- */

interface Ask {
  title: string;
  description: string;
  label: string;
  hint?: string;
  min: number;
  confirm: string;
  tone?: "primary" | "danger";
  optional?: boolean;
  run: (text: string) => Promise<void>;
}

function AskDialog({ ask, onClose }: { ask: Ask | null; onClose: () => void }) {
  const [value, setValue] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const len = value.trim().length;
  const ok = ask ? (ask.optional ? true : len >= ask.min) : false;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ask || !ok) return;
    setBusy(true);
    setError(null);
    try {
      await ask.run(value.trim());
      setValue("");
      onClose();
    } catch (err) {
      if (!(err instanceof ApiError && err.code === "REAUTH_CANCELLED")) setError(err instanceof Error ? err.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={Boolean(ask)} onOpenChange={(o) => !o && !busy && (setValue(""), setError(null), onClose())}>
      <DialogContent className="sm:max-w-lg">
        {ask ? (
          <form onSubmit={submit} className="space-y-4">
            <div>
              <DialogTitle className="font-heading text-lg font-bold">{ask.title}</DialogTitle>
              <DialogDescription className="mt-1 text-sm text-muted-foreground">{ask.description}</DialogDescription>
            </div>
            <label className="block text-sm font-semibold">
              {ask.label}
              <TextArea value={value} onChange={(e) => setValue(e.target.value)} maxLength={2000} rows={4} className="mt-1.5" placeholder={ask.hint} aria-describedby="ask-help" />
            </label>
            <p id="ask-help" className="-mt-2 flex justify-between text-xs text-muted-foreground">
              <span>Never paste passwords, keys or seed phrases.</span>
              <span className="tabular-nums">{ask.optional ? `${len}/2000` : len < ask.min ? `${ask.min - len} more characters` : `${len}/2000`}</span>
            </p>
            {error ? (
              <p role="alert" className="flex gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {error}
              </p>
            ) : null}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" className={outlineBtn} onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className={ask.tone === "danger" ? dangerBtn : primaryBtn} disabled={!ok || busy}>
                {busy ? "Working…" : ask.confirm}
              </button>
            </div>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/*  Page                                                                      */
/* -------------------------------------------------------------------------- */

type Tab = "services" | "payments" | "readiness" | "activity";

export function LaunchControls() {
  const overview = useJson<LaunchOverview>("/api/admin/launch");
  const [tab, setTab] = React.useState<Tab>("services");
  const [ask, setAsk] = React.useState<Ask | null>(null);
  const { guard, dialog } = useReauth();
  const o = overview.data;

  const post = React.useCallback(
    (body: Record<string, unknown>, url = "/api/admin/launch") =>
      guard(async () => {
        const next = await api<LaunchOverview>(url, { method: "POST", body: JSON.stringify(body) });
        overview.set(next);
      }),
    [guard, overview],
  );

  return (
    <div className="mx-auto max-w-[96rem] px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-heading text-[1.6rem] leading-tight font-extrabold tracking-tight sm:text-[1.9rem]">Launch controls</h1>
          <p className="mt-1 max-w-2xl text-[0.95rem] text-muted-foreground">
            Approve and activate services, open or close ordering, and switch crypto payments on or off. Opening anything needs the owner and a second person; closing is always one step.
          </p>
        </div>
        {o ? (
          <span className={cn("inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-bold", o.commerceLock ? "bg-soon-soft text-soon" : "bg-ok-soft text-ok")}>
            {o.commerceLock ? <Lock className="size-3.5" aria-hidden /> : <LockOpen className="size-3.5" aria-hidden />}
            {o.commerceLock ? "Commerce lock on" : "Commerce lock lifted"}
          </span>
        ) : null}
      </header>

      {overview.error && !o ? (
        <Card className="mt-6 px-6 py-12 text-center" role="alert">
          <p className="font-semibold">Launch controls didn&apos;t load</p>
          <p className="mt-1 text-sm text-muted-foreground">{overview.error}</p>
          <button type="button" onClick={overview.reload} className={cn(outlineBtn, "mt-4")}>
            <RotateCcw className="size-4" aria-hidden /> Try again
          </button>
        </Card>
      ) : !o ? (
        <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Loading launch controls">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-40 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />
          ))}
        </div>
      ) : (
        <>
          {o.commerceLock ? (
            <div className="mt-5 flex gap-3 rounded-2xl border border-soon/40 bg-soon-soft/50 p-4 text-sm">
              <ShieldAlert className="mt-0.5 size-5 shrink-0 text-soon" aria-hidden />
              <div>
                <p className="font-semibold">The commerce lock is on</p>
                <p className="mt-0.5 text-muted-foreground">
                  You can record approvals and sign-offs now. Activating services, opening checkout and resuming crypto unlock once COMMERCE_LOCK is set to false in both deploy.conf and the env file, at the signed-off launch.
                </p>
              </div>
            </div>
          ) : null}

          {o.viewer.isOwner && !o.checkout.open && !o.commerceLock ? <OwnerLaunch o={o} post={post} /> : null}
          <StatusCards o={o} setAsk={setAsk} post={post} />
          <Requests o={o} setAsk={setAsk} post={post} />

          <div role="tablist" aria-label="Launch controls" className="mt-6 grid grid-cols-4 rounded-2xl border bg-card p-1 sm:inline-grid sm:rounded-full">
            {(
              [
                ["services", "Services", "Services"],
                ["payments", "Payments & wallets", "Payments"],
                ["readiness", "Financial readiness", "Readiness"],
                ["activity", "Activity", "Activity"],
              ] as const
            ).map(([id, label, compact]) => (
              <button key={id} role="tab" type="button" aria-selected={tab === id} onClick={() => setTab(id)} className={cn("h-9 min-w-0 truncate rounded-xl px-2 text-[0.8rem] font-semibold transition-colors sm:rounded-full sm:px-4 sm:text-sm", tab === id ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>
                <span className="sm:hidden">{compact}</span>
                <span className="hidden sm:inline">{label}</span>
              </button>
            ))}
          </div>

          {tab === "services" ? <Services o={o} onChanged={overview.reload} /> : tab === "payments" ? <Payments o={o} /> : tab === "readiness" ? <Readiness o={o} setAsk={setAsk} post={post} /> : <Activity events={o.recent} />}
        </>
      )}
      <AskDialog ask={ask} onClose={() => setAsk(null)} />
      {dialog}
    </div>
  );
}

type Post = (body: Record<string, unknown>, url?: string) => Promise<void>;

/**
 * LAUNCH-OWNER-01: the owner opens ordering in one step. Records the approvals for every listed, priced service,
 * activates them, signs off the launch and opens checkout, all under the owner's name and audited.
 */
function OwnerLaunch({ o, post }: { o: LaunchOverview; post: Post }) {
  const [services, setServices] = React.useState(false);
  const [controls, setControls] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const { launchable, blockers } = o.ownerLaunch;
  const ready = services && controls && !blockers.length && !busy;

  const launch = async () => {
    setBusy(true);
    setError(null);
    try {
      await post({ type: "owner_launch", confirmServices: true, confirmControls: true, note });
    } catch (e) {
      if (!(e instanceof ApiError && e.code === "REAUTH_CANCELLED")) setError(e instanceof Error ? e.message : "That didn't work. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="mt-5 overflow-hidden border-primary/30">
      <div className="bg-gradient-to-br from-primary/[0.07] to-transparent p-5 sm:p-6 dark:from-primary/15">
        <div className="flex flex-wrap items-start gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-primary text-primary-foreground" aria-hidden>
            <ShoppingCart className="size-6" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-heading text-lg font-bold">Open ordering now</h2>
            <p className="mt-0.5 text-sm text-muted-foreground">
              One step for an owner-run team: approves and activates {launchable === 1 ? "1 priced service" : `all ${launchable} priced services`}, records the launch sign-offs and opens checkout. Customers pay from their balance; your team fulfils orders in Admin → Orders.
            </p>
          </div>
        </div>

        <div className="mt-4 space-y-2.5 rounded-xl border bg-card p-4">
          <label className="flex cursor-pointer items-start gap-2.5 text-sm">
            <input type="checkbox" checked={services} onChange={(e) => setServices(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />
            <span>Our team has checked these services against each platform&apos;s rules, and we fulfil them ourselves.</span>
          </label>
          <label className="flex cursor-pointer items-start gap-2.5 text-sm">
            <input type="checkbox" checked={controls} onChange={(e) => setControls(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />
            <span>Our Terms, Refund and Privacy pages and our payment checks are agreed (records the legal &amp; tax and financial controls sign-offs).</span>
          </label>
          <details className="text-sm">
            <summary className="cursor-pointer text-xs font-semibold text-muted-foreground">Add a note (optional)</summary>
            <TextArea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} placeholder="For example: launch day, 1 December." aria-label="Note" className="mt-2" />
          </details>
        </div>

        {blockers.length ? (
          <ul className="mt-3 space-y-1.5 rounded-xl border border-soon/40 bg-soon-soft/50 p-3.5 text-sm">
            {blockers.map((b) => (
              <li key={b} className="flex gap-2">
                <CircleAlert className="mt-0.5 size-4 shrink-0 text-soon" aria-hidden /> {b}
              </li>
            ))}
          </ul>
        ) : null}
        {error ? (
          <p role="alert" className="mt-3 flex gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {error}
          </p>
        ) : null}

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" className={cn(primaryBtn, "h-11 px-5")} disabled={!ready} onClick={launch}>
            <LockOpen className="size-4" aria-hidden /> {busy ? "Opening…" : launchable ? `Activate ${launchable} service${launchable === 1 ? "" : "s"} and open ordering` : "Open ordering"}
          </button>
          <span className="text-xs text-muted-foreground">Recorded under your name. You can close ordering or suspend any service at any time.</span>
        </div>
      </div>
    </Card>
  );
}
type SetAsk = (a: Ask | null) => void;

/* -------------------------------------------------------------------------- */
/*  Status cards                                                              */
/* -------------------------------------------------------------------------- */

function Pill({ tone, children }: { tone: "ok" | "off" | "warn" | "danger"; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.72rem] font-bold",
        tone === "ok" && "bg-ok-soft text-ok",
        tone === "off" && "bg-muted text-muted-foreground",
        tone === "warn" && "bg-soon-soft text-soon",
        tone === "danger" && "bg-destructive/10 text-destructive",
      )}
    >
      {children}
    </span>
  );
}

function StatCard({ icon: Icon, title, state, children, footer }: { icon: React.ElementType; title: string; state: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <Card className="flex flex-col p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary text-primary" aria-hidden>
          <Icon className="size-5" />
        </span>
        {state}
      </div>
      <h2 className="mt-3 font-heading text-base font-bold">{title}</h2>
      <div className="mt-1 flex-1 text-sm text-muted-foreground">{children}</div>
      {footer ? <div className="mt-4 flex flex-wrap gap-2">{footer}</div> : null}
    </Card>
  );
}

function StatusCards({ o, setAsk, post }: { o: LaunchOverview; setAsk: SetAsk; post: Post }) {
  const pendingCheckout = o.requests.some((r) => r.action === "open_checkout");
  const pendingCrypto = o.requests.some((r) => r.action === "resume_crypto");
  const enabledWallets = o.crypto.wallets.filter((w) => w.enabled).length;
  const request = (action: LaunchRequestAction) =>
    setAsk({
      title: REQUEST_META[action].label,
      description: `This asks ${REQUEST_META[action].approverLabel} to approve. Nothing changes until they do, and every blocker is checked again at that moment. The request expires after 24 hours.`,
      label: "Why now?",
      hint: action === "open_checkout" ? "For example: Launch sign-off completed on 1 Dec; all blockers cleared." : "For example: The suspicious transfers were investigated and are legitimate.",
      min: 10,
      confirm: "Send for approval",
      run: (reason) => post({ type: "request", action, reason }),
    });
  const blockersFirst = o.checkout.openBlockers[0];
  return (
    <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard
        icon={ShoppingCart}
        title="Ordering & checkout"
        state={o.checkout.open ? <Pill tone="ok"><CircleCheck className="size-3" aria-hidden /> Open</Pill> : <Pill tone="off"><Lock className="size-3" aria-hidden /> Closed</Pill>}
        footer={
          o.checkout.open ? (
            o.viewer.canManageSettings ? (
              <button type="button" className={dangerBtn} onClick={() => setAsk({ title: "Close ordering now", description: "Customers can't place new orders until it's opened again (owner + second person). Orders already placed are unaffected.", label: "Reason", min: 10, confirm: "Close checkout", tone: "danger", run: (reason) => post({ type: "close_checkout", reason }) })}>
                <Power className="size-4" aria-hidden /> Close now
              </button>
            ) : null
          ) : o.viewer.isOwner ? (
            <button type="button" className={primaryBtn} disabled={o.checkout.openBlockers.length > 0 || pendingCheckout} onClick={() => request("open_checkout")}>
              <LockOpen className="size-4" aria-hidden /> {pendingCheckout ? "Waiting for approval" : "Request opening"}
            </button>
          ) : null
        }
      >
        {o.checkout.open ? "Customers can order active services and pay from their wallet balance." : blockersFirst ? `${o.checkout.openBlockers.length} blocker${o.checkout.openBlockers.length === 1 ? "" : "s"} before it can open.` : "Ready to open. The owner requests it; a second person approves."}
      </StatCard>

      <StatCard
        icon={Wallet}
        title="Crypto payments"
        state={!o.crypto.envOn ? <Pill tone="off">Off in env</Pill> : o.crypto.suspended ? <Pill tone="danger"><Ban className="size-3" aria-hidden /> Suspended</Pill> : <Pill tone="ok"><CircleCheck className="size-3" aria-hidden /> Live</Pill>}
        footer={
          o.crypto.live && o.viewer.canManagePayments ? (
            <button type="button" className={dangerBtn} onClick={() => setAsk({ title: "Suspend crypto payments now", description: "Stops new quotes, verifications and credits immediately, without a redeploy. Payments in progress can still be reviewed, rejected or held. Resuming needs the owner and a second person.", label: "Reason", min: 10, confirm: "Suspend now", tone: "danger", run: (reason) => post({ type: "suspend_crypto", reason }) })}>
              <Ban className="size-4" aria-hidden /> Emergency suspend
            </button>
          ) : o.crypto.suspended && o.viewer.isOwner ? (
            <button type="button" className={primaryBtn} disabled={o.crypto.resumeBlockers.length > 0 || pendingCrypto} onClick={() => request("resume_crypto")}>
              <RotateCcw className="size-4" aria-hidden /> {pendingCrypto ? "Waiting for approval" : "Request resume"}
            </button>
          ) : null
        }
      >
        {enabledWallets} of {o.crypto.wallets.length} wallets enabled. {!o.crypto.envOn ? "Set PAYMENTS_CRYPTO_ENABLED=true at the signed-off launch." : o.crypto.suspended ? (o.crypto.resumeBlockers[0] ?? "Suspended in Launch controls.") : "Customers can top up with USDT, BTC, ETH or BNB."}
      </StatCard>

      <StatCard icon={FileCheck2} title="Services" state={<Pill tone={o.services.active ? "ok" : "off"}>{o.services.active} active</Pill>}>
        {o.services.ready} ready to activate · {o.services.inReview} in review · {o.services.notStarted} not started
        {o.services.unavailable ? ` · ${o.services.unavailable} not listable` : ""}
      </StatCard>

      <StatCard
        icon={Landmark}
        title="Financial readiness"
        state={
          o.signoffs.every((s) => s.recorded) && o.reconciliation.ok && o.staff.mfaReady >= o.staff.needed ? (
            <Pill tone="ok"><CircleCheck className="size-3" aria-hidden /> Ready</Pill>
          ) : (
            <Pill tone="warn">Needs attention</Pill>
          )
        }
      >
        {o.signoffs.filter((s) => s.recorded).length} of {o.signoffs.length} sign-offs · reconciliation {o.reconciliation.ok ? "passing" : "has exceptions"} · {o.staff.mfaReady} staff with MFA
      </StatCard>

      {!o.checkout.open ? <Blockers items={o.checkout.openBlockers} /> : null}
    </div>
  );
}

function Blockers({ items }: { items: string[] }) {
  return (
    <section aria-labelledby="blockers-title" className={cn("rounded-2xl border p-4 sm:col-span-2 sm:p-5 xl:col-span-4", items.length ? "bg-card" : "border-ok/40 bg-ok-soft/40")}>
      <h2 id="blockers-title" className="flex items-center gap-2 font-heading text-base font-bold">
        {items.length ? <ShieldAlert className="size-5 text-soon" aria-hidden /> : <ShieldCheck className="size-5 text-ok" aria-hidden />}
        {items.length ? `Launch blockers (${items.length})` : "No launch blockers"}
      </h2>
      {items.length ? (
        <ol className="mt-3 grid gap-2 lg:grid-cols-2">
          {items.map((b, i) => (
            <li key={b} className="flex gap-3 rounded-xl border bg-background/60 px-3.5 py-2.5 text-sm">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs font-bold tabular-nums">{i + 1}</span>
              <span className="min-w-0">{b}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground">Everything required to open checkout is in place. The owner can request opening; a second person approves.</p>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  Two-person requests                                                       */
/* -------------------------------------------------------------------------- */

function Requests({ o, setAsk, post }: { o: LaunchOverview; setAsk: SetAsk; post: Post }) {
  if (!o.requests.length) return null;
  return (
    <Card className="mt-3 p-4 sm:p-5" aria-labelledby="requests-title">
      <h2 id="requests-title" className="flex items-center gap-2 font-heading text-base font-bold">
        <Users className="size-5 text-primary" aria-hidden /> Waiting for a second approval
      </h2>
      <ul className="mt-3 space-y-2">
        {o.requests.map((r) => {
          const url = `/api/admin/launch/requests/${r.id}`;
          return (
            <li key={r.id} className="flex flex-col gap-3 rounded-xl border p-3.5 lg:flex-row lg:items-center">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold">{REQUEST_META[r.action].label}</p>
                <p className="mt-0.5 text-sm break-words text-muted-foreground">“{r.reason}”</p>
                <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                  <Clock3 className="size-3.5" aria-hidden /> {r.requestedBy} · {formatDateTime(r.requestedAt)} · expires {formatDateTime(r.expiresAt)}
                </p>
                {!r.mine && r.decideBlockers.length ? <p className="mt-1.5 text-xs font-medium text-soon">{r.decideBlockers[0]}</p> : null}
              </div>
              <div className="flex flex-wrap gap-2">
                {r.mine ? (
                  <button type="button" className={outlineBtn} onClick={() => post({ decision: "cancel" }, url)}>
                    <X className="size-4" aria-hidden /> Cancel request
                  </button>
                ) : r.canDecide ? (
                  <>
                    <button type="button" className={outlineBtn} onClick={() => setAsk({ title: "Decline this request", description: "The owner sees your reason. They can make a new request later.", label: "Reason", min: 10, confirm: "Decline", tone: "danger", run: (note) => post({ decision: "decline", note }, url) })}>
                      Decline
                    </button>
                    <button
                      type="button"
                      className={primaryBtn}
                      disabled={r.decideBlockers.length > 0}
                      onClick={() => setAsk({ title: `Approve: ${REQUEST_META[r.action].label}`, description: "This takes effect immediately, after every blocker is checked again. You are the second person in the two-person rule.", label: "Note (optional)", min: 0, optional: true, confirm: "Approve and apply", run: (note) => post({ decision: "approve", note: note || undefined }, url) })}
                    >
                      <ShieldCheck className="size-4" aria-hidden /> Approve
                    </button>
                  </>
                ) : (
                  <span className="text-xs text-muted-foreground">Needs {REQUEST_META[r.action].approverLabel}.</span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/* -------------------------------------------------------------------------- */
/*  Services                                                                  */
/* -------------------------------------------------------------------------- */

const STATUS_TONE: Record<LaunchServiceStatus, "ok" | "off" | "warn" | "danger"> = { active: "ok", ready: "warn", in_review: "off", not_started: "off", unavailable: "off" };

function GateDots({ gates }: { gates: Record<GateId, boolean> }) {
  return (
    <span className="flex items-center gap-1" aria-label={`${Object.values(gates).filter(Boolean).length} of 6 approvals`}>
      {(Object.keys(GATES) as GateId[]).map((g) => (
        <span key={g} title={`${GATES[g].short}: ${gates[g] ? "approved" : "not yet"}`} className={cn("h-2 w-4 rounded-full", gates[g] ? "bg-ok" : "bg-muted")} />
      ))}
    </span>
  );
}

function initialService() {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("service");
}

function Services({ o, onChanged }: { o: LaunchOverview; onChanged: () => void }) {
  const [q, setQ] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [platform, setPlatform] = React.useState("");
  const [status, setStatus] = React.useState("all");
  const [page, setPage] = React.useState(1);
  const [version, setVersion] = React.useState(0);
  const [openId, setOpenId] = React.useState<string | null>(initialService);
  React.useEffect(() => {
    const t = window.setTimeout(() => (setQuery(q.trim()), setPage(1)), 250);
    return () => window.clearTimeout(t);
  }, [q]);
  const p = new URLSearchParams({ status, page: String(page), pageSize: "25", v: String(version) });
  if (query) p.set("q", query);
  if (platform) p.set("platform", platform);
  const list = useJson<{ items: LaunchServiceRow[]; total: number; pages: number; page: number }>(`/api/admin/launch/services?${p}`);
  return (
    <Card className="mt-4 overflow-hidden" aria-busy={list.loading || undefined}>
      <div className="flex flex-col gap-2 p-4 sm:p-5 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <label htmlFor="lc-search" className="sr-only">
            Search services
          </label>
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input id="lc-search" type="search" value={q} maxLength={80} onChange={(e) => setQ(e.target.value)} placeholder="Search services" className={cn(inputClass, "h-10 ps-9")} />
        </div>
        <div className="grid grid-cols-2 gap-2 lg:flex">
          <SelectInput aria-label="Platform" value={platform} onChange={(e) => (setPlatform(e.target.value), setPage(1))} className="h-10 lg:w-44">
            <option value="">All platforms</option>
            {o.platforms.map((pl) => (
              <option key={pl.id} value={pl.id}>
                {pl.name}
              </option>
            ))}
          </SelectInput>
          <SelectInput aria-label="Status" value={status} onChange={(e) => (setStatus(e.target.value), setPage(1))} className="h-10 lg:w-48">
            <option value="all">All statuses</option>
            {(Object.keys(SERVICE_STATUS_META) as LaunchServiceStatus[]).map((s) => (
              <option key={s} value={s}>
                {SERVICE_STATUS_META[s].label}
              </option>
            ))}
          </SelectInput>
        </div>
      </div>
      {list.error ? (
        <div role="alert" className="border-t px-6 py-12 text-center">
          <p className="font-semibold">Services didn&apos;t load</p>
          <p className="mt-1 text-sm text-muted-foreground">{list.error}</p>
          <button type="button" onClick={list.reload} className={cn(outlineBtn, "mt-4")}>
            <RotateCcw className="size-4" aria-hidden /> Try again
          </button>
        </div>
      ) : !list.data ? (
        <div className="space-y-2 border-t p-4 sm:p-5" aria-label="Loading services">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-14 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
          ))}
        </div>
      ) : list.data.items.length === 0 ? (
        <div className="border-t px-6 py-14 text-center">
          <p className="font-heading text-lg font-bold">No services match</p>
          <p className="mt-1 text-sm text-muted-foreground">Try another search, platform or status.</p>
        </div>
      ) : (
        <>
          <div className="hidden border-t bg-muted/30 px-5 py-2 text-xs font-semibold text-muted-foreground lg:grid lg:grid-cols-[minmax(0,1fr)_9rem_8rem_9rem_10rem] lg:gap-3">
            <span>Service</span>
            <span>Platform</span>
            <span>Price</span>
            <span>Approvals</span>
            <span>Status</span>
          </div>
          <ul className="divide-y border-t" aria-label="Services">
            {list.data.items.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => setOpenId(r.id)} className={cn("grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 px-4 py-3 text-start transition-colors hover:bg-muted/40 sm:px-5 lg:grid-cols-[minmax(0,1fr)_9rem_8rem_9rem_10rem]", openId === r.id && "bg-secondary/30")}>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{r.name}</span>
                    <span className="block truncate text-xs text-muted-foreground lg:hidden">
                      {r.platformName} · {r.priceUsd !== null ? `${usd(r.priceUsd)} ${r.unit ?? ""}` : "No price"}
                    </span>
                  </span>
                  <span className="hidden truncate text-sm lg:block">{r.platformName}</span>
                  <span className="hidden text-sm tabular-nums lg:block">{r.priceUsd !== null ? <>{usd(r.priceUsd)} <span className="text-xs text-muted-foreground">{r.unit}</span></> : <span className="text-muted-foreground">—</span>}</span>
                  <span className="col-start-1 row-start-2 flex items-center gap-2 lg:col-start-auto lg:row-start-auto">
                    <GateDots gates={r.gates} />
                    <span className="text-xs text-muted-foreground tabular-nums">{r.approvals}/6</span>
                  </span>
                  <span className="row-span-2 justify-self-end lg:row-span-1 lg:justify-self-start">
                    <Pill tone={STATUS_TONE[r.status]}>{SERVICE_STATUS_META[r.status].label}</Pill>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {list.data.pages > 1 ? <Pagination page={list.data.page} pageCount={list.data.pages} total={list.data.total} pageSize={25} label="Service pages" onPage={setPage} /> : null}
        </>
      )}
      <ServiceSheet
        key={openId ?? "none"}
        id={openId}
        onClose={() => setOpenId(null)}
        onChanged={() => {
          setVersion((v) => v + 1);
          onChanged();
        }}
      />
    </Card>
  );
}

function ServiceSheet({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged: () => void }) {
  const detail = useJson<LaunchServiceDetail>(id ? `/api/admin/launch/services/${encodeURIComponent(id)}` : null);
  const [ask, setAsk] = React.useState<Ask | null>(null);
  const { guard, dialog } = useReauth();
  const d = detail.data;
  const post = (body: Record<string, unknown>) =>
    guard(async () => {
      const next = await api<LaunchServiceDetail>(`/api/admin/launch/services/${encodeURIComponent(id!)}`, { method: "POST", body: JSON.stringify(body) });
      detail.set(next);
      onChanged();
    });
  return (
    <Sheet open={Boolean(id)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[40rem]">
        {!d ? (
          <div className="p-6">
            <SheetTitle className="sr-only">Service</SheetTitle>
            {detail.error ? (
              <p role="alert" className="text-sm text-destructive">
                {detail.error}
              </p>
            ) : (
              <div className="space-y-3" aria-label="Loading service">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-16 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-5 p-5 sm:p-6">
            <div className="pe-8">
              <p className="text-xs font-semibold text-muted-foreground">{d.platformName}</p>
              <SheetTitle className="font-heading text-xl font-bold">{d.name}</SheetTitle>
              <SheetDescription className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <Pill tone={STATUS_TONE[d.status]}>{SERVICE_STATUS_META[d.status].label}</Pill>
                <span>{d.priceUsd !== null ? `${usd(d.priceUsd)} ${d.unit ?? ""}` : "No selling price"}</span>
                <span className="font-mono text-xs">{d.id}</span>
              </SheetDescription>
            </div>

            <section aria-labelledby="act-title" className={cn("rounded-2xl border p-4", d.status === "active" ? "border-ok/40 bg-ok-soft/40" : "bg-muted/20")}>
              <h3 id="act-title" className="flex items-center gap-2 text-sm font-bold">
                {d.status === "active" ? <CircleCheck className="size-4 text-ok" aria-hidden /> : <Power className="size-4 text-muted-foreground" aria-hidden />}
                {d.status === "active" ? `Active since ${formatDateTime(d.activatedAt!)}` : "Not active"}
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                {d.status === "active" ? `Activated by ${d.activatedBy}. Customers can order it whenever checkout is open.` : "Activation is the owner's decision, after all six approvals are recorded by at least two different people."}
              </p>
              {d.activationBlockers.length ? (
                <ul className="mt-2.5 space-y-1.5">
                  {d.activationBlockers.map((b) => (
                    <li key={b} className="flex gap-2 text-sm">
                      <CircleAlert className="mt-0.5 size-4 shrink-0 text-soon" aria-hidden /> {b}
                    </li>
                  ))}
                </ul>
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2">
                {d.status === "active" ? (
                  d.canSuspend ? (
                    <button type="button" className={dangerBtn} onClick={() => setAsk({ title: "Suspend this service", description: "Stops new orders for this service at once. The approvals stay; the owner can activate it again.", label: "Reason", min: 10, confirm: "Suspend", tone: "danger", run: (reason) => post({ type: "suspend", reason }) })}>
                      <Ban className="size-4" aria-hidden /> Suspend
                    </button>
                  ) : null
                ) : (
                  <button type="button" className={primaryBtn} disabled={!d.canActivate} onClick={() => setAsk({ title: `Activate ${d.name}`, description: "Customers will be able to order this service whenever checkout is open. Recorded with your name and the time.", label: "Activation note", hint: "For example: All six approvals checked; supplier test order delivered.", min: 10, confirm: "Activate", run: (note) => post({ type: "activate", note }) })}>
                    <Power className="size-4" aria-hidden /> Activate
                  </button>
                )}
              </div>
              {d.status !== "active" && !d.canActivate && !d.activationBlockers.length ? <p className="mt-2 text-xs text-muted-foreground">Only the owner can activate services.</p> : null}
            </section>

            <section aria-labelledby="gates-title">
              <div className="flex items-baseline justify-between">
                <h3 id="gates-title" className="text-sm font-bold">
                  Approvals
                </h3>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {d.approvals} of 6 · {d.reviewers} reviewer{d.reviewers === 1 ? "" : "s"}
                </span>
              </div>
              <ul className="mt-2 space-y-2">
                {d.gateViews.map((g) => {
                  const meta = GATES[g.id];
                  return (
                    <li key={g.id} className="rounded-xl border p-3.5">
                      <div className="flex items-start gap-3">
                        <span className={cn("mt-0.5 grid size-6 shrink-0 place-items-center rounded-full", g.approved ? "bg-ok-soft text-ok" : "bg-muted text-muted-foreground")}>
                          {g.approved ? <CircleCheck className="size-3.5" aria-hidden /> : <CircleDashed className="size-3.5" aria-hidden />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold">
                            {meta.label}
                            <span className="sr-only">{g.approved ? ", approved" : ", not yet"}</span>
                          </p>
                          <p className="mt-0.5 text-xs text-muted-foreground">{meta.question}</p>
                          {g.approved ? (
                            <>
                              <p className="mt-1.5 text-xs font-medium">
                                {g.by}
                                {g.byMe ? " (you)" : ""} · {formatDateTime(g.at!)}
                              </p>
                              {g.evidence ? <p className="mt-1 rounded-lg bg-muted/50 px-2.5 py-1.5 text-xs break-words whitespace-pre-line">{g.evidence}</p> : null}
                            </>
                          ) : (
                            <p className="mt-1.5 text-[0.7rem] font-semibold text-muted-foreground">Recorded by: {meta.authorityLabel}</p>
                          )}
                        </div>
                        {g.canRecord ? (
                          g.approved ? (
                            <button type="button" className="shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold text-destructive hover:bg-destructive/10" onClick={() => setAsk({ title: `Revoke: ${meta.label}`, description: d.status === "active" ? "The service stops selling immediately and needs the owner to activate it again after re-approval." : "The approval is removed; the history keeps it.", label: "Reason", min: 10, confirm: "Revoke", tone: "danger", run: (reason) => post({ type: "revoke", gate: g.id, reason }) })}>
                              Revoke
                            </button>
                          ) : (
                            <button type="button" className="h-8 shrink-0 rounded-full border px-3 text-xs font-semibold hover:bg-muted" onClick={() => setAsk({ title: meta.label, description: meta.question, label: "Evidence", hint: meta.evidenceHint, min: 20, confirm: "Record approval", run: (evidence) => post({ type: "approve", gate: g.id, evidence }) })}>
                              Approve
                            </button>
                          )
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section aria-labelledby="hist-title">
              <h3 id="hist-title" className="text-sm font-bold">
                History
              </h3>
              {d.history.length ? <EventList events={d.history} compact /> : <p className="mt-1 text-sm text-muted-foreground">No launch decisions yet.</p>}
            </section>
          </div>
        )}
        <AskDialog ask={ask} onClose={() => setAsk(null)} />
        {dialog}
      </SheetContent>
    </Sheet>
  );
}

/* -------------------------------------------------------------------------- */
/*  Payments & wallets                                                        */
/* -------------------------------------------------------------------------- */

function Payments({ o }: { o: LaunchOverview }) {
  return (
    <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 p-4 sm:p-5">
          <div>
            <h2 className="font-heading text-base font-bold">Receiving wallets</h2>
            <p className="text-sm text-muted-foreground">A wallet can be enabled only after a second person confirms its address and ownership is verified.</p>
          </div>
          <Link href="/admin/payments?tab=wallets" className={outlineBtn}>
            Manage wallets <ArrowUpRight className="size-4" aria-hidden />
          </Link>
        </div>
        <ul className="divide-y border-t">
          {o.crypto.wallets.map((w) => (
            <li key={w.id} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 px-4 py-3.5 sm:px-5 md:grid-cols-[auto_minmax(0,1fr)_auto] md:items-center">
              <CryptoIcon symbol={w.asset} chain={w.chain} className="size-9" />
              <div className="min-w-0">
                <p className="text-sm font-semibold">
                  {w.asset} <span className="text-xs font-medium text-muted-foreground">· {w.networkLabel}</span>
                </p>
                <p className="truncate font-mono text-xs text-muted-foreground">{w.address}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {cents(w.minCents)}–{cents(w.maxCents)} · {w.confirmations} confirmations
                </p>
              </div>
              <div className="col-start-2 flex flex-wrap gap-1.5 md:col-start-auto md:justify-end">
                <Pill tone={w.confirmed ? "ok" : "warn"}>{w.confirmed ? "Address confirmed" : "Needs 2nd person"}</Pill>
                <Pill tone={w.ownership ? "ok" : "warn"}>{w.ownership ? "Ownership verified" : "Ownership unproven"}</Pill>
                <Pill tone={w.enabled ? "ok" : "off"}>{w.enabled ? "Enabled" : "Off"}</Pill>
              </div>
            </li>
          ))}
        </ul>
      </Card>
      <div className="space-y-4">
        <Card className="p-4 sm:p-5">
          <h2 className="font-heading text-base font-bold">Payment methods</h2>
          <ul className="mt-3 space-y-2.5">
            {o.methods.map((m) => (
              <li key={m.id} className="flex gap-3 text-sm">
                {m.state === "planned" ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden /> : <Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />}
                <span className="min-w-0">
                  <span className="font-semibold">{m.label}</span>
                  <span className="block text-xs text-muted-foreground">{m.note}</span>
                </span>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="p-4 sm:p-5">
          <h2 className="font-heading text-base font-bold">Held funds</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {o.crypto.held.count ? `${o.crypto.held.count} open item${o.crypto.held.count === 1 ? "" : "s"} (${cents(o.crypto.held.usdCents)} valued) owed to customers.` : "Nothing is being held."}
          </p>
          <Link href="/admin/payments?tab=held" className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline">
            Open held funds <ArrowUpRight className="size-3.5" aria-hidden />
          </Link>
        </Card>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Financial readiness                                                       */
/* -------------------------------------------------------------------------- */

function Readiness({ o, setAsk, post }: { o: LaunchOverview; setAsk: SetAsk; post: Post }) {
  const blocking = o.reconciliation.exceptions.filter((x) => x.code !== "crypto_funds_held");
  return (
    <div className="mt-4 grid gap-4 lg:grid-cols-2">
      <Card className="p-4 sm:p-5 lg:col-span-2">
        <h2 className="font-heading text-base font-bold">Owner sign-offs</h2>
        <p className="text-sm text-muted-foreground">Both are required before checkout can open. Only the owner can record or revoke them.</p>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {o.signoffs.map((s) => {
            const meta = SIGNOFFS[s.id];
            return (
              <div key={s.id} className={cn("flex flex-col rounded-xl border p-4", s.recorded && "border-ok/40 bg-ok-soft/30")}>
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-semibold">{meta.label}</p>
                  <Pill tone={s.recorded ? "ok" : "warn"}>{s.recorded ? "Signed off" : "Not yet"}</Pill>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{meta.question}</p>
                {s.recorded ? (
                  <>
                    <p className="mt-2 text-xs font-medium">
                      {s.by} · {formatDateTime(s.at!)}
                    </p>
                    <p className="mt-1 rounded-lg bg-background/70 px-2.5 py-1.5 text-xs break-words whitespace-pre-line">{s.evidence}</p>
                  </>
                ) : null}
                {o.viewer.isOwner ? (
                  <div className="mt-3">
                    {s.recorded ? (
                      <button type="button" className="text-xs font-semibold text-destructive hover:underline" onClick={() => setAsk({ title: `Revoke: ${meta.label}`, description: "Checkout can't open again until it's signed off. Checkout that is already open isn't closed automatically; close it separately if needed.", label: "Reason", min: 10, confirm: "Revoke", tone: "danger", run: (reason) => post({ type: "revoke_signoff", id: s.id, reason }) })}>
                        Revoke
                      </button>
                    ) : (
                      <button type="button" className={outlineBtn} onClick={() => setAsk({ title: meta.label, description: meta.question, label: "Evidence", hint: meta.evidenceHint, min: 20, confirm: "Sign off", run: (evidence) => post({ type: "record_signoff", id: s.id, evidence }) })}>
                        <FileCheck2 className="size-4" aria-hidden /> Sign off
                      </button>
                    )}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </Card>
      <Card className="p-4 sm:p-5">
        <h2 className="flex items-center gap-2 font-heading text-base font-bold">
          <Users className="size-5 text-primary" aria-hidden /> Two-person review
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {o.staff.mfaReady >= o.staff.needed
            ? `${o.staff.mfaReady} active staff members have MFA, so every payment can be recorded and approved by different people.`
            : `${o.staff.mfaReady} of ${o.staff.needed} staff members with MFA. Invite a second staff member (for example Finance Manager) in Staff & Permissions; they must turn on MFA.`}
        </p>
        <Link href="/admin/staff" className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-primary hover:underline">
          Staff & Permissions <ArrowUpRight className="size-3.5" aria-hidden />
        </Link>
      </Card>
      <Card className="p-4 sm:p-5">
        <h2 className="flex items-center gap-2 font-heading text-base font-bold">
          {o.reconciliation.ok ? <ShieldCheck className="size-5 text-ok" aria-hidden /> : <ShieldAlert className="size-5 text-soon" aria-hidden />} Reconciliation
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {o.reconciliation.error ?? (o.reconciliation.ok ? `Passing. Checked ${formatDateTime(o.reconciliation.checkedAt)}.` : `${blocking.length} exception(s) must be resolved before checkout opens.`)}
          {o.reconciliation.exceptions.length > blocking.length ? ` ${o.reconciliation.exceptions.length - blocking.length} open held-funds item(s) are listed for follow-up.` : ""}
        </p>
        {blocking.length ? (
          <ul className="mt-2 space-y-1 text-xs">
            {blocking.slice(0, 6).map((x, i) => (
              <li key={`${x.code}-${i}`} className="flex gap-1.5">
                <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden /> {x.message} {x.reference ? <span className="font-mono">{x.reference}</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
      </Card>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Activity                                                                  */
/* -------------------------------------------------------------------------- */

const ACTION_LABEL: Record<string, string> = {
  approved: "Approved",
  revoked: "Approval revoked",
  activated: "Service activated",
  suspended: "Service suspended",
  signoff_recorded: "Signed off",
  signoff_revoked: "Sign-off revoked",
  checkout_opened: "Checkout opened",
  checkout_closed: "Checkout closed",
  crypto_suspended: "Crypto suspended",
  crypto_resumed: "Crypto resumed",
  request_created: "Requested",
  request_declined: "Request declined",
  request_cancelled: "Request cancelled",
};

function itemLabel(e: LaunchEventView) {
  if (!e.item) return null;
  if (e.item in GATES) return GATES[e.item as GateId].label;
  if (e.item in SIGNOFFS) return SIGNOFFS[e.item as keyof typeof SIGNOFFS].label;
  if (e.item in REQUEST_META) return REQUEST_META[e.item as LaunchRequestAction].label;
  return e.item;
}

function EventList({ events, compact }: { events: LaunchEventView[]; compact?: boolean }) {
  return (
    <ol className="mt-2 space-y-2">
      {events.map((e) => {
        const danger = ["revoked", "suspended", "checkout_closed", "crypto_suspended", "signoff_revoked", "request_declined"].includes(e.action);
        return (
          <li key={e.id} className="flex gap-3 rounded-xl border px-3.5 py-2.5">
            <span className={cn("mt-1 size-2 shrink-0 rounded-full", danger ? "bg-destructive" : "bg-ok")} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">
                {ACTION_LABEL[e.action] ?? e.action}
                {itemLabel(e) ? <span className="font-medium text-muted-foreground"> · {itemLabel(e)}</span> : null}
                {!compact && e.serviceName ? <span className="font-medium text-muted-foreground"> · {e.serviceName}</span> : null}
              </p>
              <p className="mt-0.5 text-xs break-words whitespace-pre-line text-muted-foreground">{e.note}</p>
              <p className="mt-1 text-[0.7rem] text-muted-foreground">
                {e.by} · {formatDateTime(e.at)}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function Activity({ events }: { events: LaunchEventView[] }) {
  return (
    <Card className="mt-4 p-4 sm:p-5">
      <h2 className="flex items-center gap-2 font-heading text-base font-bold">
        <History className="size-5 text-primary" aria-hidden /> Recent launch decisions
      </h2>
      <p className="text-sm text-muted-foreground">Append-only. Every entry is also in the audit log.</p>
      {events.length ? <EventList events={events} /> : <p className="mt-3 text-sm text-muted-foreground">No launch decisions yet.</p>}
    </Card>
  );
}
