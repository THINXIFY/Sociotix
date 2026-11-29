"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, CircleAlert, ClipboardPaste, Clock3, Copy, ExternalLink, ImagePlus, LoaderCircle, Lock, QrCode, ShieldAlert, ShieldCheck, TriangleAlert, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { CRYPTO_STAGE_META, type CryptoAvailability, type CryptoOptionId, type CryptoOptionPublic, type CryptoPaymentStage, type CryptoPaymentView } from "@/lib/crypto-payments";
import { usd } from "@/lib/demo-account";
import { formatDateTime } from "@/lib/i18n";
import { api, ApiError } from "@/lib/live-account";
import { cn } from "@/lib/utils";
import { useLiveAccount } from "./live-account";
import { transactionsHref } from "./shared";
import { CryptoIcon } from "./wallet-ui";

/*
 * PAY-CRYPTO-01 customer checkout (live mode only). The server owns every rule: which wallets are on, the quote,
 * the exact amount, limits and verification. This UI shows the quote, makes the network impossible to miss, and
 * collects the proof. Nothing here ever shows a payment as approved unless the server says so.
 */

export type OrderRequest = { serviceId: string; quantity: number; link: string; details: Record<string, string | boolean> };

/** Which network a payment option is on, as the Add Funds picker models it (asset + network). */
export const OPTION_CHOICE: Record<CryptoOptionId, { asset: string; network: string }> = {
  usdt_bep20: { asset: "USDT", network: "bsc" },
  usdt_trc20: { asset: "USDT", network: "tron" },
  btc: { asset: "BTC", network: "bitcoin" },
  eth: { asset: "ETH", network: "ethereum" },
  bnb_bep20: { asset: "BNB", network: "bsc" },
};
export const optionFor = (asset: string | null, network: string | null) =>
  (Object.entries(OPTION_CHOICE).find(([, v]) => v.asset === asset && v.network === network)?.[0] as CryptoOptionId | undefined) ?? null;

export function useCryptoAvailability(enabled: boolean) {
  const [attempt, setAttempt] = React.useState(0);
  const [state, setState] = React.useState<{ key?: number; data?: CryptoAvailability; error?: string }>({});
  React.useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    api<CryptoAvailability>("/api/payments/crypto").then(
      (data) => !cancelled && setState({ key: attempt, data }),
      (e: Error) => !cancelled && setState({ key: attempt, error: e.message }),
    );
    return () => {
      cancelled = true;
    };
  }, [enabled, attempt]);
  return { data: state.data ?? null, error: state.key === attempt ? (state.error ?? null) : null, loading: enabled && state.key !== attempt, retry: () => setAttempt((n) => n + 1) };
}

const STAGE_TONE: Record<string, string> = {
  pending: "bg-soon-soft text-soon",
  review: "bg-secondary text-secondary-foreground",
  ok: "bg-lime/25 text-graphite dark:text-lime",
  closed: "bg-muted text-muted-foreground",
  bad: "bg-destructive/10 text-destructive",
};

export function CryptoStageBadge({ stage, className }: { stage: CryptoPaymentStage; className?: string }) {
  const m = CRYPTO_STAGE_META[stage];
  return (
    <span className={cn("inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-[0.7rem] font-bold whitespace-nowrap", STAGE_TONE[m.tone], className)} title={m.explain}>
      {m.label}
    </span>
  );
}

/** Network badge in the token-standard style wallets use (BEP20, TRC20, …). */
export function CryptoNetworkBadge({ option, className }: { option: Pick<CryptoOptionPublic, "badge" | "networkLabel">; className?: string }) {
  return (
    <span className={cn("inline-flex h-5 items-center gap-1 rounded-md border border-current/20 bg-current/5 px-1.5 text-[0.66rem] font-bold tracking-wide whitespace-nowrap", className)} title={option.networkLabel}>
      {option.badge}
    </span>
  );
}

/** The five options as large radio cards. */
export function CryptoOptionPicker({ options, value, onChange, amountCents, className }: { options: CryptoOptionPublic[]; value: CryptoOptionId | null; onChange: (id: CryptoOptionId) => void; amountCents?: number | null; className?: string }) {
  return (
    <fieldset className={cn("grid grid-cols-1 gap-2 min-[480px]:grid-cols-2", className)}>
      <legend className="sr-only">Cryptocurrency and network</legend>
      {options.map((o) => {
        const on = value === o.id;
        const outside = amountCents != null && (amountCents < o.minCents || amountCents > o.maxCents);
        return (
          <label
            key={o.id}
            className={cn(
              "relative flex cursor-pointer items-center gap-3 rounded-2xl border bg-card p-3 transition-[border-color,box-shadow] select-none hover:border-foreground/25 has-focus-visible:ring-3 has-focus-visible:ring-primary/25",
              on && "border-primary shadow-[0_0_0_1px_var(--color-primary)] hover:border-primary",
              outside && "opacity-60",
            )}
          >
            <input type="radio" name="crypto-option" value={o.id} checked={on} onChange={() => onChange(o.id)} className="sr-only" aria-describedby={`opt-${o.id}-hint`} />
            <CryptoIcon symbol={o.asset} chain={o.chain} className="size-10" />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <span className="font-heading text-[0.98rem] font-bold">{o.asset}</span>
                <CryptoNetworkBadge option={o} className="text-foreground/75" />
              </span>
              <span id={`opt-${o.id}-hint`} className="mt-0.5 block truncate text-xs text-muted-foreground">
                {outside ? `${usd(o.minCents / 100)} – ${usd(o.maxCents / 100)} on this network` : o.networkLabel}
              </span>
            </span>
            <span className={cn("grid size-4.5 shrink-0 place-items-center rounded-full border-2", on ? "border-primary bg-primary text-primary-foreground" : "border-border")} aria-hidden>
              {on ? <Check className="size-2.5" strokeWidth={4} /> : null}
            </span>
          </label>
        );
      })}
    </fieldset>
  );
}

function useCopy() {
  const [copied, setCopied] = React.useState<string | null>(null);
  const copy = (key: string, value: string) =>
    navigator.clipboard?.writeText(value).then(
      () => {
        setCopied(key);
        window.setTimeout(() => setCopied((k) => (k === key ? null : k)), 1500);
      },
      () => {},
    );
  return { copied, copy };
}

function useCountdown(until: string | null) {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!until) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [until]);
  if (!until) return null;
  const ms = Math.max(0, Date.parse(until) - now);
  return { ms, label: `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, "0")}` };
}

/** Address in groups of four; first and last groups highlighted so it's easy to compare with a wallet app. */
function AddressGroups({ address }: { address: string }) {
  const groups = address.match(/.{1,4}/g) ?? [address];
  return (
    <span className="font-mono text-[0.9rem] leading-relaxed font-semibold">
      {groups.map((g, i) => (
        <React.Fragment key={i}>
          <span className={cn("whitespace-nowrap", i === 0 || i === groups.length - 1 ? "rounded bg-primary/15 px-0.5 text-foreground dark:bg-primary/35" : "text-foreground/70")}>{g}</span>
          {i < groups.length - 1 ? " " : ""}
        </React.Fragment>
      ))}
    </span>
  );
}

/** A big, friendly copy button that turns green for a moment. */
function BigCopy({ value, id, state, label }: { value: string; id: string; state: ReturnType<typeof useCopy>; label: string }) {
  const done = state.copied === id;
  return (
    <button
      type="button"
      onClick={() => state.copy(id, value)}
      aria-label={`Copy ${label}`}
      className={cn(
        "inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-all duration-200 focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none active:scale-95",
        done ? "bg-ok text-white" : "bg-primary/10 text-primary hover:bg-primary/15 dark:bg-primary/25 dark:text-[#d4c8ff]",
      )}
    >
      {done ? <Check className="size-4 animate-in zoom-in-50" strokeWidth={3} aria-hidden /> : <Copy className="size-4" aria-hidden />}
      {done ? "Copied" : "Copy"}
    </button>
  );
}

const STEPS = ["Choose coin", "Send", "Confirm", "Verified"] as const;
/** One-line guide per step, shown under each step. */
const STEP_HINTS = ["Pick a coin", "Copy & send", "Paste TXID", "We verify"] as const;

function Stepper({ current, failed, vertical }: { current: number; failed?: boolean; vertical?: boolean }) {
  return (
    <ol className={vertical ? "space-y-1" : "flex items-center gap-1.5"} aria-label="Payment progress">
      {STEPS.map((s, i) => {
        const done = i < current;
        const active = i === current;
        const bad = failed && i === STEPS.length - 1;
        if (!vertical)
          return (
            <li key={s} aria-current={active ? "step" : undefined} className={cn("h-1.5 flex-1 rounded-full transition-colors duration-500", bad ? "bg-destructive" : done ? "bg-lime" : active ? "bg-white" : "bg-white/20")}>
              <span className="sr-only">
                {s}
                {done ? " (done)" : active ? " (current)" : ""}
              </span>
            </li>
          );
        return (
          <li key={s} aria-current={active ? "step" : undefined} className={cn("flex items-start gap-3 rounded-xl px-2.5 py-2 transition-colors duration-300", active && "bg-white/10")}>
            <span
              className={cn(
                "grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold transition-colors duration-500",
                bad ? "bg-destructive text-white" : done ? "bg-lime text-graphite" : active ? "bg-white text-graphite" : "bg-white/10 text-white/50",
              )}
              aria-hidden
            >
              {bad ? <X className="size-3.5" strokeWidth={3} /> : done ? <Check className="size-3.5" strokeWidth={3} /> : i + 1}
            </span>
            <span className="min-w-0">
              <span className={cn("block text-sm font-semibold", done ? "text-white/80" : active ? "text-white" : "text-white/45")}>{s}</span>
              <span className={cn("block text-[0.7rem] leading-snug", active ? "text-white/70" : "text-white/35")}>{STEP_HINTS[i]}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Rate countdown as a small ring. */
function CountdownRing({ p }: { p: CryptoPaymentView }) {
  const left = useCountdown(p.stage === "awaiting_payment" ? p.quoteExpiresAt : null);
  if (!left) return null;
  const total = Math.max(1, Date.parse(p.quoteExpiresAt) - Date.parse(p.quotedAt));
  const pct = Math.max(0, Math.min(1, left.ms / total));
  const r = 15;
  const c = 2 * Math.PI * r;
  const low = pct < 0.2;
  return (
    <div className="flex items-center gap-2.5" aria-live="off">
      <svg viewBox="0 0 36 36" className="size-9 -rotate-90" aria-hidden>
        <circle cx="18" cy="18" r={r} fill="none" stroke="currentColor" strokeWidth="3.5" className="text-white/15" />
        <circle cx="18" cy="18" r={r} fill="none" strokeWidth="3.5" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - pct)} className={cn("transition-[stroke-dashoffset] duration-1000 ease-linear", low ? "stroke-amber-300" : "stroke-lime")} />
      </svg>
      <span className="leading-tight">
        <span className="block text-[0.68rem] font-semibold tracking-wide text-white/55 uppercase">{left.ms ? "Rate locked" : "Rate expired"}</span>
        <span className={cn("font-heading text-base font-bold tabular-nums", low ? "text-amber-300" : "text-white")}>{left.label}</span>
      </span>
    </div>
  );
}

function StepTitle({ title, hint }: { title: string; hint?: string }) {
  return (
    <div>
      <h3 className="font-heading text-xl leading-tight font-bold">{title}</h3>
      {hint ? <p className="mt-1 text-sm text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function SendStep({ p, onSent }: { p: CryptoPaymentView; onSent: () => void }) {
  const copy = useCopy();
  const [mode, setMode] = React.useState<"copy" | "scan">("copy");
  const left = useCountdown(p.quoteExpiresAt);
  const expired = p.quoteExpired || (left !== null && left.ms === 0);
  return (
    <div className="flex flex-col gap-4 animate-in fade-in slide-in-from-right-4 duration-300">
      <StepTitle title="Send your payment" hint="Use any wallet or exchange." />
      <p className="flex items-center gap-2 rounded-xl bg-soon-soft px-3 py-2 text-sm font-semibold text-soon">
        <TriangleAlert className="size-4 shrink-0" aria-hidden />
        <span>
          Only on <span className="underline decoration-2 underline-offset-2">{p.option.networkLabel}</span>
        </span>
      </p>

      <div role="tablist" aria-label="How to pay" className="grid grid-cols-2 gap-1 rounded-full bg-muted p-1">
        {(
          [
            ["copy", "Copy & paste", Copy],
            ["scan", "Scan QR", QrCode],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={mode === id}
            onClick={() => setMode(id)}
            className={cn("inline-flex h-9 items-center justify-center gap-1.5 rounded-full text-sm font-semibold transition-all duration-200", mode === id ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
          >
            <Icon className="size-4" aria-hidden /> {label}
          </button>
        ))}
      </div>

      {mode === "scan" && p.qr ? (
        <div className="flex flex-col items-center gap-2 animate-in fade-in zoom-in-95 duration-200">
          {/* eslint-disable-next-line @next/next/no-img-element -- a server-generated data: URL, not a remote image */}
          <img src={p.qr} alt={`QR code for the ${p.option.asset} address`} width={208} height={208} className="size-52 rounded-3xl border-4 border-white bg-white p-1.5 shadow-lg ring-1 ring-border" />
          <p className="text-xs text-muted-foreground">{p.option.asset === "BTC" ? "Includes the amount" : "Then type the amount below"}</p>
        </div>
      ) : null}

      <div className="divide-y overflow-hidden rounded-2xl border bg-card">
        <div className="flex items-center justify-between gap-3 p-4">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-muted-foreground">Amount</p>
            <p className="mt-0.5 font-heading text-[1.75rem] leading-none font-extrabold tabular-nums">
              {p.cryptoAmount} <span className="text-base font-bold text-muted-foreground">{p.option.asset}</span>
            </p>
          </div>
          <BigCopy value={p.cryptoAmount} id="amount" state={copy} label="amount" />
        </div>
        <div className="flex items-center justify-between gap-3 p-4">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-muted-foreground">To address</p>
            <p className="mt-1">
              <AddressGroups address={p.address} />
            </p>
          </div>
          <BigCopy value={p.address} id="address" state={copy} label="address" />
        </div>
      </div>

      {expired ? (
        <p role="alert" className="flex items-center gap-2 rounded-xl bg-destructive/10 px-3 py-2.5 text-sm font-medium text-destructive">
          <Clock3 className="size-4 shrink-0" aria-hidden /> This rate expired. Close and start again for a fresh one.
        </p>
      ) : null}

      <button
        type="button"
        onClick={onSent}
        disabled={expired}
        className="group inline-flex h-13 w-full items-center justify-center gap-2 rounded-full bg-primary text-base font-semibold text-primary-foreground shadow-md shadow-primary/25 transition-all hover:bg-primary/90 hover:shadow-lg focus-visible:ring-3 focus-visible:ring-primary/35 focus-visible:outline-none active:scale-[0.99] disabled:opacity-50 disabled:shadow-none"
      >
        I&apos;ve sent it <ArrowRight className="size-5 transition-transform group-hover:translate-x-0.5" aria-hidden />
      </button>
    </div>
  );
}

const MAX_SHOT_BYTES = 5 * 1024 * 1024;
const SHOT_TYPES = ["image/png", "image/jpeg", "image/webp"];

function ConfirmStep({ p, onBack, onDone }: { p: CryptoPaymentView; onBack: () => void; onDone: (p: CryptoPaymentView) => void }) {
  const [txid, setTxid] = React.useState("");
  const [file, setFile] = React.useState<File | null>(null);
  const [drag, setDrag] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const preview = React.useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  React.useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);
  const evm = p.option.badge === "BEP20" || p.option.badge === "ERC20";
  const trimmed = txid.trim();
  const looksRight = trimmed ? (evm ? /^(0x)?[0-9a-fA-F]{64}$/.test(trimmed) : /^[0-9a-fA-F]{64}$/.test(trimmed)) : null;

  const pick = (f: File | null | undefined) => {
    if (!f) return;
    if (!SHOT_TYPES.includes(f.type)) return setError({ message: "Use a PNG, JPEG or WebP image.", field: "screenshot" });
    if (f.size > MAX_SHOT_BYTES) return setError({ message: "That image is over 5 MB.", field: "screenshot" });
    setError((e) => (e?.field === "screenshot" ? null : e));
    setFile(f);
  };

  const pasteTxid = async () => {
    try {
      const t = (await navigator.clipboard.readText()).trim();
      if (t) setTxid(t);
    } catch {
      document.getElementById("cp-txid")?.focus();
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!trimmed) return setError({ message: "Paste the transaction ID.", field: "txid" });
    if (looksRight === false) return setError({ message: "That transaction ID doesn't look right. Copy it again from your wallet.", field: "txid" });
    if (!file) return setError({ message: "Add a screenshot of the payment.", field: "screenshot" });
    setBusy(true);
    try {
      const form = new FormData();
      form.set("txid", trimmed);
      form.set("screenshot", file);
      const res = await fetch(`/api/account/crypto-payments/${encodeURIComponent(p.reference)}/proof`, { method: "POST", body: form, credentials: "same-origin", headers: { accept: "application/json" } });
      const body = (await res.json().catch(() => null)) as { payment?: CryptoPaymentView; error?: { message?: string; field?: string } } | null;
      if (!res.ok || !body?.payment) throw new ApiError(res.status, "ERR", body?.error?.message ?? "We couldn't submit that. Please try again.", body?.error?.field);
      onDone(body.payment);
    } catch (err) {
      setError({ message: err instanceof Error ? err.message : "We couldn't submit that.", field: err instanceof ApiError ? err.field : undefined });
    } finally {
      setBusy(false);
    }
  };

  const ready = Boolean(looksRight && file);

  return (
    <form
      onSubmit={submit}
      onPaste={(e) => {
        // Pasting an image anywhere in this step adds it as the screenshot.
        const img = [...e.clipboardData.files].find((f) => f.type.startsWith("image/"));
        if (img) {
          e.preventDefault();
          pick(img);
        }
      }}
      noValidate
      className="flex flex-col gap-5 animate-in fade-in slide-in-from-right-4 duration-300"
    >
      <StepTitle title="Confirm your payment" hint="Two quick things so we can find it." />

      <div>
        <label htmlFor="cp-txid" className="flex items-center gap-2 text-sm font-semibold">
          <span className={cn("grid size-5 place-items-center rounded-full text-[0.68rem] font-bold transition-colors", looksRight ? "bg-ok text-white" : "bg-muted text-muted-foreground")} aria-hidden>
            {looksRight ? <Check className="size-3" strokeWidth={3} /> : "1"}
          </span>
          Transaction ID
        </label>
        <div className="relative mt-2">
          <input
            id="cp-txid"
            value={txid}
            onChange={(e) => setTxid(e.target.value)}
            spellCheck={false}
            autoComplete="off"
            placeholder={evm ? "0x…" : "Paste it here"}
            aria-invalid={error?.field === "txid" || looksRight === false || undefined}
            aria-describedby="cp-txid-help"
            className={cn(
              "h-13 w-full rounded-2xl border-2 bg-background ps-4 pe-24 font-mono text-[0.82rem] outline-none transition-colors focus:border-primary/60 dark:bg-muted/30",
              looksRight ? "border-ok/60" : looksRight === false || error?.field === "txid" ? "border-destructive/60" : "border-border",
            )}
          />
          <button type="button" onClick={pasteTxid} className="absolute top-1/2 end-2 inline-flex h-9 -translate-y-1/2 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground transition-transform hover:bg-primary/90 active:scale-95">
            <ClipboardPaste className="size-3.5" aria-hidden /> Paste
          </button>
        </div>
        <p id="cp-txid-help" className={cn("mt-1.5 text-xs", looksRight ? "font-semibold text-ok" : looksRight === false ? "text-destructive" : "text-muted-foreground")}>
          {looksRight ? "Looks good" : looksRight === false ? "That doesn't look complete yet" : "Find it in your wallet's transaction details."}
        </p>
      </div>

      <div>
        <p className="flex items-center gap-2 text-sm font-semibold">
          <span className={cn("grid size-5 place-items-center rounded-full text-[0.68rem] font-bold transition-colors", file ? "bg-ok text-white" : "bg-muted text-muted-foreground")} aria-hidden>
            {file ? <Check className="size-3" strokeWidth={3} /> : "2"}
          </span>
          Screenshot
        </p>
        {file && preview ? (
          <div className="mt-2 flex items-center gap-3 rounded-2xl border-2 border-ok/50 bg-ok-soft/40 p-2.5 animate-in fade-in zoom-in-95 duration-200">
            {/* eslint-disable-next-line @next/next/no-img-element -- a local blob: preview of the chosen file */}
            <img src={preview} alt="Your screenshot" className="size-14 rounded-xl border object-cover" />
            <p className="min-w-0 flex-1 truncate text-sm font-semibold">{file.name || "Pasted image"}</p>
            <button type="button" onClick={() => setFile(null)} aria-label="Remove screenshot" className="grid size-9 place-items-center rounded-full text-muted-foreground hover:bg-card hover:text-foreground">
              <X className="size-4" aria-hidden />
            </button>
          </div>
        ) : (
          <label
            onDragOver={(e) => (e.preventDefault(), setDrag(true))}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => (e.preventDefault(), setDrag(false), pick(e.dataTransfer.files?.[0]))}
            className={cn(
              "mt-2 flex cursor-pointer items-center gap-3 rounded-2xl border-2 border-dashed px-4 py-4 transition-all duration-200 has-focus-visible:ring-3 has-focus-visible:ring-primary/25",
              drag ? "scale-[1.01] border-primary bg-primary/5" : "hover:border-primary/50 hover:bg-muted/40",
              error?.field === "screenshot" && "border-destructive/60",
            )}
          >
            <input type="file" accept={SHOT_TYPES.join(",")} className="sr-only" onChange={(e) => pick(e.target.files?.[0])} />
            <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary dark:text-[#c4b5ff]" aria-hidden>
              <ImagePlus className="size-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold">Upload or drop a screenshot</span>
              <span className="block text-xs text-muted-foreground">Or paste it with Ctrl+V</span>
            </span>
          </label>
        )}
      </div>

      {error ? (
        <p role="alert" className="flex items-center gap-2 rounded-xl bg-destructive/8 px-3 py-2.5 text-sm font-medium text-destructive animate-in fade-in">
          <CircleAlert className="size-4 shrink-0" aria-hidden />
          {error.message}
        </p>
      ) : null}

      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
        <button type="button" onClick={onBack} disabled={busy} className="inline-flex h-13 items-center justify-center gap-1.5 rounded-full border px-5 text-sm font-semibold transition-colors hover:bg-muted">
          <ArrowLeft className="size-4" aria-hidden /> Back
        </button>
        <button
          type="submit"
          disabled={busy}
          aria-busy={busy || undefined}
          className={cn(
            "inline-flex h-13 items-center justify-center gap-2 rounded-full text-base font-semibold transition-all focus-visible:ring-3 focus-visible:ring-primary/35 focus-visible:outline-none active:scale-[0.99] disabled:opacity-70",
            ready ? "bg-primary text-primary-foreground shadow-md shadow-primary/25 hover:bg-primary/90" : "bg-primary/80 text-primary-foreground",
          )}
        >
          {busy ? <LoaderCircle className="size-5 animate-spin motion-reduce:animate-none" aria-hidden /> : <ShieldCheck className="size-5" aria-hidden />}
          {busy ? "Submitting…" : "Submit"}
        </button>
      </div>
    </form>
  );
}

function StatusStep({ p, onClose }: { p: CryptoPaymentView; onClose: () => void }) {
  const meta = CRYPTO_STAGE_META[p.stage];
  const approved = p.stage === "approved";
  const rejected = p.stage === "rejected";
  const checking = p.stage === "pending_verification";
  const what = p.product ? "your product unlocks" : p.order ? "your order is placed" : "it's added to your balance";
  return (
    <div className="flex flex-col items-center gap-5 py-2 text-center animate-in fade-in zoom-in-95 duration-300">
      <span className="relative grid size-20 place-items-center" aria-hidden>
        {checking ? <span className="absolute inset-0 animate-ping rounded-full bg-primary/20 [animation-duration:2s] motion-reduce:animate-none" /> : null}
        <span className={cn("relative grid size-20 place-items-center rounded-full", approved ? "bg-ok text-white" : rejected ? "bg-destructive text-white" : checking ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
          {approved ? <Check className="size-10" strokeWidth={3} /> : rejected ? <X className="size-10" strokeWidth={3} /> : checking ? <ShieldCheck className="size-9" /> : <Clock3 className="size-9" />}
        </span>
      </span>
      <div className="max-w-sm">
        <h3 className="font-heading text-2xl font-bold">{approved ? "Payment approved" : checking ? "Thanks! We're on it" : meta.label}</h3>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {approved
            ? p.product?.outcome === "placed"
              ? `${p.product.title} is ready.`
              : p.order?.outcome === "placed"
                ? `Order ${p.order.reference ?? ""} is in review.`
                : "It's been added to your balance."
            : checking
              ? `We're checking it on the blockchain. Once approved, ${what}. We'll notify you.`
              : (p.statusReason ?? meta.explain)}
        </p>
        {p.order?.outcome === "not_placed" && p.order.outcomeReason ? <p className="mt-1.5 text-sm">{p.order.outcomeReason}</p> : null}
        {p.product?.outcome === "not_placed" && p.product.outcomeReason ? <p className="mt-1.5 text-sm">{p.product.outcomeReason}</p> : null}
      </div>

      <dl className="w-full max-w-sm divide-y rounded-2xl border text-sm">
        {(
          [
            ["Amount", `${p.cryptoAmount} ${p.option.asset}`],
            ["Payment ID", p.reference],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3 px-4 py-2.5">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="font-semibold">{v}</dd>
          </div>
        ))}
        {p.txid ? (
          <div className="flex justify-between gap-3 px-4 py-2.5">
            <dt className="text-muted-foreground">Transaction</dt>
            <dd>
              <a href={p.explorerUrl ?? "#"} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-mono text-[0.78rem] font-semibold text-primary hover:underline dark:text-[#c4b5ff]">
                {p.txid.slice(0, 8)}…{p.txid.slice(-6)} <ExternalLink className="size-3.5" aria-hidden />
              </a>
            </dd>
          </div>
        ) : null}
      </dl>

      {p.held.length ? (
        <div className="w-full max-w-sm rounded-2xl bg-secondary/50 p-3.5 text-start text-sm">
          <p className="font-semibold">We&apos;re holding some funds for you</p>
          <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
            {p.held.map((h, i) => (
              <li key={i}>
                {h.reasonLabel}
                {h.amount ? ` · ${h.amount}` : ""} · {h.status === "open" ? "we'll return or credit it" : h.status === "credited" ? "added to your balance" : "returned to you"}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="grid w-full max-w-sm grid-cols-1 gap-2 sm:grid-cols-2">
        {approved && p.product?.outcome === "placed" ? (
          <Link href={`/dashboard/digital-products/${p.product.slug}`} className="inline-flex h-12 items-center justify-center gap-1.5 rounded-full bg-primary text-sm font-semibold text-primary-foreground hover:bg-primary/90 sm:col-span-2">
            Open my product <ArrowRight className="size-4" aria-hidden />
          </Link>
        ) : null}
        <button type="button" onClick={onClose} className="inline-flex h-12 items-center justify-center rounded-full bg-foreground text-sm font-semibold text-background hover:bg-foreground/90">
          Done
        </button>
        <Link href={transactionsHref()} className="inline-flex h-12 items-center justify-center gap-1.5 rounded-full border text-sm font-semibold hover:bg-muted">
          Transactions <ArrowRight className="size-4" aria-hidden />
        </Link>
      </div>
    </div>
  );
}

/**
 * The crypto checkout, one step at a time: choose a coin (unless preselected) → send → confirm (TXID + screenshot)
 * → status. `resume` reopens an existing payment where the customer left off.
 */
export function CryptoCheckoutDialog({
  open,
  onOpenChange,
  amountCents,
  order,
  orderLabel,
  product,
  optionId: preselected,
  resume,
  onChanged,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  amountCents?: number;
  order?: OrderRequest;
  orderLabel?: string;
  /** DIGITAL-PURCHASE-01: a paid digital product (the server fixes the price). */
  product?: { slug: string; title: string };
  optionId?: CryptoOptionId | null;
  resume?: CryptoPaymentView | null;
  onChanged?: () => void;
}) {
  const live = useLiveAccount();
  const avail = useCryptoAvailability(open && !resume);
  const [choice, setChoice] = React.useState<CryptoOptionId | null>(preselected ?? null);
  const [requestKey, setRequestKey] = React.useState(() => crypto.randomUUID().replace(/-/g, ""));
  const [payment, setPayment] = React.useState<CryptoPaymentView | null>(resume ?? null);
  const [sent, setSent] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // Callers remount this with a `key` when the payment or the preselected option changes.

  const options = avail.data?.options ?? [];
  const blocked = avail.data ? (avail.data.reason ?? ((order || product) && !avail.data.checkoutOpen ? "Ordering isn't open yet, so this can't be paid for. Nothing has been charged." : null)) : null;

  const quote = async () => {
    if (!choice) return setError("Choose a coin.");
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ payment: CryptoPaymentView }>("/api/account/crypto-payments", {
        method: "POST",
        headers: { "idempotency-key": requestKey },
        body: JSON.stringify(order ? { optionId: choice, order } : product ? { optionId: choice, product: { slug: product.slug } } : { optionId: choice, amountCents }),
      });
      setPayment(res.payment);
      setSent(false);
      onChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "We couldn't create the payment. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      if (payment && !resume) setRequestKey(crypto.randomUUID().replace(/-/g, ""));
      setError(null);
      setSent(false);
      if (!resume) setPayment(null);
      void live?.refreshWallet();
    }
  };

  const amount = payment?.amountCents ?? amountCents ?? null;
  const forProduct = Boolean(product || payment?.product);
  const forOrder = Boolean(order || payment?.order) || forProduct;
  const awaiting = payment?.stage === "awaiting_payment";
  const step = !payment ? 0 : awaiting ? (sent ? 2 : 1) : payment.stage === "approved" ? 4 : 3;
  const failed = payment?.stage === "rejected" || payment?.stage === "expired" || payment?.stage === "cancelled";
  const purpose = forProduct ? (payment?.product?.title ?? product?.title ?? "Digital product") : forOrder ? (payment?.order?.serviceName ?? orderLabel ?? "Your order") : "Add funds";
  const asset = payment?.option ?? options.find((o) => o.id === choice) ?? null;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden rounded-[1.75rem] p-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-h-[calc(100dvh-0.5rem)] max-sm:max-w-full max-sm:translate-y-0 max-sm:rounded-b-none sm:max-w-[46rem]"
      >
        <DialogTitle className="sr-only">Pay with crypto</DialogTitle>
        <DialogDescription className="sr-only">
          {purpose}
          {amount != null ? `, ${usd(amount / 100)}` : ""}
        </DialogDescription>
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto overscroll-contain md:grid-cols-[15.5rem_minmax(0,1fr)] md:overflow-hidden">
          {/* Summary: a sidebar on wide screens, a compact header on phones. */}
          <aside className="relative isolate overflow-hidden bg-graphite p-5 text-white md:flex md:flex-col md:p-6 dark:bg-[#15161c]">
            <div className="pointer-events-none absolute -top-24 -end-20 -z-10 size-64 rounded-full bg-primary/50 blur-3xl" aria-hidden />
            <div className="pointer-events-none absolute -bottom-24 -start-20 -z-10 size-56 rounded-full bg-lime/15 blur-3xl" aria-hidden />
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                {asset ? (
                  <CryptoIcon symbol={asset.asset} chain={asset.chain} className="size-11 shrink-0 animate-in zoom-in-75 duration-300" />
                ) : (
                  <span className="grid size-11 shrink-0 place-items-center rounded-full bg-white/10" aria-hidden>
                    <Lock className="size-5" />
                  </span>
                )}
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-white/60">{purpose}</p>
                  <p className="font-heading text-2xl leading-tight font-extrabold tabular-nums">{amount != null ? usd(amount / 100) : "—"}</p>
                </div>
              </div>
              <button type="button" onClick={() => close(false)} aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-full text-white/70 hover:bg-white/10 hover:text-white focus-visible:ring-3 focus-visible:ring-white/30 focus-visible:outline-none md:hidden">
                <X className="size-4" aria-hidden />
              </button>
            </div>
            {payment ? (
              <p className="mt-3 inline-flex max-w-full items-center gap-1.5 truncate rounded-full bg-white/10 px-3 py-1 text-xs font-semibold">
                {payment.cryptoAmount} {payment.option.asset} · {payment.option.badge}
              </p>
            ) : null}

            <div className="mt-4 md:hidden">
              <Stepper current={step} failed={failed} />
              <p className="mt-2 flex items-center justify-between text-xs font-semibold text-white/70">
                <span>
                  Step {Math.min(step + 1, 4)} of 4 · {STEPS[Math.min(step, 3)]}
                </span>
                {awaiting && payment ? <MobileTimer p={payment} /> : null}
              </p>
              <p className="mt-0.5 text-xs text-white/55">{STEP_HINTS[Math.min(step, 3)]}</p>
            </div>

            <div className="mt-7 hidden md:block">
              <Stepper current={step} failed={failed} vertical />
            </div>
            <div className="mt-auto hidden pt-6 md:block">{awaiting && payment ? <CountdownRing p={payment} /> : <p className="flex items-center gap-2 text-xs text-white/55"><ShieldCheck className="size-4" aria-hidden /> Checked by our team on the blockchain</p>}</div>
          </aside>

          <div className="relative min-w-0 p-5 sm:p-7 md:overflow-y-auto">
            <button type="button" onClick={() => close(false)} aria-label="Close" className="absolute top-4 end-4 hidden size-9 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none md:grid">
              <X className="size-4" aria-hidden />
            </button>

            {payment ? (
              awaiting ? (
                sent ? (
                  <ConfirmStep key="confirm" p={payment} onBack={() => setSent(false)} onDone={(p) => (setPayment(p), onChanged?.())} />
                ) : (
                  <SendStep key="send" p={payment} onSent={() => setSent(true)} />
                )
              ) : (
                <StatusStep p={payment} onClose={() => close(false)} />
              )
            ) : avail.loading ? (
              <div className="space-y-3" aria-label="Loading payment options">
                <div className="h-7 w-40 animate-pulse rounded-lg bg-muted motion-reduce:animate-none" />
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-16 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />
                ))}
              </div>
            ) : avail.error || blocked ? (
              <div className="flex flex-col items-center gap-3 py-8 text-center">
                <span className="grid size-14 place-items-center rounded-full bg-soon-soft text-soon" aria-hidden>
                  <Lock className="size-6" />
                </span>
                <p role="status" className="max-w-xs text-sm">
                  {avail.error ?? blocked}
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-5 animate-in fade-in duration-300">
                <StepTitle title="Choose a coin" hint="Pick what you'll send. We'll lock the rate for 30 minutes." />
                <CryptoOptionPicker options={options} value={choice} onChange={(id) => (setChoice(id), setError(null))} amountCents={amountCents ?? null} className="min-[480px]:grid-cols-1 sm:grid-cols-2" />
                {error ? (
                  <p role="alert" className="flex items-center gap-2 rounded-xl bg-destructive/8 px-3 py-2.5 text-sm font-medium text-destructive">
                    <CircleAlert className="size-4 shrink-0" aria-hidden />
                    {error}
                  </p>
                ) : null}
                <button
                  type="button"
                  onClick={quote}
                  disabled={busy || !choice}
                  aria-busy={busy || undefined}
                  className="group inline-flex h-13 w-full items-center justify-center gap-2 rounded-full bg-primary text-base font-semibold text-primary-foreground shadow-md shadow-primary/25 transition-all hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-primary/35 focus-visible:outline-none active:scale-[0.99] disabled:opacity-50 disabled:shadow-none"
                >
                  {busy ? <LoaderCircle className="size-5 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
                  {busy ? "Locking your rate…" : "Continue"}
                  {busy ? null : <ArrowRight className="size-5 transition-transform group-hover:translate-x-0.5" aria-hidden />}
                </button>
                <p className="flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
                  <ShieldAlert className="size-3.5 shrink-0" aria-hidden /> We&apos;ll never ask for your recovery phrase or private key.
                </p>
              </div>
            )}

            {awaiting && !sent ? (
              <button type="button" onClick={() => close(false)} className="mx-auto mt-3 block text-sm font-semibold text-muted-foreground hover:text-foreground">
                Finish later
              </button>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function MobileTimer({ p }: { p: CryptoPaymentView }) {
  const left = useCountdown(p.quoteExpiresAt);
  if (!left) return null;
  return (
    <span className="inline-flex items-center gap-1 tabular-nums">
      <Clock3 className="size-3.5" aria-hidden /> {left.label}
    </span>
  );
}

/** Recent crypto payments, with a way back into one that still needs proof. */
export function RecentCryptoPayments({ version = 0 }: { version?: number }) {
  const [items, setItems] = React.useState<CryptoPaymentView[] | null>(null);
  const [open, setOpen] = React.useState<CryptoPaymentView | null>(null);
  const [tick, setTick] = React.useState(0);
  React.useEffect(() => {
    let cancelled = false;
    api<{ items: CryptoPaymentView[] }>("/api/account/crypto-payments").then(
      (r) => !cancelled && setItems(r.items),
      () => !cancelled && setItems([]),
    );
    return () => {
      cancelled = true;
    };
  }, [version, tick]);
  if (!items?.length) return null;
  return (
    <section aria-labelledby="recent-crypto" className="rounded-2xl border bg-card p-4">
      <h2 id="recent-crypto" className="text-sm font-bold">
        Crypto payments
      </h2>
      <ul className="mt-2.5 divide-y">
        {items.slice(0, 5).map((p) => (
          <li key={p.reference} className="flex items-center gap-3 py-2.5">
            <CryptoIcon symbol={p.option.asset} chain={p.option.chain} className="size-8" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">
                {usd(p.amountCents / 100)} <span className="font-normal text-muted-foreground">· {p.cryptoAmount} {p.option.asset}</span>
              </p>
              <p className="truncate text-xs text-muted-foreground">{p.order ? `${p.order.serviceName}` : p.product ? p.product.title : "Add funds"} · {formatDateTime(p.createdAt)}</p>
            </div>
            {p.stage === "awaiting_payment" ? (
              <button type="button" onClick={() => setOpen(p)} className="inline-flex h-8 items-center rounded-full bg-primary px-3 text-xs font-semibold text-primary-foreground hover:bg-primary/90">
                Continue
              </button>
            ) : (
              <button type="button" onClick={() => setOpen(p)} className="rounded-full focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none" aria-label={`Payment ${p.reference}: ${CRYPTO_STAGE_META[p.stage].label}`}>
                <CryptoStageBadge stage={p.stage} />
              </button>
            )}
          </li>
        ))}
      </ul>
      <CryptoCheckoutDialog key={open?.reference ?? "none"} open={Boolean(open)} onOpenChange={(o) => !o && (setOpen(null), setTick((n) => n + 1))} resume={open} amountCents={open?.amountCents} />
    </section>
  );
}
