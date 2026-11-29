import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseEnv } from "@/server/env";
import { commerceViolations, launchLockViolations } from "../../scripts/ops/preflight";

/*
 * DEP-01: deploy/production.env.example must be a configuration the app accepts as production once its
 * placeholders are filled, keep every postponed integration off, and pass the release preflight.
 */

const parse = (text: string) =>
  Object.fromEntries(
    text
      .split(/\r?\n/)
      .filter((l) => l.trim() && !l.trimStart().startsWith("#"))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  ) as Record<string, string>;

const template = parse(readFileSync("deploy/production.env.example", "utf8"));
const FILLED: Record<string, string> = {
  ...template,
  DATABASE_URL: "postgresql://sociotix_app:0123456789abcdef@127.0.0.1:5434/sociotix_production",
  AUTH_SECRET: "a".repeat(44),
  DATA_ENCRYPTION_KEY: "b".repeat(44),
  EMAIL_TRANSPORT: "resend",
  EMAIL_API_KEY: "re_test_0123456789",
};
const LOCKS_OFF = { submissions: false, refunds: false, adjustments: false, financialOperations: false };

describe("production environment template", () => {
  it("uses placeholders only for secrets", () => {
    for (const k of ["AUTH_SECRET", "DATA_ENCRYPTION_KEY", "EMAIL_API_KEY", "EMAIL_TRANSPORT"]) expect(template[k], k).toMatch(/^<.+>$/);
    expect(template.DATABASE_URL).toBe("postgresql://sociotix_app:<password>@127.0.0.1:5434/sociotix_production");
  });

  it("is accepted as production once filled: canonical https origin, real email, proxy trust, no demo data", () => {
    const env = parseEnv(FILLED);
    expect(env).toMatchObject({ NODE_ENV: "production", APP_ENV: "production", APP_URL: "https://sociotix.com", TRUST_PROXY_HEADERS: true, TRUSTED_PROXY_HOPS: 1, DEMO_MODE: false, EMAIL_TRANSPORT: "resend" });
    expect(env.EMAIL_FROM).toBe("Sociotix <no-reply@sociotix.com>");
    expect(env.CLIENT_IP_HEADER).toBeUndefined();
  });

  it("keeps every postponed integration off and passes the release preflight", () => {
    const env = parseEnv(FILLED);
    expect(env).toMatchObject({ AI_PROVIDER: "none", AI_GENERATION_ENABLED: false, AI_ANONYMOUS_ENABLED: false, PAYMENTS_BANK_ENABLED: false, PAYMENTS_CRYPTO_ENABLED: false, EMAIL_NOTIFICATIONS: false });
    expect(launchLockViolations(env, LOCKS_OFF)).toEqual([]);
  });

  it("refuses unsafe production variations", () => {
    const bad: [string, Record<string, string>][] = [
      ["capture email", { EMAIL_TRANSPORT: "capture" }],
      ["no email provider", { EMAIL_TRANSPORT: "" }],
      ["demo data", { DEMO_MODE: "true" }],
      ["plain http", { APP_URL: "http://sociotix.com" }],
      ["remote database without TLS", { DATABASE_URL: "postgresql://a:b@db.example.com:5432/sociotix_production" }],
      ["no proxy trust", { TRUST_PROXY_HEADERS: "false" }],
      ["same secret twice", { DATA_ENCRYPTION_KEY: "a".repeat(44) }],
      ["NODE_ENV not production", { NODE_ENV: "development" }],
    ];
    for (const [why, change] of bad) expect(() => parseEnv({ ...FILLED, ...change }), why).toThrow();
  });
});

describe("release preflight", () => {
  const env = parseEnv(FILLED);

  it("refuses postponed integrations and code-level locks being switched on", () => {
    const withBank = parseEnv({ ...FILLED, PAYMENTS_BANK_ENABLED: "true", PAYMENTS_BANK_ACCOUNT_NAME: "Sociotix Ltd", PAYMENTS_BANK_NAME: "Bank", PAYMENTS_BANK_ACCOUNT: "GB00TEST0000" });
    expect(launchLockViolations(withBank, LOCKS_OFF).join()).toMatch(/PAYMENTS_BANK_ENABLED/);
    expect(launchLockViolations(parseEnv({ ...FILLED, SOCIAL_PUBLISHING_ENABLED: "instagram" }), LOCKS_OFF).join()).toMatch(/SOCIAL/);
    expect(launchLockViolations(parseEnv({ ...FILLED, AI_ANONYMOUS_ENABLED: "true" }), LOCKS_OFF).join()).toMatch(/AI_/);
    expect(launchLockViolations(env, { ...LOCKS_OFF, submissions: true }).join()).toMatch(/submissions/);
    expect(launchLockViolations(env, { ...LOCKS_OFF, refunds: true }).join()).toMatch(/refunds/);
    expect(launchLockViolations(env, { ...LOCKS_OFF, financialOperations: true }).join()).toMatch(/FINANCIAL_OPERATIONS_ENABLED/);
    expect(launchLockViolations(parseEnv({ APP_ENV: "development" }), LOCKS_OFF).join()).toMatch(/APP_ENV/);
  });

  it("with the commerce lock, refuses open checkout or any purchasable service", () => {
    expect(commerceViolations(false, 0)).toEqual([]);
    expect(commerceViolations(true, 0).join()).toMatch(/checkout/);
    expect(commerceViolations(false, 2).join()).toMatch(/2 service/);
  });

  it("matches the real code locks, which are all off", async () => {
    const { SUBMISSIONS_ENABLED } = await import("@/server/providers/registry");
    const { REFUNDS_ENABLED, ADJUSTMENTS_ENABLED } = await import("@/server/payments/adjustments");
    const { FINANCIAL_OPERATIONS_ENABLED } = await import("@/server/ledger/operations");
    expect(launchLockViolations(env, { submissions: SUBMISSIONS_ENABLED, refunds: REFUNDS_ENABLED, adjustments: ADJUSTMENTS_ENABLED, financialOperations: FINANCIAL_OPERATIONS_ENABLED })).toEqual([]);
  });
});
