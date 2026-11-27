-- Rollback for 0026_referral_rewards. Drops reward rules, customer rewards and their history. Run only after a
-- snapshot: earned badges are lost. Referrals themselves are kept.
DROP TABLE IF EXISTS "customer_reward_events";
DROP TABLE IF EXISTS "customer_rewards";
DROP FUNCTION IF EXISTS sv_customer_reward_redeem_locked();
DROP TABLE IF EXISTS "referral_reward_rules";
DELETE FROM drizzle."__drizzle_migrations" WHERE id = (SELECT max(id) FROM drizzle."__drizzle_migrations");
