import { sql } from "drizzle-orm";
import { bigint, boolean, check, customType, index, integer, jsonb, numeric, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { CRYPTO_OPTION_IDS } from "../../../lib/crypto-payments";
import { deposits, orders } from "./commerce";
import { digitalProductPurchases } from "./digital-products";
import { journalEntries } from "./ledger";
import { createdAt, oneOf, ts, updatedAt } from "./helpers";
import { customers, users } from "./identity";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

/*
 * PAY-CRYPTO-01: manual cryptocurrency payments. A crypto payment IS a deposit (method 'crypto'): the same state
 * machine, two-person verification and ledger posting. These tables hold what is specific to crypto: the five
 * receiving wallets, each payment's frozen quote and the customer's proof (transaction hash and screenshot).
 */

/**
 * The five receiving wallets. Only these ids can exist (CHECK). Changing an address switches the option off and
 * clears its confirmation and ownership check (trigger): the new address must be confirmed again, by a second person
 * (or by the owner, who may change and confirm an address alone), and wallet ownership verified again, before it can
 * be enabled.
 */
export const cryptoPaymentOptions = pgTable(
  "crypto_payment_options",
  {
    id: text("id").primaryKey(),
    /** Normalised receiving address (EVM lower-case; TRON and Bitcoin as written). */
    address: text("address").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    minCents: bigint("min_cents", { mode: "number" }).notNull(),
    maxCents: bigint("max_cents", { mode: "number" }).notNull(),
    confirmations: integer("confirmations").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    /** Who entered the current address (null: seeded from the owner's launch brief). */
    addressSetBy: uuid("address_set_by").references(() => users.id, { onDelete: "restrict" }),
    addressSetAt: ts("address_set_at").notNull().defaultNow(),
    /** A different staff member confirmed the address against the wallet itself. */
    addressConfirmedBy: uuid("address_confirmed_by").references(() => users.id, { onDelete: "restrict" }),
    addressConfirmedAt: ts("address_confirmed_at"),
    /** Someone attested, with evidence, that Sociotix controls this wallet (e.g. a signed message or an outgoing test transfer). */
    ownershipVerifiedBy: uuid("ownership_verified_by").references(() => users.id, { onDelete: "restrict" }),
    ownershipVerifiedAt: ts("ownership_verified_at"),
    ownershipEvidence: text("ownership_evidence"),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "restrict" }),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("crypto_payment_options_id_check", oneOf(t.id, CRYPTO_OPTION_IDS)),
    check("crypto_payment_options_limits_check", sql`${t.minCents} >= 100 and ${t.maxCents} >= ${t.minCents} and ${t.maxCents} <= 1000000`),
    check("crypto_payment_options_confirmations_check", sql`${t.confirmations} between 1 and 500`),
    check("crypto_payment_options_address_check", sql`length(${t.address}) between 26 and 100`),
    /** Who confirmed and when go together. Confirming an address you entered yourself is refused by the trigger unless you're an active owner (0032). */
    check("crypto_payment_options_confirm_check", sql`(${t.addressConfirmedBy} is null) = (${t.addressConfirmedAt} is null)`),
    check("crypto_payment_options_ownership_check", sql`(${t.ownershipVerifiedAt} is null) = (${t.ownershipVerifiedBy} is null) and (${t.ownershipVerifiedAt} is null or length(${t.ownershipEvidence}) between 10 and 500)`),
    /** Enabled only with a confirmed address and verified ownership. */
    check("crypto_payment_options_enable_check", sql`not ${t.enabled} or (${t.addressConfirmedAt} is not null and ${t.ownershipVerifiedAt} is not null)`),
  ],
);

/** Private payment evidence (screenshots). Never public: served only to the owning customer and to staff with Payments access. */
export const paymentEvidenceFiles = pgTable(
  "payment_evidence_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "restrict" }),
    depositId: uuid("deposit_id")
      .notNull()
      .references(() => deposits.id, { onDelete: "restrict" }),
    mime: text("mime").notNull(),
    bytes: bytea("bytes").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    sha256: text("sha256").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("payment_evidence_files_deposit_idx").on(t.depositId),
    index("payment_evidence_files_sha_idx").on(t.sha256),
    check("payment_evidence_files_mime_check", oneOf(t.mime, ["image/jpeg", "image/png", "image/webp"])),
    check("payment_evidence_files_size_check", sql`${t.sizeBytes} between 1 and 5242880 and octet_length(${t.bytes}) = ${t.sizeBytes}`),
  ],
);

export const CRYPTO_ORDER_OUTCOME = ["pending", "placed", "not_placed"] as const;

/** One per crypto deposit: the frozen quote, the receiving address used, the linked order and the customer's proof. */
export const cryptoPayments = pgTable(
  "crypto_payments",
  {
    depositId: uuid("deposit_id")
      .primaryKey()
      .references(() => deposits.id, { onDelete: "restrict" }),
    optionId: text("option_id")
      .notNull()
      .references(() => cryptoPaymentOptions.id, { onDelete: "restrict" }),
    chain: text("chain").notNull(),
    asset: text("asset").notNull(),
    /** The receiving address shown to the customer, frozen at quote time. */
    address: text("address").notNull(),
    /** Exact amount to send, in on-chain base units. */
    amountBase: numeric("amount_base", { precision: 78, scale: 0 }).notNull(),
    decimals: integer("decimals").notNull(),
    displayDecimals: integer("display_decimals").notNull(),
    /** USD per 1 unit at quote time, and the sources that produced it. */
    rateUsd: numeric("rate_usd", { precision: 30, scale: 8 }).notNull(),
    rateSources: jsonb("rate_sources").notNull().default([]),
    quotedAt: ts("quoted_at").notNull(),
    quoteExpiresAt: ts("quote_expires_at").notNull(),
    /** The customer must submit proof by this time, or the request expires. */
    submitBy: ts("submit_by").notNull(),
    /** The order to place once the payment is approved (service, quantity, link, details, price version). */
    orderIntent: jsonb("order_intent"),
    txid: text("txid"),
    submittedAt: ts("submitted_at"),
    screenshotId: uuid("screenshot_id").references(() => paymentEvidenceFiles.id, { onDelete: "restrict" }),
    /** The most recent blockchain check, for the reviewers. */
    lastCheck: jsonb("last_check"),
    lastCheckedAt: ts("last_checked_at"),
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "restrict" }),
    orderOutcome: text("order_outcome"),
    orderOutcomeReason: text("order_outcome_reason"),
    /** DIGITAL-PURCHASE-01: the paid digital product to unlock once the payment is approved (frozen at quote time). */
    productIntent: jsonb("product_intent"),
    purchaseId: uuid("purchase_id").references(() => digitalProductPurchases.id, { onDelete: "restrict" }),
    purchaseOutcome: text("purchase_outcome"),
    purchaseOutcomeReason: text("purchase_outcome_reason"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("crypto_payments_txid_idx").on(t.chain, t.txid),
    index("crypto_payments_option_idx").on(t.optionId),
    check("crypto_payments_chain_check", oneOf(t.chain, ["bsc", "tron", "bitcoin", "ethereum"])),
    check("crypto_payments_asset_check", oneOf(t.asset, ["USDT", "BTC", "ETH", "BNB"])),
    check("crypto_payments_amount_check", sql`${t.amountBase} > 0 and ${t.rateUsd} > 0 and ${t.decimals} between 0 and 30 and ${t.displayDecimals} between 0 and ${t.decimals}`),
    check("crypto_payments_quote_check", sql`${t.quoteExpiresAt} > ${t.quotedAt} and ${t.submitBy} >= ${t.quoteExpiresAt}`),
    check("crypto_payments_proof_check", sql`(${t.txid} is null) = (${t.submittedAt} is null) and (${t.txid} is null or ${t.txid} ~ '^(0x)?[0-9a-f]{64}$') and (${t.screenshotId} is null or ${t.txid} is not null)`),
    check("crypto_payments_outcome_check", sql`(${t.orderOutcome} is null or ${t.orderOutcome} in ('pending', 'placed', 'not_placed')) and ((coalesce(${t.orderOutcome}, '') = 'placed') = (${t.orderId} is not null)) and ((${t.orderIntent} is null) = (${t.orderOutcome} is null))`),
    check("crypto_payments_purchase_check", sql`(${t.purchaseOutcome} is null or ${t.purchaseOutcome} in ('pending', 'placed', 'not_placed')) and ((coalesce(${t.purchaseOutcome}, '') = 'placed') = (${t.purchaseId} is not null)) and ((${t.productIntent} is null) = (${t.purchaseOutcome} is null)) and (${t.productIntent} is null or ${t.orderIntent} is null)`),
  ],
);

export const CRYPTO_HELD_REASON = ["overpaid", "underpaid", "after_quote_expiry", "wrong_asset", "unmatched", "rejected"] as const;
export const CRYPTO_HELD_STATUS = ["open", "returned", "credited"] as const;

/**
 * Crypto that reached a Sociotix wallet but wasn't (fully) credited: an overpayment's excess, an underpayment, a
 * late or rejected payment, the wrong coin, or a transfer with no matching payment. Each is money owed to someone,
 * so it's recorded here (and, when its USD value is known, held in the ledger as a liability) until a second
 * person returns it on-chain or credits it to the customer's balance. It's never dropped: reconciliation reports
 * every open item. One record per blockchain transaction.
 */
export const cryptoHeldFunds = pgTable(
  "crypto_held_funds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    chain: text("chain").notNull(),
    txid: text("txid").notNull(),
    optionId: text("option_id").references(() => cryptoPaymentOptions.id, { onDelete: "restrict" }),
    /** The asset that arrived (one of the five), or null when a different coin or token arrived. */
    asset: text("asset"),
    depositId: uuid("deposit_id").references(() => deposits.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "restrict" }),
    reason: text("reason").notNull(),
    /** Base units that arrived in the transaction, and the part held here (the excess, for an overpayment). */
    receivedBase: numeric("received_base", { precision: 78, scale: 0 }),
    heldBase: numeric("held_base", { precision: 78, scale: 0 }),
    decimals: integer("decimals"),
    /** USD value of the held part at the payment's quoted rate (or a fresh quote for an unmatched transfer). */
    rateUsd: numeric("rate_usd", { precision: 30, scale: 8 }),
    usdCents: bigint("usd_cents", { mode: "number" }),
    holdEntryId: uuid("hold_entry_id").references(() => journalEntries.id, { onDelete: "restrict" }),
    note: text("note"),
    recordedBy: uuid("recorded_by").references(() => users.id, { onDelete: "restrict" }),
    recordedAt: ts("recorded_at").notNull().defaultNow(),
    status: text("status").notNull().default("open"),
    resolvedBy: uuid("resolved_by").references(() => users.id, { onDelete: "restrict" }),
    resolvedAt: ts("resolved_at"),
    /** For a return: the outgoing transaction that sent the funds back. */
    resolutionTxid: text("resolution_txid"),
    resolutionNote: text("resolution_note"),
    creditedCustomerId: uuid("credited_customer_id").references(() => customers.id, { onDelete: "restrict" }),
    releaseEntryId: uuid("release_entry_id").references(() => journalEntries.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("crypto_held_funds_tx_key").on(t.chain, t.txid),
    index("crypto_held_funds_open_idx").on(t.status, t.recordedAt),
    index("crypto_held_funds_deposit_idx").on(t.depositId),
    check("crypto_held_funds_chain_check", oneOf(t.chain, ["bsc", "tron", "bitcoin", "ethereum"])),
    check("crypto_held_funds_reason_check", oneOf(t.reason, CRYPTO_HELD_REASON)),
    check("crypto_held_funds_status_check", oneOf(t.status, CRYPTO_HELD_STATUS)),
    check("crypto_held_funds_txid_check", sql`${t.txid} ~ '^(0x)?[0-9a-f]{64}$'`),
    check("crypto_held_funds_value_check", sql`(${t.usdCents} is null or ${t.usdCents} > 0) and (${t.usdCents} is null) = (${t.holdEntryId} is null) and (${t.heldBase} is null or ${t.heldBase} > 0)`),
    check("crypto_held_funds_resolution_check", sql`(${t.status} = 'open') = (${t.resolvedAt} is null) and (${t.status} = 'open') = (${t.resolvedBy} is null)`),
    check("crypto_held_funds_four_eyes_check", sql`${t.resolvedBy} is null or ${t.recordedBy} is null or ${t.resolvedBy} <> ${t.recordedBy}`),
    check("crypto_held_funds_returned_check", sql`${t.status} <> 'returned' or (${t.resolutionTxid} is not null and (${t.usdCents} is null) = (${t.releaseEntryId} is null))`),
    check("crypto_held_funds_credited_check", sql`${t.status} <> 'credited' or (${t.creditedCustomerId} is not null and ${t.releaseEntryId} is not null and ${t.usdCents} is not null)`),
  ],
);
