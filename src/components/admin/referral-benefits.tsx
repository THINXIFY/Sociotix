"use client";

import * as React from "react";
import { Calculator, Lock, Pencil, Wallet, X } from "lucide-react";
import { type BenefitAssessmentRow, type BenefitBudget, BENEFIT_KIND_META, BENEFIT_STATUS_META, type BenefitRule, BLOCK_REASONS, type BlockReason, type Calc, formatBp, formatCents } from "@/lib/benefits";
import { formatDateTime } from "@/lib/i18n";
import { api, ApiError } from "@/lib/live-account";
import { cn } from "@/lib/utils";
import { useReauth } from "./reauth";

/*
 * Admin Benefits (REF-03), inside Rewards: the DRAFT friend discount and referrer credit, a preview calculator, the
 * program budget and the review queue. Everything is locked: there is no switch to activate a benefit and approving
 * is refused by the server and the database. See docs/referrals/BENEFITS_ACTIVATION.md.
 */

const message = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : "That didn't work.");
const btn = "inline-flex h-8 items-center justify-center gap-1.5 rounded-full px-3 text-[0.8rem] font-semibold transition-colors focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50";
const quietBtn = cn(btn, "border bg-card hover:bg-muted");
const primaryBtn = cn(btn, "bg-primary text-primary-foreground hover:bg-primary/90");
const field = "h-9 w-full rounded-xl border bg-background px-3 text-sm outline-none focus-visible:border-primary/50 focus-visible:ring-3 focus-visible:ring-primary/15 dark:bg-muted/30";
const TONE = { neutral: "bg-secondary text-secondary-foreground", success: "bg-ok-soft text-ok", danger: "bg-off-soft text-off", info: "bg-primary/[0.08] text-primary dark:bg-primary/20 dark:text-[#c4b5ff]", warn: "bg-soon-soft text-soon" } as const;
/** Dollars typed by staff -> integer cents (no floating-point accounting). */
const toCents = (v: string) => (v.trim() === "" ? null : /^\d+(\.\d{1,2})?$/.test(v.trim()) ? Math.round(Number(v.trim()) * 100) : NaN);
const dollars = (c: number | null) => (c === null ? "" : (c / 100).toFixed(2));
const undecided = <span className="text-soon">Not decided</span>;
const INPUT_LABEL: Record<string, string> = { grossCents: "order total", fulfillmentCostCents: "fulfilment cost", feesCents: "fees", discountsCents: "discounts", refundsCents: "refunds" };

type Data = { locked: true; rules: BenefitRule[]; budget: BenefitBudget & { version: number }; assessments: BenefitAssessmentRow[] };

export function BenefitsPanel({ canManage }: { canManage: boolean }) {
  const [data, setData] = React.useState<Data | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [n, setN] = React.useState(0);
  React.useEffect(() => {
    api<Data>("/api/admin/referrals/benefits").then(
      (d) => (setData(d), setError(null)),
      (e) => setError(message(e)),
    );
  }, [n]);
  const reload = () => setN((x) => x + 1);
  const drafts = data?.rules.filter((r) => r.status === "draft") ?? [];

  return (
    <section aria-labelledby="benefits-heading" className="min-w-0 rounded-2xl border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b p-4 sm:px-5">
        <div className="min-w-0">
          <h2 id="benefits-heading" className="font-heading font-bold">
            Benefits for paid services
          </h2>
          <p className="text-[0.82rem] text-pretty text-muted-foreground">The proposed friend discount and referrer credit. Drafts only: they can be changed and previewed, never switched on from here.</p>
        </div>
        <span className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-soon-soft px-3 text-[0.75rem] font-semibold text-soon">
          <Lock className="size-3.5" aria-hidden /> Locked · not activated
        </span>
      </div>
      {error ? (
        <p role="alert" className="p-5 text-sm text-destructive">
          {error}
        </p>
      ) : !data ? (
        <div aria-busy="true" className="grid gap-3 p-4 md:grid-cols-2">
          <div className="h-48 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
          <div className="h-48 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
        </div>
      ) : (
        <div className="space-y-4 p-4 sm:p-5">
          <ul className="grid gap-3 md:grid-cols-2">
            {drafts.map((r) => (
              <RuleCard key={r.key} rule={r} versions={data.rules.filter((x) => x.key === r.key).length} canManage={canManage} onSaved={reload} />
            ))}
          </ul>
          <div className="grid gap-3 lg:grid-cols-2">
            <Preview rules={drafts} />
            <Budget budget={data.budget} canManage={canManage} onSaved={reload} />
          </div>
          <Queue rows={data.assessments} canManage={canManage} onChanged={reload} />
        </div>
      )}
    </section>
  );
}

function RuleCard({ rule, versions, canManage, onSaved }: { rule: BenefitRule; versions: number; canManage: boolean; onSaved: () => void }) {
  const [editing, setEditing] = React.useState(false);
  const meta = BENEFIT_KIND_META[rule.kind];
  const rows: [string, React.ReactNode][] = [
    ["Amount", `${formatBp(rule.rateBp)} of ${rule.basis === "contribution_profit" ? "contribution profit" : "the order"}`],
    ["Cap", formatCents(rule.capCents, rule.currency)],
    ["Minimum order", rule.minOrderCents === null ? undecided : formatCents(rule.minOrderCents, rule.currency)],
    ...(rule.kind === "service_credit" ? ([["Minimum margin", rule.minMarginBp === null ? undecided : formatBp(rule.minMarginBp)]] as [string, React.ReactNode][]) : []),
    ["Eligible services", rule.eligibleServiceIds === null ? undecided : `${rule.eligibleServiceIds.length} chosen`],
    ["Hold / expiry", `${rule.holdDays ? `${rule.holdDays}-day hold` : "No hold"} · ${rule.expiryDays ? `expires after ${rule.expiryDays} days` : "no expiry"}`],
  ];
  return (
    <li className="flex min-w-0 flex-col rounded-xl border border-dashed p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold">{rule.name}</p>
          <p className="text-[0.78rem] text-muted-foreground">
            {meta.who} · draft version {rule.version}
            {versions > 1 ? ` (${versions} saved)` : ""}
          </p>
        </div>
        <span className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-secondary px-2.5 text-[0.72rem] font-semibold text-secondary-foreground">
          <Lock className="size-3" aria-hidden /> Draft
        </span>
      </div>
      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[0.82rem]">
        {rows.map(([k, v]) => (
          <React.Fragment key={k}>
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="min-w-0 text-end font-medium">{v}</dd>
          </React.Fragment>
        ))}
      </dl>
      {rule.termsNote ? <p className="mt-3 text-[0.75rem] text-pretty text-muted-foreground">{rule.termsNote}</p> : null}
      {canManage ? (
        <div className="mt-auto flex flex-wrap gap-1.5 pt-3">
          <button type="button" onClick={() => setEditing((e) => !e)} className={quietBtn}>
            <Pencil className="size-3.5" aria-hidden /> {editing ? "Close" : "Change draft"}
          </button>
          <button type="button" disabled aria-describedby={`lock-${rule.key}`} className={quietBtn}>
            <Lock className="size-3.5" aria-hidden /> Activate
          </button>
          <p id={`lock-${rule.key}`} className="w-full text-[0.72rem] text-muted-foreground">
            Activation needs final terms, budgets and a reviewed database change.
          </p>
        </div>
      ) : null}
      {editing ? <RuleEditor rule={rule} onSaved={() => (setEditing(false), onSaved())} /> : null}
    </li>
  );
}

function RuleEditor({ rule, onSaved }: { rule: BenefitRule; onSaved: () => void }) {
  const [f, setF] = React.useState({ rate: String(rule.rateBp / 100), cap: dollars(rule.capCents), min: dollars(rule.minOrderCents), margin: rule.minMarginBp === null ? "" : String(rule.minMarginBp / 100), hold: String(rule.holdDays), services: (rule.eligibleServiceIds ?? []).join(", ") });
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const cap = toCents(f.cap);
    const min = toCents(f.min);
    const pct = (v: string) => (v.trim() === "" ? null : /^\d+(\.\d{1,2})?$/.test(v.trim()) ? Math.round(Number(v) * 100) : NaN);
    const body = { rateBp: pct(f.rate), capCents: cap, minOrderCents: min, minMarginBp: rule.kind === "service_credit" ? pct(f.margin) : undefined, holdDays: Number(f.hold), eligibleServiceIds: f.services.trim() ? f.services.split(",").map((s) => s.trim()).filter(Boolean) : null };
    if ([body.rateBp, body.capCents, body.minOrderCents, body.minMarginBp].some((v) => Number.isNaN(v))) return setError("Use numbers with up to two decimals.");
    setBusy(true);
    setError("");
    try {
      await api(`/api/admin/referrals/benefits/rules/${rule.key}`, { method: "POST", body: JSON.stringify(body) });
      onSaved();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  const input = (id: keyof typeof f, label: string, hint?: string) => (
    <label className="block text-[0.8rem] font-medium">
      {label}
      <input value={f[id]} onChange={set(id)} inputMode="decimal" placeholder={hint} className={cn(field, "mt-1")} />
    </label>
  );
  return (
    <form onSubmit={save} className="mt-3 space-y-2.5 rounded-xl bg-surface p-3">
      <p className="text-[0.75rem] text-muted-foreground">Saved as the next draft version. Earlier versions are kept.</p>
      <div className="grid grid-cols-2 gap-2.5">
        {input("rate", "Rate (%)")}
        {input("cap", "Cap ($)")}
        {input("min", "Minimum order ($)", "Not decided")}
        {rule.kind === "service_credit" ? input("margin", "Minimum margin (%)", "Not decided") : input("hold", "Hold (days)")}
      </div>
      {input("services", "Eligible service ids (comma-separated)", "None chosen")}
      {error ? (
        <p role="alert" className="text-[0.8rem] text-destructive">
          {error}
        </p>
      ) : null}
      <button type="submit" disabled={busy} className={primaryBtn}>
        {busy ? "Saving…" : "Save draft"}
      </button>
    </form>
  );
}

function Preview({ rules }: { rules: BenefitRule[] }) {
  const [key, setKey] = React.useState(rules[0]?.key ?? "");
  const [f, setF] = React.useState({ gross: "20", cost: "9", fees: "1", discounts: "0", refunds: "0", promo: false });
  const [result, setResult] = React.useState<Calc | null>(null);
  const [error, setError] = React.useState("");
  const rule = rules.find((r) => r.key === key);
  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const v = { grossCents: toCents(f.gross), fulfillmentCostCents: toCents(f.cost), feesCents: toCents(f.fees), discountsCents: toCents(f.discounts), refundsCents: toCents(f.refunds) };
    if (Object.values(v).some((x) => Number.isNaN(x))) return setError("Use dollar amounts with up to two decimals, or leave a box empty for 'unknown'.");
    try {
      setResult((await api<{ result: Calc }>("/api/admin/referrals/benefits/preview", { method: "POST", body: JSON.stringify({ key, ...v, otherPromotion: f.promo }) })).result);
    } catch (err) {
      setError(message(err));
    }
  };
  const box = (k: "gross" | "cost" | "fees" | "discounts" | "refunds", label: string) => (
    <label className="block text-[0.8rem] font-medium">
      {label}
      <input value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} inputMode="decimal" placeholder="Unknown" className={cn(field, "mt-1")} />
    </label>
  );
  return (
    <form onSubmit={run} aria-labelledby="preview-heading" className="min-w-0 rounded-xl border p-4">
      <h3 id="preview-heading" className="flex items-center gap-2 font-semibold">
        <Calculator className="size-4 text-primary dark:text-[#c4b5ff]" aria-hidden /> Preview calculator
      </h3>
      <p className="mt-0.5 text-[0.78rem] text-muted-foreground">Example numbers only. Leave a box empty to see how missing data is handled. Nothing is saved.</p>
      <div className="mt-3 flex flex-wrap gap-1.5" role="radiogroup" aria-label="Benefit">
        {rules.map((r) => (
          <button key={r.key} type="button" role="radio" aria-checked={key === r.key} onClick={() => (setKey(r.key), setResult(null))} className={cn("h-8 rounded-full px-3 text-[0.8rem] font-semibold", key === r.key ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
            {r.name}
          </button>
        ))}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {box("gross", "Order total ($)")}
        {rule?.kind === "service_credit" ? (
          <>
            {box("cost", "Fulfilment cost ($)")}
            {box("fees", "Fees ($)")}
            {box("discounts", "Discounts ($)")}
            {box("refunds", "Refunds ($)")}
          </>
        ) : (
          <label className="col-span-2 flex items-center gap-2 self-end pb-2 text-[0.8rem]">
            <input type="checkbox" checked={f.promo} onChange={(e) => setF((x) => ({ ...x, promo: e.target.checked }))} className="size-4 accent-primary" />
            Another promotion used
          </label>
        )}
      </div>
      <button type="submit" className={cn(primaryBtn, "mt-3")}>
        Calculate
      </button>
      {error ? (
        <p role="alert" className="mt-2 text-[0.8rem] text-destructive">
          {error}
        </p>
      ) : null}
      {result ? (
        <p role="status" className={cn("mt-3 rounded-lg px-3 py-2 text-sm", result.ok ? "bg-ok-soft text-ok" : "bg-off-soft text-off")}>
          {result.ok ? (
            <>
              Would propose <span className="font-bold">{formatCents(result.amountCents)}</span>
              {result.detail.uncappedCents > result.amountCents ? ` (capped from ${formatCents(result.detail.uncappedCents)})` : ""}
              {"contributionCents" in result.detail ? ` · contribution ${formatCents(result.detail.contributionCents)}` : ""}
            </>
          ) : (
            <>
              Blocked: {BLOCK_REASONS[result.reason]}
              {result.missing?.length ? ` (${result.missing.map((m) => INPUT_LABEL[m]).join(", ")})` : ""}
            </>
          )}
        </p>
      ) : null}
    </form>
  );
}

function Budget({ budget, canManage, onSaved }: { budget: BenefitBudget & { version: number }; canManage: boolean; onSaved: () => void }) {
  const [f, setF] = React.useState({ total: dollars(budget.totalCents), monthly: dollars(budget.monthlyCents) });
  const [status, setStatus] = React.useState("");
  const { guard, dialog } = useReauth();
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const totalCents = toCents(f.total);
    const monthlyCents = toCents(f.monthly);
    if (Number.isNaN(totalCents) || Number.isNaN(monthlyCents)) return setStatus("Use dollar amounts with up to two decimals.");
    try {
      await guard(() => api("/api/admin/referrals/benefits/budget", { method: "POST", body: JSON.stringify({ currency: budget.currency, totalCents, monthlyCents, version: budget.version }) }).then(() => undefined));
      setStatus("Budget saved. It's a planning limit: nothing is activated.");
      onSaved();
    } catch (err) {
      setStatus(message(err));
    }
  };
  return (
    <form onSubmit={save} aria-labelledby="budget-heading" className="min-w-0 rounded-xl border p-4">
      <h3 id="budget-heading" className="flex items-center gap-2 font-semibold">
        <Wallet className="size-4 text-primary dark:text-[#c4b5ff]" aria-hidden /> Program budget
      </h3>
      <p className="mt-0.5 text-[0.78rem] text-muted-foreground">Without a budget, every benefit would be blocked. Setting one doesn&apos;t activate anything.</p>
      <div className="mt-3 grid grid-cols-2 gap-2.5">
        <label className="block text-[0.8rem] font-medium">
          Total ({budget.currency})
          <input value={f.total} onChange={(e) => setF((x) => ({ ...x, total: e.target.value }))} disabled={!canManage} inputMode="decimal" placeholder="Not set" className={cn(field, "mt-1")} />
        </label>
        <label className="block text-[0.8rem] font-medium">
          Per month ({budget.currency})
          <input value={f.monthly} onChange={(e) => setF((x) => ({ ...x, monthly: e.target.value }))} disabled={!canManage} inputMode="decimal" placeholder="Not set" className={cn(field, "mt-1")} />
        </label>
      </div>
      {canManage ? (
        <button type="submit" className={cn(quietBtn, "mt-3")}>
          Save budget
        </button>
      ) : null}
      <p role="status" aria-live="polite" className="mt-2 min-h-4 text-[0.8rem]">
        {status}
      </p>
      {dialog}
    </form>
  );
}

function Queue({ rows, canManage, onChanged }: { rows: BenefitAssessmentRow[]; canManage: boolean; onChanged: () => void }) {
  const [blocking, setBlocking] = React.useState<string | null>(null);
  const [reason, setReason] = React.useState("");
  const [status, setStatus] = React.useState("");
  const act = async (id: string, body: object, done: string) => {
    try {
      await api(`/api/admin/referrals/benefits/assessments/${id}`, { method: "POST", body: JSON.stringify(body) });
      setStatus(done);
      setBlocking(null);
      onChanged();
    } catch (err) {
      setStatus(message(err));
    }
  };
  return (
    <div className="min-w-0 rounded-xl border">
      <div className="border-b px-4 py-3">
        <h3 className="font-semibold">Review queue</h3>
        <p className="text-[0.78rem] text-muted-foreground">What the drafts would propose, with block reasons. Nothing is processed automatically while benefits are locked.</p>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-muted-foreground">Nothing to review. Benefits aren&apos;t processed while they&apos;re locked.</p>
      ) : (
        <ul className="divide-y">
          {rows.map((a) => {
            const st = BENEFIT_STATUS_META[a.status];
            return (
              <li key={a.id} className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">
                      {BENEFIT_KIND_META[a.kind].label} <span className="font-normal text-muted-foreground">· {a.beneficiary.name}</span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {a.beneficiary.ref} · order {a.orderRef} · v{a.ruleVersion} · {formatDateTime(a.createdAt)}
                      {a.proposedCents !== null ? ` · would be ${formatCents(a.proposedCents)}` : ""}
                    </p>
                    {a.blockReason ? <p className="mt-0.5 text-xs">Reason: {BLOCK_REASONS[a.blockReason as BlockReason] ?? a.blockReason}</p> : null}
                  </div>
                  <span className={cn("inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-[0.72rem] font-semibold", TONE[st.tone])}>{st.label}</span>
                  {canManage && (a.status === "pending" || a.status === "under_review") ? (
                    <div className="flex gap-1.5">
                      {a.status === "pending" ? (
                        <button type="button" onClick={() => act(a.id, { action: "review" }, "Held for review.")} className={quietBtn}>
                          Hold for review
                        </button>
                      ) : null}
                      <button type="button" onClick={() => (setBlocking(a.id), setReason(""))} className={cn(quietBtn, "text-destructive")}>
                        Block
                      </button>
                      <button type="button" disabled title="Locked until activation is approved" className={quietBtn}>
                        <Lock className="size-3" aria-hidden /> Approve
                      </button>
                    </div>
                  ) : null}
                </div>
                {blocking === a.id ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void act(a.id, { action: "block", reason }, "Blocked.");
                    }}
                    className="mt-2 flex flex-col gap-2 rounded-lg bg-surface p-2.5 sm:flex-row sm:items-end"
                  >
                    <label className="block flex-1 text-[0.8rem] font-medium">
                      Reason
                      <input value={reason} onChange={(e) => setReason(e.target.value)} minLength={4} maxLength={300} required className={cn(field, "mt-1")} />
                    </label>
                    <div className="flex gap-1.5">
                      <button type="submit" className={cn(btn, "bg-destructive text-white")}>
                        Block
                      </button>
                      <button type="button" onClick={() => setBlocking(null)} aria-label="Cancel" className={quietBtn}>
                        <X className="size-3.5" aria-hidden />
                      </button>
                    </div>
                  </form>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <p role="status" aria-live="polite" className="min-h-4 px-4 pb-3 text-[0.8rem]">
        {status}
      </p>
    </div>
  );
}
