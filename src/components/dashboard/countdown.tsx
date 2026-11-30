"use client";

import * as React from "react";
import { formatDateTime } from "@/lib/i18n";

/*
 * Delivery-time countdowns (ORDER-ETA-01). The estimate is set by the team when they accept or start an order; the
 * countdown ticks in the browser from the real clock. Nothing here changes an order.
 */

const subscribe = (tick: () => void) => {
  const id = window.setInterval(tick, 1_000);
  return () => window.clearInterval(id);
};
/** The current time, updated every second (0 on the server, so nothing time-based renders there). */
export function useNow() {
  return React.useSyncExternalStore(subscribe, () => Math.floor(Date.now() / 1_000) * 1_000, () => 0);
}

/** "2d 4h", "5h 12m" or "12m 30s"; null once the time has passed. */
export function remaining(ms: number) {
  if (ms <= 0) return null;
  const s = Math.floor(ms / 1_000);
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3_600);
  const m = Math.floor((s % 3_600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m ${s % 60}s`;
}

/** "Due in 5h 12m" / "Overdue" as a small chip. Renders nothing until the clock is known. */
export function DueChip({ eta, className = "" }: { eta: string; className?: string }) {
  const now = useNow();
  if (!now) return null;
  const left = remaining(new Date(eta).getTime() - now);
  return (
    <span
      title={formatDateTime(eta)}
      className={`inline-flex h-6 items-center rounded-full px-2.5 text-[0.72rem] font-semibold whitespace-nowrap tabular-nums ${left ? "bg-muted text-foreground/80" : "bg-destructive/10 text-destructive"} ${className}`}
    >
      {left ? `Due in ${left}` : "Overdue"}
    </span>
  );
}

/** The customer-facing countdown block: time left, the exact time, and a calm message if it runs over. */
export function DeliveryCountdown({ eta, delivered = false }: { eta: string; delivered?: boolean }) {
  const now = useNow();
  if (!now || delivered) return null;
  const at = new Date(eta);
  const ms = at.getTime() - now;
  const left = remaining(ms);
  const when = formatDateTime(eta);
  return (
    <div className={`flex items-center justify-between gap-3 rounded-xl px-3.5 py-3 ${left ? "bg-secondary/60" : "bg-soon-soft/60"}`} role="timer" aria-live="off">
      <div className="min-w-0">
        <p className="text-[0.7rem] font-bold tracking-wider text-muted-foreground uppercase">Estimated delivery</p>
        <p className="mt-0.5 text-sm">{left ? when : "Taking a little longer than estimated. Our team is on it."}</p>
      </div>
      {left ? <p className="shrink-0 font-heading text-xl font-extrabold tabular-nums">{left}</p> : null}
    </div>
  );
}
