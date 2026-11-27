"use client";

import * as React from "react";
import { BadgeCheck, Ban, Eye, Lock, Pencil, Plus, Power, Search, Trophy, X } from "lucide-react";
import { formatDateTime } from "@/lib/i18n";
import { api, ApiError } from "@/lib/live-account";
import { type AdminRewardRow, BENEFIT_META, BENEFIT_TYPES, type BenefitType, REWARD_STATUS_META, type RewardRule, type RewardStatus, RULE_STATUS_META } from "@/lib/rewards";
import { cn } from "@/lib/utils";
import { SelectInput } from "./form";
import { BenefitsPanel } from "./referral-benefits";
import { useReauth } from "./reauth";

/*
 * Admin Rewards (REF-02): reward rules and customers' rewards, inside Referrals. Server-enforced: Referrals View
 * to read, Manage to change, recent re-authentication to switch a rule on. Only badges can go live; premium access,
 * discounts and credits can be drafted but stay off (database check). Nothing here moves money.
 */

const message = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : "That didn't work.");
const btn = "inline-flex h-9 items-center justify-center gap-1.5 rounded-full px-3.5 text-sm font-semibold transition-colors duration-200 focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50";
const quietBtn = cn(btn, "border bg-card hover:bg-muted");
const primaryBtn = cn(btn, "bg-primary text-primary-foreground hover:bg-primary/90");
const field = "w-full rounded-xl border bg-background px-3 text-sm transition-colors outline-none placeholder:text-muted-foreground/70 hover:border-foreground/20 focus-visible:border-primary/50 focus-visible:ring-3 focus-visible:ring-primary/15 dark:bg-muted/30";
const card = "min-w-0 rounded-2xl border bg-card";
const TONE = { neutral: "bg-secondary text-secondary-foreground", success: "bg-ok-soft text-ok", danger: "bg-off-soft text-off", info: "bg-primary/[0.08] text-primary dark:bg-primary/20 dark:text-[#c4b5ff]", warn: "bg-soon-soft text-soon" } as const;
const Pill = ({ tone, children }: { tone: keyof typeof TONE; children: React.ReactNode }) => <span className={cn("inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-[0.72rem] font-semibold whitespace-nowrap", TONE[tone])}>{children}</span>;

export function RewardsPanel({ canManage }: { canManage: boolean }) {
  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3 rounded-2xl border bg-card p-4 text-sm">
        <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-ok-soft text-ok" aria-hidden>
          <Lock className="size-4" />
        </span>
        <p className="text-pretty text-muted-foreground">
          <span className="font-semibold text-foreground">Only badges can be live.</span> Premium access, discounts and credits can be drafted for later, but stay off until approved. No reward moves money, and none can be redeemed yet.
        </p>
      </div>
      <Rules canManage={canManage} />
      <CustomerRewards canManage={canManage} />
      <BenefitsPanel canManage={canManage} />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  Rules                                                                     */
/* -------------------------------------------------------------------------- */

type Form = { id?: string; key?: string; name: string; description: string; type: BenefitType; threshold: string; validDays: string; requiresReview: boolean };
const EMPTY: Form = { name: "", description: "", type: "badge", threshold: "1", validDays: "", requiresReview: false };

function Rules({ canManage }: { canManage: boolean }) {
  const [rules, setRules] = React.useState<RewardRule[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [form, setForm] = React.useState<Form | null>(null);
  const [status, setStatus] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [preview, setPreview] = React.useState<Record<string, number>>({});
  const { guard, dialog } = useReauth();
  const load = React.useCallback(() => {
    api<{ rules: RewardRule[] }>("/api/admin/referrals/reward-rules").then(
      (d) => setRules(d.rules),
      (e) => setError(message(e)),
    );
  }, []);
  React.useEffect(load, [load]);

  // One card per reward: its live version (or latest), plus a pending draft if there is one.
  const groups = React.useMemo(() => {
    const byKey = new Map<string, RewardRule[]>();
    for (const r of rules ?? []) byKey.set(r.key, [...(byKey.get(r.key) ?? []), r]);
    return [...byKey.values()]
      .map((versions) => ({ current: versions.find((v) => v.status === "active") ?? versions[0], draft: versions.find((v) => v.status === "draft") ?? null, versions }))
      .sort((a, b) => Number(b.current.status === "active") - Number(a.current.status === "active") || a.current.threshold - b.current.threshold);
  }, [rules]);

  const act = async (id: string, action: "activate" | "disable") => {
    setBusy(id);
    setStatus("");
    try {
      const run = () => api<{ rules: RewardRule[] }>(`/api/admin/referrals/reward-rules/${id}`, { method: "POST", body: JSON.stringify({ action }) }).then((d) => setRules(d.rules));
      await (action === "activate" ? guard(run) : run());
      setStatus(action === "activate" ? "Switched on. Customers who already qualify get it the next time their rewards are checked." : "Turned off. Customers who earned it keep it.");
    } catch (e) {
      setStatus(message(e));
    } finally {
      setBusy(null);
    }
  };
  const showPreview = async (id: string) => {
    try {
      const d = await api<{ eligibleCustomers: number }>(`/api/admin/referrals/reward-rules/${id}`);
      setPreview((p) => ({ ...p, [id]: d.eligibleCustomers }));
    } catch (e) {
      setStatus(message(e));
    }
  };

  return (
    <section aria-labelledby="rules-heading" className={card}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4 sm:px-5">
        <div>
          <h2 id="rules-heading" className="font-heading font-bold">
            Reward rules
          </h2>
          <p className="text-[0.82rem] text-muted-foreground">What customers unlock, and after how many qualified referrals.</p>
        </div>
        {canManage ? (
          <button type="button" onClick={() => setForm({ ...EMPTY })} className={primaryBtn}>
            <Plus className="size-4" aria-hidden /> New reward
          </button>
        ) : null}
      </div>

      {form ? <RuleForm form={form} onClose={() => setForm(null)} onSaved={(r) => (setRules(r), setForm(null), setStatus("Draft saved. Switch it on when you're ready."))} /> : null}

      {error ? (
        <p role="alert" className="p-5 text-sm text-destructive">
          {error}
        </p>
      ) : !rules ? (
        <div aria-busy="true" className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-36 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
          ))}
        </div>
      ) : (
        <ul className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
          {groups.map(({ current, draft, versions }) => {
            const meta = BENEFIT_META[current.type];
            const st = RULE_STATUS_META[current.status];
            return (
              <li key={current.key} className={cn("flex flex-col rounded-xl border p-4", current.status !== "active" && "border-dashed")}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className={cn("grid size-9 shrink-0 place-items-center rounded-xl", meta.available ? "bg-primary/[0.08] text-primary dark:bg-primary/20 dark:text-[#c4b5ff]" : "bg-muted text-muted-foreground")} aria-hidden>
                      {meta.available ? <Trophy className="size-4" /> : <Lock className="size-4" />}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{current.name}</p>
                      <p className="text-[0.78rem] text-muted-foreground">
                        {meta.label} · {current.threshold} qualified {current.threshold === 1 ? "referral" : "referrals"}
                      </p>
                    </div>
                  </div>
                  <Pill tone={st.tone}>{st.label}</Pill>
                </div>
                {current.description ? <p className="mt-2 line-clamp-2 text-[0.82rem] text-muted-foreground">{current.description}</p> : null}
                <p className="mt-2 text-[0.75rem] text-muted-foreground">
                  Version {current.version}
                  {versions.length > 1 ? ` of ${versions.length}` : ""}
                  {current.validDays ? ` · lasts ${current.validDays} days` : ""}
                  {current.requiresReview ? " · checked by staff" : ""}
                  {!meta.available ? " · can't be switched on yet" : ""}
                </p>
                {preview[current.id] !== undefined ? (
                  <p className="mt-2 rounded-lg bg-surface px-2.5 py-1.5 text-[0.78rem]">
                    <span className="font-semibold">{preview[current.id]}</span> {preview[current.id] === 1 ? "customer qualifies" : "customers qualify"} today.
                  </p>
                ) : null}
                {draft && draft.id !== current.id ? (
                  <p className="mt-2 rounded-lg bg-primary/[0.06] px-2.5 py-1.5 text-[0.78rem] dark:bg-primary/15">
                    Draft version {draft.version} waiting: {draft.name}, {draft.threshold} referrals.
                  </p>
                ) : null}
                <div className="mt-auto flex flex-wrap gap-1.5 pt-3">
                  <button type="button" onClick={() => showPreview(current.id)} className={cn(quietBtn, "h-8 px-3 text-[0.8rem]")}>
                    <Eye className="size-3.5" aria-hidden /> Preview
                  </button>
                  {canManage ? (
                    <>
                      {draft ? (
                        <>
                          <button type="button" onClick={() => setForm({ id: draft.id, name: draft.name, description: draft.description ?? "", type: draft.type, threshold: String(draft.threshold), validDays: draft.validDays ? String(draft.validDays) : "", requiresReview: draft.requiresReview })} className={cn(quietBtn, "h-8 px-3 text-[0.8rem]")}>
                            <Pencil className="size-3.5" aria-hidden /> Edit draft
                          </button>
                          {BENEFIT_META[draft.type].available ? (
                            <button type="button" disabled={busy === draft.id} onClick={() => act(draft.id, "activate")} className={cn(primaryBtn, "h-8 px-3 text-[0.8rem]")}>
                              <Power className="size-3.5" aria-hidden /> Switch on
                            </button>
                          ) : null}
                        </>
                      ) : (
                        <button type="button" onClick={() => setForm({ key: current.key, name: current.name, description: current.description ?? "", type: current.type, threshold: String(current.threshold), validDays: current.validDays ? String(current.validDays) : "", requiresReview: current.requiresReview })} className={cn(quietBtn, "h-8 px-3 text-[0.8rem]")}>
                          <Pencil className="size-3.5" aria-hidden /> Change
                        </button>
                      )}
                      {current.status === "active" ? (
                        <button type="button" disabled={busy === current.id} onClick={() => act(current.id, "disable")} className={cn(quietBtn, "h-8 px-3 text-[0.8rem] text-destructive")}>
                          Turn off
                        </button>
                      ) : null}
                    </>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p role="status" aria-live="polite" className="min-h-5 px-5 pb-4 text-sm">
        {status}
      </p>
      {dialog}
    </section>
  );
}

function RuleForm({ form: initial, onClose, onSaved }: { form: Form; onClose: () => void; onSaved: (rules: RewardRule[]) => void }) {
  const [form, setForm] = React.useState(initial);
  const [error, setError] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    const body = { name: form.name, description: form.description.trim() || null, type: form.type, threshold: Number(form.threshold), validDays: form.validDays ? Number(form.validDays) : null, requiresReview: form.requiresReview };
    try {
      const res = form.id
        ? await api<{ rules: RewardRule[] }>(`/api/admin/referrals/reward-rules/${form.id}`, { method: "PATCH", body: JSON.stringify(body) })
        : await api<{ rules: RewardRule[] }>("/api/admin/referrals/reward-rules", { method: "POST", body: JSON.stringify({ ...body, ...(form.key ? { key: form.key } : {}) }) });
      onSaved(res.rules);
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };
  const title = form.id ? "Edit draft" : form.key ? `New version of ${initial.name}` : "New reward";
  return (
    <form onSubmit={save} aria-labelledby="rule-form-title" className="border-b bg-surface p-4 sm:px-5">
      <div className="flex items-center justify-between gap-2">
        <h3 id="rule-form-title" className="font-semibold">
          {title}
        </h3>
        <button type="button" onClick={onClose} aria-label="Close" className="grid size-8 place-items-center rounded-full hover:bg-muted">
          <X className="size-4" aria-hidden />
        </button>
      </div>
      <p className="mt-0.5 text-[0.8rem] text-muted-foreground">Saved as a draft. It applies to no one until it&apos;s switched on.</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="block text-sm font-medium">
          Name
          <input value={form.name} onChange={(e) => set("name", e.target.value)} maxLength={60} required className={cn(field, "mt-1 h-10")} />
        </label>
        <label className="block text-sm font-medium">
          Type
          <SelectInput value={form.type} onChange={(e) => set("type", e.target.value as BenefitType)} disabled={Boolean(form.key)} className="mt-1">
            {BENEFIT_TYPES.map((t) => (
              <option key={t} value={t}>
                {BENEFIT_META[t].label}
                {BENEFIT_META[t].available ? "" : " (draft only)"}
              </option>
            ))}
          </SelectInput>
          <span className="mt-1 block text-[0.75rem] font-normal text-muted-foreground">{BENEFIT_META[form.type].note}</span>
        </label>
        <label className="block text-sm font-medium">
          Qualified referrals needed
          <input inputMode="numeric" value={form.threshold} onChange={(e) => set("threshold", e.target.value.replace(/\D/g, ""))} required className={cn(field, "mt-1 h-10")} />
        </label>
        <label className="block text-sm font-medium">
          Lasts (days, optional)
          <input inputMode="numeric" value={form.validDays} onChange={(e) => set("validDays", e.target.value.replace(/\D/g, ""))} placeholder="No end date" className={cn(field, "mt-1 h-10")} />
        </label>
        <label className="block text-sm font-medium sm:col-span-2">
          Description (optional)
          <input value={form.description} onChange={(e) => set("description", e.target.value)} maxLength={200} placeholder="What the customer sees under the name" className={cn(field, "mt-1 h-10")} />
        </label>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={form.requiresReview} onChange={(e) => set("requiresReview", e.target.checked)} className="size-4 accent-primary" />
          Check each one before the customer gets it
        </label>
      </div>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={primaryBtn}>
          {busy ? "Saving…" : "Save draft"}
        </button>
        <button type="button" onClick={onClose} className={quietBtn}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/* -------------------------------------------------------------------------- */
/*  Customer rewards                                                          */
/* -------------------------------------------------------------------------- */

const REWARD_FILTERS: { id: "all" | RewardStatus; label: string; total: "all" | "pending_review" | "earned" | "expired" | "revoked" }[] = [
  { id: "all", label: "All", total: "all" },
  { id: "pending_review", label: "Needs a check", total: "pending_review" },
  { id: "earned", label: "Unlocked", total: "earned" },
  { id: "revoked", label: "Removed", total: "revoked" },
  { id: "expired", label: "Expired", total: "expired" },
];

function CustomerRewards({ canManage }: { canManage: boolean }) {
  const [filter, setFilter] = React.useState<"all" | RewardStatus>("all");
  const [q, setQ] = React.useState("");
  const [data, setData] = React.useState<{ rewards: AdminRewardRow[]; totals: Record<string, number> } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [n, setN] = React.useState(0);
  const [removing, setRemoving] = React.useState<string | null>(null);
  const [reason, setReason] = React.useState("");
  const [status, setStatus] = React.useState("");
  React.useEffect(() => {
    let cancelled = false;
    const t = window.setTimeout(() => {
      const qs = new URLSearchParams({ status: filter });
      if (q.trim()) qs.set("q", q.trim());
      api<{ rewards: AdminRewardRow[]; totals: Record<string, number> }>(`/api/admin/referrals/rewards?${qs}`).then(
        (d) => !cancelled && (setData(d), setError(null)),
        (e) => !cancelled && setError(message(e)),
      );
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [filter, q, n]);
  const review = async (id: string, body: Record<string, unknown>, done: string) => {
    setStatus("");
    try {
      await api(`/api/admin/referrals/rewards/${id}`, { method: "POST", body: JSON.stringify(body) });
      setStatus(done);
      setRemoving(null);
      setReason("");
      setN((x) => x + 1);
    } catch (e) {
      setStatus(message(e));
    }
  };

  return (
    <section aria-labelledby="customer-rewards-heading" className={card}>
      <div className="space-y-3 border-b p-4 sm:px-5">
        <div>
          <h2 id="customer-rewards-heading" className="font-heading font-bold">
            Customer rewards
          </h2>
          <p className="text-[0.82rem] text-muted-foreground">Who unlocked what. Remove a reward if a referral turns out not to count.</p>
        </div>
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
          <div role="radiogroup" aria-label="Filter rewards" className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-0.5">
            {REWARD_FILTERS.map((f) => (
              <button key={f.id} type="button" role="radio" aria-checked={filter === f.id} onClick={() => setFilter(f.id)} className={cn("inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[0.8rem] font-semibold whitespace-nowrap transition-colors", filter === f.id ? "bg-graphite text-white dark:bg-white dark:text-graphite" : "bg-muted text-muted-foreground hover:text-foreground")}>
                {f.label}
                {data ? <span className="text-[0.7rem] tabular-nums opacity-80">{data.totals[f.total] ?? 0}</span> : null}
              </button>
            ))}
          </div>
          <div className="relative lg:w-72">
            <label htmlFor="rw-search" className="sr-only">
              Search rewards
            </label>
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input id="rw-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} maxLength={80} placeholder="Customer, email or reward" className={cn(field, "h-9 ps-9")} />
          </div>
        </div>
      </div>
      {error ? (
        <p role="alert" className="p-5 text-sm text-destructive">
          {error}
        </p>
      ) : !data ? (
        <div aria-busy="true" className="space-y-2 p-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-14 animate-pulse rounded-xl bg-muted motion-reduce:animate-none" />
          ))}
        </div>
      ) : data.rewards.length === 0 ? (
        <div className="px-5 py-12 text-center text-sm">
          <Trophy className="mx-auto size-6 text-muted-foreground" aria-hidden />
          <p className="mt-2 font-semibold">{q || filter !== "all" ? "No rewards match" : "No rewards unlocked yet"}</p>
          <p className="mt-1 text-muted-foreground">{q || filter !== "all" ? "Try another filter or search." : "Customers unlock badges as their referrals qualify."}</p>
        </div>
      ) : (
        <ul className="divide-y">
          {data.rewards.map((r) => {
            const st = REWARD_STATUS_META[r.status];
            return (
              <li key={r.id} className="px-4 py-3 sm:px-5">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">
                      {r.rule.name} <span className="font-normal text-muted-foreground">· {r.customer.name || r.customer.email}</span>
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {r.customer.ref} · {r.customer.qualified} qualified · {formatDateTime(r.earnedAt)}
                      {r.expiresAt ? ` · ends ${formatDateTime(r.expiresAt)}` : ""}
                    </p>
                    {r.revokeReason ? <p className="mt-0.5 text-xs">Reason: {r.revokeReason}</p> : null}
                  </div>
                  <Pill tone={st.tone}>{st.label}</Pill>
                  {canManage && (r.status === "pending_review" || r.status === "earned") ? (
                    <div className="flex gap-1.5">
                      {r.status === "pending_review" ? (
                        <button type="button" onClick={() => review(r.id, { action: "approve" }, "Approved. The customer has been told.")} className={cn(quietBtn, "h-8 px-3 text-[0.8rem]")}>
                          <BadgeCheck className="size-3.5" aria-hidden /> Approve
                        </button>
                      ) : null}
                      <button type="button" onClick={() => (setRemoving(r.id), setReason(""))} className={cn(quietBtn, "h-8 px-3 text-[0.8rem] text-destructive")}>
                        <Ban className="size-3.5" aria-hidden /> Remove
                      </button>
                    </div>
                  ) : null}
                </div>
                {removing === r.id ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void review(r.id, { action: "revoke", reason }, "Removed. The customer has been told.");
                    }}
                    className="mt-3 flex flex-col gap-2 rounded-xl bg-surface p-3 sm:flex-row sm:items-end"
                  >
                    <label className="block flex-1 text-sm font-medium">
                      Why are you removing it?
                      <input value={reason} onChange={(e) => setReason(e.target.value)} minLength={4} maxLength={300} required placeholder="e.g. Duplicate account found" className={cn(field, "mt-1 h-9")} />
                    </label>
                    <div className="flex gap-2">
                      <button type="submit" className={cn(btn, "bg-destructive text-white hover:bg-destructive/90")}>
                        Remove reward
                      </button>
                      <button type="button" onClick={() => setRemoving(null)} className={quietBtn}>
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <p role="status" aria-live="polite" className="min-h-5 px-5 pb-4 text-sm">
        {status}
      </p>
    </section>
  );
}
