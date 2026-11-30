-- Rollback for 0033_nowpayments. Refused while any NOWPayments deposit exists: those are financial records and
-- must stay readable. Switch NOWPayments off in Payments instead.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM deposits WHERE method = 'nowpayments') THEN
    RAISE EXCEPTION 'NOWPayments deposits exist; switch NOWPayments off instead of rolling back 0033_nowpayments';
  END IF;
END $$;
DROP TABLE IF EXISTS "nowpayments_invoices";
ALTER TABLE "deposits" DROP CONSTRAINT "deposits_nowpayments_processor_check";
ALTER TABLE "deposits" DROP CONSTRAINT "deposits_method_check";
ALTER TABLE "deposits" ADD CONSTRAINT "deposits_method_check" CHECK ("deposits"."method" in ('crypto', 'card', 'bank', 'paypal'));
DELETE FROM drizzle."__drizzle_migrations" WHERE id = (SELECT max(id) FROM drizzle."__drizzle_migrations");
