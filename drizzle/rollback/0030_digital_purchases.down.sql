-- Rollback for 0030_digital_purchases. Refused once any digital product has been sold or paid for with crypto:
-- purchases are customer entitlements backed by ledger entries and must not be discarded.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM digital_product_purchases) OR EXISTS (SELECT 1 FROM crypto_payments WHERE product_intent IS NOT NULL)
     OR EXISTS (SELECT 1 FROM journal_entries WHERE kind = 'digital_sale') THEN
    RAISE EXCEPTION 'digital product purchases exist; 0030_digital_purchases cannot be rolled back';
  END IF;
END $$;
CREATE OR REPLACE FUNCTION sv_crypto_payment_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.deposit_id <> OLD.deposit_id OR NEW.option_id <> OLD.option_id OR NEW.chain <> OLD.chain OR NEW.asset <> OLD.asset
     OR NEW.address <> OLD.address OR NEW.amount_base <> OLD.amount_base OR NEW.decimals <> OLD.decimals
     OR NEW.display_decimals <> OLD.display_decimals OR NEW.rate_usd <> OLD.rate_usd OR NEW.rate_sources IS DISTINCT FROM OLD.rate_sources
     OR NEW.quoted_at <> OLD.quoted_at OR NEW.quote_expires_at <> OLD.quote_expires_at OR NEW.submit_by <> OLD.submit_by
     OR NEW.order_intent IS DISTINCT FROM OLD.order_intent THEN
    RAISE EXCEPTION 'a crypto payment quote cannot change' USING ERRCODE = 'SV015';
  END IF;
  IF (OLD.txid IS NOT NULL AND NEW.txid IS DISTINCT FROM OLD.txid) OR (OLD.submitted_at IS NOT NULL AND NEW.submitted_at IS DISTINCT FROM OLD.submitted_at)
     OR (OLD.screenshot_id IS NOT NULL AND NEW.screenshot_id IS DISTINCT FROM OLD.screenshot_id) THEN
    RAISE EXCEPTION 'submitted payment proof cannot change' USING ERRCODE = 'SV015';
  END IF;
  IF (OLD.order_id IS NOT NULL AND NEW.order_id IS DISTINCT FROM OLD.order_id) OR (OLD.order_outcome IN ('placed', 'not_placed') AND NEW.order_outcome IS DISTINCT FROM OLD.order_outcome) THEN
    RAISE EXCEPTION 'the order outcome of a crypto payment is final' USING ERRCODE = 'SV015';
  END IF;
  RETURN NEW;
END $$;
ALTER TABLE "crypto_payments" DROP CONSTRAINT IF EXISTS "crypto_payments_purchase_check";
ALTER TABLE "crypto_payments" DROP CONSTRAINT IF EXISTS "crypto_payments_purchase_id_digital_product_purchases_id_fk";
ALTER TABLE "crypto_payments" DROP COLUMN IF EXISTS "purchase_outcome_reason";
ALTER TABLE "crypto_payments" DROP COLUMN IF EXISTS "purchase_outcome";
ALTER TABLE "crypto_payments" DROP COLUMN IF EXISTS "purchase_id";
ALTER TABLE "crypto_payments" DROP COLUMN IF EXISTS "product_intent";
DROP TABLE IF EXISTS "digital_product_purchases";
ALTER TABLE "journal_entries" DROP CONSTRAINT "journal_entries_kind_check";
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_kind_check" CHECK ("journal_entries"."kind" in ('deposit_credit', 'order_debit', 'order_revenue', 'order_cancel', 'refund', 'reward_credit', 'provider_cost', 'adjustment', 'reversal', 'crypto_hold', 'crypto_hold_release'));
DELETE FROM drizzle."__drizzle_migrations" WHERE id = (SELECT max(id) FROM drizzle."__drizzle_migrations");
