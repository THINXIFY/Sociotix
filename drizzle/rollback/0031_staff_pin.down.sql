-- Rollback for 0031_staff_pin. Refused while any staff member uses a PIN: removing it could lock them out. Each of
-- them must set up an authenticator app (and remove the PIN) first.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM mfa_factors WHERE type = 'pin') THEN
    RAISE EXCEPTION 'staff PINs exist; switch those accounts to an authenticator app before rolling back 0031_staff_pin';
  END IF;
END $$;
DROP INDEX IF EXISTS "mfa_factors_one_pin_key";
ALTER TABLE "mfa_factors" DROP CONSTRAINT "mfa_factors_type_check";
ALTER TABLE "mfa_factors" ADD CONSTRAINT "mfa_factors_type_check" CHECK ("mfa_factors"."type" in ('totp'));
DELETE FROM drizzle."__drizzle_migrations" WHERE id = (SELECT max(id) FROM drizzle."__drizzle_migrations");
