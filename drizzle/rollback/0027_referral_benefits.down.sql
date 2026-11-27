-- Rollback for 0027_referral_benefits. Drops draft benefit rules and proposed (never paid) assessments with their
-- history. No money was ever posted from these tables. Run only after a snapshot.
DROP TABLE IF EXISTS "referral_benefit_events";
DROP TABLE IF EXISTS "referral_benefit_assessments";
DROP FUNCTION IF EXISTS sv_referral_benefit_locked();
DROP TABLE IF EXISTS "referral_benefit_rules";
DELETE FROM drizzle."__drizzle_migrations" WHERE id = (SELECT max(id) FROM drizzle."__drizzle_migrations");
