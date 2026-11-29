"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  CircleAlert,
  LibraryBig,
  LoaderCircle,
  Wallet,
} from "lucide-react";
import { CryptoCheckoutDialog } from "@/components/dashboard/crypto-checkout";
import { usd } from "@/lib/demo-account";
import type { DigitalPurchaseStatus } from "@/lib/digital-products/purchases";
import { api } from "@/lib/live-account";
import { cn } from "@/lib/utils";

/*
 * DIGITAL-PURCHASE-01: buying a paid product from its page. The server decides everything (open, price, ownership,
 * balance); this only shows what it says. Paying with the balance charges immediately; paying with crypto opens the
 * usual crypto checkout, and the product unlocks once two staff members approve the payment.
 */

const primary =
  "inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-5 text-[0.95rem] font-semibold text-primary-foreground shadow-[0_14px_30px_-14px_rgb(112_71_235/0.95)] transition-colors hover:bg-primary/92 focus-visible:ring-3 focus-visible:ring-primary/35 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60";
const secondary =
  "inline-flex h-11 w-full items-center justify-center gap-2 rounded-full border border-primary/40 px-4 text-sm font-semibold text-primary transition-colors hover:bg-primary/[0.07] focus-visible:ring-3 focus-visible:ring-primary/35 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60 dark:text-[#b9a6ff]";

export function ProductPurchase({
  slug,
  title,
  closed,
}: {
  slug: string;
  title: string;
  closed: React.ReactNode;
}) {
  const router = useRouter();
  const [status, setStatus] = React.useState<DigitalPurchaseStatus | null>(
    null,
  );
  const [failed, setFailed] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [cryptoOpen, setCryptoOpen] = React.useState(false);
  const [version, setVersion] = React.useState(0);

  React.useEffect(() => {
    let cancelled = false;
    api<DigitalPurchaseStatus>(
      `/api/account/digital-products/${slug}/purchase`,
    ).then(
      (s) => !cancelled && (setStatus(s), setFailed(false)),
      () => !cancelled && setFailed(true),
    );
    return () => {
      cancelled = true;
    };
  }, [slug, version]);

  if (failed) return <>{closed}</>;
  if (!status)
    return (
      <div
        className="h-12 w-full animate-pulse rounded-full bg-muted motion-reduce:animate-none"
        aria-label="Checking availability"
      />
    );

  const libraryHref = `/dashboard/digital-products/${slug}`;
  if (status.owned)
    return (
      <>
        <Link href={libraryHref} className={primary}>
          <LibraryBig className="size-4" aria-hidden /> Open in My Digital
          Products <ArrowRight className="size-4" aria-hidden />
        </Link>
        <p className="pt-1 text-center text-xs leading-relaxed text-muted-foreground">
          You own this product. Its downloads are in your library.
        </p>
      </>
    );
  if (!status.open || status.priceCents == null) return <>{closed}</>;

  const here = `/digital-products/${slug}`;
  if (!status.signedIn)
    return (
      <>
        <Link
          href={`/login?next=${encodeURIComponent(here)}`}
          className={primary}
        >
          Sign in to buy · {usd(status.priceCents / 100)}
        </Link>
        <p className="pt-1 text-center text-xs leading-relaxed text-muted-foreground">
          Pay from your Sociotix balance or with cryptocurrency (USDT, BTC, ETH,
          BNB). You&apos;ll come straight back here.
        </p>
      </>
    );

  const price = status.priceCents;
  const enough = (status.balanceCents ?? 0) >= price;
  const buy = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/api/account/digital-products/${slug}/purchase`, {
        method: "POST",
        body: "{}",
      });
      router.push(libraryHref);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "The purchase didn't go through. Nothing was charged.",
      );
      setVersion((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={buy}
        disabled={busy || !enough}
        className={primary}
        aria-describedby={`balance-${slug}`}
      >
        {busy ? (
          <LoaderCircle className="size-4 animate-spin" aria-hidden />
        ) : (
          <Wallet className="size-4" aria-hidden />
        )}{" "}
        Buy with balance · {usd(price / 100)}
      </button>
      <p
        id={`balance-${slug}`}
        className={cn(
          "text-center text-xs",
          enough ? "text-muted-foreground" : "text-foreground",
        )}
      >
        Your balance: {usd((status.balanceCents ?? 0) / 100)}
        {enough ? null : (
          <>
            {" · "}
            <Link
              href="/dashboard/add-funds"
              className="font-semibold text-primary underline-offset-2 hover:underline dark:text-[#b9a6ff]"
            >
              Add funds
            </Link>
          </>
        )}
      </p>
      <button
        type="button"
        onClick={() => setCryptoOpen(true)}
        className={secondary}
      >
        Pay with crypto
      </button>
      {error ? (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-xl bg-destructive/10 p-2.5 text-xs text-destructive"
        >
          <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />{" "}
          {error}
        </p>
      ) : null}
      <p className="pt-1 text-center text-xs leading-relaxed text-muted-foreground">
        Balance purchases unlock instantly. Crypto payments unlock the product
        once two team members verify the transaction on the blockchain.
      </p>
      <CryptoCheckoutDialog
        open={cryptoOpen}
        onOpenChange={setCryptoOpen}
        product={{ slug, title }}
        amountCents={price}
        onChanged={() => setVersion((n) => n + 1)}
      />
    </>
  );
}
