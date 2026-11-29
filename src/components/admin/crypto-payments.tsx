"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, BadgeCheck, Ban, CircleAlert, CircleCheck, Clock3, ExternalLink, KeyRound, RefreshCw, RotateCcw, Search, ShieldAlert, ShieldCheck, TriangleAlert, Wallet, X } from "lucide-react";
import { CryptoNetworkBadge, CryptoStageBadge } from "@/components/dashboard/crypto-checkout";
import { Pagination } from "@/components/dashboard/shared";
import { CryptoIcon } from "@/components/dashboard/wallet-ui";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { CRYPTO_OPTION_IDS, CRYPTO_OPTIONS, type CryptoAssetSymbol, type CryptoOptionId, type CryptoPaymentStage } from "@/lib/crypto-payments";
import { usd } from "@/lib/demo-account";
import { formatDateTime } from "@/lib/i18n";
import { api, ApiError } from "@/lib/live-account";
import { cn } from "@/lib/utils";
import { inputClass, SelectInput, TextArea, TextInput } from "./form";
import { useReauth } from "./reauth";
import { Card } from "./ui";

/*
 * Payments → Crypto payments (PAY-CRYPTO-01). The verification queue and the five receiving wallets. The server
 * enforces every rule (permissions, re-authentication, two different reviewers, the blockchain check, the ledger);
 * this page explains them and offers only the next valid step.
 */

const cents = (n: number) => usd(n / 100);
const short = (h: string) => `${h.slice(0, 10)}…${h.slice(-8)}`;

interface Issue {
  code: string;
  blocking: boolean;
  message: string;
}
interface Assessment {
  observation: { reachable: boolean; found: boolean; success: boolean | null; confirmations: number; blockTime: string | null; blockNumber: number | null; from: string | null; receivedBase: string; source: string; error: string | null };
  expectedBase: string;
  requiredConfirmations: number;
  issues: Issue[];
  verifiable: boolean;
  checkedAt: string;
}
interface Row {
  reference: string;
  stage: CryptoPaymentStage;
  customer: { publicRef: string; name: string; email: string };
  amountCents: number;
  cryptoAmount: string;
  optionId: CryptoOptionId;
  asset: CryptoAssetSymbol;
  badge: string;
  txid: string | null;
  forOrder: boolean;
  forProduct?: boolean;
  submittedAt: string | null;
  requestedAt: string;
  reviewsDone: number;
}
interface Detail {
  reference: string;
  stage: CryptoPaymentStage;
  status: string;
  statusReason: string | null;
  amountCents: number;
  option: { id: CryptoOptionId; asset: CryptoAssetSymbol; assetName: string; networkLabel: string; badge: string; color: string; tokenContract: string | null; confirmations: number };
  cryptoAmount: string;
  rateUsd: string;
  rateSources: { name: string; usd: number }[];
  address: string;
  addressExplorerUrl: string;
  addressStillCurrent: boolean;
  quotedAt: string;
  quoteExpiresAt: string;
  submitBy: string;
  txid: string | null;
  txExplorerUrl: string | null;
  otherNetworkExplorerUrl: string | null;
  submittedAt: string | null;
  screenshot: { url: string; width: number; height: number; sizeBytes: number; reusedOn: string[] } | null;
  duplicates: { reference: string; status: string; sameCustomer: boolean }[];
  lastCheck: Assessment | null;
  customer: { publicRef: string; accountRef: string; name: string; email: string };
  order: { serviceId: string; serviceName: string; platformName: string; quantity: number; link: string | null; totalCents: number; outcome: string | null; outcomeReason: string | null; reference: string | null } | null;
  product: { title: string; slug: string; priceCents: number; reference: string | null; outcome: "pending" | "placed" | "not_placed"; outcomeReason: string | null } | null;
  reviews: { step: "first" | "second"; decision: "approve" | "reject"; evidence: Record<string, unknown>; decidedAt: string; by: string; mine: boolean }[];
  ledgerEntry: { id: string; kind: string; postedAt: string; idempotencyKey: string } | null;
  blockers: string[];
  next: { id: "wait_for_customer" | "record" | "approve" | "none"; label: string; explain: string };
}
interface OptionView {
  id: CryptoOptionId;
  asset: CryptoAssetSymbol;
  assetName: string;
  networkLabel: string;
  badge: string;
  address: string;
  addressValid: boolean;
  explorerUrl: string;
  tokenContract: string | null;
  enabled: boolean;
  live: boolean;
  minCents: number;
  maxCents: number;
  confirmations: number;
  confirmationBounds: { default: number; min: number; max: number };
  addressSetAt: string;
  addressSetBy: string;
  addressSetByMe: boolean;
  confirmed: { at: string; by: string } | null;
  ownership: { at: string; by: string; evidence: string | null } | null;
  canEnable: boolean;
  blockers: string[];
}
interface Can {
  manage: boolean;
  approveDeposits: boolean;
  securitySettings: boolean;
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
  return { data: state.data, error: loading ? undefined : state.error, loading, reload: () => setAttempt((n) => n + 1), set: (data: T) => setState({ key: key ?? undefined, data }) };
}

const STAGES: [string, string][] = [
  ["review", "Needs review"],
  ["awaiting_payment", "Awaiting payment"],
  ["approved", "Approved"],
  ["rejected", "Rejected"],
  ["closed", "Expired or cancelled"],
  ["all", "All"],
];

const primaryBtn = "inline-flex h-10 items-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-primary/35 focus-visible:outline-none disabled:opacity-60";
const outlineBtn = "inline-flex h-10 items-center gap-2 rounded-full border px-4 text-sm font-semibold hover:bg-muted focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none disabled:opacity-60";

export function CryptoPayments() {
  const [tab, setTab] = React.useState<"queue" | "held" | "wallets">("queue");
  const options = useJson<{ switchedOn: boolean; envOn?: boolean; suspended?: boolean; options: OptionView[]; can: Can }>("/api/admin/payments/crypto/options");
  const can = options.data?.can ?? null;
  return (
    <div className="mx-auto max-w-[96rem] px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
      <Link href="/admin/payments" className="inline-flex items-center gap-1.5 text-[0.8rem] font-medium text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-3.5" aria-hidden /> Payments
      </Link>
      <header className="mt-1.5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-heading text-[1.6rem] leading-tight font-extrabold tracking-tight sm:text-[1.9rem]">Crypto payments</h1>
          <p className="mt-1 max-w-2xl text-[0.95rem] text-muted-foreground">Manual payments to Sociotix&apos;s own wallets. Every payment is checked on the blockchain by two different people before anything is credited.</p>
        </div>
        {options.data ? (
          <span className={cn("inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-bold", options.data.switchedOn ? "bg-lime/25 text-graphite dark:text-lime" : "bg-soon-soft text-soon")}>
            {options.data.switchedOn ? <CircleCheck className="size-3.5" aria-hidden /> : <ShieldAlert className="size-3.5" aria-hidden />}
            {options.data.switchedOn ? "Live" : options.data.envOn && options.data.suspended ? "Suspended in Launch controls" : "Switched off (PAYMENTS_CRYPTO_ENABLED=false)"}
          </span>
        ) : null}
      </header>

      <div role="tablist" aria-label="Crypto payments" className="mt-6 grid grid-cols-3 rounded-2xl border bg-card p-1 sm:inline-grid sm:rounded-full">
        {(
          [
            ["queue", "Verification queue", "Queue"],
            ["held", "Held funds", "Held funds"],
            ["wallets", "Receiving wallets", "Wallets"],
          ] as const
        ).map(([id, label, compact]) => (
          <button key={id} role="tab" type="button" aria-selected={tab === id} onClick={() => setTab(id)} className={cn("h-9 min-w-0 truncate rounded-xl px-2 text-[0.8rem] font-semibold transition-colors sm:rounded-full sm:px-4 sm:text-sm", tab === id ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>
            <span className="sm:hidden">{compact}</span>
            <span className="hidden sm:inline">{label}</span>
          </button>
        ))}
      </div>

      {tab === "queue" ? <Queue can={can} /> : tab === "held" ? <HeldFunds can={can} /> : <Wallets state={options} />}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Queue                                                                     */
/* -------------------------------------------------------------------------- */

function Queue({ can }: { can: Can | null }) {
  const [stage, setStage] = React.useState("review");
  const [q, setQ] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [openRef, setOpenRef] = React.useState<string | null>(null);
  const [version, setVersion] = React.useState(0);
  React.useEffect(() => {
    const t = window.setTimeout(() => (setQuery(q.trim()), setPage(1)), 250);
    return () => window.clearTimeout(t);
  }, [q]);
  const p = new URLSearchParams({ stage, page: String(page), pageSize: "20", v: String(version) });
  if (query) p.set("q", query);
  const list = useJson<{ items: Row[]; total: number; pages: number }>(`/api/admin/payments/crypto?${p}`);
  return (
    <Card className="mt-4 overflow-hidden" aria-busy={list.loading || undefined}>
      <div className="flex flex-col gap-2 p-4 sm:p-5 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <label htmlFor="cp-search" className="sr-only">
            Search crypto payments
          </label>
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input id="cp-search" type="search" value={q} maxLength={80} onChange={(e) => setQ(e.target.value)} placeholder="Search by reference, customer, email or transaction hash" className={cn(inputClass, "h-10 ps-9")} />
        </div>
        <SelectInput aria-label="Stage" value={stage} onChange={(e) => (setStage(e.target.value), setPage(1))} className="h-10 lg:w-52">
          {STAGES.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </SelectInput>
      </div>
      {list.error ? (
        <div role="alert" className="border-t px-6 py-12 text-center">
          <p className="font-semibold">Crypto payments didn&apos;t load</p>
          <p className="mt-1 text-sm text-muted-foreground">{list.error}</p>
          <button type="button" onClick={list.reload} className={cn(outlineBtn, "mt-4")}>
            <RotateCcw className="size-4" aria-hidden /> Try again
          </button>
        </div>
      ) : !list.data ? (
        <div className="space-y-2 border-t p-4 sm:p-5" aria-label="Loading crypto payments">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-14 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
          ))}
        </div>
      ) : list.data.items.length === 0 ? (
        <div className="flex flex-col items-center border-t px-6 py-14 text-center">
          <span className="grid size-12 place-items-center rounded-2xl bg-secondary text-primary" aria-hidden>
            <Wallet className="size-5" />
          </span>
          <p className="mt-4 font-heading text-lg font-bold">{stage === "review" ? "Nothing to review" : "No crypto payments here"}</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">Payments appear in the queue once a customer submits a transaction hash.</p>
        </div>
      ) : (
        <>
          <ul className="divide-y border-t" aria-label="Crypto payments">
            {list.data.items.map((r) => (
              <li key={r.reference}>
                <button type="button" onClick={() => setOpenRef(r.reference)} className={cn("grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3.5 text-start transition-colors hover:bg-muted/40 sm:px-5 lg:grid-cols-[auto_9rem_minmax(0,1fr)_11rem_9rem_10rem]", openRef === r.reference && "bg-secondary/30")}>
                  <CryptoIcon symbol={r.asset} chain={CRYPTO_OPTIONS[r.optionId].chain} className="size-9" />
                  <span className="min-w-0">
                    <span className="block font-mono text-[0.8rem] font-semibold">{r.reference}</span>
                    <span className="block text-xs text-muted-foreground lg:hidden">
                      {r.customer.name} · {r.cryptoAmount} {r.asset}
                    </span>
                  </span>
                  <span className="hidden min-w-0 lg:block">
                    <span className="block truncate text-sm font-semibold">{r.customer.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">{r.customer.email}</span>
                  </span>
                  <span className="hidden text-sm lg:block">
                    <span className="font-semibold tabular-nums">
                      {r.cryptoAmount} {r.asset}
                    </span>{" "}
                    <CryptoNetworkBadge option={{ badge: r.badge, networkLabel: r.badge }} className="ms-1 text-foreground/70" />
                  </span>
                  <span className="text-end font-heading font-bold tabular-nums lg:text-start">{cents(r.amountCents)}</span>
                  <span className="col-start-2 flex flex-wrap items-center gap-1.5 lg:col-start-auto">
                    <CryptoStageBadge stage={r.stage} />
                    {r.forOrder ? <span className="rounded-full bg-muted px-2 py-0.5 text-[0.66rem] font-bold">Order</span> : null}
                    {r.forProduct ? <span className="rounded-full bg-muted px-2 py-0.5 text-[0.66rem] font-bold">Digital product</span> : null}
                    {r.reviewsDone === 1 && r.stage === "pending_verification" ? <span className="rounded-full bg-secondary px-2 py-0.5 text-[0.66rem] font-bold">Needs 2nd review</span> : null}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {list.data.pages > 1 ? <Pagination page={page} pageCount={list.data.pages} total={list.data.total} pageSize={20} label="Crypto payment pages" onPage={setPage} /> : null}
        </>
      )}
      <PaymentSheet key={openRef ?? "none"} reference={openRef} can={can} onClose={() => setOpenRef(null)} onChanged={() => setVersion((v) => v + 1)} />
    </Card>
  );
}

function Rows({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="divide-y rounded-xl border text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="flex items-start justify-between gap-4 px-3.5 py-2.5">
          <dt className="shrink-0 text-muted-foreground">{k}</dt>
          <dd className="min-w-0 text-end font-medium break-words">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

const ext = (href: string, label: React.ReactNode) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1 font-semibold text-primary hover:underline">
    <span className="min-w-0 truncate">{label}</span> <ExternalLink className="size-3.5 shrink-0" aria-hidden />
  </a>
);

function CheckResult({ a, option }: { a: Assessment; option: Detail["option"] }) {
  const o = a.observation;
  const ok = a.verifiable && !a.issues.length;
  return (
    <section aria-label="Blockchain check" className={cn("rounded-2xl border p-4", ok ? "border-ok/40 bg-ok-soft/40" : a.verifiable ? "border-soon/40 bg-soon-soft/40" : "border-destructive/30 bg-destructive/5")}>
      <p className="flex items-center gap-2 text-sm font-bold">
        {ok ? <BadgeCheck className="size-4 text-ok" aria-hidden /> : a.verifiable ? <TriangleAlert className="size-4 text-soon" aria-hidden /> : <CircleAlert className="size-4 text-destructive" aria-hidden />}
        {ok ? "Matches the quote on the blockchain" : a.verifiable ? "Verifiable with acknowledgement" : "Can't be verified"}
      </p>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Checked {formatDateTime(a.checkedAt)} via {o.source}
      </p>
      {a.issues.length ? (
        <ul className="mt-2.5 space-y-1.5">
          {a.issues.map((i) => (
            <li key={i.code} className="flex gap-2 text-sm">
              {i.blocking ? <Ban className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden /> : <TriangleAlert className="mt-0.5 size-4 shrink-0 text-soon" aria-hidden />}
              {i.message}
            </li>
          ))}
        </ul>
      ) : null}
      {o.found ? (
        <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
          {[
            ["Confirmations", `${o.confirmations} / ${a.requiredConfirmations}`],
            ["Status", o.success === null ? "Pending" : o.success ? "Succeeded" : "Failed"],
            ["Block time", o.blockTime ? formatDateTime(o.blockTime) : "—"],
            ["Token", option.tokenContract ? "Official USDT contract" : `Native ${option.asset}`],
          ].map(([k, v]) => (
            <div key={k} className="rounded-xl bg-card px-3 py-2">
              <dt className="text-xs text-muted-foreground">{k}</dt>
              <dd className="font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </section>
  );
}

function PaymentSheet({ reference, can, onClose, onChanged }: { reference: string | null; can: Can | null; onClose: () => void; onChanged: () => void }) {
  const detail = useJson<{ payment: Detail }>(reference ? `/api/admin/payments/crypto/${encodeURIComponent(reference)}` : null);
  const d = detail.data?.payment && detail.data.payment.reference === reference ? detail.data.payment : null;
  const { guard, dialog } = useReauth();
  const [busy, setBusy] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);
  const [shotReviewed, setShotReviewed] = React.useState(false);
  const [acks, setAcks] = React.useState<string[]>([]);
  const [rejecting, setRejecting] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [note, setNote] = React.useState("");
  // Remounted per payment (key), so review state never carries over; a clock keeps "checked recently" honest.
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(t);
  }, []);

  const run = async (key: string, fn: () => Promise<void>, message: string) => {
    setBusy(key);
    setError(null);
    setDone(null);
    try {
      await fn();
      setDone(message);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(null);
    }
  };
  const post = (path: string, body: object) => api<{ payment: Detail }>(`/api/admin/payments/crypto/${encodeURIComponent(reference!)}/${path}`, { method: "POST", body: JSON.stringify(body) }).then((r) => detail.set({ payment: r.payment }));
  const check = () => run("check", () => post("check", {}).then(() => setNow(Date.now())), "Blockchain checked.");
  const record = () => run("record", () => guard(() => post("record", { screenshotReviewed: true, acknowledge: acks, note: note || undefined })), "Recorded (review 1 of 2). A different staff member must re-check and approve before anything is credited.");
  const approve = () => run("approve", () => guard(() => post("approve", { screenshotReviewed: true, acknowledge: acks, note: note || undefined })), `Approved. ${d ? cents(d.amountCents) : "The payment"} was credited${d?.order ? " and the order placed" : d?.product ? " and the product unlocked" : ""}.`);
  const reject = () => run("reject", () => guard(() => post("reject", { reason })), "Rejected. The customer sees your reason; nothing was credited.");

  const soft = d?.lastCheck?.issues.filter((i) => !i.blocking) ?? [];
  const recordedByMe = d?.reviews.some((r) => r.step === "first" && r.mine && r.decision === "approve");
  const canReview = Boolean(can?.approveDeposits) && (d?.next.id === "record" || (d?.next.id === "approve" && !recordedByMe));
  const fresh = d?.lastCheck && now - Date.parse(d.lastCheck.checkedAt) < 10 * 60_000;
  const ready = Boolean(canReview && fresh && d?.lastCheck?.verifiable && shotReviewed && soft.every((i) => acks.includes(i.code)));

  return (
    <Sheet open={Boolean(reference)} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" showCloseButton={false} className="w-full gap-0 p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-[40rem]">
        <div className="flex items-start gap-3 border-b px-5 py-4 sm:px-6">
          {d ? <CryptoIcon symbol={d.option.asset} chain={CRYPTO_OPTIONS[d.option.id].chain} className="size-10" /> : <span className="size-10 rounded-full bg-muted" aria-hidden />}
          <div className="min-w-0 flex-1">
            <SheetTitle className="font-heading text-lg leading-tight font-bold">{d ? `${d.cryptoAmount} ${d.option.asset} · ${cents(d.amountCents)}` : "Crypto payment"}</SheetTitle>
            <SheetDescription className="mt-0.5 flex flex-wrap items-center gap-2 text-sm">
              <span className="font-mono text-[0.8rem]">{reference}</span>
              {d ? <CryptoStageBadge stage={d.stage} /> : null}
              {d ? <CryptoNetworkBadge option={d.option} className="text-foreground/70" /> : null}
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
          ) : !d ? (
            <div className="space-y-3" aria-label="Loading payment">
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
                <p className="text-xs font-bold tracking-wider text-muted-foreground uppercase">Next step</p>
                <p className="mt-1 font-semibold">{d.next.label}</p>
                <p className="mt-0.5 text-sm text-muted-foreground">{d.next.explain}</p>
                {d.blockers.length ? (
                  <ul className="mt-3 space-y-1.5">
                    {d.blockers.map((b) => (
                      <li key={b} className="flex gap-2 text-sm">
                        <CircleAlert className="mt-0.5 size-4 shrink-0 text-soon" aria-hidden />
                        {b}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {!can?.approveDeposits && (d.next.id === "record" || d.next.id === "approve") ? <p className="mt-3 text-xs text-muted-foreground">Your role doesn&apos;t include “Approve deposits”, so you can review but not verify.</p> : null}
                {d.txid && can?.approveDeposits && (d.next.id === "record" || d.next.id === "approve") ? (
                  <button type="button" onClick={check} disabled={Boolean(busy)} className={cn(outlineBtn, "mt-4")}>
                    <RefreshCw className={cn("size-4", busy === "check" && "animate-spin motion-reduce:animate-none")} aria-hidden /> {busy === "check" ? "Checking the blockchain…" : d.lastCheck ? "Check the blockchain again" : "Check the blockchain"}
                  </button>
                ) : null}
              </section>

              {d.lastCheck ? <CheckResult a={d.lastCheck} option={d.option} /> : null}

              {canReview ? (
                <section aria-label="Review" className="space-y-3 rounded-2xl border p-4">
                  {!fresh ? <p className="text-sm text-muted-foreground">Run a blockchain check (within the last 10 minutes) before {d.next.id === "record" ? "recording" : "approving"}. The server checks again either way.</p> : null}
                  <label className="flex items-start gap-2.5 text-sm">
                    <input type="checkbox" checked={shotReviewed} onChange={(e) => setShotReviewed(e.target.checked)} className="mt-0.5 size-4 accent-[var(--color-primary)]" />
                    I&apos;ve looked at the customer&apos;s screenshot and it&apos;s consistent with this transaction (it&apos;s never proof on its own).
                  </label>
                  {soft.map((i) => (
                    <label key={i.code} className="flex items-start gap-2.5 text-sm">
                      <input type="checkbox" checked={acks.includes(i.code)} onChange={(e) => setAcks((a) => (e.target.checked ? [...a, i.code] : a.filter((x) => x !== i.code)))} className="mt-0.5 size-4 accent-[var(--color-primary)]" />
                      <span>
                        <span className="font-semibold">Acknowledge:</span> {i.message}
                      </span>
                    </label>
                  ))}
                  <TextInput value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Internal note (optional)" aria-label="Internal note" />
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={!ready || Boolean(busy)} onClick={d.next.id === "record" ? record : approve} className={primaryBtn}>
                      <ShieldCheck className="size-4" aria-hidden />
                      {busy === "record" ? "Recording…" : busy === "approve" ? "Approving…" : d.next.id === "record" ? "Record payment (1 of 2)" : `Approve and credit ${cents(d.amountCents)}`}
                    </button>
                    <button type="button" onClick={() => setRejecting((v) => !v)} className={cn(outlineBtn, "text-destructive hover:bg-destructive/5")}>
                      <Ban className="size-4" aria-hidden /> Reject
                    </button>
                  </div>
                </section>
              ) : can?.approveDeposits && d.next.id === "wait_for_customer" ? (
                <button type="button" onClick={() => setRejecting((v) => !v)} className={cn(outlineBtn, "text-destructive hover:bg-destructive/5")}>
                  <Ban className="size-4" aria-hidden /> Reject request
                </button>
              ) : null}

              {rejecting ? (
                <section aria-label="Reject" className="space-y-2.5 rounded-2xl border border-destructive/30 p-4">
                  <label htmlFor="cp-reason" className="text-sm font-semibold">
                    Reason (shown to the customer)
                  </label>
                  <TextArea id="cp-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} rows={3} placeholder="For example: underpaid by 0.50 USDT; please contact support to resolve the difference." />
                  <button type="button" disabled={reason.trim().length < 10 || Boolean(busy)} onClick={reject} className={cn(primaryBtn, "bg-destructive hover:bg-destructive/90")}>
                    {busy === "reject" ? "Rejecting…" : "Reject payment"}
                  </button>
                </section>
              ) : null}

              {error ? (
                <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-sm">
                  {error}
                </p>
              ) : null}

              <section aria-label="Payment">
                <h3 className="mb-2 text-sm font-bold">Payment</h3>
                <Rows
                  rows={[
                    ["Expected", `${d.cryptoAmount} ${d.option.asset} (${cents(d.amountCents)})`],
                    ["Network", d.option.networkLabel],
                    ["Receiving address", ext(d.addressExplorerUrl, <span className="font-mono text-[0.78rem]">{d.address}</span>)],
                    ...(!d.addressStillCurrent ? ([["Note", "This wallet's address has changed since the quote; verify against the address above."]] as [string, string][]) : []),
                    ...(d.option.tokenContract ? ([["Token contract", <span key="c" className="font-mono text-[0.78rem]">{d.option.tokenContract}</span>]] as [string, React.ReactNode][]) : []),
                    ["Transaction", d.txid && d.txExplorerUrl ? ext(d.txExplorerUrl, <span className="font-mono text-[0.78rem]">{short(d.txid)}</span>) : "Not submitted yet"],
                    ...(d.otherNetworkExplorerUrl ? ([["Wrong-network check", ext(d.otherNetworkExplorerUrl, d.option.networkLabel.startsWith("BNB") ? "Look up on Etherscan" : "Look up on BscScan")]] as [string, React.ReactNode][]) : []),
                    ["Rate", `${Number(d.rateUsd).toLocaleString("en-US", { maximumFractionDigits: 6 })} USD per ${d.option.asset} · ${d.rateSources.map((s) => s.name).join(", ")}`],
                    ["Quoted", `${formatDateTime(d.quotedAt)} · held until ${formatDateTime(d.quoteExpiresAt)}`],
                    ["Submitted", d.submittedAt ? formatDateTime(d.submittedAt) : "—"],
                    ...(d.statusReason ? ([["Reason shown to customer", d.statusReason]] as [string, string][]) : []),
                  ]}
                />
                {d.duplicates.length ? (
                  <p className="mt-2 flex gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm">
                    <ShieldAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
                    Same transaction claimed on {d.duplicates.map((x) => `${x.reference} (${x.status}${x.sameCustomer ? ", same customer" : ", another customer"})`).join(", ")}.
                  </p>
                ) : null}
              </section>

              {d.screenshot ? (
                <section aria-label="Screenshot">
                  <h3 className="mb-2 text-sm font-bold">Customer screenshot</h3>
                  <a href={d.screenshot.url} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-xl border bg-muted/30">
                    {/* eslint-disable-next-line @next/next/no-img-element -- private, staff-only image served by an authenticated route */}
                    <img src={d.screenshot.url} alt="Payment screenshot submitted by the customer" width={d.screenshot.width} height={d.screenshot.height} className="max-h-96 w-full object-contain" />
                  </a>
                  {d.screenshot.reusedOn.length ? <p className="mt-2 text-sm text-destructive">The identical image was also submitted on {d.screenshot.reusedOn.join(", ")}.</p> : null}
                </section>
              ) : null}

              {d.order ? (
                <section aria-label="Order">
                  <h3 className="mb-2 text-sm font-bold">Order paid by this payment</h3>
                  <Rows
                    rows={[
                      ["Service", `${d.order.serviceName} · ${d.order.platformName}`],
                      ["Quantity", d.order.quantity.toLocaleString("en-US")],
                      ["Link", d.order.link ?? "—"],
                      ["Outcome", d.order.outcome === "placed" ? `Placed${d.order.reference ? ` · ${d.order.reference}` : ""}` : d.order.outcome === "not_placed" ? `Not placed: ${d.order.outcomeReason ?? ""}` : "Placed when approved"],
                    ]}
                  />
                </section>
              ) : null}

              {d.product ? (
                <section aria-label="Digital product">
                  <h3 className="mb-2 text-sm font-bold">Digital product paid by this payment</h3>
                  <Rows
                    rows={[
                      ["Product", d.product.title],
                      ["Price", cents(d.product.priceCents)],
                      ["Outcome", d.product.outcome === "placed" ? `Unlocked${d.product.reference ? ` · ${d.product.reference}` : ""}` : d.product.outcome === "not_placed" ? `Not unlocked: ${d.product.outcomeReason ?? ""}` : "Unlocked when approved"],
                    ]}
                  />
                </section>
              ) : null}

              <section aria-label="Customer">
                <h3 className="mb-2 text-sm font-bold">Customer</h3>
                <Rows rows={[["Name", `${d.customer.name} · ${d.customer.publicRef}`], ["Email", d.customer.email]]} />
              </section>

              {d.reviews.length ? (
                <section aria-label="Reviews">
                  <h3 className="mb-2 text-sm font-bold">Reviews</h3>
                  <ol className="space-y-2">
                    {d.reviews.map((r) => (
                      <li key={`${r.step}-${r.decidedAt}`} className="rounded-xl border px-3.5 py-2.5 text-sm">
                        <p className="font-semibold">
                          {r.step === "first" ? "Review 1" : "Review 2"} · {r.decision === "approve" ? "Approved" : "Rejected"} by {r.by}
                          {r.mine ? " (you)" : ""}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {formatDateTime(r.decidedAt)}
                          {typeof r.evidence.confirmations === "number" ? ` · ${r.evidence.confirmations} confirmations` : ""}
                        </p>
                      </li>
                    ))}
                  </ol>
                </section>
              ) : null}
              {d.ledgerEntry ? <p className="text-xs text-muted-foreground">Ledger: {d.ledgerEntry.kind} posted {formatDateTime(d.ledgerEntry.postedAt)}.</p> : null}
            </>
          )}
        </div>
        {dialog}
      </SheetContent>
    </Sheet>
  );
}

/* -------------------------------------------------------------------------- */
/*  Held funds                                                                */
/* -------------------------------------------------------------------------- */

interface HeldItem {
  id: string;
  chain: string;
  networkLabel: string;
  asset: string | null;
  reason: string;
  reasonLabel: string;
  received: string | null;
  held: string | null;
  usdCents: number | null;
  status: "open" | "returned" | "credited";
  txid: string;
  explorerUrl: string;
  resolutionTxid: string | null;
  resolutionExplorerUrl: string | null;
  recordedAt: string;
  resolvedAt: string | null;
  depositRef: string | null;
  customerRef: string | null;
  note: string | null;
  resolutionNote: string | null;
  recordedBy: string;
  resolvedBy: string | null;
  recordedByMe: boolean;
}
type HeldList = { open: { count: number; usdCents: number; unvalued: number }; switchedOn: boolean; items: HeldItem[] };

function HeldFunds({ can }: { can: Can | null }) {
  const [status, setStatus] = React.useState<"open" | "resolved" | "all">("open");
  const list = useJson<HeldList>(`/api/admin/payments/crypto/held?status=${status}`);
  const [recording, setRecording] = React.useState(false);
  const o = list.data?.open;
  return (
    <div className="mt-4 space-y-4">
      <p className="flex max-w-3xl gap-2 text-sm text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
        Crypto that reached our wallets but wasn&apos;t credited in full — an overpayment&apos;s excess, an underpayment, a late or rejected payment, the wrong coin, or a transfer with no matching payment. It&apos;s owed back: a second person returns it on-chain or credits it to the customer&apos;s balance. Reconciliation lists every open item.
      </p>
      <dl className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-3">
        {[
          ["Open items", o ? String(o.count) : "—"],
          ["Held (USD value)", o ? cents(o.usdCents) : "—"],
          ["Without a USD value", o ? String(o.unvalued) : "—"],
        ].map(([k, v]) => (
          <div key={k} className="rounded-2xl border bg-card p-4">
            <dt className="text-[0.8rem] font-semibold text-muted-foreground">{k}</dt>
            <dd className="mt-1.5 font-heading text-[1.4rem] leading-none font-extrabold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-center gap-2">
        <SelectInput aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} className="h-10 w-44">
          <option value="open">Open</option>
          <option value="resolved">Resolved</option>
          <option value="all">All</option>
        </SelectInput>
        {can?.approveDeposits ? (
          <button type="button" onClick={() => setRecording((v) => !v)} className={outlineBtn}>
            <Wallet className="size-4" aria-hidden /> Record a transfer
          </button>
        ) : null}
      </div>
      {recording ? <RecordTransfer onDone={(next) => (setRecording(false), list.set(next))} /> : null}
      {list.error ? (
        <Card role="alert" className="px-6 py-10 text-center text-sm">
          {list.error}
        </Card>
      ) : !list.data ? (
        <div className="h-40 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" aria-label="Loading held funds" />
      ) : list.data.items.length === 0 ? (
        <Card className="flex flex-col items-center px-6 py-12 text-center">
          <CircleCheck className="size-6 text-ok" aria-hidden />
          <p className="mt-3 font-heading text-lg font-bold">{status === "open" ? "Nothing held" : "No held funds yet"}</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">Every crypto payment received so far has been credited in full.</p>
        </Card>
      ) : (
        <ul className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {list.data.items.map((h) => (
            <HeldCard key={`${h.id}-${h.status}`} h={h} can={can} onChanged={list.set} />
          ))}
        </ul>
      )}
    </div>
  );
}

function RecordTransfer({ onDone }: { onDone: (next: HeldList) => void }) {
  const { guard, dialog } = useReauth();
  const [optionId, setOptionId] = React.useState<CryptoOptionId>("usdt_trc20");
  const [txid, setTxid] = React.useState("");
  const [customerRef, setCustomerRef] = React.useState("");
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await guard(async () => onDone(await api<HeldList>("/api/admin/payments/crypto/held", { method: "POST", body: JSON.stringify({ optionId, txid, note, ...(customerRef.trim() ? { customerRef: customerRef.trim() } : {}) }) })));
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="space-y-3 p-4 sm:p-5">
      <p className="font-semibold">Record a transfer with no matching payment</p>
      <p className="text-sm text-muted-foreground">For example USDT sent on Ethereum to our shared EVM address, or a payment submitted after its request expired. It&apos;s checked on the blockchain and valued at a fresh rate.</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <SelectInput aria-label="Coin and network" value={optionId} onChange={(e) => setOptionId(e.target.value as CryptoOptionId)} className="h-10">
          {CRYPTO_OPTION_IDS.map((id) => (
            <option key={id} value={id}>
              {CRYPTO_OPTIONS[id].asset} · {CRYPTO_OPTIONS[id].networkLabel}
            </option>
          ))}
        </SelectInput>
        <TextInput value={customerRef} onChange={(e) => setCustomerRef(e.target.value)} placeholder="Customer reference (CUS-…), if known" aria-label="Customer reference" />
      </div>
      <TextInput value={txid} onChange={(e) => setTxid(e.target.value)} placeholder="Transaction hash" aria-label="Transaction hash" spellCheck={false} className="font-mono text-[0.82rem]" />
      <TextArea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={400} placeholder="Where it came from (at least 10 characters)" aria-label="Note" />
      {error ? <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">{error}</p> : null}
      <button type="button" disabled={busy || txid.trim().length < 64 || note.trim().length < 10} onClick={submit} className={primaryBtn}>
        {busy ? "Checking the blockchain…" : "Check and record"}
      </button>
      {dialog}
    </Card>
  );
}

function HeldCard({ h, can, onChanged }: { h: HeldItem; can: Can | null; onChanged: (next: HeldList) => void }) {
  const { guard, dialog } = useReauth();
  const [mode, setMode] = React.useState<"none" | "credit" | "return">("none");
  const [customerRef, setCustomerRef] = React.useState("");
  const [txid, setTxid] = React.useState("");
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const canResolve = h.status === "open" && Boolean(can?.approveDeposits) && !h.recordedByMe;
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = mode === "credit" ? { action: "credit", note, ...(customerRef.trim() ? { customerRef: customerRef.trim() } : {}) } : { action: "return", txid, note };
      await guard(async () => onChanged(await api<HeldList>(`/api/admin/payments/crypto/held/${h.id}/resolve`, { method: "POST", body: JSON.stringify(body) })));
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };
  const tone = h.status === "open" ? "bg-soon-soft text-soon" : "bg-lime/25 text-graphite dark:text-lime";
  return (
    <li className="rounded-2xl border bg-card p-4">
      <div className="flex items-start gap-3">
        {h.asset ? <CryptoIcon symbol={h.asset} chain={h.chain} className="size-9" /> : <span className="grid size-9 place-items-center rounded-full bg-muted" aria-hidden><TriangleAlert className="size-4" /></span>}
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{h.reasonLabel}</p>
          <p className="text-sm text-muted-foreground">
            {h.held ?? "—"}
            {h.usdCents ? ` · ≈ ${cents(h.usdCents)}` : " · no USD value"} · {h.networkLabel}
          </p>
        </div>
        <span className={cn("inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-[0.7rem] font-bold", tone)}>{h.status === "open" ? "Open" : h.status === "credited" ? "Credited" : "Returned"}</span>
      </div>
      <dl className="mt-3 space-y-1 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Transaction</dt>
          <dd className="min-w-0">{ext(h.explorerUrl, <span className="font-mono text-[0.78rem]">{short(h.txid)}</span>)}</dd>
        </div>
        {h.depositRef || h.customerRef ? (
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Payment · customer</dt>
            <dd className="font-mono text-[0.78rem]">{[h.depositRef, h.customerRef].filter(Boolean).join(" · ")}</dd>
          </div>
        ) : null}
        <div className="flex justify-between gap-3">
          <dt className="text-muted-foreground">Recorded</dt>
          <dd className="text-end">{formatDateTime(h.recordedAt)} by {h.recordedBy}</dd>
        </div>
        {h.resolvedAt ? (
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">Resolved</dt>
            <dd className="text-end">
              {formatDateTime(h.resolvedAt)} by {h.resolvedBy}
              {h.resolutionExplorerUrl ? <> · {ext(h.resolutionExplorerUrl, "return tx")}</> : null}
            </dd>
          </div>
        ) : null}
        {h.note ? <p className="pt-1 text-xs text-muted-foreground">{h.note}</p> : null}
      </dl>
      {canResolve ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {h.usdCents ? (
            <button type="button" onClick={() => setMode(mode === "credit" ? "none" : "credit")} className={outlineBtn}>
              Credit to balance
            </button>
          ) : null}
          <button type="button" onClick={() => setMode(mode === "return" ? "none" : "return")} className={outlineBtn}>
            Mark returned on-chain
          </button>
        </div>
      ) : h.status === "open" && h.recordedByMe ? (
        <p className="mt-3 text-xs text-muted-foreground">You recorded these funds, so a different staff member must resolve them.</p>
      ) : null}
      {mode !== "none" ? (
        <div className="mt-3 space-y-2 rounded-xl border p-3">
          {mode === "credit" && !h.customerRef ? <TextInput value={customerRef} onChange={(e) => setCustomerRef(e.target.value)} placeholder="Customer reference (CUS-…)" aria-label="Customer reference" /> : null}
          {mode === "return" ? <TextInput value={txid} onChange={(e) => setTxid(e.target.value)} placeholder="Hash of the transaction that returned the funds" aria-label="Return transaction hash" spellCheck={false} className="font-mono text-[0.82rem]" /> : null}
          <TextArea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={400} placeholder={mode === "credit" ? "Why it's credited (e.g. customer asked by email)" : "Where it was returned to"} aria-label="Note" />
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          <button type="button" disabled={busy || note.trim().length < 10 || (mode === "return" && txid.trim().length < 64)} onClick={submit} className={primaryBtn}>
            {busy ? "Saving…" : mode === "credit" ? `Credit ${h.usdCents ? cents(h.usdCents) : ""}` : "Record the return"}
          </button>
        </div>
      ) : null}
      {dialog}
    </li>
  );
}

/* -------------------------------------------------------------------------- */
/*  Receiving wallets                                                         */
/* -------------------------------------------------------------------------- */

function Wallets({ state }: { state: ReturnType<typeof useJson<{ switchedOn: boolean; options: OptionView[]; can: Can }>> }) {
  if (state.error)
    return (
      <Card role="alert" className="mt-4 px-6 py-12 text-center">
        <p className="font-semibold">Wallets didn&apos;t load</p>
        <p className="mt-1 text-sm text-muted-foreground">{state.error}</p>
      </Card>
    );
  if (!state.data)
    return (
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2" aria-label="Loading wallets">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-56 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />
        ))}
      </div>
    );
  const { options, can } = state.data;
  return (
    <>
      <p className="mt-4 flex max-w-3xl gap-2 text-sm text-muted-foreground">
        <KeyRound className="mt-0.5 size-4 shrink-0" aria-hidden />A wallet goes live only when its address is confirmed by a second person, its ownership is verified, it&apos;s enabled here, and crypto payments are switched on for the deployment. Changing an address switches it off again.
      </p>
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        {options.map((o) => (
          <WalletCard key={`${o.id}-${o.address}-${o.enabled}-${Boolean(o.confirmed)}-${Boolean(o.ownership)}`} o={o} can={can} onChanged={(next) => state.set({ ...state.data!, ...next, can })} />
        ))}
      </div>
    </>
  );
}

function Chip({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <span className={cn("inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[0.7rem] font-bold", ok ? "bg-lime/25 text-graphite dark:text-lime" : "bg-muted text-muted-foreground")}>
      {ok ? <CircleCheck className="size-3.5" aria-hidden /> : <Clock3 className="size-3.5" aria-hidden />}
      {children}
    </span>
  );
}

function WalletCard({ o, can, onChanged }: { o: OptionView; can: Can; onChanged: (next: { switchedOn: boolean; options: OptionView[] }) => void }) {
  const { guard, dialog } = useReauth();
  const [mode, setMode] = React.useState<"none" | "address" | "confirm" | "ownership" | "settings">("none");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [address, setAddress] = React.useState("");
  const [method, setMethod] = React.useState("signed_message");
  const [evidence, setEvidence] = React.useState("");
  const [attest, setAttest] = React.useState(false);
  const [minUsd, setMinUsd] = React.useState(String(o.minCents / 100));
  const [maxUsd, setMaxUsd] = React.useState(String(o.maxCents / 100));
  const [confs, setConfs] = React.useState(String(o.confirmations));

  const send = async (path: string, body: object) => {
    setBusy(true);
    setError(null);
    try {
      await guard(async () => {
        const res = await api<{ switchedOn: boolean; options: OptionView[] }>(`/api/admin/payments/crypto/options/${o.id}/${path}`, { method: "POST", body: JSON.stringify(body) });
        setMode("none");
        onChanged(res);
      });
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="flex flex-col p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <CryptoIcon symbol={o.asset} chain={CRYPTO_OPTIONS[o.id].chain} className="size-11" />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 font-heading text-lg font-bold">
            {o.asset} <CryptoNetworkBadge option={o} className="text-foreground/70" />
          </p>
          <p className="text-sm text-muted-foreground">{o.networkLabel}</p>
        </div>
        <span className={cn("inline-flex h-7 items-center rounded-full px-3 text-xs font-bold", o.live ? "bg-lime/25 text-graphite dark:text-lime" : o.enabled ? "bg-secondary text-secondary-foreground" : "bg-muted text-muted-foreground")}>{o.live ? "Live" : o.enabled ? "Enabled · deployment off" : "Off"}</span>
      </div>

      <div className="mt-4 rounded-xl border bg-muted/25 p-3">
        <p className="text-xs font-semibold text-muted-foreground">Receiving address</p>
        <p className="mt-1 font-mono text-[0.82rem] font-semibold break-all">{o.address}</p>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <a href={o.explorerUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold text-primary hover:underline">
            View on explorer <ExternalLink className="size-3" aria-hidden />
          </a>
          <span>
            Set {formatDateTime(o.addressSetAt)} by {o.addressSetBy}
          </span>
        </p>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        <Chip ok={o.addressValid}>Checksum valid</Chip>
        <Chip ok={Boolean(o.confirmed)}>{o.confirmed ? `Confirmed by ${o.confirmed.by}` : "Not confirmed"}</Chip>
        <Chip ok={Boolean(o.ownership)}>{o.ownership ? `Ownership verified by ${o.ownership.by}` : "Ownership not verified"}</Chip>
      </div>

      <dl className="mt-3 grid grid-cols-3 gap-2 text-sm">
        {[
          ["Minimum", cents(o.minCents)],
          ["Maximum", cents(o.maxCents)],
          ["Confirmations", String(o.confirmations)],
        ].map(([k, v]) => (
          <div key={k} className="rounded-xl border px-3 py-2">
            <dt className="text-xs text-muted-foreground">{k}</dt>
            <dd className="font-semibold tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>

      {o.blockers.length && !o.live ? (
        <ul className="mt-3 space-y-1">
          {o.blockers.map((b) => (
            <li key={b} className="flex gap-2 text-xs text-muted-foreground">
              <CircleAlert className="mt-px size-3.5 shrink-0 text-soon" aria-hidden />
              {b}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-2">
        {!o.confirmed && can.approveDeposits && !o.addressSetByMe ? (
          <button type="button" onClick={() => setMode("confirm")} className={outlineBtn}>
            <BadgeCheck className="size-4" aria-hidden /> Confirm address
          </button>
        ) : null}
        {!o.ownership && can.securitySettings ? (
          <button type="button" onClick={() => setMode("ownership")} className={outlineBtn}>
            <KeyRound className="size-4" aria-hidden /> Verify ownership
          </button>
        ) : null}
        {can.manage ? (
          <button type="button" onClick={() => setMode("settings")} className={outlineBtn}>
            Limits &amp; availability
          </button>
        ) : null}
        {can.securitySettings ? (
          <button type="button" onClick={() => setMode("address")} className={cn(outlineBtn, "text-muted-foreground")}>
            Change address
          </button>
        ) : null}
      </div>

      {mode === "confirm" ? (
        <div className="mt-3 space-y-2 rounded-xl border p-3">
          <label htmlFor={`conf-${o.id}`} className="text-sm font-semibold">
            Paste the address from the wallet itself (not from this page)
          </label>
          <TextInput id={`conf-${o.id}`} value={address} onChange={(e) => setAddress(e.target.value)} spellCheck={false} className="font-mono text-[0.82rem]" />
          <button type="button" disabled={busy || address.trim().length < 20} onClick={() => send("confirm", { address })} className={primaryBtn}>
            {busy ? "Confirming…" : "Confirm it matches"}
          </button>
        </div>
      ) : null}
      {mode === "ownership" ? (
        <div className="mt-3 space-y-2 rounded-xl border p-3">
          <SelectInput aria-label="Evidence type" value={method} onChange={(e) => setMethod(e.target.value)} className="h-10">
            <option value="signed_message">Signed a message with this wallet</option>
            <option value="outgoing_test_transfer">Sent a test transfer out of this wallet</option>
            <option value="custody_statement">Custodian / exchange account statement</option>
          </SelectInput>
          <TextArea value={evidence} onChange={(e) => setEvidence(e.target.value)} rows={3} maxLength={400} placeholder="What you checked, e.g. the signed text and where it was verified, or the test transfer's hash." aria-label="Evidence" />
          <p className="flex gap-1.5 text-xs text-destructive">
            <ShieldAlert className="mt-px size-3.5 shrink-0" aria-hidden /> Never enter a private key, seed phrase or recovery phrase.
          </p>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={attest} onChange={(e) => setAttest(e.target.checked)} className="mt-0.5 size-4" />I checked this myself, and Sociotix controls this wallet.
          </label>
          <button type="button" disabled={busy || evidence.trim().length < 10 || !attest} onClick={() => send("ownership", { method, evidence, attest: true })} className={primaryBtn}>
            {busy ? "Saving…" : "Record ownership verification"}
          </button>
        </div>
      ) : null}
      {mode === "settings" ? (
        <div className="mt-3 space-y-2 rounded-xl border p-3">
          <div className="grid grid-cols-3 gap-2">
            <label className="text-xs font-semibold">
              Min (USD)
              <TextInput inputMode="decimal" value={minUsd} onChange={(e) => setMinUsd(e.target.value)} className="mt-1" />
            </label>
            <label className="text-xs font-semibold">
              Max (USD)
              <TextInput inputMode="decimal" value={maxUsd} onChange={(e) => setMaxUsd(e.target.value)} className="mt-1" />
            </label>
            <label className="text-xs font-semibold">
              Confirmations
              <TextInput inputMode="numeric" value={confs} onChange={(e) => setConfs(e.target.value)} className="mt-1" />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">
            {o.networkLabel}: {o.confirmationBounds.min}–{o.confirmationBounds.max} confirmations.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => send("settings", { minCents: Math.round(Number(minUsd) * 100), maxCents: Math.round(Number(maxUsd) * 100), confirmations: Number(confs) })} className={outlineBtn}>
              Save limits
            </button>
            <button type="button" disabled={busy || (!o.enabled && !o.canEnable)} onClick={() => send("settings", { enabled: !o.enabled })} className={o.enabled ? outlineBtn : primaryBtn}>
              {o.enabled ? "Switch off" : "Enable this wallet"}
            </button>
          </div>
        </div>
      ) : null}
      {mode === "address" ? (
        <div className="mt-3 space-y-2 rounded-xl border border-soon/40 p-3">
          <p className="text-xs text-muted-foreground">The new address is checked (checksum) and the wallet switches off until a different person confirms it and ownership is verified again.</p>
          <TextInput value={address} onChange={(e) => setAddress(e.target.value)} spellCheck={false} placeholder="New receiving address" className="font-mono text-[0.82rem]" aria-label="New receiving address" />
          <button type="button" disabled={busy || address.trim().length < 20} onClick={() => send("address", { address })} className={primaryBtn}>
            {busy ? "Saving…" : "Replace address"}
          </button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
          {error}
        </p>
      ) : null}
      {dialog}
    </Card>
  );
}
