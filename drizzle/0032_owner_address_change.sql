ALTER TABLE "crypto_payment_options" DROP CONSTRAINT "crypto_payment_options_confirm_check";--> statement-breakpoint
ALTER TABLE "crypto_payment_options" ADD CONSTRAINT "crypto_payment_options_confirm_check" CHECK (("crypto_payment_options"."address_confirmed_by" is null) = ("crypto_payment_options"."address_confirmed_at" is null));--> statement-breakpoint
-- OWNER-ADDR-01: the person who entered an address can't confirm it, unless they're an active owner (the owner may
-- change a receiving address and turn it back on alone, after re-authenticating). Everything else is unchanged: a
-- new address still switches the option off and clears the confirmation and the ownership check.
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
  IF NEW.address_confirmed_by IS NOT NULL AND NEW.address_confirmed_by = NEW.address_set_by
     AND NEW.address_confirmed_by IS DISTINCT FROM OLD.address_confirmed_by
     AND NOT EXISTS (SELECT 1 FROM staff_members s JOIN roles r ON r.id = s.role_id WHERE s.user_id = NEW.address_confirmed_by AND s.status = 'active' AND r.key = 'owner') THEN
    RAISE EXCEPTION 'sv:crypto_self_confirm: a different staff member must confirm this address' USING ERRCODE = 'SV015';
  END IF;
  RETURN NEW;
END $$;
