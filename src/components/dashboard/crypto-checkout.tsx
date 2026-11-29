"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Check, CircleAlert, CircleCheck, Clock3, Copy, ExternalLink, ImagePlus, LoaderCircle, Lock, ShieldAlert, ShieldCheck, TriangleAlert, X } from "lucide-react";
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

function CopyButton({ label, value, id, state }: { label: string; value: string; id: string; state: ReturnType<typeof useCopy> }) {
  const done = state.copied === id;
  return (
    <button
      type="button"
      onClick={() => state.copy(id, value)}
      className={cn(
        "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none",
        done && "border-primary/40 text-primary",
      )}
      aria-label={`Copy ${label}`}
    >
      {done ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
      {done ? "Copied" : "Copy"}
    </button>
  );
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

/** Address in readable groups of four, so customers can compare it with what their wallet shows. */
const grouped = (a: string) => a.replace(/(.{4})/g, "$1 ").trim();

function PayPanel({ p }: { p: CryptoPaymentView }) {
  const copy = useCopy();
  const left = useCountdown(p.stage === "awaiting_payment" ? p.quoteExpiresAt : null);
  const expired = p.quoteExpired || (left !== null && left.ms === 0);
  return (
    <div className="space-y-4">
      <div role="alert" className="flex gap-3 rounded-2xl border-2 border-soon/50 bg-soon-soft/60 p-3.5 text-sm">
        <TriangleAlert className="mt-0.5 size-5 shrink-0 text-soon" aria-hidden />
        <div>
          <p className="font-bold">
            Network: {p.option.networkLabel}
          </p>
          <p className="mt-0.5 leading-relaxed text-foreground/80">{p.option.warning}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[11.5rem_minmax(0,1fr)] sm:items-start">
        {p.qr ? (
          <figure className="mx-auto w-44 sm:w-full">
            {/* eslint-disable-next-line @next/next/no-img-element -- a server-generated data: URL, not a remote image */}
            <img src={p.qr} alt={`QR code for the ${p.option.asset} receiving address`} width={176} height={176} className="aspect-square w-full rounded-2xl border bg-white p-2" />
            <figcaption className="mt-1.5 text-center text-[0.7rem] text-muted-foreground">{p.option.asset === "BTC" ? "Scan: address and amount" : "Scan: address only — enter the amount yourself"}</figcaption>
          </figure>
        ) : null}
        <dl className="min-w-0 space-y-3">
          <div className="rounded-2xl border p-3">
            <dt className="text-xs font-semibold text-muted-foreground">Send exactly</dt>
            <dd className="mt-1 flex flex-wrap items-center justify-between gap-2">
              <span className="font-heading text-2xl font-extrabold tabular-nums">
                {p.cryptoAmount} <span className="text-base text-muted-foreground">{p.option.asset}</span>
              </span>
              <CopyButton label="amount" value={p.cryptoAmount} id="amount" state={copy} />
            </dd>
            <p className="mt-1 text-xs text-muted-foreground">
              = {usd(p.amountCents / 100)} at {Number(p.rateUsd).toLocaleString("en-US", { maximumFractionDigits: 6 })} USD per {p.option.asset}. Network fees are paid by you, on top.
            </p>
          </div>
          <div className="rounded-2xl border p-3">
            <dt className="flex items-center justify-between gap-2 text-xs font-semibold text-muted-foreground">
              To this {p.option.asset} address <CryptoNetworkBadge option={p.option} className="text-foreground/75" />
            </dt>
            <dd className="mt-1.5 flex items-start justify-between gap-2">
              <span className="min-w-0 font-mono text-[0.84rem] leading-relaxed font-semibold break-all">{grouped(p.address)}</span>
              <CopyButton label="address" value={p.address} id="address" state={copy} />
            </dd>
          </div>
        </dl>
      </div>

      <p className={cn("flex items-center gap-2 rounded-xl px-3 py-2 text-sm", expired ? "bg-destructive/10 text-destructive" : "bg-muted/60")} aria-live="polite">
        <Clock3 className="size-4 shrink-0" aria-hidden />
        {expired ? (
          <span>This quote has expired. If you haven&apos;t paid yet, close this and create a new payment for a fresh rate.</span>
        ) : (
          <span>
            Rate held for <span className="font-bold tabular-nums">{left?.label}</span>. Submit your transaction by {formatDateTime(p.submitBy)}.
          </span>
        )}
      </p>
    </div>
  );
}

function ProofForm({ p, onDone }: { p: CryptoPaymentView; onDone: (p: CryptoPaymentView) => void }) {
  const [txid, setTxid] = React.useState("");
  const [file, setFile] = React.useState<File | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<{ message: string; field?: string } | null>(null);
  const preview = React.useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  React.useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);
  const evm = p.option.badge === "BEP20" || p.option.badge === "ERC20";

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!txid.trim()) return setError({ message: "Enter the transaction hash from your wallet or exchange.", field: "txid" });
    if (!file) return setError({ message: "Add a screenshot of the completed payment.", field: "screenshot" });
    setBusy(true);
    try {
      const form = new FormData();
      form.set("txid", txid.trim());
      form.set("screenshot", file);
      const res = await fetch(`/api/account/crypto-payments/${encodeURIComponent(p.reference)}/proof`, { method: "POST", body: form, credentials: "same-origin", headers: { accept: "application/json" } });
      const body = (await res.json().catch(() => null)) as { payment?: CryptoPaymentView; error?: { message?: string; field?: string } } | null;
      if (!res.ok || !body?.payment) throw new ApiError(res.status, "ERR", body?.error?.message ?? "We couldn't submit your proof. Please try again.", body?.error?.field);
      onDone(body.payment);
    } catch (err) {
      setError({ message: err instanceof Error ? err.message : "We couldn't submit your proof.", field: err instanceof ApiError ? err.field : undefined });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-2xl border bg-muted/25 p-4" noValidate>
      <h3 className="text-sm font-bold">After you&apos;ve sent it</h3>
      <div>
        <label htmlFor="cp-txid" className="text-sm font-semibold">
          Transaction hash (TXID)
        </label>
        <input
          id="cp-txid"
          value={txid}
          onChange={(e) => setTxid(e.target.value)}
          spellCheck={false}
          autoComplete="off"
          inputMode="text"
          placeholder={evm ? "0x…" : "64-character hash"}
          aria-invalid={error?.field === "txid" || undefined}
          aria-describedby="cp-txid-help"
          className="mt-1.5 h-11 w-full rounded-xl border bg-card px-3 font-mono text-[0.82rem] outline-none focus:border-primary/60 focus:ring-3 focus:ring-primary/15 aria-invalid:border-destructive"
        />
        <p id="cp-txid-help" className="mt-1 text-xs text-muted-foreground">
          Find it in your wallet&apos;s transaction details or your exchange&apos;s withdrawal history.
        </p>
      </div>
      <div>
        <span className="text-sm font-semibold">Payment screenshot</span>
        <label
          className={cn(
            "mt-1.5 flex cursor-pointer items-center gap-3 rounded-xl border border-dashed bg-card p-3 text-sm transition-colors hover:border-foreground/30 has-focus-visible:ring-3 has-focus-visible:ring-primary/25",
            error?.field === "screenshot" && "border-destructive",
          )}
        >
          <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          {/* eslint-disable-next-line @next/next/no-img-element -- a local blob: preview of the chosen file */}
          {preview ? <img src={preview} alt="" className="size-12 rounded-lg border object-cover" /> : <ImagePlus className="size-5 text-muted-foreground" aria-hidden />}
          <span className="min-w-0 flex-1 truncate">{file ? file.name : "Choose a JPEG, PNG or WebP (max 5 MB)"}</span>
        </label>
        <p className="mt-1 text-xs text-muted-foreground">Stored privately; only our payments team sees it. We always verify the transaction on the blockchain itself.</p>
      </div>
      {error ? (
        <p role="alert" className="flex gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-sm">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
          {error.message}
        </p>
      ) : null}
      <button type="submit" disabled={busy} aria-busy={busy || undefined} className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-primary text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-primary/35 focus-visible:outline-none disabled:opacity-60">
        {busy ? <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <ShieldCheck className="size-4" aria-hidden />}
        {busy ? "Submitting…" : "Submit for verification"}
      </button>
    </form>
  );
}

function StatusPanel({ p }: { p: CryptoPaymentView }) {
  const meta = CRYPTO_STAGE_META[p.stage];
  return (
    <div className="space-y-3">
      <div className={cn("flex gap-3 rounded-2xl p-4 text-sm", p.stage === "approved" ? "bg-lime/20" : p.stage === "rejected" ? "bg-destructive/8" : "bg-secondary/60")}>
        {p.stage === "approved" ? <CircleCheck className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden /> : p.stage === "rejected" ? <ShieldAlert className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden /> : <Clock3 className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />}
        <div className="min-w-0">
          <p className="font-bold">{meta.label}</p>
          <p className="mt-0.5 leading-relaxed text-foreground/80">{p.statusReason ?? meta.explain}</p>
          {p.order?.outcome === "placed" && p.order.reference ? <p className="mt-1.5 font-semibold">Order {p.order.reference} is in review.</p> : null}
          {p.order?.outcome === "not_placed" && p.order.outcomeReason ? <p className="mt-1.5">{p.order.outcomeReason}</p> : null}
          {p.product?.outcome === "placed" ? (
            <p className="mt-1.5 font-semibold">
              {p.product.title} is ready.{" "}
              <Link href={`/dashboard/digital-products/${p.product.slug}`} className="underline underline-offset-2">
                Open My Digital Products
              </Link>
            </p>
          ) : null}
          {p.product?.outcome === "not_placed" && p.product.outcomeReason ? <p className="mt-1.5">{p.product.outcomeReason}</p> : null}
        </div>
      </div>
      {p.held.length ? (
        <section aria-label="Funds we're holding for you" className="rounded-2xl border border-primary/30 bg-secondary/40 p-4 text-sm">
          <p className="flex items-center gap-2 font-bold">
            <ShieldCheck className="size-4 text-primary" aria-hidden /> Funds we&apos;re holding for you
          </p>
          <ul className="mt-2 space-y-1.5">
            {p.held.map((h, i) => (
              <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <span>
                  {h.reasonLabel}
                  {h.amount ? <span className="text-muted-foreground"> · {h.amount}</span> : null}
                  {h.usdCents ? <span className="text-muted-foreground"> (≈ {usd(h.usdCents / 100)})</span> : null}
                </span>
                <span className="font-semibold">{h.status === "open" ? "Held — we'll return or credit it" : h.status === "credited" ? "Added to your balance" : "Returned to you"}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">Nothing you sent is kept: our team returns it on-chain or adds it to your balance, and contacts you if we need your return address.</p>
        </section>
      ) : null}
      <dl className="divide-y rounded-2xl border text-sm">
        {[
          ["Amount", `${p.cryptoAmount} ${p.option.asset} · ${usd(p.amountCents / 100)}`],
          ["Network", p.option.networkLabel],
          ["Submitted", p.submittedAt ? formatDateTime(p.submittedAt) : "—"],
        ].map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3 px-3.5 py-2.5">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="min-w-0 text-end font-medium">{v}</dd>
          </div>
        ))}
        {p.txid ? (
          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
            <dt className="text-muted-foreground">Transaction</dt>
            <dd className="min-w-0">
              <a href={p.explorerUrl ?? "#"} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1 font-mono text-[0.78rem] font-semibold text-primary hover:underline">
                <span className="truncate">{p.txid.slice(0, 10)}…{p.txid.slice(-8)}</span> <ExternalLink className="size-3.5 shrink-0" aria-hidden />
              </a>
            </dd>
          </div>
        ) : null}
      </dl>
    </div>
  );
}

/**
 * The crypto checkout: choose a wallet (unless preselected) → quote with amount, address, QR and countdown →
 * submit TXID and screenshot → status. `resume` reopens an existing payment where the customer left off.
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
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  // Callers remount this with a `key` when the payment or the preselected option changes.

  const options = avail.data?.options ?? [];
  const blocked = avail.data ? (avail.data.reason ?? ((order || product) && !avail.data.checkoutOpen ? "Ordering isn't open yet, so this can't be paid for. Nothing has been charged." : null)) : null;

  const quote = async () => {
    if (!choice) return setError("Choose a coin and network.");
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ payment: CryptoPaymentView }>("/api/account/crypto-payments", {
        method: "POST",
        headers: { "idempotency-key": requestKey },
        body: JSON.stringify(order ? { optionId: choice, order } : product ? { optionId: choice, product: { slug: product.slug } } : { optionId: choice, amountCents }),
      });
      setPayment(res.payment);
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
      if (!resume) setPayment(null);
      void live?.refreshWallet();
    }
  };

  const amount = payment?.amountCents ?? amountCents ?? null;
  const forProduct = Boolean(product || payment?.product);
  const forOrder = Boolean(order || payment?.order) || forProduct;
  const title = !payment ? "Pay with crypto" : payment.stage === "awaiting_payment" ? `Send ${payment.option.asset}` : CRYPTO_STAGE_META[payment.stage].label;

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent showCloseButton={false} className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 max-sm:top-auto max-sm:bottom-0 max-sm:max-w-full max-sm:translate-y-0 max-sm:rounded-b-none sm:max-w-xl">
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="relative isolate overflow-hidden bg-graphite px-5 pt-5 pb-5 text-white dark:bg-[#17181e]">
            <div className="pointer-events-none absolute -top-20 -end-16 -z-10 size-56 rounded-full bg-primary/40 blur-3xl" aria-hidden />
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <DialogTitle className="font-heading text-lg font-bold text-white">{title}</DialogTitle>
                <DialogDescription className="text-sm text-white/65">
                  {forProduct ? (payment?.product?.title ?? product?.title ?? "Digital product") : forOrder ? (payment?.order?.serviceName ?? orderLabel ?? "For your order") : "Add funds to your balance"} · verified on the blockchain by two team members
                </DialogDescription>
              </div>
              <button type="button" onClick={() => close(false)} aria-label="Close" className="grid size-9 shrink-0 place-items-center rounded-full text-white/70 hover:bg-white/10 hover:text-white">
                <X className="size-4" aria-hidden />
              </button>
            </div>
            <div className="mt-4 flex items-end justify-between gap-3">
              <div>
                <p className="text-xs text-white/55">{forProduct ? "Price" : forOrder ? "Order total" : "Amount"}</p>
                <p className="font-heading text-3xl font-extrabold tabular-nums">{amount != null ? usd(amount / 100) : "—"}</p>
              </div>
              {payment ? (
                <span className="flex items-center gap-2 rounded-full bg-white/10 py-1 ps-1 pe-3 text-sm font-semibold">
                  <CryptoIcon symbol={payment.option.asset} chain={payment.option.chain} className="size-7" /> {payment.option.asset} <CryptoNetworkBadge option={payment.option} className="text-white/80" />
                </span>
              ) : null}
            </div>
          </div>

          <div className="space-y-4 p-5">
            {payment ? (
              payment.stage === "awaiting_payment" ? (
                <>
                  <PayPanel p={payment} />
                  <ProofForm p={payment} onDone={(p) => (setPayment(p), onChanged?.())} />
                </>
              ) : (
                <StatusPanel p={payment} />
              )
            ) : avail.loading ? (
              <div className="grid grid-cols-1 gap-2 min-[480px]:grid-cols-2" aria-label="Loading payment options">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-16 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />
                ))}
              </div>
            ) : avail.error || blocked ? (
              <p role="status" className="flex gap-2.5 rounded-2xl border border-soon/30 bg-soon-soft/50 p-4 text-sm">
                <Lock className="mt-0.5 size-4 shrink-0 text-soon" aria-hidden />
                {avail.error ?? blocked}
              </p>
            ) : (
              <>
                <section aria-labelledby="cp-choose">
                  <h3 id="cp-choose" className="mb-2.5 text-sm font-bold">
                    Choose coin and network
                  </h3>
                  <CryptoOptionPicker options={options} value={choice} onChange={setChoice} amountCents={amountCents ?? null} />
                </section>
                <ol className="space-y-2 text-sm">
                  {["We lock an exchange rate for you and show the exact amount and our wallet address.", "You send it from your own wallet or exchange — on the network shown.", "You submit the transaction hash and a screenshot.", order ? "Two team members verify it on the blockchain; then your order is placed." : "Two team members verify it on the blockchain; then it's added to your balance."].map((s, i) => (
                    <li key={s} className="flex gap-2.5">
                      <span className="grid size-5 shrink-0 place-items-center rounded-full bg-muted text-[0.68rem] font-bold" aria-hidden>
                        {i + 1}
                      </span>
                      {s}
                    </li>
                  ))}
                </ol>
                <p className="flex gap-2 rounded-xl bg-muted/60 p-3 text-xs leading-relaxed text-muted-foreground">
                  <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                  Sociotix will never ask for your private key, seed phrase or wallet password. Anyone who does is not us.
                </p>
              </>
            )}
          </div>
        </div>

        <div className="space-y-2 border-t bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {/* Errors sit next to the action that caused them, so they're visible without scrolling on a phone. */}
          {error ? (
            <p role="alert" className="flex gap-2 rounded-2xl border border-destructive/30 bg-destructive/5 p-3 text-sm">
              <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
              {error}
            </p>
          ) : null}
          {!payment && !blocked && !avail.error && !avail.loading ? (
            <button
              type="button"
              onClick={quote}
              disabled={busy || !choice}
              aria-busy={busy || undefined}
              className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary text-sm font-semibold text-primary-foreground hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-primary/35 focus-visible:outline-none disabled:opacity-60"
            >
              {busy ? <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> : <Lock className="size-4" aria-hidden />}
              {busy ? "Getting a rate…" : "Get payment details"}
            </button>
          ) : payment && payment.stage !== "awaiting_payment" ? (
            <Link href={transactionsHref()} className="inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-full border text-sm font-semibold hover:bg-muted">
              View in Transactions <ArrowRight className="size-4" aria-hidden />
            </Link>
          ) : null}
          <button type="button" onClick={() => close(false)} className="inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-full border text-sm font-semibold transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none">
            {payment?.stage === "awaiting_payment" ? "I'll finish later" : "Close"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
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
