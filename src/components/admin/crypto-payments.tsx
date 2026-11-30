"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { BadgeCheck, Ban, Check, PencilLine, Zap, ChevronDown, CircleAlert, CircleCheck, Clock3, Copy, CreditCard, ExternalLink, KeyRound, Landmark, Lock, Power, RefreshCw, RotateCcw, Search, ShieldAlert, ShieldCheck, TriangleAlert, Wallet, X } from "lucide-react";
import { CryptoNetworkBadge, CryptoStageBadge } from "@/components/dashboard/crypto-checkout";
import { Pagination } from "@/components/dashboard/shared";
import { CryptoIcon } from "@/components/dashboard/wallet-ui";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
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
  needsSecondPerson?: boolean;
  confirmed: { at: string; by: string } | null;
  ownership: { at: string; by: string; evidence: string | null } | null;
  canEnable: boolean;
  blockers: string[];
}
interface Can {
  manage: boolean;
  approveDeposits: boolean;
  securitySettings: boolean;
  /** Active owner: may change an address and turn it on alone. */
  owner?: boolean;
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

type Tab = "crypto" | "held" | "wallets" | "ledger";
type StageCounts = { review: number; awaiting_payment: number; approved: number; rejected: number; closed: number; all: number };
type QueueData = { items: Row[]; total: number; pages: number; counts?: StageCounts; approvedCents?: number };
type OptionsData = { switchedOn: boolean; envOn?: boolean; suspended?: boolean; options: OptionView[]; can: Can };

const TABS: { id: Exclude<Tab, "wallets">; label: string; short: string }[] = [
  { id: "crypto", label: "Crypto payments", short: "Payments" },
  { id: "held", label: "Held funds", short: "Held" },
  { id: "ledger", label: "Deposits & reconciliation", short: "Ledger" },
];

/**
 * Payments workspace: one page for the crypto verification queue, held funds, receiving wallets and the deposit
 * ledger. `ledger` renders the deposit list, payment methods and reconciliation (passed in, to keep that module separate).
 */
export function PaymentsWorkspace({ ledger }: { ledger: React.ReactNode }) {
  const params = useSearchParams();
  const pathname = usePathname();
  const [tab, setTab] = React.useState<Tab>(() => {
    const t = params.get("tab");
    if (t === "held" || t === "ledger") return t;
    // Older links (reports, Overview) point at a deposit or a deposit status: that's the ledger tab.
    return params.get("deposit") || params.get("status") ? "ledger" : "crypto";
  });
  const [stage, setStage] = React.useState(() => (STAGES.some(([v]) => v === params.get("stage")) ? params.get("stage")! : "review"));
  const [version, setVersion] = React.useState(0);
  const options = useJson<OptionsData>("/api/admin/payments/crypto/options");
  const totals = useJson<QueueData>(`/api/admin/payments/crypto?stage=all&pageSize=1&v=${version}`);
  const held = useJson<{ open: { count: number; usdCents: number } }>(`/api/admin/payments/crypto/held?status=open&v=${version}`);
  const can = options.data?.can ?? null;

  // The tab lives in the URL, so a link (and a refresh) opens the same place.
  React.useEffect(() => {
    const u = new URLSearchParams(window.location.search);
    if (tab === "crypto" || tab === "wallets") u.delete("tab");
    else u.set("tab", tab);
    const qs = u.toString();
    window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
  }, [tab, pathname]);

  const c = totals.data?.counts;
  const live = options.data?.options.filter((o) => o.live).length ?? 0;
  const go = (t: Tab, s?: string) => {
    // Payment methods are always on screen: jump to them; everything else is a tab below.
    if (t === "wallets") return document.getElementById("payment-methods")?.scrollIntoView({ behavior: "smooth", block: "start" });
    setTab(t);
    if (s) setStage(s);
    requestAnimationFrame(() => document.getElementById("payment-lists")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  // Links to ?tab=wallets (older pages) scroll to the methods once they've loaded.
  const wantMethods = React.useRef(params.get("tab") === "wallets");
  React.useEffect(() => {
    if (!wantMethods.current || !options.data) return;
    wantMethods.current = false;
    requestAnimationFrame(() => document.getElementById("payment-methods")?.scrollIntoView({ block: "start" }));
  }, [options.data]);
  const tiles: { label: string; value: string | null; note: string; tone?: "attention" | "ok"; onClick: () => void }[] = [
    { label: "Needs review", value: c ? String(c.review) : null, note: "Submitted, waiting for verification", tone: c?.review ? "attention" : undefined, onClick: () => go("crypto", "review") },
    { label: "Awaiting payment", value: c ? String(c.awaiting_payment) : null, note: "Quoted, no transaction yet", onClick: () => go("crypto", "awaiting_payment") },
    { label: "Approved", value: c ? String(c.approved) : null, note: totals.data ? `${cents(totals.data.approvedCents ?? 0)} credited` : "", tone: "ok", onClick: () => go("crypto", "approved") },
    { label: "Rejected", value: c ? String(c.rejected) : null, note: "Nothing credited", onClick: () => go("crypto", "rejected") },
    { label: "Held funds", value: held.data ? String(held.data.open.count) : null, note: held.data ? `${cents(held.data.open.usdCents)} to return or credit` : "", tone: held.data?.open.count ? "attention" : undefined, onClick: () => go("held") },
    { label: "Crypto wallets ON", value: options.data ? `${live} of ${options.data.options.length}` : null, note: options.data?.switchedOn ? "Manual crypto networks" : "Crypto is switched off on the server", tone: options.data && (!options.data.switchedOn || !live) ? "attention" : "ok", onClick: () => go("wallets") },
  ];

  return (
    <div className="mx-auto max-w-[96rem] px-4 py-6 sm:px-6 sm:py-8 lg:px-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[0.8rem] font-medium text-muted-foreground">Finance</p>
          <h1 className="mt-1.5 font-heading text-[1.6rem] leading-tight font-extrabold tracking-tight sm:text-[1.9rem]">Payments</h1>
          <p className="mt-1 max-w-2xl text-[0.95rem] text-muted-foreground">Verify crypto payments, manage receiving wallets and check the ledger. Every payment is checked on the blockchain by two different people before anything is credited.</p>
        </div>
        {options.data ? (
          <span className={cn("inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-bold", options.data.switchedOn ? "bg-ok-soft text-ok" : "bg-soon-soft text-soon")}>
            {options.data.switchedOn ? <CircleCheck className="size-3.5" aria-hidden /> : <ShieldAlert className="size-3.5" aria-hidden />}
            {options.data.switchedOn ? "Crypto payments live" : options.data.envOn && options.data.suspended ? "Crypto suspended in Launch controls" : "Crypto switched off on the server"}
          </span>
        ) : null}
      </header>

      {options.data && !options.data.switchedOn ? (
        <div role="status" className="mt-4 flex gap-3 rounded-2xl border border-soon/30 bg-soon-soft/60 p-4 text-sm">
          <ShieldAlert className="mt-0.5 size-5 shrink-0 text-soon" aria-hidden />
          <div>
            <p className="font-semibold">Customers can&apos;t see crypto payments right now, even for enabled wallets.</p>
            <p className="mt-0.5 text-foreground/80">
              {options.data.envOn && options.data.suspended ? (
                <>
                  Crypto is suspended. Resume it in{" "}
                  <Link href="/admin/launch" className="font-semibold underline underline-offset-2">
                    Launch controls
                  </Link>
                  .
                </>
              ) : (
                "The server setting PAYMENTS_CRYPTO_ENABLED is off. It's changed on the server (see the activation checklist), not here."
              )}
            </p>
          </div>
        </div>
      ) : null}

      <ul className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6" aria-label="Payment summary">
        {tiles.map((t) => (
          <li key={t.label}>
            <button
              type="button"
              onClick={t.onClick}
              className={cn(
                "flex h-full w-full flex-col items-start rounded-2xl border bg-card p-3.5 text-start transition-colors hover:border-primary/30 hover:bg-muted/30 focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none",
                t.tone === "attention" && "border-soon/40 bg-soon-soft/40",
              )}
            >
              <span className="text-xs font-semibold text-muted-foreground">{t.label}</span>
              {t.value === null ? (
                <span className="mt-2 h-7 w-12 animate-pulse rounded bg-muted motion-reduce:animate-none" aria-hidden />
              ) : (
                <span className={cn("mt-1 font-heading text-[1.5rem] leading-tight font-extrabold tabular-nums", t.tone === "attention" && "text-soon")}>{t.value}</span>
              )}
              <span className="mt-0.5 text-[0.72rem] leading-snug text-muted-foreground">{t.note || " "}</span>
            </button>
          </li>
        ))}
      </ul>

      <Wallets state={options} />

      <h2 id="payment-lists" className="mt-8 scroll-mt-24 font-heading text-lg font-bold">
        Payments
      </h2>
      <div role="tablist" aria-label="Payments" className="no-scrollbar mt-3 flex gap-1 overflow-x-auto rounded-2xl border bg-card p-1 sm:inline-flex sm:rounded-full">
        {TABS.map((t) => (
          <button key={t.id} role="tab" type="button" aria-selected={tab === t.id} onClick={() => setTab(t.id)} className={cn("h-9 shrink-0 rounded-xl px-3.5 text-sm font-semibold whitespace-nowrap transition-colors sm:rounded-full sm:px-4", tab === t.id ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}>
            <span className="sm:hidden">{t.short}</span>
            <span className="hidden sm:inline">{t.label}</span>
            {t.id === "crypto" && c?.review ? <span className={cn("ms-1.5 inline-grid h-5 min-w-5 place-items-center rounded-full px-1 text-[0.68rem] font-bold", tab === t.id ? "bg-background/20" : "bg-soon-soft text-soon")}>{c.review}</span> : null}
            {t.id === "held" && held.data?.open.count ? <span className={cn("ms-1.5 inline-grid h-5 min-w-5 place-items-center rounded-full px-1 text-[0.68rem] font-bold", tab === t.id ? "bg-background/20" : "bg-soon-soft text-soon")}>{held.data.open.count}</span> : null}
          </button>
        ))}
      </div>

      {tab === "held" ? <HeldFunds can={can} /> : tab === "ledger" ? <div className="mt-4">{ledger}</div> : <Queue can={can} stage={stage} setStage={setStage} onChanged={() => setVersion((v) => v + 1)} />}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Queue                                                                     */
/* -------------------------------------------------------------------------- */

const NETWORKS: [string, string][] = [["", "All networks"], ...CRYPTO_OPTION_IDS.map((id) => [id, `${CRYPTO_OPTIONS[id].asset} · ${CRYPTO_OPTIONS[id].badge}`] as [string, string])];

function Queue({ can, stage, setStage, onChanged }: { can: Can | null; stage: string; setStage: (s: string) => void; onChanged: () => void }) {
  const [q, setQ] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [option, setOption] = React.useState("");
  const [page, setPage] = React.useState(1);
  const [openRef, setOpenRef] = React.useState<string | null>(null);
  const [version, setVersion] = React.useState(0);
  React.useEffect(() => {
    const t = window.setTimeout(() => (setQuery(q.trim()), setPage(1)), 250);
    return () => window.clearTimeout(t);
  }, [q]);
  const p = new URLSearchParams({ stage, page: String(page), pageSize: "20", v: String(version) });
  if (query) p.set("q", query);
  if (option) p.set("option", option);
  const list = useJson<QueueData>(`/api/admin/payments/crypto?${p}`);
  const counts = list.data?.counts;
  return (
    <Card className="mt-4 overflow-hidden" aria-busy={list.loading || undefined}>
      <div className="space-y-3 p-4 sm:p-5">
        <div role="tablist" aria-label="Payment stage" className="no-scrollbar -mx-1 flex gap-1 overflow-x-auto px-1">
          {STAGES.map(([v, l]) => {
            const n = counts?.[v as keyof StageCounts];
            return (
              <button
                key={v}
                role="tab"
                type="button"
                aria-selected={stage === v}
                onClick={() => (setStage(v), setPage(1))}
                className={cn("inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold whitespace-nowrap transition-colors", stage === v ? "border-primary/50 bg-primary/[0.08] text-primary dark:bg-primary/20 dark:text-[#c4b5ff]" : "text-muted-foreground hover:bg-muted hover:text-foreground")}
              >
                {l}
                {n !== undefined ? <span className={cn("rounded-full px-1.5 text-[0.7rem] font-bold tabular-nums", v === "review" && n ? "bg-soon-soft text-soon" : "bg-muted text-muted-foreground")}>{n}</span> : null}
              </button>
            );
          })}
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <label htmlFor="cp-search" className="sr-only">
              Search crypto payments
            </label>
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input id="cp-search" type="search" value={q} maxLength={80} onChange={(e) => setQ(e.target.value)} placeholder="Search reference, customer, email or transaction hash" className={cn(inputClass, "h-10 ps-9")} />
          </div>
          <SelectInput aria-label="Network" value={option} onChange={(e) => (setOption(e.target.value), setPage(1))} className="h-10 sm:w-48">
            {NETWORKS.map(([v, l]) => (
              <option key={v || "all"} value={v}>
                {l}
              </option>
            ))}
          </SelectInput>
        </div>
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
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">Payments appear here once a customer submits a transaction hash and screenshot.</p>
        </div>
      ) : (
        <>
          <div className="hidden border-y bg-muted/40 px-5 py-2.5 text-[0.68rem] font-bold tracking-wider text-muted-foreground uppercase lg:grid lg:grid-cols-[2.25rem_9rem_minmax(0,1fr)_11rem_7rem_minmax(0,11rem)_6.5rem] lg:gap-x-3">
            <span />
            <span>Reference</span>
            <span>Customer</span>
            <span>Amount · network</span>
            <span>USD</span>
            <span>Status</span>
            <span className="text-end">Action</span>
          </div>
          <ul className="divide-y border-t lg:border-t-0" aria-label="Crypto payments">
            {list.data.items.map((r) => {
              const actionable = r.stage === "pending_verification";
              return (
                <li key={r.reference}>
                  <button type="button" onClick={() => setOpenRef(r.reference)} className={cn("grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-3.5 text-start transition-colors hover:bg-muted/40 sm:px-5 lg:grid-cols-[2.25rem_9rem_minmax(0,1fr)_11rem_7rem_minmax(0,11rem)_6.5rem]", openRef === r.reference && "bg-secondary/30")}>
                    <CryptoIcon symbol={r.asset} chain={CRYPTO_OPTIONS[r.optionId].chain} className="size-9" />
                    <span className="min-w-0">
                      <span className="block font-mono text-[0.8rem] font-semibold">{r.reference}</span>
                      <span className="block truncate text-xs text-muted-foreground lg:hidden">
                        {r.customer.name} · {r.cryptoAmount} {r.asset}
                      </span>
                      <span className="hidden text-xs text-muted-foreground lg:block">{formatDateTime(r.submittedAt ?? r.requestedAt)}</span>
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
                      {r.forProduct ? <span className="rounded-full bg-muted px-2 py-0.5 text-[0.66rem] font-bold">Product</span> : null}
                      {r.reviewsDone === 1 && actionable ? <span className="rounded-full bg-secondary px-2 py-0.5 text-[0.66rem] font-bold">1 of 2 verified</span> : null}
                    </span>
                    <span className="hidden justify-self-end lg:block">
                      <span className={cn("inline-flex h-8 items-center rounded-full px-3 text-xs font-semibold", actionable ? "bg-primary text-primary-foreground" : "border text-muted-foreground")}>{actionable ? (r.reviewsDone ? "Approve" : "Verify") : "View"}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          {list.data.pages > 1 ? <Pagination page={page} pageCount={list.data.pages} total={list.data.total} pageSize={20} label="Crypto payment pages" onPage={setPage} /> : null}
        </>
      )}
      <PaymentSheet
        key={openRef ?? "none"}
        reference={openRef}
        can={can}
        onClose={() => setOpenRef(null)}
        onChanged={() => {
          setVersion((v) => v + 1);
          onChanged();
        }}
      />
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
  const record = () => run("record", () => guard(() => post("record", { screenshotReviewed: true, acknowledge: acks, note: note || undefined })), "Verified (1 of 2). A different staff member must re-check and approve before anything is credited.");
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
                      {busy === "record" ? "Verifying…" : busy === "approve" ? "Approving…" : d.next.id === "record" ? "Verify payment (1 of 2)" : `Approve and credit ${cents(d.amountCents)}`}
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

type OptionsState = { switchedOn: boolean; envOn?: boolean; suspended?: boolean; options: OptionView[]; can: Can };

/** First and last six characters highlighted, so comparing with a wallet app is quick. */
function AddressParts({ address, className }: { address: string; className?: string }) {
  if (address.length < 16) return <span className={cn("font-mono break-all", className)}>{address}</span>;
  return (
    <span className={cn("font-mono break-all", className)}>
      <mark className="rounded bg-primary/15 px-0.5 font-bold text-foreground dark:bg-primary/30">{address.slice(0, 6)}</mark>
      <span className="text-muted-foreground">{address.slice(6, -6)}</span>
      <mark className="rounded bg-primary/15 px-0.5 font-bold text-foreground dark:bg-primary/30">{address.slice(-6)}</mark>
    </span>
  );
}

function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [done, setDone] = React.useState(false);
  return (
    <button
      type="button"
      onClick={() =>
        navigator.clipboard?.writeText(value).then(
          () => (setDone(true), window.setTimeout(() => setDone(false), 1400)),
          () => undefined,
        )
      }
      className="inline-flex h-7 items-center gap-1 rounded-full border bg-card px-2.5 text-xs font-semibold hover:bg-muted focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none"
    >
      {done ? <Check className="size-3.5 text-ok" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
      {done ? "Copied" : label}
    </button>
  );
}

/** Ready for one-step setup: valid address, and not one this person entered themselves (that needs a second person). */
const canQuickSetup = (o: OptionView) => o.addressValid && !(o.needsSecondPerson ?? (o.addressSetByMe && !o.confirmed));

function Wallets({ state }: { state: ReturnType<typeof useJson<OptionsState>> }) {
  const [setup, setSetup] = React.useState<CryptoOptionId[] | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  if (state.error)
    return (
      <Card role="alert" className="mt-4 px-6 py-12 text-center">
        <p className="font-semibold">Payment methods didn&apos;t load</p>
        <p className="mt-1 text-sm text-muted-foreground">{state.error}</p>
        <button type="button" onClick={state.reload} className={cn(outlineBtn, "mt-4")}>
          <RotateCcw className="size-4" aria-hidden /> Try again
        </button>
      </Card>
    );
  if (!state.data)
    return (
      <div className="mt-6 space-y-2" aria-label="Loading payment methods">
        <div className="h-6 w-44 animate-pulse rounded bg-muted motion-reduce:animate-none" />
        <div className="h-80 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />
      </div>
    );
  const { options, can, switchedOn } = state.data;
  const fullAccess = can.manage && can.approveDeposits && can.securitySettings;
  const live = options.filter((o) => o.live).length;
  const off = options.filter((o) => !o.enabled && canQuickSetup(o));
  const update = (next: Omit<OptionsState, "can">) => state.set({ ...state.data!, ...next, can });

  return (
    <section id="payment-methods" aria-labelledby="pm-h" className="mt-6 scroll-mt-24">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id="pm-h" className="font-heading text-lg font-bold">
            Payment methods
          </h2>
          <p className="text-sm text-muted-foreground">
            {!switchedOn
              ? "Crypto is switched off on the server, so customers see no method yet, even ones that are ON here."
              : live
                ? `${live} ON for customers. Use the switch to turn a method on or off, and Manage for its address and limits.`
                : "Nothing is ON yet. Turn on the methods customers should see."}
          </p>
        </div>
        {fullAccess && off.length ? (
          <button type="button" onClick={() => setSetup(off.map((o) => o.id))} className={cn(primaryBtn, "shrink-0")}>
            <Power className="size-4" aria-hidden /> Turn on {off.length === 1 ? "1 method" : `all ${off.length}`}
          </button>
        ) : null}
      </div>

      {notice ? (
        <p role="status" className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-ok-soft px-3 py-2 text-sm font-semibold text-ok">
          <span className="flex items-center gap-1.5">
            <CircleCheck className="size-4 shrink-0" aria-hidden /> {notice}
          </span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss" className="rounded-full p-1 hover:bg-ok/10">
            <X className="size-3.5" aria-hidden />
          </button>
        </p>
      ) : null}

      <Card className="mt-3 overflow-hidden">
        <p className="border-b bg-muted/40 px-4 py-2 text-[0.68rem] font-bold tracking-wider text-muted-foreground uppercase sm:px-5">Cryptocurrency · each network is its own method</p>
        <ul className="divide-y" aria-label="Crypto payment methods">
          {options.map((o) => (
            <WalletCard key={`${o.id}-${o.address}-${o.enabled}-${Boolean(o.confirmed)}-${Boolean(o.ownership)}`} o={o} can={can} fullAccess={fullAccess} onSetup={() => setSetup([o.id])} onChanged={update} onNotice={setNotice} />
          ))}
        </ul>
        <NowPaymentsRow canManage={can.manage} />
        <OtherMethods />
      </Card>

      <p className="mt-2.5 flex gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="mt-px size-3.5 shrink-0" aria-hidden />
        Every change is recorded under your name. {can.owner ? "As the owner, you can change an address and turn it back on yourself; every owner is emailed." : "Changing an address switches that method off until a different staff member confirms it."}
      </p>

      {setup ? <SetupDialog options={options} initial={setup} onClose={() => setSetup(null)} onDone={update} /> : null}
    </section>
  );
}

const OTHER_ICON: Record<string, typeof Wallet> = { bank: Landmark, card: CreditCard, paypal: Wallet };

/** Bank transfer, cards and PayPal, with their status. They can't be switched on here (no approved processor). */
type NowPaymentsState = { configured: boolean; enabled: boolean; sandbox: boolean; autoCreditMaxCents: number; ipnUrl: string };

/**
 * PAY-NOWPAY-01: the NOWPayments gateway as one payment method, with its own ON/OFF switch. It can be switched on
 * only once both secrets are on the server; Manage shows the notification URL to paste into NOWPayments.
 */
function NowPaymentsRow({ canManage }: { canManage: boolean }) {
  const state = useJson<NowPaymentsState>("/api/admin/payments/nowpayments");
  const { guard, dialog } = useReauth();
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const d = state.data;
  if (!d) return null;
  const switchable = canManage && d.configured && !busy;

  const flip = async () => {
    setBusy(true);
    setError(null);
    try {
      await guard(async () => {
        state.set(await api<NowPaymentsState>("/api/admin/payments/nowpayments", { method: "POST", body: JSON.stringify({ enabled: !d.enabled }) }));
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <p className="border-y bg-muted/40 px-4 py-2 text-[0.68rem] font-bold tracking-wider text-muted-foreground uppercase sm:px-5">Crypto gateway · automatic, credited when confirmed</p>
      <div className={cn("px-4 py-3.5 sm:px-5", open && "bg-muted/20")}>
        <div className="flex items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/10 text-primary" aria-hidden>
            <Zap className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-2 font-heading text-[0.98rem] font-bold">
              NOWPayments
              {d.sandbox ? <span className="rounded-full bg-soon-soft px-2 py-0.5 text-[0.65rem] font-bold text-soon uppercase">Sandbox</span> : null}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {!d.configured ? "Not connected: add the API key and IPN secret on the server." : d.enabled ? "Customers can pay instantly with USDT, BTC, ETH, BNB and more." : "Connected. Switch it on to offer instant crypto checkout."}
            </p>
          </div>
          <span className={cn("hidden shrink-0 rounded-full px-2.5 py-1 text-xs font-bold sm:inline", d.enabled ? "bg-ok-soft text-ok" : "bg-muted text-muted-foreground")}>{d.enabled ? "ON · live" : d.configured ? "OFF" : "Not connected"}</span>
          <button
            type="button"
            role="switch"
            aria-checked={d.enabled}
            aria-label={`NOWPayments: ${d.enabled ? "turn off" : "turn on"}`}
            title={!d.configured ? "Add the keys on the server first" : canManage ? (d.enabled ? "Turn off" : "Turn on") : "Your role can't change this"}
            disabled={!switchable}
            onClick={flip}
            className={cn("relative h-7 w-12 shrink-0 rounded-full transition-colors focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50", d.enabled ? "bg-ok" : "bg-muted-foreground/30")}
          >
            <span className={cn("absolute top-1 left-1 size-5 rounded-full bg-white shadow transition-transform motion-reduce:transition-none", d.enabled && "translate-x-5")} />
          </button>
          <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-semibold hover:bg-muted focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none">
            <span className="hidden sm:inline">Manage</span>
            <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} aria-hidden />
            <span className="sr-only sm:hidden">Manage NOWPayments</span>
          </button>
        </div>
        {error ? (
          <p role="alert" className="mt-3 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
            {error}
          </p>
        ) : null}
        {open ? (
          <div className="mt-3 space-y-3 rounded-2xl border bg-card p-3.5 text-sm sm:p-4">
            <div className="rounded-xl border bg-muted/25 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-muted-foreground">IPN callback URL (paste into NOWPayments → Settings → Payments)</p>
                <CopyButton value={d.ipnUrl} />
              </div>
              <p className="mt-1.5 font-mono text-[0.8rem] break-all">{d.ipnUrl}</p>
            </div>
            <ul className="space-y-1.5 text-xs text-muted-foreground">
              <li>Payments up to {cents(d.autoCreditMaxCents)} are added to the customer&apos;s balance automatically once NOWPayments confirms them. Larger, partial and late payments wait in Deposits &amp; reconciliation for a staff decision.</li>
              <li>Every payment is re-checked with the NOWPayments API before anything is credited, and each is credited only once.</li>
              <li>Set your payout wallets, accepted coins and &ldquo;fee paid by customer&rdquo; in your NOWPayments dashboard.</li>
            </ul>
            <a href="https://account.nowpayments.io/dashboard" target="_blank" rel="noopener noreferrer" className={cn(outlineBtn, "h-9")}>
              Open NOWPayments dashboard <ExternalLink className="size-3.5" aria-hidden />
            </a>
          </div>
        ) : null}
      </div>
      {dialog}
    </>
  );
}

function OtherMethods() {
  const methods = useJson<{ methods: { id: string; name: string; acceptingRequests: boolean; blockers: string[] }[] }>("/api/admin/payments/summary");
  if (!methods.data) return null;
  const others = methods.data.methods.filter((m) => m.id !== "crypto" && m.id !== "nowpayments");
  return (
    <>
      <p className="border-y bg-muted/40 px-4 py-2 text-[0.68rem] font-bold tracking-wider text-muted-foreground uppercase sm:px-5">Other methods · kept off until a payment processor is approved</p>
      <ul className="divide-y" aria-label="Other payment methods">
        {others.map((m) => {
          const Icon = OTHER_ICON[m.id] ?? Wallet;
          return (
            <li key={m.id} className="flex items-center gap-3 px-4 py-3.5 sm:px-5">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground" aria-hidden>
                <Icon className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-heading text-[0.98rem] font-bold">{m.name}</p>
                <p className="truncate text-xs text-muted-foreground">{m.acceptingRequests ? "Customers can pay with this." : (m.blockers[m.blockers.length - 1] ?? "Not available.")}</p>
              </div>
              <span className={cn("hidden shrink-0 rounded-full px-2.5 py-1 text-xs font-bold sm:inline", m.acceptingRequests ? "bg-ok-soft text-ok" : "bg-muted text-muted-foreground")}>{m.acceptingRequests ? "ON" : "OFF"}</span>
              <span role="switch" aria-checked={m.acceptingRequests} aria-disabled="true" aria-label={`${m.name}: ${m.acceptingRequests ? "on" : "off"}, can't be changed here`} title="Needs an approved payment processor" className={cn("relative h-7 w-12 shrink-0 cursor-not-allowed rounded-full opacity-50", m.acceptingRequests ? "bg-ok" : "bg-muted-foreground/30")}>
                <span className={cn("absolute top-1 left-1 size-5 rounded-full bg-white shadow", m.acceptingRequests && "translate-x-5")} />
              </span>
              <span className="inline-flex h-9 shrink-0 items-center justify-center gap-1 rounded-full border border-dashed px-3 text-xs font-semibold text-muted-foreground">
                <Lock className="size-3.5" aria-hidden /> <span className="hidden sm:inline">Locked</span>
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function SetupDialog({ options, initial, onClose, onDone }: { options: OptionView[]; initial: CryptoOptionId[]; onClose: () => void; onDone: (next: Omit<OptionsState, "can">) => void }) {
  const candidates = options.filter((o) => !o.enabled && canQuickSetup(o));
  const [chosen, setChosen] = React.useState<Set<CryptoOptionId>>(() => new Set(initial));
  const [matches, setMatches] = React.useState(false);
  const [controls, setControls] = React.useState(false);
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<number | null>(null);
  const { guard, dialog } = useReauth();
  const list = candidates.filter((o) => initial.length > 1 || initial.includes(o.id));
  const count = list.filter((o) => chosen.has(o.id)).length;

  const toggle = (id: CryptoOptionId) =>
    setChosen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await guard(async () => {
        const ids = list.filter((o) => chosen.has(o.id)).map((o) => o.id);
        const res = await api<Omit<OptionsState, "can">>("/api/admin/payments/crypto/options/setup", { method: "POST", body: JSON.stringify({ ids, addressesMatch: true, controlsWallets: true, note }) });
        onDone(res);
        setDone(ids.length);
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-xl">
          {done !== null ? (
            <div className="flex flex-col items-center px-6 py-10 text-center">
              <span className="grid size-14 place-items-center rounded-full bg-ok-soft text-ok" aria-hidden>
                <CircleCheck className="size-7" />
              </span>
              <DialogTitle className="mt-4 font-heading text-xl font-bold">{done === 1 ? "Wallet is on" : `${done} wallets are on`}</DialogTitle>
              <DialogDescription className="mt-1 max-w-sm text-sm text-muted-foreground">Customers can now choose {done === 1 ? "it" : "them"} under Add funds → Crypto, with the QR code, address and exact amount.</DialogDescription>
              <button type="button" onClick={onClose} className={cn(primaryBtn, "mt-6")}>
                Done
              </button>
            </div>
          ) : (
            <>
              <div className="border-b px-5 py-4">
                <DialogTitle className="font-heading text-lg font-bold">Turn on {list.length === 1 ? `${list[0]!.asset} · ${list[0]!.networkLabel}` : "crypto wallets"}</DialogTitle>
                <DialogDescription className="mt-0.5 text-sm text-muted-foreground">Check each address against your own wallet app, confirm once, and they go live for customers.</DialogDescription>
              </div>
              <div className="space-y-4 px-5 py-4">
                <ol className="space-y-1.5 rounded-xl bg-muted/40 p-3.5 text-sm">
                  <li className="flex gap-2">
                    <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary text-[0.68rem] font-bold text-primary-foreground">1</span>Open your wallet app and go to <b>Receive</b> for each network.
                  </li>
                  <li className="flex gap-2">
                    <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary text-[0.68rem] font-bold text-primary-foreground">2</span>Check the highlighted first and last characters match.
                  </li>
                  <li className="flex gap-2">
                    <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary text-[0.68rem] font-bold text-primary-foreground">3</span>Tick the two boxes below and turn them on.
                  </li>
                </ol>

                <fieldset>
                  <legend className="sr-only">Wallets to turn on</legend>
                  <ul className="space-y-2">
                    {list.map((o) => (
                      <li key={o.id}>
                        <label className={cn("flex cursor-pointer gap-3 rounded-xl border p-3 transition-colors has-focus-visible:ring-3 has-focus-visible:ring-primary/30", chosen.has(o.id) ? "border-primary/50 bg-primary/[0.04] dark:bg-primary/10" : "opacity-70 hover:bg-muted/40")}>
                          <input type="checkbox" checked={chosen.has(o.id)} onChange={() => toggle(o.id)} className="mt-1 size-4 shrink-0 accent-[var(--primary)]" />
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-2">
                              <CryptoIcon symbol={o.asset} chain={CRYPTO_OPTIONS[o.id].chain} className="size-6" />
                              <span className="text-sm font-bold">{o.asset}</span>
                              <span className="text-xs font-semibold text-muted-foreground">{o.networkLabel}</span>
                            </span>
                            <AddressParts address={o.address} className="mt-1.5 block text-[0.8rem]" />
                            <span className="mt-1.5 flex flex-wrap gap-2">
                              <CopyButton value={o.address} />
                              <a href={o.explorerUrl} target="_blank" rel="noopener noreferrer" className="inline-flex h-7 items-center gap-1 rounded-full border bg-card px-2.5 text-xs font-semibold hover:bg-muted">
                                Explorer <ExternalLink className="size-3" aria-hidden />
                              </a>
                            </span>
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </fieldset>
                {options.some((o) => !o.enabled && !canQuickSetup(o)) ? (
                  <p className="flex gap-2 text-xs text-muted-foreground">
                    <CircleAlert className="mt-px size-3.5 shrink-0 text-soon" aria-hidden />
                    {options
                      .filter((o) => !o.enabled && !canQuickSetup(o))
                      .map((o) => o.asset)
                      .join(", ")}{" "}
                    {options.filter((o) => !o.enabled && !canQuickSetup(o)).length === 1 ? "isn't" : "aren't"} listed: you changed that address yourself, so another staff member must confirm it first.
                  </p>
                ) : null}

                <div className="space-y-2.5 rounded-xl border p-3.5">
                  <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                    <input type="checkbox" checked={matches} onChange={(e) => setMatches(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />
                    <span>I compared {count === 1 ? "this address" : "each address"} with the Receive screen of my own wallet app, and {count === 1 ? "it matches" : "they match"}.</span>
                  </label>
                  <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                    <input type="checkbox" checked={controls} onChange={(e) => setControls(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />
                    <span>Sociotix controls {count === 1 ? "this wallet" : "these wallets"}: we hold the recovery phrase safely, outside this website.</span>
                  </label>
                  <details className="text-sm">
                    <summary className="cursor-pointer text-xs font-semibold text-muted-foreground">Add a note (optional)</summary>
                    <TextArea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={300} placeholder="For example: checked in Trust Wallet on my phone." aria-label="Note" className="mt-2" />
                  </details>
                  <p className="flex gap-1.5 text-xs text-destructive">
                    <ShieldAlert className="mt-px size-3.5 shrink-0" aria-hidden /> Never type a private key or recovery phrase anywhere on this website.
                  </p>
                </div>

                {error ? (
                  <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
                    {error}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 border-t bg-muted/30 px-5 py-3.5">
                <button type="button" onClick={onClose} disabled={busy} className={outlineBtn}>
                  Cancel
                </button>
                <button type="button" onClick={submit} disabled={busy || !count || !matches || !controls} className={primaryBtn}>
                  <Power className="size-4" aria-hidden /> {busy ? "Turning on…" : count === 1 ? "Turn on wallet" : `Turn on ${count} wallets`}
                </button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
      {dialog}
    </>
  );
}

function WalletCard({ o, can, fullAccess, onSetup, onChanged, onNotice }: { o: OptionView; can: Can; fullAccess: boolean; onSetup: () => void; onChanged: (next: Omit<OptionsState, "can">) => void; onNotice: (message: string) => void }) {
  const { guard, dialog } = useReauth();
  const [mode, setMode] = React.useState<"none" | "confirm" | "ownership">("none");
  const [changing, setChanging] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [saved, setSaved] = React.useState<string | null>(null);
  const [address, setAddress] = React.useState("");
  const [method, setMethod] = React.useState("signed_message");
  const [evidence, setEvidence] = React.useState("");
  const [attest, setAttest] = React.useState(false);
  const [minUsd, setMinUsd] = React.useState(String(o.minCents / 100));
  const [maxUsd, setMaxUsd] = React.useState(String(o.maxCents / 100));
  const [confs, setConfs] = React.useState(String(o.confirmations));
  const ready = Boolean(o.confirmed && o.ownership);
  const [open, setOpen] = React.useState(false);
  const limitsDirty = minUsd !== String(o.minCents / 100) || maxUsd !== String(o.maxCents / 100) || confs !== String(o.confirmations);

  const send = async (path: string, body: object, ok?: string) => {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      await guard(async () => {
        const res = await api<Omit<OptionsState, "can">>(`/api/admin/payments/crypto/options/${o.id}/${path}`, { method: "POST", body: JSON.stringify(body) });
        setMode("none");
        if (ok) setSaved(ok);
        onChanged(res);
      });
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };

  // The switch: off → on goes through setup when the wallet isn't confirmed and verified yet.
  const flip = () => {
    if (o.enabled) return void send("settings", { enabled: false });
    if (ready && can.manage) return void send("settings", { enabled: true });
    if (fullAccess && canQuickSetup(o)) return onSetup();
  };
  const switchable = o.enabled ? can.manage : (ready && can.manage) || (fullAccess && canQuickSetup(o));

  return (
    <li className={cn("px-4 py-3.5 transition-colors sm:px-5", open && "bg-muted/20")}>
      <div className="flex items-center gap-3">
        <CryptoIcon symbol={o.asset} chain={CRYPTO_OPTIONS[o.id].chain} className="size-10 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 font-heading text-[0.98rem] font-bold">
            {o.asset} <CryptoNetworkBadge option={o} className="text-foreground/70" />
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {o.networkLabel}
            <span className="hidden sm:inline">
              {" "}
              · {o.address.slice(0, 6)}…{o.address.slice(-4)} · {cents(o.minCents)}–{cents(o.maxCents)}
            </span>
          </p>
        </div>
        <span className={cn("hidden shrink-0 rounded-full px-2.5 py-1 text-xs font-bold sm:inline", o.live ? "bg-ok-soft text-ok" : o.enabled ? "bg-soon-soft text-soon" : "bg-muted text-muted-foreground")}>{o.live ? "ON · live" : o.enabled ? "ON · crypto off on server" : "OFF"}</span>
        <button
          type="button"
          role="switch"
          aria-checked={o.enabled}
          aria-label={`${o.asset} ${o.networkLabel}: ${o.enabled ? "turn off" : "turn on"}`}
          title={switchable ? (o.enabled ? "Turn off" : "Turn on") : "Your role can't change this"}
          disabled={!switchable || busy}
          onClick={flip}
          className={cn("relative h-7 w-12 shrink-0 rounded-full transition-colors focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50", o.enabled ? "bg-ok" : "bg-muted-foreground/30")}
        >
          <span className={cn("absolute top-1 left-1 size-5 rounded-full bg-white shadow transition-transform motion-reduce:transition-none", o.enabled && "translate-x-5")} />
        </button>
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="inline-flex h-9 shrink-0 items-center gap-1 rounded-full border px-3 text-xs font-semibold hover:bg-muted focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none">
          <span className="hidden sm:inline">Manage</span>
          <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} aria-hidden />
          <span className="sr-only sm:hidden">Manage {o.asset}</span>
        </button>
      </div>

      {!o.enabled && !ready ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-soon-soft/50 px-3 py-2.5">
          <p className="text-xs font-medium text-soon">
            {fullAccess && canQuickSetup(o) ? "Not on yet. Check the address and turn it on in one step." : (o.blockers.find((b) => !b.includes("deployment")) ?? "Waiting for setup.")}
          </p>
          {fullAccess && canQuickSetup(o) ? (
            <button type="button" onClick={onSetup} className={cn(primaryBtn, "h-8 px-3 text-xs")}>
              <Power className="size-3.5" aria-hidden /> Turn on
            </button>
          ) : null}
        </div>
      ) : null}

      {saved ? (
        <p role="status" className="mt-3 rounded-xl bg-ok-soft px-3 py-2 text-xs font-semibold text-ok">
          {saved}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
          {error}
        </p>
      ) : null}

      {open ? (
        <div className="mt-3 space-y-3 rounded-2xl border bg-card p-3.5 sm:p-4">
          <div className="rounded-xl border bg-muted/25 p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-muted-foreground">Receiving address</p>
              <span className="flex flex-wrap justify-end gap-1.5">
                <CopyButton value={o.address} />
                <a href={o.explorerUrl} target="_blank" rel="noopener noreferrer" className="inline-flex h-7 items-center gap-1 rounded-full border bg-card px-2.5 text-xs font-semibold hover:bg-muted">
                  Explorer <ExternalLink className="size-3" aria-hidden />
                </a>
                {can.securitySettings ? (
                  <button type="button" onClick={() => setChanging(true)} className="inline-flex h-7 items-center gap-1 rounded-full border border-primary/40 bg-primary/[0.06] px-2.5 text-xs font-semibold text-primary hover:bg-primary/10">
                    <PencilLine className="size-3" aria-hidden /> Change
                  </button>
                ) : null}
              </span>
            </div>
            <AddressParts address={o.address} className="mt-1.5 block text-[0.82rem]" />
          </div>
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>
              Limits <b className="text-foreground">{cents(o.minCents)}–{cents(o.maxCents)}</b>
            </span>
            <span>
              <b className="text-foreground">{o.confirmations}</b> confirmations
            </span>
            <span className={cn("inline-flex items-center gap-1", ready ? "text-ok" : "")}>
              {ready ? <BadgeCheck className="size-3.5" aria-hidden /> : <Clock3 className="size-3.5" aria-hidden />}
              {ready ? `Verified by ${o.ownership!.by}` : "Not verified yet"}
            </span>
          </p>
          {can.manage ? (
            <div className="space-y-2">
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
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" disabled={busy || !limitsDirty} onClick={() => send("settings", { minCents: Math.round(Number(minUsd) * 100), maxCents: Math.round(Number(maxUsd) * 100), confirmations: Number(confs) }, "Limits saved.")} className={cn(outlineBtn, "h-9")}>
                  Save limits
                </button>
                <span className="text-xs text-muted-foreground">
                  {o.networkLabel}: {o.confirmationBounds.min}–{o.confirmationBounds.max} confirmations.
                </span>
              </div>
            </div>
          ) : null}

          <dl className="divide-y rounded-xl border text-xs">
            {(
              [
                ["Address set", `${formatDateTime(o.addressSetAt)} · ${o.addressSetBy}`],
                ["Address confirmed", o.confirmed ? `${formatDateTime(o.confirmed.at)} · ${o.confirmed.by}` : "Not yet"],
                ["Ownership", o.ownership ? `${formatDateTime(o.ownership.at)} · ${o.ownership.by}${o.ownership.evidence ? ` · ${o.ownership.evidence}` : ""}` : "Not verified yet"],
                ["Address checksum", o.addressValid ? "Valid" : "Invalid"],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3 px-3 py-2">
                <dt className="shrink-0 text-muted-foreground">{k}</dt>
                <dd className="min-w-0 text-end font-medium break-words">{v}</dd>
              </div>
            ))}
          </dl>

          <div className="flex flex-wrap gap-2">
            {/* The separate steps stay available, e.g. for a second staff member confirming a changed address. */}
            {!o.confirmed && can.approveDeposits && !o.addressSetByMe && !fullAccess ? (
              <button type="button" onClick={() => setMode("confirm")} className={cn(outlineBtn, "h-9")}>
                <BadgeCheck className="size-4" aria-hidden /> Confirm address
              </button>
            ) : null}
            {!o.ownership && can.securitySettings && !fullAccess ? (
              <button type="button" onClick={() => setMode("ownership")} className={cn(outlineBtn, "h-9")}>
                <KeyRound className="size-4" aria-hidden /> Verify ownership
              </button>
            ) : null}
            {can.securitySettings ? (
              <button type="button" onClick={() => setChanging(true)} className={cn(outlineBtn, "h-9")}>
                <PencilLine className="size-4" aria-hidden /> Change address
              </button>
            ) : null}
          </div>

          {mode === "confirm" ? (
            <div className="space-y-2 rounded-xl border p-3">
              <label htmlFor={`conf-${o.id}`} className="text-sm font-semibold">
                Paste the address from the wallet itself (not from this page)
              </label>
              <TextInput id={`conf-${o.id}`} value={address} onChange={(e) => setAddress(e.target.value)} spellCheck={false} className="font-mono text-[0.82rem]" />
              <button type="button" disabled={busy || address.trim().length < 20} onClick={() => send("confirm", { address }, "Address confirmed.")} className={primaryBtn}>
                {busy ? "Confirming…" : "Confirm it matches"}
              </button>
            </div>
          ) : null}
          {mode === "ownership" ? (
            <div className="space-y-2 rounded-xl border p-3">
              <SelectInput aria-label="Evidence type" value={method} onChange={(e) => setMethod(e.target.value)} className="h-10">
                <option value="signed_message">Signed a message with this wallet</option>
                <option value="outgoing_test_transfer">Sent a test transfer out of this wallet</option>
                <option value="custody_statement">Custodian / exchange account statement</option>
              </SelectInput>
              <TextArea value={evidence} onChange={(e) => setEvidence(e.target.value)} rows={3} maxLength={400} placeholder="What you checked, e.g. the test transfer's hash." aria-label="Evidence" />
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={attest} onChange={(e) => setAttest(e.target.checked)} className="mt-0.5 size-4" />I checked this myself, and Sociotix controls this wallet.
              </label>
              <button type="button" disabled={busy || evidence.trim().length < 10 || !attest} onClick={() => send("ownership", { method, evidence, attest: true }, "Ownership recorded.")} className={primaryBtn}>
                {busy ? "Saving…" : "Record ownership"}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      {changing ? (
        <ChangeAddressDialog
          o={o}
          owner={Boolean(can.owner && can.manage)}
          onClose={() => setChanging(false)}
          onDone={(next, msg) => {
            // The row redraws for the new address, so the message lives above the list.
            onNotice(`${o.asset} (${o.networkLabel}): ${msg}`);
            onChanged(next);
          }}
        />
      ) : null}
      {dialog}
    </li>
  );
}

/**
 * Change a receiving address (OWNER-ADDR-01). The owner pastes it twice, confirms the wallet is ours, and can turn
 * it straight back on. Anyone else with Security settings can replace it, but it stays OFF until a different staff
 * member confirms it. The server checks the checksum, the match and the role again.
 */
function ChangeAddressDialog({ o, owner, onClose, onDone }: { o: OptionView; owner: boolean; onClose: () => void; onDone: (next: Omit<OptionsState, "can">, message: string) => void }) {
  const { guard, dialog } = useReauth();
  const [address, setAddress] = React.useState("");
  const [repeat, setRepeat] = React.useState("");
  const [controls, setControls] = React.useState(false);
  const [turnOn, setTurnOn] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const a = address.trim();
  const r = repeat.trim();
  const same = a.length > 0 && a.toLowerCase() === o.address.toLowerCase();
  const match = a.length >= 20 && a === r;
  const mismatch = r.length >= 20 && a !== r;
  const ready = match && !same && controls;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await guard(async () => {
        const res = owner
          ? await api<Omit<OptionsState, "can">>(`/api/admin/payments/crypto/options/${o.id}/owner-address`, { method: "POST", body: JSON.stringify({ address: a, repeat: r, controlsWallet: true, turnOn }) })
          : await api<Omit<OptionsState, "can">>(`/api/admin/payments/crypto/options/${o.id}/address`, { method: "POST", body: JSON.stringify({ address: a }) });
        onDone(res, owner ? (turnOn ? "Address changed. It's ON for customers." : "Address changed. It's OFF until you turn it on.") : "Address changed. It's OFF until a different staff member confirms it.");
        onClose();
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog open onOpenChange={(v) => !v && !busy && onClose()}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto p-0 sm:max-w-lg">
          <div className="flex items-center gap-3 border-b px-5 py-4 pe-12">
            <CryptoIcon symbol={o.asset} chain={CRYPTO_OPTIONS[o.id].chain} className="size-9 shrink-0" />
            <div className="min-w-0">
              <DialogTitle className="font-heading text-lg font-bold">Change {o.asset} address</DialogTitle>
              <DialogDescription className="text-sm text-muted-foreground">{o.networkLabel} only. Customers pay to this address.</DialogDescription>
            </div>
          </div>
          <div className="space-y-4 px-5 py-4">
            <div className="rounded-xl border bg-muted/25 p-3">
              <p className="text-xs font-semibold text-muted-foreground">Current address</p>
              <AddressParts address={o.address} className="mt-1 block text-[0.8rem]" />
            </div>

            <div>
              <label htmlFor={`new-${o.id}`} className="text-sm font-semibold">
                New {o.networkLabel} address
              </label>
              <TextInput id={`new-${o.id}`} value={address} onChange={(e) => setAddress(e.target.value)} spellCheck={false} autoComplete="off" placeholder="Paste from your wallet's Receive screen" className="mt-1.5 font-mono text-[0.82rem]" />
              {same ? <p className="mt-1.5 text-xs font-semibold text-soon">That&apos;s the current address.</p> : null}
            </div>
            <div>
              <label htmlFor={`rep-${o.id}`} className="text-sm font-semibold">
                Paste it again
              </label>
              <TextInput id={`rep-${o.id}`} value={repeat} onChange={(e) => setRepeat(e.target.value)} spellCheck={false} autoComplete="off" placeholder="Same address, to catch mistakes" aria-invalid={mismatch || undefined} className={cn("mt-1.5 font-mono text-[0.82rem]", mismatch && "border-destructive")} />
              {mismatch ? (
                <p role="alert" className="mt-1.5 text-xs font-semibold text-destructive">
                  The two addresses don&apos;t match.
                </p>
              ) : null}
            </div>
            {match && !same ? (
              <div className="rounded-xl border border-ok/30 bg-ok-soft/40 p-3">
                <p className="flex items-center gap-1.5 text-xs font-bold text-ok">
                  <Check className="size-3.5" aria-hidden /> Both match. Check the highlighted start and end in your wallet app.
                </p>
                <AddressParts address={a} className="mt-1 block text-[0.8rem]" />
              </div>
            ) : null}

            <div className="space-y-2.5 rounded-xl border p-3.5">
              <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                <input type="checkbox" checked={controls} onChange={(e) => setControls(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />
                <span>I copied this from our own wallet ({o.networkLabel}). Sociotix controls it.</span>
              </label>
              {owner ? (
                <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                  <input type="checkbox" checked={turnOn} onChange={(e) => setTurnOn(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-[var(--primary)]" />
                  <span>Turn it ON for customers now</span>
                </label>
              ) : (
                <p className="flex gap-1.5 text-xs text-muted-foreground">
                  <CircleAlert className="mt-px size-3.5 shrink-0 text-soon" aria-hidden /> It switches OFF until a different staff member confirms the new address.
                </p>
              )}
              <p className="flex gap-1.5 text-xs text-destructive">
                <ShieldAlert className="mt-px size-3.5 shrink-0" aria-hidden /> Never type a private key or recovery phrase here.
              </p>
            </div>
            <p className="text-xs text-muted-foreground">Payments already started keep the old address.{owner ? " Every owner gets an email about this change." : ""}</p>

            {error ? (
              <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
                {error}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2 border-t bg-muted/30 px-5 py-3.5">
            <button type="button" onClick={onClose} disabled={busy} className={outlineBtn}>
              Cancel
            </button>
            <button type="button" onClick={submit} disabled={busy || !ready} className={primaryBtn}>
              <PencilLine className="size-4" aria-hidden /> {busy ? "Saving…" : owner && turnOn ? "Change and turn on" : "Change address"}
            </button>
          </div>
        </DialogContent>
      </Dialog>
      {dialog}
    </>
  );
}
