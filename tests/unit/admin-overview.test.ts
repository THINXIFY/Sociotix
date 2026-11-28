import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buckets, MAX_CUSTOM_DAYS, resolveRange } from "@/lib/admin-overview";

/* Phase 5H-A date ranges: UTC days, one window per request. */

const NOW = new Date("2026-10-31T15:30:00Z");

describe("resolveRange", () => {
  it("presets end now and start at UTC midnight", () => {
    const t = resolveRange("today", null, null, NOW)!;
    expect(t).toMatchObject({ unit: "hour", from: "2026-10-31", to: "2026-10-31" });
    expect(t.start.toISOString()).toBe("2026-10-31T00:00:00.000Z");
    expect(buckets(t)).toHaveLength(16);
    const w = resolveRange("7d", null, null, NOW)!;
    expect(w.start.toISOString()).toBe("2026-10-25T00:00:00.000Z");
    expect(buckets(w)).toHaveLength(7);
    expect(w.prevStart.getTime()).toBe(w.start.getTime() - (NOW.getTime() - w.start.getTime()));
    expect(buckets(resolveRange("90d", null, null, NOW)!)).toHaveLength(90);
    expect(resolveRange(null, null, null, NOW)!.preset).toBe("30d");
  });

  it("custom ranges are inclusive, capped at now and validated", () => {
    const c = resolveRange("custom", "2026-10-01", "2026-10-31", NOW)!;
    expect(c.end).toEqual(NOW);
    expect(buckets(c)).toHaveLength(31);
    expect(c.label).toBe("Oct 1, 2026 – Oct 31, 2026 (UTC)");
    const past = resolveRange("custom", "2026-01-01", "2026-01-31", NOW)!;
    expect(past.end.toISOString()).toBe("2026-02-01T00:00:00.000Z");
    for (const [f, t] of [["", ""], ["2026-02-01", "2026-01-01"], ["2026-13-01", "2026-12-01"], ["2026-11-01", "2026-11-02"], ["2024-01-01", "2026-01-01"], ["01/01/2026", "2026-01-02"]]) expect(resolveRange("custom", f, t, NOW), `${f}..${t}`).toBeNull();
    expect(resolveRange("custom", "2025-11-01", "2026-10-31", NOW)).not.toBeNull();
    expect(MAX_CUSTOM_DAYS).toBe(366);
    expect(resolveRange("1y", null, null, NOW)).toBeNull();
  });
});

describe("dashboard copy", () => {
  it("labels money honestly and never calls deposits revenue", () => {
    const ui = readFileSync("src/components/admin/live-overview.tsx", "utf8");
    expect(ui).toMatch(/not revenue/);
    // Wallet deposits are never labelled revenue, and the attention strip only lists items that need action.
    expect(ui).not.toMatch(/label="Revenue"[^>]*fundingCents/);
    expect(ui).toMatch(/const due = attentionItems\(d\)\.filter\(\(i\) => i\.count > 0\)/);
    expect(ui).toMatch(/Last step, after the launch sign-off/); // checkout is never presented as a routine step
    expect(ui).toMatch(/not provider invoices/);
    expect(ui).not.toMatch(/setInterval/); // no polling
  });
});

describe("overview greeting, summary and launch checklist", async () => {
  const { greeting, summary, launchSteps } = await import("@/components/admin/live-overview");
  const base = {
    range: { preset: "30d", from: "", to: "", label: "", unit: "day", start: "", end: "", timezone: "UTC" },
    generatedAt: "",
    dataSince: null,
  } as const;
  const zero = { value: 0, previous: null };

  it("greets by the time of day", () => {
    expect([3, 9, 13, 20].map(greeting)).toEqual(["Good evening", "Good morning", "Good afternoon", "Good evening"]);
  });

  it("summarises the period and the queues in one line", () => {
    const d = {
      ...base,
      customers: { total: 0, new: zero, verifiedNew: 0, series: [] },
      orders: { total: 0, placed: zero, valueCents: zero, byStatus: [], series: [], topServices: [], platforms: [], queues: { review: 2, needsInfo: 0, ready: 0, inProgress: 0 } },
    } as never;
    expect(summary(d)).toBe("No new sign-ups or orders in this period yet. 2 items need your attention.");
  });

  it("ticks steps off from real records only, with checkout last", () => {
    const d = {
      ...base,
      services: { total: 118, visible: 118, priced: 59, purchasable: 0, checkoutEnabled: false },
      providers: { ready: 0, total: 0, unknownOutcomes: 0, activeAttempts: 0 },
    } as never;
    const steps = launchSteps(d);
    expect(steps.map((s) => [s.id, s.done])).toEqual([["price", false], ["suppliers", false], ["checks", false], ["checkout", false]]);
    expect(steps[0].detail).toBe("59 of 118 priced · 59 services left");
    expect(steps[0].href).toBe("/admin/services?pricing=unpriced");
  });
});
