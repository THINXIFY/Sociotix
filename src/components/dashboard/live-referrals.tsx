"use client";

import * as React from "react";
import Link from "next/link";
import { BadgeCheck, BookOpen, Check, CircleX, Clock, Copy, Gift, Link2, Lock, type LucideIcon, Mail, MailCheck, RefreshCw, Share2, ShieldCheck, Trophy, UserPlus, Users, Wallet } from "lucide-react";
import { ConfirmDialog } from "@/components/dashboard/account-ui";
import { api, ApiError } from "@/lib/live-account";
import { formatDate } from "@/lib/i18n";
import { ATTRIBUTION_DAYS, type OwnReferralSummary as Summary, type ReferralStage, STAGE_META, VERIFY_DAYS } from "@/lib/referrals";
import { type CustomerRewardState, type OwnRewards, REWARD_STATUS_META } from "@/lib/rewards";
import { cn } from "@/lib/utils";

/*
 * Customer Referrals & Rewards (5G-B, REF-01). Real data only: the caller's own link and the people who signed
 * up with it, shown by first name and initial. Rewards aren't offered yet, so nothing here shows an amount, a
 * balance or a date anyone will be paid; milestones are recognition only.
 *
 * Layout: share card + progress on top; referrals list beside milestones and "how it works" on wide screens;
 * FAQ last. On phones everything stacks in that order.
 */

const btn = "inline-flex h-10 items-center justify-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-colors duration-200 focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50";
const card = "min-w-0 rounded-[1.25rem] border bg-card";
const accent = "text-primary dark:text-[#c4b5ff]";
const STAGE_TONE: Record<ReferralStage, string> = {
  pending: "bg-soon-soft text-soon",
  qualified: "bg-ok-soft text-ok",
  rejected: "bg-off-soft text-off",
};
const noop = () => () => {};
const message = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : "That didn't work. Please try again.");
/** The referrals response, with My rewards (REF-02). */
type Data = Summary & { rewards: OwnRewards };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function ReferralChip({ stage }: { stage: ReferralStage }) {
  return <span className={cn("inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-[0.72rem] font-semibold whitespace-nowrap", STAGE_TONE[stage])}>{STAGE_META[stage].label}</span>;
}

export function LiveReferrals() {
  const [data, setData] = React.useState<Data | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [n, setN] = React.useState(0);
  React.useEffect(() => {
    let cancelled = false;
    api<Data>("/api/account/referrals").then(
      (d) => {
        if (cancelled) return;
        setData(d);
        setError(null);
      },
      (e) => !cancelled && setError(message(e)),
    );
    return () => {
      cancelled = true;
    };
  }, [n]);

  return (
    <div className="mx-auto w-full max-w-[80rem] px-4 py-5 sm:px-6 sm:py-7 lg:px-8">
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <p className={cn("inline-flex items-center gap-1.5 text-[0.78rem] font-semibold tracking-wide uppercase", accent)}>
            <Gift className="size-3.5" aria-hidden /> Referrals &amp; Rewards
          </p>
          <h1 className="mt-1.5 font-heading text-[1.7rem] leading-tight font-extrabold tracking-tight text-balance sm:text-[2.1rem]">Share Sociotix. Grow Together.</h1>
          <p className="mt-1.5 max-w-2xl text-[0.95rem] text-pretty text-muted-foreground">Invite friends and colleagues with your personal link. When someone creates an account with it and confirms their email, the referral counts.</p>
        </div>
        <Link href="/help/how-referrals-work" className={cn(btn, "h-9 border bg-card px-3.5 text-[0.85rem] hover:bg-muted")}>
          <BookOpen className="size-4" aria-hidden /> Referral guide
        </Link>
      </header>

      {error && !data ? (
        <div role="alert" className="mt-6 rounded-2xl border border-destructive/30 bg-destructive/[0.05] p-5 text-sm">
          <p className="font-semibold">Your referrals couldn&apos;t be loaded.</p>
          <p className="mt-1 text-muted-foreground">{error}</p>
          <button type="button" onClick={() => setN((x) => x + 1)} className={cn(btn, "mt-3 border bg-card hover:bg-muted")}>
            Try again
          </button>
        </div>
      ) : !data ? (
        <div aria-busy="true" className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
          <span className="sr-only">Loading your referrals…</span>
          <div className="h-72 animate-pulse rounded-[1.5rem] bg-muted motion-reduce:animate-none" />
          <div className="h-72 animate-pulse rounded-[1.5rem] bg-muted motion-reduce:animate-none" />
          <div className="h-64 animate-pulse rounded-[1.25rem] bg-muted motion-reduce:animate-none lg:col-span-2" />
        </div>
      ) : (
        <Loaded data={data} onChange={setData} />
      )}
    </div>
  );
}

function Loaded({ data, onChange }: { data: Data; onChange: (d: Data) => void }) {
  return (
    <>
      <Earnings data={data} />
      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <ShareCard data={data} onChange={onChange} />
        <Progress data={data} />
      </div>
      {/* Phones: list, milestones, how it works, FAQ. Wide screens: list and FAQ on the left, the rest beside them. */}
      <div className="mt-4 grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:grid-rows-[auto_1fr]">
        <History data={data} />
        <aside className="min-w-0 space-y-4 lg:sticky lg:top-24 lg:row-span-2 lg:self-start">
          <Milestones rewards={data.rewards} />
          <HowItWorks />
        </aside>
        <Faq />
      </div>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/*  Earnings                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * What referring has earned so far, stated plainly. No commission program is active (rewards are badges only), so
 * this never shows a money amount; it says so instead of leaving customers to look for one.
 */
function Earnings({ data }: { data: Data }) {
  const unlocked = data.rewards.items.filter((r) => r.state === "earned" || r.state === "redeemed").length;
  const stats = [
    { label: "Qualified friends", value: String(data.rewards.qualified) },
    { label: "Badges unlocked", value: `${unlocked} of ${data.rewards.items.length}` },
  ];
  return (
    <section aria-labelledby="earnings-heading" className={cn(card, "mt-6 grid grid-cols-2 gap-3 p-5 sm:p-6 md:gap-4 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)] md:items-center")}>
      <div className="col-span-2 flex min-w-0 items-start gap-3.5 md:col-span-1">
        <span className={cn("grid size-11 shrink-0 place-items-center rounded-2xl bg-primary/[0.08] dark:bg-primary/20", accent)} aria-hidden>
          <Wallet className="size-5" />
        </span>
        <div className="min-w-0">
          <h2 id="earnings-heading" className="flex flex-wrap items-center gap-2 font-heading font-bold">
            Commission earned
            <span className="inline-flex h-6 items-center rounded-full bg-muted px-2.5 text-[0.72rem] font-semibold text-muted-foreground">Not active yet</span>
          </h2>
          <p className="mt-1 text-[0.85rem] text-pretty text-muted-foreground">Referrals earn badges for now, not money. If paid rewards start, your earnings will appear here, and we&apos;ll publish the rules first.</p>
        </div>
      </div>
      {stats.map((x) => (
        <div key={x.label} className="rounded-2xl border bg-surface px-4 py-3 dark:border-transparent">
          <p className="text-[0.78rem] font-medium text-muted-foreground">{x.label}</p>
          <p className="mt-1 font-heading text-[1.4rem] leading-none font-extrabold tabular-nums">{x.value}</p>
        </div>
      ))}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  Share                                                                     */
/* -------------------------------------------------------------------------- */

const SHARE_TEXT = "I use Sociotix to plan and grow on social media. Create your free account with my link:";

function shareTargets(link: string) {
  const text = encodeURIComponent(SHARE_TEXT);
  const url = encodeURIComponent(link);
  return [
    { label: "WhatsApp", href: `https://wa.me/?text=${text}%20${url}` },
    { label: "X", href: `https://x.com/intent/post?text=${text}&url=${url}` },
    { label: "LinkedIn", href: `https://www.linkedin.com/sharing/share-offsite/?url=${url}` },
    { label: "Email", href: `mailto:?subject=${encodeURIComponent("Join me on Sociotix")}&body=${text}%0A%0A${url}`, icon: Mail },
  ];
}

function ShareCard({ data, onChange }: { data: Data; onChange: (d: Data) => void }) {
  const [copied, setCopied] = React.useState<"link" | "code" | null>(null);
  const [status, setStatus] = React.useState("");
  const [confirm, setConfirm] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  // The Web Share API exists only in some browsers; false during server rendering.
  const canShare = React.useSyncExternalStore(
    noop,
    () => typeof navigator.share === "function",
    () => false,
  );

  if (!data.program.sharingEnabled || !data.code || !data.link)
    return (
      <section className={cn(card, "p-6")}>
        <h2 className="font-heading text-lg font-bold">Referral sharing is paused</h2>
        <p className="mt-1 max-w-xl text-sm text-muted-foreground">You can&apos;t get a referral link right now. People who already joined with your link are still listed below.</p>
      </section>
    );

  const copy = async (what: "link" | "code") => {
    const text = what === "link" ? data.link! : data.code!;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setStatus(what === "link" ? "Referral link copied." : "Referral code copied.");
      window.setTimeout(() => setCopied((c) => (c === what ? null : c)), 2000);
    } catch {
      setStatus("Copy didn't work. Select the text and copy it instead.");
    }
  };
  const share = async () => {
    try {
      await navigator.share({ title: "Join me on Sociotix", text: SHARE_TEXT, url: data.link! });
    } catch {
      // Closing the share sheet isn't an error.
    }
  };
  const regenerate = async () => {
    setBusy(true);
    try {
      // The new-code response has no rewards; keep the ones already shown.
      onChange({ ...data, ...(await api<Summary>("/api/account/referrals/code", { method: "POST", body: "{}" })) });
      setStatus("You have a new referral code. Your old link no longer works for new sign-ups.");
    } catch (e) {
      setStatus(message(e));
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  return (
    <section aria-labelledby="share-heading" className="relative min-w-0 overflow-hidden rounded-[1.5rem] bg-graphite p-5 text-white sm:p-7 dark:bg-[#17181d] dark:ring-1 dark:ring-white/10">
      <div aria-hidden className="pointer-events-none absolute -top-28 -right-20 size-72 rounded-full bg-primary/45 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -bottom-32 left-1/3 size-64 rounded-full bg-lime/10 blur-3xl" />
      <div className="relative">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
          <h2 id="share-heading" className="font-heading text-[1.2rem] font-bold sm:text-[1.35rem]">
            Your referral link
          </h2>
          <p className="text-[0.8rem] text-white/60 tabular-nums">
            Opened {plural(data.counts.linkOpens, "time")} · {plural(data.counts.browsers, "browser")}
          </p>
        </div>
        <p className="mt-1 max-w-xl text-sm text-pretty text-white/70">Anyone who creates an account with this link, or enters your code at sign-up, is added to your referrals.</p>

        <label htmlFor="ref-link" className="sr-only">
          Referral link
        </label>
        <div className="mt-5 flex h-12 min-w-0 items-center gap-2 rounded-2xl bg-white/10 ps-4 pe-1.5 ring-1 ring-white/15 focus-within:ring-white/40">
          <Link2 className="size-4 shrink-0 text-white/60" aria-hidden />
          <input id="ref-link" readOnly value={data.link} onFocus={(e) => e.currentTarget.select()} className="h-full min-w-0 flex-1 truncate bg-transparent text-[0.9rem] text-white outline-none" />
          <button type="button" onClick={() => copy("link")} className={cn(btn, "h-9 shrink-0 bg-lime px-4 font-bold text-graphite hover:brightness-95 focus-visible:ring-lime/50")}>
            {copied === "link" ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
            <span>{copied === "link" ? "Copied" : "Copy"}</span>
            <span className="sr-only"> referral link</span>
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          {canShare && (
            <button type="button" onClick={share} className={cn(btn, "h-9 bg-white px-4 text-graphite hover:bg-white/90 focus-visible:ring-white/40")}>
              <Share2 className="size-4" aria-hidden /> Share
            </button>
          )}
          <span className="me-1 hidden text-[0.8rem] text-white/60 sm:inline">{canShare ? "or send via" : "Send via"}</span>
          {shareTargets(data.link).map((t) => (
            <a
              key={t.label}
              href={t.href}
              target={t.label === "Email" ? undefined : "_blank"}
              rel="noopener noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[0.82rem] font-semibold text-white ring-1 ring-white/20 transition-colors hover:bg-white/10 focus-visible:ring-3 focus-visible:ring-white/40 focus-visible:outline-none"
            >
              {t.icon ? <t.icon className="size-3.5" aria-hidden /> : null}
              {t.label}
              {t.label === "Email" ? null : <span className="sr-only"> (opens in a new tab)</span>}
            </a>
          ))}
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-white/10 pt-4 text-sm">
          <span className="text-white/70">Your code</span>
          <button type="button" onClick={() => copy("code")} aria-label={`Copy referral code ${data.code}`} className="inline-flex h-9 items-center gap-2 rounded-lg bg-white/10 px-3 font-mono font-semibold tracking-wider ring-1 ring-white/15 transition-colors hover:bg-white/15 focus-visible:ring-3 focus-visible:ring-white/40 focus-visible:outline-none">
            {data.code}
            {copied === "code" ? <Check className="size-3.5 text-lime" aria-hidden /> : <Copy className="size-3.5 text-white/60" aria-hidden />}
          </button>
          <button type="button" onClick={() => setConfirm(true)} className="ms-auto inline-flex items-center gap-1.5 rounded-md text-[0.8rem] font-semibold text-white/60 underline-offset-4 hover:text-white hover:underline focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-none">
            <RefreshCw className="size-3.5" aria-hidden /> Get a new code
          </button>
        </div>
        <p role="status" aria-live="polite" className="mt-3 min-h-5 text-[0.8rem] text-lime">
          {status}
        </p>
      </div>

      <ConfirmDialog
        open={confirm}
        onOpenChange={(o) => !busy && setConfirm(o)}
        title="Get a new referral code?"
        description="Your current link and code will stop working for new sign-ups. People who already joined stay in your referrals."
        confirmLabel={busy ? "Creating…" : "Get a new code"}
        onConfirm={regenerate}
        icon={RefreshCw}
      />
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  Progress                                                                  */
/* -------------------------------------------------------------------------- */

function Progress({ data }: { data: Data }) {
  const items: { icon: LucideIcon; label: string; value: number; tone: string }[] = [
    { icon: UserPlus, label: "Joined", value: data.counts.joined, tone: cn("bg-primary/[0.08] dark:bg-primary/20", accent) },
    { icon: Clock, label: "Pending", value: data.counts.pending, tone: "bg-soon-soft text-soon" },
    { icon: BadgeCheck, label: "Qualified", value: data.counts.qualified, tone: "bg-ok-soft text-ok" },
    { icon: CircleX, label: "Rejected", value: data.counts.rejected, tone: "bg-off-soft text-off" },
  ];
  return (
    <section aria-labelledby="progress-heading" className={cn(card, "flex flex-col p-5 sm:p-6")}>
      <h2 id="progress-heading" className="font-heading font-bold">
        Your progress
      </h2>
      <p className="mt-0.5 text-[0.82rem] text-muted-foreground">Everyone who joined with your link or code.</p>
      <dl className="mt-4 grid flex-1 grid-cols-2 gap-3">
        {items.map((s) => (
          <div key={s.label} className="flex min-w-0 flex-col justify-between rounded-2xl border bg-surface p-3.5 dark:border-transparent">
            <dt className="flex items-center gap-2 text-[0.82rem] font-medium text-muted-foreground">
              <span className={cn("grid size-7 shrink-0 place-items-center rounded-lg", s.tone)} aria-hidden>
                <s.icon className="size-3.5" />
              </span>
              {s.label}
            </dt>
            <dd className="mt-2.5 font-heading text-[1.75rem] leading-none font-extrabold tabular-nums">{s.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  Referrals list                                                            */
/* -------------------------------------------------------------------------- */

const FILTERS: { id: "all" | ReferralStage; label: string }[] = [
  { id: "all", label: "All" },
  { id: "pending", label: "Pending" },
  { id: "qualified", label: "Qualified" },
  { id: "rejected", label: "Rejected" },
];

function History({ data }: { data: Data }) {
  const [filter, setFilter] = React.useState<"all" | ReferralStage>("all");
  const rows = filter === "all" ? data.history : data.history.filter((r) => r.stage === filter);
  const countOf = (id: "all" | ReferralStage) => (id === "all" ? data.history.length : data.history.filter((r) => r.stage === id).length);
  return (
    <section aria-labelledby="history-heading" className={card}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-3.5 sm:px-5">
        <h2 id="history-heading" className="font-heading font-bold">
          Your referrals
        </h2>
        {data.history.length > 0 ? (
          <div role="group" aria-label="Show referrals" className="grid w-full grid-cols-4 gap-1.5 sm:flex sm:w-auto">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={filter === f.id}
                onClick={() => setFilter(f.id)}
                className={cn("inline-flex h-8 min-w-0 items-center justify-center gap-1 rounded-full px-2 text-[0.78rem] font-semibold sm:gap-1.5 sm:px-3 sm:text-[0.8rem] transition-colors focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none", filter === f.id ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground")}
              >
                {f.label}
                <span className={cn("tabular-nums", filter === f.id ? "opacity-80" : "opacity-70")}>{countOf(f.id)}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {data.history.length === 0 ? (
        <div className="px-5 py-14 text-center">
          <span className={cn("mx-auto grid size-12 place-items-center rounded-2xl bg-primary/[0.08] dark:bg-primary/20", accent)} aria-hidden>
            <Users className="size-5" />
          </span>
          <p className="mt-3 font-semibold">No one has joined with your link yet</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-pretty text-muted-foreground">Share your link with someone who&apos;d find Sociotix useful. They&apos;ll appear here as soon as they create an account.</p>
        </div>
      ) : rows.length === 0 ? (
        <p className="px-5 py-12 text-center text-sm text-muted-foreground">No {filter === "all" ? "" : STAGE_META[filter].label.toLowerCase()} referrals.</p>
      ) : (
        <ul className="divide-y">
          {rows.map((r) => (
            <li key={r.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 px-4 py-3.5 sm:px-5">
              <span className="grid size-9 place-items-center rounded-full bg-muted text-sm font-bold" aria-hidden>
                {r.name.charAt(0)}
              </span>
              <div className="min-w-0">
                <p className="truncate font-semibold">{r.name}</p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
                  <span>Joined {formatDate(r.joinedAt, { year: true })}</span>
                  {r.verified ? (
                    <span className="inline-flex items-center gap-1 text-ok">
                      <MailCheck className="size-3.5" aria-hidden /> Email confirmed
                    </span>
                  ) : null}
                </p>
                {/* Qualified rows already say it all (chip + email confirmed); the reason helps only while pending or rejected. */}
                {r.stage === "qualified" ? null : <p className="mt-1 text-xs text-pretty text-muted-foreground">{r.detail}</p>}
              </div>
              <ReferralChip stage={r.stage} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*  Milestones, how it works, FAQ                                             */
/* -------------------------------------------------------------------------- */

const friends = (n: number) => `${n} ${n === 1 ? "friend" : "friends"}`;
const STATE_TONE: Record<CustomerRewardState, string> = {
  locked: "text-muted-foreground",
  pending_review: "bg-soon-soft text-soon",
  earned: "bg-ok-soft text-ok",
  redeemed: "bg-primary/[0.1] text-primary dark:bg-primary/20 dark:text-[#c4b5ff]",
  expired: "bg-secondary text-secondary-foreground",
  revoked: "bg-off-soft text-off",
};

/**
 * My rewards (REF-02): the live reward rules with this customer's state for each. Only real rules and real
 * states; no amounts, balances or "claim" buttons (nothing can be redeemed). A friend counts once they've signed
 * up with the link and confirmed their email (a qualified referral).
 */
function Milestones({ rewards }: { rewards: OwnRewards }) {
  const { qualified, items } = rewards;
  const next = items.filter((i) => i.state === "locked").sort((a, b) => a.threshold - b.threshold)[0] ?? null;
  const prev = items.filter((i) => i.threshold <= qualified).reduce((m, i) => Math.max(m, i.threshold), 0);
  const pct = next ? Math.round(((qualified - prev) / Math.max(1, next.threshold - prev)) * 100) : 100;

  return (
    <section aria-labelledby="rewards-heading" className={cn(card, "overflow-hidden")}>
      <div className="p-5">
        <h2 id="rewards-heading" className="flex items-center gap-2.5 font-heading font-bold">
          <span className={cn("grid size-8 place-items-center rounded-xl bg-primary/[0.08] dark:bg-primary/20", accent)} aria-hidden>
            <Trophy className="size-4" />
          </span>
          My rewards
        </h2>
        <p className="mt-2 text-[0.82rem] text-pretty text-muted-foreground">Unlock rewards as more friends join. A friend counts once they sign up with your link and confirm their email.</p>

        {items.length === 0 ? (
          <div className="mt-4 rounded-2xl border border-dashed p-5 text-center">
            <p className="font-semibold">No rewards are running right now</p>
            <p className="mt-1 text-[0.82rem] text-muted-foreground">Your referrals still count. When a reward starts, your progress is already saved.</p>
          </div>
        ) : (
          <>
            <div className="mt-4 rounded-2xl border bg-surface p-4 dark:border-transparent">
              <p className="text-sm">
                You&apos;ve referred <span className="font-heading text-base font-extrabold tabular-nums">{friends(qualified)}</span>
              </p>
              {next ? (
                <>
                  <p className="mt-1 text-[0.82rem] text-muted-foreground">
                    Refer <span className="font-semibold text-foreground">{next.toGo === 1 ? "1 more friend" : `${next.toGo} more friends`}</span> to unlock <span className="font-semibold text-foreground">{next.name}</span>.
                  </p>
                  <div className="mt-3 flex items-center gap-3">
                    <div role="progressbar" aria-label={`Progress to ${next.name}`} aria-valuemin={0} aria-valuemax={next.threshold} aria-valuenow={qualified} className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-primary transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${Math.max(pct, qualified > 0 ? 4 : 0)}%` }} />
                    </div>
                    <span className="shrink-0 text-[0.78rem] font-semibold tabular-nums">
                      {qualified} / {next.threshold}
                    </span>
                  </div>
                </>
              ) : (
                <p className="mt-1 text-[0.82rem] font-semibold text-ok">You&apos;ve unlocked every reward. Thank you!</p>
              )}
            </div>

            <ul className="mt-4 space-y-2">
              {items.map((i) => {
                const isNext = next?.key === i.key;
                const done = i.state === "earned" || i.state === "redeemed";
                const label = i.state === "locked" ? (isNext ? `${i.toGo} to go` : "Locked") : REWARD_STATUS_META[i.state].label;
                const line =
                  i.state === "earned" && i.earnedAt
                    ? `Unlocked ${formatDate(i.earnedAt, { year: true })}${i.expiresAt ? ` · ends ${formatDate(i.expiresAt, { year: true })}` : ""}`
                    : i.state === "pending_review"
                      ? "Reached. We're confirming it."
                      : i.state === "revoked"
                        ? "Removed: it no longer meets the program rules."
                        : i.state === "expired"
                          ? "This reward has ended."
                          : `Refer ${friends(i.threshold)}`;
                return (
                  <li key={i.key} className={cn("flex items-center gap-3 rounded-xl border p-2.5", isNext && "border-primary/40 bg-primary/[0.04] dark:bg-primary/10", i.state === "locked" && !isNext && "border-dashed")}>
                    <span aria-hidden className={cn("grid size-9 shrink-0 place-items-center rounded-full", done ? "bg-primary text-primary-foreground" : isNext ? cn("bg-primary/[0.1] dark:bg-primary/20", accent) : "bg-muted text-muted-foreground")}>
                      {done ? <Check className="size-4" /> : i.state === "locked" && !isNext ? <Lock className="size-3.5" /> : <Trophy className="size-4" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className={cn("text-sm font-semibold", i.state === "locked" && !isNext && "text-muted-foreground")}>{i.name}</p>
                      <p className="text-[0.75rem] text-pretty text-muted-foreground">{line}</p>
                    </div>
                    <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[0.7rem] font-semibold", isNext ? cn("bg-primary/[0.1] dark:bg-primary/20", accent) : STATE_TONE[i.state])}>{label}</span>
                  </li>
                );
              })}
            </ul>
          </>
        )}

        {/* REF-03: planned benefits for paid services, described without amounts until they're approved. */}
        <div className="mt-4 rounded-xl border border-dashed p-3.5">
          <p className="text-sm font-semibold">Planned for paid services</p>
          <ul className="mt-1.5 space-y-1 text-[0.8rem] text-pretty text-muted-foreground">
            <li>A discount on your friend&apos;s first paid order.</li>
            <li>Sociotix service credit for you after that order is completed. Credit is for services only, never cash.</li>
          </ul>
          <p className="mt-2 text-[0.75rem] text-muted-foreground">Not available yet. We&apos;ll publish the full terms before anything starts.</p>
        </div>
      </div>

      <div className="flex gap-3 border-t bg-surface px-5 py-4 text-[0.8rem] text-pretty text-muted-foreground">
        <ShieldCheck className={cn("mt-0.5 size-4 shrink-0", accent)} aria-hidden />
        <div className="min-w-0">
          <p className="font-semibold text-foreground">Rewards aren&apos;t active yet</p>
          <p className="mt-0.5">Badges are a thank-you, not a payment: there&apos;s no cash, credit or prize today. If we add rewards later, we&apos;ll share the rules first.</p>
        </div>
      </div>
    </section>
  );
}

const STEPS: { title: string; body: string }[] = [
  { title: "Share your link", body: "Send it to a friend, or give them your code." },
  { title: "They sign up", body: "Using your link or code." },
  { title: "They confirm their email", body: "Then they count toward your badges." },
];

function HowItWorks() {
  return (
    <section aria-labelledby="how-heading" className={cn(card, "p-5")}>
      <h2 id="how-heading" className="font-heading font-bold">
        How referrals work
      </h2>
      <ol className="mt-4">
        {STEPS.map((s, i) => (
          <li key={s.title} className="relative flex gap-3 pb-4 last:pb-0">
            {/* The line linking each number to the next. */}
            {i < STEPS.length - 1 ? <span aria-hidden className="absolute top-8 bottom-0 left-[0.9375rem] w-px bg-border" /> : null}
            <span className="relative grid size-8 shrink-0 place-items-center rounded-full bg-primary text-[0.8rem] font-bold text-primary-foreground" aria-hidden>
              {i + 1}
            </span>
            <div className="min-w-0 pt-1">
              <p className="text-sm font-semibold">
                <span className="sr-only">Step {i + 1}: </span>
                {s.title}
              </p>
              <p className="mt-0.5 text-[0.82rem] text-muted-foreground">{s.body}</p>
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-4 border-t pt-3 text-[0.75rem] text-pretty text-muted-foreground">
        Links work for {ATTRIBUTION_DAYS} days, and friends confirm within {VERIFY_DAYS} days. Each friend counts once.
      </p>
    </section>
  );
}

const FAQ: { q: string; a: string }[] = [
  { q: "When does a referral count?", a: `When the person you referred confirms their email within ${VERIFY_DAYS} days of joining. A few are checked by our team first.` },
  { q: "What if two people sent the same friend a link?", a: `The first link your friend opened in the last ${ATTRIBUTION_DAYS} days counts. Each person can only be referred once.` },
  { q: "Why was a referral rejected?", a: "It didn't meet the program rules: for example the email wasn't confirmed in time, it was the same person or household, or a duplicate account." },
  { q: "What do link opens mean?", a: "How many times your link was opened, and in how many browsers. It isn't a count of people, and opens alone never count as referrals." },
  { q: "What are badges?", a: "A thank-you for sharing Sociotix: you unlock one at 1, 5, 10 and 25 friends who join and confirm their email. They don't come with cash, credit or prizes." },
  { q: "What can my friend see about me?", a: "Your code includes your first name so they know it's from you. You only see their first name and initial." },
  { q: "Can I change my code?", a: "Yes, with “Get a new code”. Your old link stops working for new sign-ups, and people who already joined stay in your list." },
];

function Faq() {
  return (
    <section aria-labelledby="faq-heading" className={cn(card, "p-5 sm:p-6 lg:col-start-1")}>
      <h2 id="faq-heading" className="font-heading font-bold">
        Questions
      </h2>
      <div className="mt-2 grid grid-cols-1 gap-x-8 md:grid-cols-2">
        {FAQ.map((f) => (
          <details key={f.q} className="border-b py-3">
            <summary className="cursor-pointer text-sm font-semibold focus-visible:rounded focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:outline-none">{f.q}</summary>
            <p className="mt-1.5 text-[0.85rem] text-pretty text-muted-foreground">{f.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
