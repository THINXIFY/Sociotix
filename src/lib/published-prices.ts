import * as React from "react";
import { type Service, type ServiceCategory, SERVICES } from "@/lib/catalog";

/*
 * Published prices on the public site and in the order flow.
 *
 * The catalog in lib/catalog.ts is static, but prices live in the database (admin → Services & Pricing). This store
 * loads them once from GET /api/catalog/prices and fills `price` and `limits` on the shared service objects, so every
 * screen that looks a service up (SERVICE_BY_ID, SERVICES) shows the same, current price. Components that display
 * prices call usePublishedPrices() so they re-render when the prices arrive.
 *
 * A price never makes a service orderable: `status` stays "preview" (shown as "Ordering soon") until the service
 * passes every launch check, and the server and database refuse orders for it until then.
 */

type Published = Record<string, { amount: number; currency: string; unit: string; min: number | null; max: number | null; orderable: boolean }>;

let version = 0;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn));

export function loadPublishedPrices() {
  if (loading) return loading;
  loading = fetch("/api/catalog/prices")
    .then((r) => (r.ok ? (r.json() as Promise<{ prices: Published }>) : { prices: {} as Published }))
    .then(({ prices }) => {
      for (const s of SERVICES) {
        const p = prices[s.id];
        if (!p) continue;
        s.price = { amount: p.amount, currency: p.currency, unit: p.unit };
        if (p.min && p.max) s.limits = { min: p.min, max: p.max };
      }
      version++;
      listeners.forEach((l) => l());
    })
    .catch(() => {
      loading = null; // try again next time a screen asks
    });
  return loading;
}

/** Loads published prices on first use; returns a number that changes when they arrive (use it as a memo dependency). */
export function usePublishedPrices() {
  React.useEffect(() => void loadPublishedPrices(), []);
  return React.useSyncExternalStore(subscribe, () => version, () => 0);
}

/** Campaign services are quoted per campaign, never per 1,000. */
export const QUOTED_CATEGORIES = new Set<ServiceCategory>(["advertising", "promotion", "messaging", "seo", "community", "music"]);

export const money = (n: number) => `$${n < 0.1 ? n.toFixed(3).replace(/0$/, "") : n.toFixed(2)}`;

/** A total for `qty` units, rounded UP to the cent (never quotes less than the order would cost). */
export const estimateTotal = (perThousand: number, qty: number) => `$${(Math.ceil(perThousand * qty * 100 / 1000 - 1e-9) / 100).toFixed(2)}`;

/** Three example quantities that make sense for the price (cheap views in 10Ks), within the order limits. */
export function sampleQuantities(amount: number, limits: { min: number; max: number } | null) {
  const base = amount < 0.5 ? [10_000, 50_000, 100_000] : [1_000, 5_000, 10_000];
  const fit = base.filter((q) => !limits || (q >= limits.min && q <= limits.max));
  return fit.length ? fit : limits ? [limits.min] : base;
}

/** "$4.81 per 1,000", "Custom quote", or "Price coming soon". */
export function priceLabel(s: Pick<Service, "price" | "category">) {
  if (s.price) return `${money(s.price.amount)} ${s.price.unit}`;
  return QUOTED_CATEGORIES.has(s.category) ? "Custom quote" : "Price coming soon";
}
