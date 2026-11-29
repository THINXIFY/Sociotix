-- Rollback for 0028_crypto_payments. Run only after a snapshot, and only while no crypto payment has been credited
-- and no crypto funds are held: their ledger entries would remain, but the quotes, evidence and held-fund records
-- explaining them would be lost.
DROP TRIGGER IF EXISTS deposits_crypto_check ON deposits;
DROP FUNCTION IF EXISTS sv_check_crypto_deposit();
ALTER TABLE "deposits" DROP CONSTRAINT IF EXISTS "deposits_crypto_processor_check";
DROP TABLE IF EXISTS "crypto_held_funds";
DROP FUNCTION IF EXISTS sv_crypto_held_change();
DROP TABLE IF EXISTS "crypto_payments";
DROP FUNCTION IF EXISTS sv_crypto_payment_change();
DROP TABLE IF EXISTS "payment_evidence_files";
DROP TABLE IF EXISTS "crypto_payment_options";
DROP FUNCTION IF EXISTS sv_crypto_option_change();
ALTER TABLE "journal_entries" DROP CONSTRAINT IF EXISTS "journal_entries_kind_check";
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_kind_check" CHECK ("journal_entries"."kind" in ('deposit_credit', 'order_debit', 'order_revenue', 'order_cancel', 'refund', 'reward_credit', 'provider_cost', 'adjustment', 'reversal'));
DELETE FROM drizzle."__drizzle_migrations" WHERE id = (SELECT max(id) FROM drizzle."__drizzle_migrations");
