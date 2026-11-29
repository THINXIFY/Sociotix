ALTER TABLE "mfa_factors" DROP CONSTRAINT "mfa_factors_type_check";--> statement-breakpoint
CREATE UNIQUE INDEX "mfa_factors_one_pin_key" ON "mfa_factors" USING btree ("user_id") WHERE "mfa_factors"."type" = 'pin';--> statement-breakpoint
ALTER TABLE "mfa_factors" ADD CONSTRAINT "mfa_factors_type_check" CHECK ("mfa_factors"."type" in ('totp', 'pin'));