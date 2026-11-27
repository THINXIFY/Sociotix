-- Rolls back 0025_referrals_ref01. Drops referral link visit counts and referral notifications, and restores
-- the 5G-B rule that no referral can be qualified without an approved reward policy. Run only after a snapshot.
-- Qualified referrals must be moved back first, or the restored rule would not apply to them.
UPDATE "referrals" SET "status" = 'signed_up', "qualified_at" = NULL WHERE "status" = 'qualified' AND "policy_id" IS NULL;
CREATE OR REPLACE FUNCTION sv_referral_qualify_locked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'qualified' AND NEW.policy_id IS NULL THEN
    RAISE EXCEPTION 'sv:referrals: qualification needs an approved policy' USING ERRCODE = 'SV014';
  END IF;
  RETURN NEW;
END $$;
DELETE FROM "notifications" WHERE "kind" = 'referral';
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_kind_check";
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_kind_check" CHECK ("notifications"."kind" in ('support', 'order', 'security'));
DROP TABLE "referral_link_visits";
DELETE FROM drizzle."__drizzle_migrations" WHERE id = (SELECT max(id) FROM drizzle."__drizzle_migrations");
