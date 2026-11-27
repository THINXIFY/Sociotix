CREATE TABLE "customer_reward_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reward_id" uuid NOT NULL,
	"type" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_reward_events_actor_check" CHECK ("customer_reward_events"."actor_type" in ('customer', 'staff', 'system'))
);
--> statement-breakpoint
CREATE TABLE "customer_rewards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"rule_id" uuid NOT NULL,
	"rule_key" text NOT NULL,
	"status" text NOT NULL,
	"earned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone,
	"redeemed_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"revoke_reason" text,
	"reviewed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_rewards_status_check" CHECK ("customer_rewards"."status" in ('pending_review', 'earned', 'redeemed', 'expired', 'revoked')),
	CONSTRAINT "customer_rewards_revoked_check" CHECK ("customer_rewards"."status" <> 'revoked' or ("customer_rewards"."revoked_at" is not null and "customer_rewards"."revoke_reason" is not null)),
	CONSTRAINT "customer_rewards_redeemed_check" CHECK ("customer_rewards"."status" <> 'redeemed' or "customer_rewards"."redeemed_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "referral_reward_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"version" integer NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"type" text NOT NULL,
	"threshold" integer NOT NULL,
	"valid_days" integer,
	"requires_review" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by" uuid,
	"activated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "referral_reward_rules_key_check" CHECK ("referral_reward_rules"."key" ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
	CONSTRAINT "referral_reward_rules_name_check" CHECK (char_length("referral_reward_rules"."name") between 2 and 60),
	CONSTRAINT "referral_reward_rules_description_check" CHECK ("referral_reward_rules"."description" is null or char_length("referral_reward_rules"."description") <= 200),
	CONSTRAINT "referral_reward_rules_type_check" CHECK ("referral_reward_rules"."type" in ('badge', 'premium_access', 'discount', 'credit')),
	CONSTRAINT "referral_reward_rules_status_check" CHECK ("referral_reward_rules"."status" in ('draft', 'active', 'disabled', 'retired')),
	CONSTRAINT "referral_reward_rules_threshold_check" CHECK ("referral_reward_rules"."threshold" between 1 and 10000),
	CONSTRAINT "referral_reward_rules_valid_days_check" CHECK ("referral_reward_rules"."valid_days" is null or "referral_reward_rules"."valid_days" between 1 and 3650),
	CONSTRAINT "referral_reward_rules_active_type_check" CHECK ("referral_reward_rules"."status" <> 'active' or "referral_reward_rules"."type" = 'badge')
);
--> statement-breakpoint
ALTER TABLE "customer_reward_events" ADD CONSTRAINT "customer_reward_events_reward_id_customer_rewards_id_fk" FOREIGN KEY ("reward_id") REFERENCES "public"."customer_rewards"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_rewards" ADD CONSTRAINT "customer_rewards_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_rewards" ADD CONSTRAINT "customer_rewards_rule_id_referral_reward_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."referral_reward_rules"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_rewards" ADD CONSTRAINT "customer_rewards_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_rewards" ADD CONSTRAINT "customer_rewards_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_reward_rules" ADD CONSTRAINT "referral_reward_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_reward_events_reward_idx" ON "customer_reward_events" USING btree ("reward_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "customer_rewards_customer_key" ON "customer_rewards" USING btree ("customer_id","rule_key");--> statement-breakpoint
CREATE INDEX "customer_rewards_status_idx" ON "customer_rewards" USING btree ("status","earned_at");--> statement-breakpoint
CREATE UNIQUE INDEX "referral_reward_rules_key_version_key" ON "referral_reward_rules" USING btree ("key","version");--> statement-breakpoint
CREATE UNIQUE INDEX "referral_reward_rules_one_active_key" ON "referral_reward_rules" USING btree ("key") WHERE "referral_reward_rules"."status" = 'active';--> statement-breakpoint
-- REF-02: redeeming a reward isn't enabled. Lifting this needs its own reviewed migration.
CREATE FUNCTION sv_customer_reward_redeem_locked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'redeemed' THEN
    RAISE EXCEPTION 'sv:rewards: redemption is not enabled' USING ERRCODE = 'SV014';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER customer_rewards_redeem_locked BEFORE INSERT OR UPDATE ON customer_rewards FOR EACH ROW EXECUTE FUNCTION sv_customer_reward_redeem_locked();
--> statement-breakpoint
-- The recognition badges approved in REF-01 (1, 5, 10 and 25 qualified referrals), as version 1 of each rule.
INSERT INTO "referral_reward_rules" ("key", "version", "name", "description", "type", "threshold", "status", "activated_at") VALUES
  ('first-referral', 1, 'First referral', 'Your first friend joined and confirmed their email.', 'badge', 1, 'active', now()),
  ('connector', 1, 'Connector', 'Five friends joined with your link.', 'badge', 5, 'active', now()),
  ('champion', 1, 'Champion', 'Ten friends joined with your link.', 'badge', 10, 'active', now()),
  ('ambassador', 1, 'Ambassador', 'Twenty-five friends joined with your link.', 'badge', 25, 'active', now());
