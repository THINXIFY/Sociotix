import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FLAG_LABEL, REFERRAL_FLAGS, REFERRAL_STATUS_META, REFERRAL_STATUSES } from "@/lib/referrals";
import { REFERRAL_STATUS } from "@/server/db/schema/enums";
import { canonicalEmail, codePrefix, newCode, normalizeCode, shortName } from "@/server/referrals/referrals";

/* Phase 5G-B referral helpers and the customer-facing copy. */

describe("referral codes", () => {
  it("are the first name plus 6 unambiguous characters, and don't repeat", () => {
    const codes = Array.from({ length: 2000 }, () => newCode("Riya"));
    for (const c of codes) expect(c).toMatch(/^RIYA-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{6}$/);
    expect(new Set(codes).size).toBe(codes.length);
    for (const c of codes) expect(normalizeCode(c)).toBe(c); // valid under the stored format
  });

  it("use plain capital letters from the name, or STX when there's no usable name", () => {
    expect(codePrefix("José")).toBe("JOSE");
    expect(codePrefix("Anne-Marie")).toBe("ANNEMARI");
    expect(codePrefix("O'Brien")).toBe("OBRIEN");
    for (const none of ["", "X", "李", "١٢", null, undefined]) expect(codePrefix(none)).toBe("STX");
    expect(newCode()).toMatch(/^STX-[23456789ABCDEFGHJKMNPQRSTVWXYZ]{6}$/);
  });

  it("spread the random part evenly over the alphabet", () => {
    const tally = new Map<string, number>();
    for (let i = 0; i < 6000; i++) for (const ch of newCode().slice(4)) tally.set(ch, (tally.get(ch) ?? 0) + 1);
    expect(tally.size).toBe(30);
    for (const n of tally.values()) expect(Math.abs(n - 1200)).toBeLessThan(200); // 36,000 draws, 1,200 expected each
  });

  it("normalise input and reject anything that isn't a code", () => {
    expect(normalizeCode("  sv-7k2m9qxa ")).toBe("SV-7K2M9QXA");
    for (const bad of ["", "abc", "<script>", "SV 7K2M", "x".repeat(40), null, 42, ["SV-7K2M9QXA"]]) expect(normalizeCode(bad)).toBeNull();
  });
});

describe("privacy and abuse helpers", () => {
  it("compares obvious variants of one inbox as equal", () => {
    expect(canonicalEmail("Jane.Doe+x@gmail.com")).toBe(canonicalEmail("janedoe@googlemail.com"));
    expect(canonicalEmail("jane.doe+x@example.com")).toBe("jane.doe@example.com");
    expect(canonicalEmail("jane@example.com")).not.toBe(canonicalEmail("jane@example.org"));
  });

  it("shows referrers a first name and last initial only", () => {
    expect(shortName("Grace", "Hopper")).toBe("Grace H.");
    expect(shortName("Cher", "")).toBe("Cher");
    expect(shortName(" ", "Smith")).toBe("New member");
  });
});

describe("statuses and copy", () => {
  it("matches the database statuses and has no Invited state", () => {
    expect([...REFERRAL_STATUSES]).toEqual([...REFERRAL_STATUS]);
    expect(Object.values(REFERRAL_STATUS_META).map((m) => m.label)).toEqual(["Signed up", "Under review", "Qualified", "Rejected"]);
    for (const f of REFERRAL_FLAGS) expect(FLAG_LABEL[f].detail.length).toBeGreaterThan(20);
  });

  it("customer page promises no reward amounts, balances or payout dates", () => {
    const ui = readFileSync("src/components/dashboard/live-referrals.tsx", "utf8");
    expect(ui).toContain("Share Sociotix. Grow Together.");
    expect(ui).toContain("Rewards aren&apos;t active yet");
    expect(ui).toContain("Badges are a thank-you, not a payment");
    expect(ui).not.toMatch(/\$\d|usd\(|formatMoney|earn \d|paid within|payout|cash out|withdraw/i);
  });

  it("keeps rewards locked in the database", () => {
    const sql = readFileSync("drizzle/0014_referrals_5g.sql", "utf8");
    expect(sql).toMatch(/referral_policies_locked/);
    expect(sql).toMatch(/referral_rewards_locked/);
    expect(sql).toMatch(/referrals_qualify_locked/);
    expect(sql.match(/SV014/g)).toHaveLength(3);
  });
});
