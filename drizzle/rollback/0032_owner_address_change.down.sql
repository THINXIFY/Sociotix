-- Rollback for 0032_owner_address_change. Refused while any wallet address was confirmed by the person who entered
-- it (an owner change): the old rule can't hold those rows. Have a second staff member re-confirm them first.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM crypto_payment_options WHERE address_confirmed_by IS NOT NULL AND address_confirmed_by = address_set_by) THEN
    RAISE EXCEPTION 'owner-confirmed wallet addresses exist; have a second staff member re-confirm them before rolling back 0032_owner_address_change';
  END IF;
END $$;
CREATE OR REPLACE FUNCTION sv_crypto_option_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id <> OLD.id THEN
    RAISE EXCEPTION 'crypto payment option id cannot change' USING ERRCODE = 'SV015';
  END IF;
  IF NEW.address IS DISTINCT FROM OLD.address THEN
    NEW.enabled := false;
    NEW.address_set_at := now();
    NEW.address_confirmed_by := NULL;
    NEW.address_confirmed_at := NULL;
    NEW.ownership_verified_by := NULL;
    NEW.ownership_verified_at := NULL;
    NEW.ownership_evidence := NULL;
  END IF;
  RETURN NEW;
END $$;
ALTER TABLE "crypto_payment_options" DROP CONSTRAINT "crypto_payment_options_confirm_check";
ALTER TABLE "crypto_payment_options" ADD CONSTRAINT "crypto_payment_options_confirm_check" CHECK (("crypto_payment_options"."address_confirmed_by" is null) = ("crypto_payment_options"."address_confirmed_at" is null) and ("crypto_payment_options"."address_confirmed_by" is null or "crypto_payment_options"."address_set_by" is null or "crypto_payment_options"."address_confirmed_by" <> "crypto_payment_options"."address_set_by"));
DELETE FROM drizzle."__drizzle_migrations" WHERE id = (SELECT max(id) FROM drizzle."__drizzle_migrations");
