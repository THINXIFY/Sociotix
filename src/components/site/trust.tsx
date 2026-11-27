import Link from "next/link";
import { BadgeCheck, Headset, KeyRound, ListChecks, type LucideIcon, Scale, ShieldCheck, Wallet } from "lucide-react";
import { Section, SectionHeading } from "@/components/site/primitives";
import { cn } from "@/lib/utils";

/*
 * "Why Sociotix" trust points. Every claim here describes how Sociotix already works today (order review, link-only
 * orders, delivery evidence before completion, automatic wallet refunds on cancel/reject, recorded status history,
 * ticket support, no guaranteed outcomes). Don't add claims about account quality, refills or payments until they
 * are actually true: they belong here only once a supplier, refill policy or payment method exists.
 */

export const TRUST_POINTS: { icon: LucideIcon; title: string; body: string; short: string }[] = [
  {
    icon: ShieldCheck,
    title: "Every order is reviewed by a person",
    body: "Our team checks each order before any work starts, so problems are caught early, not after you've waited.",
    short: "Reviewed by our team before work starts",
  },
  {
    icon: KeyRound,
    title: "We never ask for your password",
    body: "All we need is a public link to your profile or post. Your login stays yours, always.",
    short: "No password needed, just a public link",
  },
  {
    icon: BadgeCheck,
    title: "Delivery is checked before it's complete",
    body: "Before we mark an order complete, our team records that it was delivered as ordered and confirms it on the target.",
    short: "Delivery checked before it's marked complete",
  },
  {
    icon: Wallet,
    title: "Full refund if we can't do it",
    body: "If an order is cancelled or rejected, the full amount goes straight back to your wallet. No forms to fill in.",
    short: "Full refund to your wallet if cancelled or rejected",
  },
  {
    icon: ListChecks,
    title: "Every step is visible",
    body: "Follow your order from Awaiting review to In progress to Completed. Every change is recorded on the order.",
    short: "Track every step, with a full history",
  },
  {
    icon: Headset,
    title: "Real people in support",
    body: "Open a ticket from your dashboard and a member of our team replies there, linked to your order.",
    short: "Real people answer your support tickets",
  },
];

const HONEST = {
  icon: Scale,
  title: "No fake promises",
  body: "Results on social platforms depend on the platforms themselves, so we never guarantee outcomes we can't control. We tell you exactly what we'll do, and then we do it.",
};

/** Homepage section: the six working practices plus the honesty statement. */
export function TrustSection() {
  return (
    <Section id="trust" className="border-t">
      <SectionHeading eyebrow="Why Sociotix" title={<>Honest work you can check.</>} description="No shortcuts, no hidden steps. Here's how every order on Sociotix is handled." />
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {TRUST_POINTS.map((p) => (
          <li key={p.title} className="flex gap-4 rounded-3xl border bg-card p-5 sm:p-6">
            <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-primary/[0.08] text-primary dark:bg-primary/20 dark:text-[#c4b5ff]" aria-hidden>
              <p.icon className="size-5" />
            </span>
            <div className="min-w-0">
              <h3 className="text-base font-bold">{p.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-pretty text-muted-foreground">{p.body}</p>
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-col gap-4 rounded-3xl bg-graphite p-5 text-white sm:flex-row sm:items-center sm:p-6 dark:bg-[#17181d] dark:ring-1 dark:ring-white/10">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-lime text-graphite" aria-hidden>
          <HONEST.icon className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-bold">{HONEST.title}</h3>
          <p className="mt-1 text-sm leading-relaxed text-pretty text-white/75">{HONEST.body}</p>
        </div>
        <Link href="/help/how-ordering-works" className="inline-flex h-10 shrink-0 items-center justify-center rounded-full px-4 text-sm font-semibold text-white ring-1 ring-white/25 transition-colors hover:bg-white/10 focus-visible:ring-3 focus-visible:ring-white/40 focus-visible:outline-none">
          How ordering works
        </Link>
      </div>
    </Section>
  );
}

/** Compact version for the order page: four short lines. */
export function OrderPromise({ className }: { className?: string }) {
  const points = [TRUST_POINTS[0], TRUST_POINTS[1], TRUST_POINTS[2], TRUST_POINTS[3]];
  return (
    <section aria-labelledby="order-promise-title" className={cn("rounded-2xl border bg-card p-4", className)}>
      <h3 id="order-promise-title" className="flex items-center gap-2 text-sm font-bold">
        <ShieldCheck className="size-4 text-primary dark:text-[#c4b5ff]" aria-hidden /> Our promise on every order
      </h3>
      <ul className="mt-2.5 space-y-2">
        {points.map((p) => (
          <li key={p.title} className="flex items-start gap-2.5 text-[0.82rem] text-muted-foreground">
            <p.icon className="mt-0.5 size-3.5 shrink-0 text-ok" aria-hidden />
            <span>{p.short}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
