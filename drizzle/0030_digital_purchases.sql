CREATE TABLE "digital_product_purchases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"public_ref" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"title" text NOT NULL,
	"price_cents" integer NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"entry_id" uuid NOT NULL,
	"paid_with" text NOT NULL,
	"payment_ref" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "digital_product_purchases_ref_check" CHECK ("digital_product_purchases"."public_ref" ~ '^PUR-[A-Z0-9]{4,20}$'),
	CONSTRAINT "digital_product_purchases_price_check" CHECK ("digital_product_purchases"."price_cents" between 1 and 100000000),
	CONSTRAINT "digital_product_purchases_paid_check" CHECK (("digital_product_purchases"."paid_with" = 'balance' and "digital_product_purchases"."payment_ref" is null) or ("digital_product_purchases"."paid_with" = 'crypto' and "digital_product_purchases"."payment_ref" ~ '^DEP-[A-Z0-9]{4,20}$')),
	CONSTRAINT "digital_product_purchases_currency_check" CHECK ("digital_product_purchases"."currency" ~ '^[A-Z]{3}$')
);
--> statement-breakpoint
ALTER TABLE "journal_entries" DROP CONSTRAINT "journal_entries_kind_check";--> statement-breakpoint
ALTER TABLE "crypto_payments" ADD COLUMN "product_intent" jsonb;--> statement-breakpoint
ALTER TABLE "crypto_payments" ADD COLUMN "purchase_id" uuid;--> statement-breakpoint
ALTER TABLE "crypto_payments" ADD COLUMN "purchase_outcome" text;--> statement-breakpoint
ALTER TABLE "crypto_payments" ADD COLUMN "purchase_outcome_reason" text;--> statement-breakpoint
ALTER TABLE "digital_product_purchases" ADD CONSTRAINT "digital_product_purchases_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "digital_product_purchases" ADD CONSTRAINT "digital_product_purchases_product_id_digital_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."digital_products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "digital_product_purchases" ADD CONSTRAINT "digital_product_purchases_entry_id_journal_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "digital_product_purchases_ref_key" ON "digital_product_purchases" USING btree ("public_ref");--> statement-breakpoint
CREATE UNIQUE INDEX "digital_product_purchases_owner_key" ON "digital_product_purchases" USING btree ("customer_id","product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "digital_product_purchases_entry_key" ON "digital_product_purchases" USING btree ("entry_id");--> statement-breakpoint
CREATE INDEX "digital_product_purchases_product_idx" ON "digital_product_purchases" USING btree ("product_id","created_at" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "crypto_payments" ADD CONSTRAINT "crypto_payments_purchase_id_digital_product_purchases_id_fk" FOREIGN KEY ("purchase_id") REFERENCES "public"."digital_product_purchases"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crypto_payments" ADD CONSTRAINT "crypto_payments_purchase_check" CHECK (("crypto_payments"."purchase_outcome" is null or "crypto_payments"."purchase_outcome" in ('pending', 'placed', 'not_placed')) and ((coalesce("crypto_payments"."purchase_outcome", '') = 'placed') = ("crypto_payments"."purchase_id" is not null)) and (("crypto_payments"."product_intent" is null) = ("crypto_payments"."purchase_outcome" is null)) and ("crypto_payments"."product_intent" is null or "crypto_payments"."order_intent" is null));--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_kind_check" CHECK ("journal_entries"."kind" in ('deposit_credit', 'order_debit', 'order_revenue', 'order_cancel', 'refund', 'reward_credit', 'provider_cost', 'adjustment', 'reversal', 'crypto_hold', 'crypto_hold_release', 'digital_sale'));--> statement-breakpoint
-- DIGITAL-PURCHASE-01 (custom): the revenue account for digital product sales.
INSERT INTO ledger_accounts (code, type, currency, is_system, allow_negative)
VALUES ('revenue:digital', 'revenue', 'USD', true, true)
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
-- A purchase is a permanent record: never edited or deleted (a refund is a separate ledger entry).
CREATE TRIGGER digital_product_purchases_append_only BEFORE UPDATE OR DELETE ON digital_product_purchases FOR EACH ROW EXECUTE FUNCTION sv_forbid_mutation();
--> statement-breakpoint
-- Crypto payments: the product being paid for is frozen with the quote, and a purchase outcome is final, like an order's.
CREATE OR REPLACE FUNCTION sv_crypto_payment_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.deposit_id <> OLD.deposit_id OR NEW.option_id <> OLD.option_id OR NEW.chain <> OLD.chain OR NEW.asset <> OLD.asset
     OR NEW.address <> OLD.address OR NEW.amount_base <> OLD.amount_base OR NEW.decimals <> OLD.decimals
     OR NEW.display_decimals <> OLD.display_decimals OR NEW.rate_usd <> OLD.rate_usd OR NEW.rate_sources IS DISTINCT FROM OLD.rate_sources
     OR NEW.quoted_at <> OLD.quoted_at OR NEW.quote_expires_at <> OLD.quote_expires_at OR NEW.submit_by <> OLD.submit_by
     OR NEW.order_intent IS DISTINCT FROM OLD.order_intent OR NEW.product_intent IS DISTINCT FROM OLD.product_intent THEN
    RAISE EXCEPTION 'a crypto payment quote cannot change' USING ERRCODE = 'SV015';
  END IF;
  IF (OLD.txid IS NOT NULL AND NEW.txid IS DISTINCT FROM OLD.txid) OR (OLD.submitted_at IS NOT NULL AND NEW.submitted_at IS DISTINCT FROM OLD.submitted_at)
     OR (OLD.screenshot_id IS NOT NULL AND NEW.screenshot_id IS DISTINCT FROM OLD.screenshot_id) THEN
    RAISE EXCEPTION 'submitted payment proof cannot change' USING ERRCODE = 'SV015';
  END IF;
  IF (OLD.order_id IS NOT NULL AND NEW.order_id IS DISTINCT FROM OLD.order_id) OR (OLD.order_outcome IN ('placed', 'not_placed') AND NEW.order_outcome IS DISTINCT FROM OLD.order_outcome) THEN
    RAISE EXCEPTION 'the order outcome of a crypto payment is final' USING ERRCODE = 'SV015';
  END IF;
  IF (OLD.purchase_id IS NOT NULL AND NEW.purchase_id IS DISTINCT FROM OLD.purchase_id) OR (OLD.purchase_outcome IN ('placed', 'not_placed') AND NEW.purchase_outcome IS DISTINCT FROM OLD.purchase_outcome) THEN
    RAISE EXCEPTION 'the purchase outcome of a crypto payment is final' USING ERRCODE = 'SV015';
  END IF;
  RETURN NEW;
END $$;
