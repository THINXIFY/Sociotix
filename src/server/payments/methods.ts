import "server-only";
import { type BankInstructions, DEPOSIT_LIMITS_CENTS, type DepositMethodId, type MethodReadiness } from "@/lib/deposits";
import type { Executor } from "../db/client";
import { type Env, getEnv } from "../env";
import { nowpaymentsConfigured, nowpaymentsSwitchedOn } from "./nowpayments";

/**
 * The server-side payment-method registry: the single source of truth for
 * what customers can use and what staff can verify.
 *
 * - Bank transfer is the only method Sociotix can operate without a
 *   third-party processor. It becomes available only when the operator turns
 *   it on and supplies the business's real receiving account (env), and it is
 *   verified by staff against the bank's own statement, by two people.
 * - Crypto (PAY-CRYPTO-01) is paid manually to Sociotix's own wallets and
 *   verified on the blockchain by two staff members; it's on only when the
 *   operator sets PAYMENTS_CRYPTO_ENABLED (and each wallet is enabled).
 * - Card and PayPal need an approved processor (OPEN_DECISIONS D3)
 *   and an integration that doesn't exist yet. They are never "configured",
 *   whatever the environment says: there is no adapter to verify settlement,
 *   so no address, rate or confirmation is ever produced for them.
 */

/** Processor key stored on each deposit (and used for clearing accounts and payment references). */
export const PROCESSOR: Record<DepositMethodId, string> = {
  bank: "bank_transfer",
  crypto: "crypto_processor",
  card: "card_processor",
  paypal: "paypal",
  nowpayments: "nowpayments",
};

/** Bank requests stay open a week: transfers can take several business days. */
const BANK_EXPIRY_HOURS = 24 * 7;

const NO_PROCESSOR = "No payment processor has been approved for Sociotix's business model yet (decision D3), and no integration is built.";

function bankConfigured(env: Env) {
  return Boolean(env.PAYMENTS_BANK_ENABLED && env.PAYMENTS_BANK_ACCOUNT_NAME && env.PAYMENTS_BANK_NAME && env.PAYMENTS_BANK_ACCOUNT);
}

export function methodReadiness(env: Env | null = safeEnv()): MethodReadiness[] {
  const bank = env ? bankConfigured(env) : false;
  const crypto = Boolean(env?.PAYMENTS_CRYPTO_ENABLED);
  const limits = { minCents: DEPOSIT_LIMITS_CENTS.min, maxCents: DEPOSIT_LIMITS_CENTS.max };
  const unavailable = (id: DepositMethodId, name: string, category: MethodReadiness["category"], extra: string): MethodReadiness => ({
    id,
    name,
    category,
    configured: false,
    acceptingRequests: false,
    verification: { kind: "processor_webhook", available: false, description: "Would be confirmed by the processor's signed settlement notification. Not available: no processor is connected." },
    currencies: ["USD"],
    networks: [],
    requiredCustomerInfo: [],
    limits,
    expiresInHours: null,
    blockers: [NO_PROCESSOR, extra],
  });
  return [
    {
      id: "bank",
      name: "Bank Transfer",
      category: "bank",
      configured: bank,
      acceptingRequests: bank,
      verification: {
        kind: "bank_statement_review",
        available: bank,
        description: "Staff match the transfer on Sociotix's own bank statement (reference, amount, date, payer). A second staff member verifies before the wallet is credited.",
      },
      currencies: ["USD"],
      networks: [],
      requiredCustomerInfo: ["Send from a bank account in your own name.", "Include your deposit reference exactly as shown.", "Send the exact amount in USD."],
      limits,
      expiresInHours: BANK_EXPIRY_HOURS,
      blockers: bank ? [] : ["Sociotix's receiving bank account hasn't been configured, so bank transfers can't be accepted yet."],
    },
    {
      // PAY-CRYPTO-01: manual crypto to Sociotix's own five wallets, verified on the blockchain by two staff members.
      id: "crypto",
      name: "Cryptocurrency",
      category: "crypto",
      configured: crypto,
      acceptingRequests: crypto,
      verification: {
        kind: "blockchain_review",
        available: crypto,
        description: "Staff check the transaction on the blockchain itself (receiving address, network, token, amount and confirmations). A second staff member re-checks before the wallet is credited.",
      },
      currencies: ["USD"],
      networks: crypto ? ["USDT · BEP20", "USDT · TRC20", "BTC · Bitcoin", "ETH · Ethereum", "BNB · BEP20"] : [],
      requiredCustomerInfo: ["Send the exact amount shown, on the network shown.", "Submit your transaction hash (TXID) and a screenshot.", "Never share your private key or seed phrase with anyone."],
      limits,
      expiresInHours: env?.PAYMENTS_CRYPTO_SUBMIT_HOURS ?? null,
      blockers: crypto ? [] : ["Crypto payments aren't switched on yet, so they can't be accepted."],
    },
    {
      // PAY-NOWPAY-01: automatic crypto checkout. Configured by env; customers see it once staff switch it on too
      // (methodReadinessLive applies that switch).
      id: "nowpayments",
      name: "Crypto (NOWPayments)",
      category: "crypto",
      configured: nowpaymentsConfigured(env),
      acceptingRequests: nowpaymentsConfigured(env),
      verification: {
        kind: "processor_webhook",
        available: nowpaymentsConfigured(env),
        description: "NOWPayments confirms the payment; Sociotix re-checks it with the NOWPayments API before crediting. Large, partial or late payments wait for a staff member.",
      },
      currencies: ["USD"],
      networks: nowpaymentsConfigured(env) ? ["USDT", "BTC", "ETH", "BNB", "and more"] : [],
      requiredCustomerInfo: ["Pay on the NOWPayments checkout page before it expires.", "Send the exact amount shown there, on the network shown."],
      limits,
      expiresInHours: 24,
      blockers: nowpaymentsConfigured(env) ? [] : ["NOWPayments isn't connected yet: add its API key and IPN secret to the server settings."],
    },
    unavailable("card", "Visa / Mastercard", "card", "Card payments need an approved card processor."),
    unavailable("paypal", "PayPal", "other", "PayPal payments need an approved PayPal business integration."),
  ];
}

/** The registry with the staff switches applied (NOWPayments is offered only when switched on). */
export async function methodReadinessLive(db: Executor, env: Env | null = safeEnv()): Promise<MethodReadiness[]> {
  const on = await nowpaymentsSwitchedOn(db).catch(() => false);
  return methodReadiness(env).map((m) =>
    m.id === "nowpayments" && m.configured && !on ? { ...m, acceptingRequests: false, blockers: ["NOWPayments is switched off in Payments."] } : m,
  );
}

export function readinessOf(id: DepositMethodId, env?: Env | null) {
  return methodReadiness(env).find((m) => m.id === id)!;
}

/** The business's real receiving account, for a specific deposit reference. Null when not configured. */
export function bankInstructions(reference: string, env: Env | null = safeEnv()): BankInstructions | null {
  if (!env || !bankConfigured(env)) return null;
  return {
    accountName: env.PAYMENTS_BANK_ACCOUNT_NAME!,
    bankName: env.PAYMENTS_BANK_NAME!,
    account: env.PAYMENTS_BANK_ACCOUNT!,
    routing: env.PAYMENTS_BANK_ROUTING ?? null,
    reference,
  };
}

/** Invalid configuration means nothing is available (fail closed). */
function safeEnv(): Env | null {
  try {
    return getEnv();
  } catch {
    return null;
  }
}
