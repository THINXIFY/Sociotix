"use client";

import * as React from "react";
import { ArrowRight, CircleCheck, Clock3, ExternalLink, Loader2, ShieldCheck, Zap } from "lucide-react";
import type { CustomerDeposit, MethodReadiness } from "@/lib/deposits";
import { usd } from "@/lib/demo-account";
import { api } from "@/lib/live-account";
import { cn } from "@/lib/utils";
import { useLiveAccount } from "./live-account";
import { DepositStatusBadge } from "./live-deposit";
import { CryptoIcon } from "./wallet-ui";

/*
 * PAY-NOWPAY-01: instant crypto checkout through NOWPayments. The customer is sent to NOWPayments' own secure
 * page to pay; the balance updates by itself once NOWPayments confirms the payment (the server re-checks it).
 */

/** "Pay $X with crypto" card, shown at the top of the Crypto tab when NOWPayments is switched on. */
export function InstantCryptoCheckout({ methods, amountCents }: { methods: MethodReadiness[] | null; amountCents: number | null }) {
  const method = methods?.find((m) => m.id === "nowpayments");
  // One key per amount: a double click or a retry opens the same checkout instead of a second one.
  const keys = React.useRef(new Map<number, string>());
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  if (!method?.acceptingRequests) return null;

  const start = async () => {
    if (!amountCents) return;
    setBusy(true);
    setError(null);
    let key = keys.current.get(amountCents);
    if (!key) {
      key = crypto.randomUUID().replace(/-/g, "");
      keys.current.set(amountCents, key);
    }
    try {
      const res = await api<{ reference: string; payUrl: string }>("/api/account/deposits/nowpayments", { method: "POST", headers: { "idempotency-key": key }, body: JSON.stringify({ amountCents }) });
      window.location.assign(res.payUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The checkout couldn't be opened. Please try again.");
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="instant-crypto-title" className="overflow-hidden rounded-2xl border border-primary/30 bg-gradient-to-br from-primary/[0.06] to-transparent p-4 sm:p-5 dark:from-primary/15">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id="instant-crypto-title" className="flex flex-wrap items-center gap-2 font-heading text-base font-bold">
            <Zap className="size-4 text-primary" aria-hidden /> Instant crypto checkout
            <span className="rounded-full bg-primary px-2 py-0.5 text-[0.65rem] font-bold tracking-wide text-primary-foreground uppercase">Recommended</span>
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">Pay with USDT, BTC, ETH, BNB and many more. Added to your balance automatically, usually within minutes.</p>
        </div>
        <span className="flex -space-x-2" aria-hidden>
          {["USDT", "BTC", "ETH", "BNB"].map((a) => (
            <CryptoIcon key={a} symbol={a} className="size-8 rounded-full ring-2 ring-card" />
          ))}
        </span>
      </div>
      <button
        type="button"
        onClick={start}
        disabled={busy || !amountCents}
        className="mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 text-[0.95rem] font-semibold text-primary-foreground shadow-[0_10px_28px_-14px_rgb(112_71_235/0.8)] transition-colors hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-primary/35 focus-visible:outline-none disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none sm:w-auto"
      >
        {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
        {busy ? "Opening secure checkout…" : amountCents ? `Pay ${usd(amountCents / 100)} with crypto` : "Enter an amount first"}
        {busy ? null : <ArrowRight className="size-4 rtl:-scale-x-100" aria-hidden />}
      </button>
      {error ? (
        <p role="alert" className="mt-3 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
          {error}
        </p>
      ) : null}
      <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck className="size-3.5 shrink-0" aria-hidden /> You&apos;ll pay on NOWPayments&apos; secure page. The network fee is shown there.
      </p>
    </section>
  );
}

/**
 * Shown after NOWPayments sends the customer back (?deposit=DEP-…). Follows the deposit until it's credited or
 * closed, so the customer knows the payment arrived.
 */
export function CheckoutReturnBanner() {
  const live = useLiveAccount();
  // Read once in the browser (the server renders nothing here, so there's no mismatch).
  const [ref] = React.useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const r = new URLSearchParams(window.location.search).get("deposit");
    return r && /^DEP-[A-Z0-9]{4,20}$/.test(r) ? r : null;
  });
  const [deposit, setDeposit] = React.useState<CustomerDeposit | null>(null);

  React.useEffect(() => {
    if (!ref) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const { deposit: d } = await api<{ deposit: CustomerDeposit }>(`/api/account/deposits/${ref}`);
        if (stop) return;
        setDeposit(d);
        if (d.status === "credited") void live?.refreshWallet();
        // Keep checking while it can still change.
        if (["created", "awaiting_payment", "settling", "settled"].includes(d.status)) timer = setTimeout(load, 10_000);
      } catch {
        if (!stop) timer = setTimeout(load, 20_000);
      }
    };
    void load();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [ref, live]);

  if (!ref || !deposit || deposit.method !== "nowpayments") return null;
  const done = deposit.status === "credited";
  const waiting = deposit.status === "awaiting_payment";
  return (
    <div role="status" className={cn("mt-4 flex flex-wrap items-center gap-3 rounded-2xl border p-4", done ? "border-ok/30 bg-ok-soft/50" : "border-primary/25 bg-secondary/40")}>
      <span className={cn("grid size-10 shrink-0 place-items-center rounded-full", done ? "bg-ok-soft text-ok" : "bg-primary/10 text-primary")} aria-hidden>
        {done ? <CircleCheck className="size-5" /> : <Clock3 className="size-5" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">
          {done ? `${usd(deposit.amountCents / 100)} was added to your balance` : waiting ? "Waiting for your crypto payment" : deposit.status === "under_review" ? "Payment received. Our team is checking it" : `${usd(deposit.amountCents / 100)} top-up: ${deposit.status === "settling" ? "confirming on the blockchain" : "updated"}`}
        </p>
        <p className="text-sm text-muted-foreground">
          {done
            ? "Thanks! You can use it right away."
            : waiting
              ? "If you've paid, it can take a few minutes for the network to confirm it. This page updates by itself."
              : (deposit.statusReason ?? "This page updates by itself.")}
        </p>
      </div>
      <span className="flex items-center gap-2">
        <span className="font-mono text-xs text-muted-foreground">{deposit.reference}</span>
        <DepositStatusBadge status={deposit.status} />
        {waiting && deposit.payUrl ? (
          <a href={deposit.payUrl} className="inline-flex h-9 items-center gap-1.5 rounded-full border bg-card px-3 text-xs font-semibold hover:bg-muted">
            Open checkout <ExternalLink className="size-3.5" aria-hidden />
          </a>
        ) : null}
      </span>
    </div>
  );
}
