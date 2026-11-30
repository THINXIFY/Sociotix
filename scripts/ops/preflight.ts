import { Client } from "pg";
import type { Env } from "@/server/env";
import { getEnv } from "@/server/env";
import { FINANCIAL_OPERATIONS_ENABLED } from "@/server/ledger/operations";
import { ADJUSTMENTS_ENABLED, REFUNDS_ENABLED } from "@/server/payments/adjustments";
import { SUBMISSIONS_ENABLED } from "@/server/providers/registry";
import { loadEnvFiles } from "../db/shared";

/**
 * DEP-01 release preflight, run by deploy-sociotix before anything is built or migrated. It refuses a release
 * whose configuration would switch on something that must stay off before launch sign-off:
 *  - postponed integrations in the env file (bank payments, AI, social, demo data);
 *  - the code-level locks (provider submissions, refunds, adjustments, financial operations);
 *  - with --commerce-lock (the default in /etc/sociotix/deploy.conf): public checkout or any purchasable service.
 * Read-only. Prints variable and check names only, never values. Exit 0 = pass, 1 = refused, 2 = could not check.
 *
 *   npm run ops:preflight -- [--db] [--commerce-lock]
 */

export type CodeLocks = { submissions: boolean; refunds: boolean; adjustments: boolean; financialOperations: boolean };

/**
 * `commerceLock` (from --commerce-lock, i.e. COMMERCE_LOCK=true in deploy.conf) also keeps crypto payments off. Crypto
 * is the one payment method that can be switched on, and only by lifting the commerce lock as part of the signed-off
 * launch (RELEASE_CHECKLIST.md); bank transfers and every postponed integration stay refused regardless.
 */
export function launchLockViolations(env: Env, locks: CodeLocks, opts: { commerceLock?: boolean } = {}): string[] {
  const commerceLock = opts.commerceLock ?? true;
  const out: string[] = [];
  if (env.APP_ENV !== "production" && env.APP_ENV !== "preview") out.push(`APP_ENV must be production or preview on a server (is ${env.APP_ENV})`);
  if (env.DEMO_MODE) out.push("DEMO_MODE must be false");
  if (env.PAYMENTS_BANK_ENABLED) out.push("PAYMENTS_BANK_ENABLED must stay false until payments are approved");
  if (env.PAYMENTS_CRYPTO_ENABLED && commerceLock) out.push("PAYMENTS_CRYPTO_ENABLED must stay false while the commerce lock is on (lift it only as part of the signed-off launch)");
  if (!env.COMMERCE_LOCK && commerceLock) out.push("COMMERCE_LOCK in the env file must stay true while the commerce lock in deploy.conf is on (lift both together at the signed-off launch)");
  if (env.PAYMENTS_CRYPTO_PREVIEW_FIXTURES) out.push("PAYMENTS_CRYPTO_PREVIEW_FIXTURES is for local previews only");
  if (env.NOWPAYMENTS_API_KEY && commerceLock) out.push("NOWPAYMENTS_API_KEY must stay unset while the commerce lock is on (NOWPayments is a payment method, like crypto)");
  if (env.NOWPAYMENTS_SANDBOX && env.APP_ENV === "production") out.push("NOWPAYMENTS_SANDBOX must be false in production");
  if (env.AI_PROVIDER !== "none" || env.AI_GENERATION_ENABLED || env.AI_ANONYMOUS_ENABLED) out.push("AI_PROVIDER, AI_GENERATION_ENABLED and AI_ANONYMOUS_ENABLED must stay off (AI is postponed)");
  if (env.SOCIAL_PROVIDERS_ENABLED || env.SOCIAL_PUBLISHING_ENABLED) out.push("SOCIAL_PROVIDERS_ENABLED and SOCIAL_PUBLISHING_ENABLED must stay empty (social integrations are postponed)");
  if (locks.submissions) out.push("provider submissions are switched on in code (SUBMISSIONS_ENABLED)");
  if (locks.refunds || locks.adjustments) out.push("refunds or wallet adjustments are switched on in code");
  if (locks.financialOperations) out.push("financial operations are switched on in code (FINANCIAL_OPERATIONS_ENABLED)");
  return out;
}

export function commerceViolations(checkoutEnabled: boolean, purchasable: number): string[] {
  const out: string[] = [];
  if (checkoutEnabled) out.push("public checkout (commerce.checkout_enabled) is on");
  if (purchasable > 0) out.push(`${purchasable} service(s) are purchasable (all six launch checks recorded and activated)`);
  return out;
}

async function databaseState(url: string) {
  const db = new Client({ connectionString: url, connectionTimeoutMillis: 10_000, statement_timeout: 10_000, options: "-c default_transaction_read_only=on" });
  await db.connect();
  try {
    const tables = await db.query<{ n: number }>("select count(*)::int as n from information_schema.tables where table_name in ('platform_settings', 'services')");
    // A brand-new database has no schema yet: nothing can be open for sale.
    if (tables.rows[0]!.n < 2) return { checkoutEnabled: false, purchasable: 0, fresh: true };
    const checkout = await db.query<{ on: boolean }>("select exists (select 1 from platform_settings where key = 'commerce.checkout_enabled' and value = 'true'::jsonb) as on");
    const purchasable = await db.query<{ n: number }>("select count(*)::int as n from purchasable_services");
    return { checkoutEnabled: checkout.rows[0]!.on, purchasable: purchasable.rows[0]!.n, fresh: false };
  } finally {
    await db.end().catch(() => {});
  }
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/ops/preflight.ts")) {
  loadEnvFiles();
  (async () => {
    let env: Env;
    try {
      env = getEnv();
    } catch (e) {
      console.error(`✖ ${e instanceof Error ? e.message : String(e)}`);
      process.exit(1);
    }
    const violations = launchLockViolations(env, { submissions: SUBMISSIONS_ENABLED, refunds: REFUNDS_ENABLED, adjustments: ADJUSTMENTS_ENABLED, financialOperations: FINANCIAL_OPERATIONS_ENABLED }, { commerceLock: process.argv.includes("--commerce-lock") });
    if (process.argv.includes("--db") || process.argv.includes("--commerce-lock")) {
      try {
        const state = await databaseState(env.DATABASE_URL!);
        console.log(`  database: ${state.fresh ? "new (no schema yet)" : `checkout ${state.checkoutEnabled ? "on" : "off"}, ${state.purchasable} purchasable services`}`);
        if (process.argv.includes("--commerce-lock")) violations.push(...commerceViolations(state.checkoutEnabled, state.purchasable));
      } catch {
        console.error("✖ Could not read the database (is PostgreSQL running and DATABASE_URL correct?)");
        process.exit(2);
      }
    }
    if (violations.length) {
      console.error("✖ Preflight refused this release:");
      for (const v of violations) console.error(`  - ${v}`);
      process.exit(1);
    }
    console.log(`✔ Preflight passed (${env.APP_ENV}): configuration valid, postponed integrations and launch locks off.`);
  })();
}
