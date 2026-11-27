CREATE TABLE "referral_benefit_assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" uuid NOT NULL,
	"rule_key" text NOT NULL,
	"rule_snapshot" jsonb NOT NULL,
	"kind" text NOT NULL,
	"beneficiary_customer_id" uuid NOT NULL,
	"referral_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"status" text NOT NULL,
	"proposed_cents" bigint,
	"inputs" jsonb NOT NULL,
	"block_reason" text,
	"hold_until" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "referral_benefit_assessments_kind_check" CHECK ("referral_benefit_assessments"."kind" in ('first_purchase_discount', 'service_credit')),
	CONSTRAINT "referral_benefit_assessments_status_check" CHECK ("referral_benefit_assessments"."status" in ('pending', 'under_review', 'approved', 'available', 'used', 'expired', 'reversed', 'blocked')),
	CONSTRAINT "referral_benefit_assessments_amount_check" CHECK ("referral_benefit_assessments"."proposed_cents" is null or "referral_benefit_assessments"."proposed_cents" >= 0),
	CONSTRAINT "referral_benefit_assessments_blocked_check" CHECK ("referral_benefit_assessments"."status" <> 'blocked' or "referral_benefit_assessments"."block_reason" is not null)
);
--> statement-breakpoint
CREATE TABLE "referral_benefit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"assessment_id" uuid NOT NULL,
	"type" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" uuid,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "referral_benefit_events_actor_check" CHECK ("referral_benefit_events"."actor_type" in ('customer', 'staff', 'system'))
);
--> statement-breakpoint
CREATE TABLE "referral_benefit_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"version" integer NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"currency" text DEFAULT 'USD' NOT NULL,
	"rate_bp" integer NOT NULL,
	"cap_cents" bigint NOT NULL,
	"basis" text NOT NULL,
	"min_order_cents" bigint,
	"min_margin_bp" integer,
	"hold_days" integer DEFAULT 0 NOT NULL,
	"expiry_days" integer,
	"stackable" boolean DEFAULT false NOT NULL,
	"per_referred_customer" integer DEFAULT 1 NOT NULL,
	"eligible_service_ids" jsonb,
	"terms_note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "referral_benefit_rules_key_check" CHECK ("referral_benefit_rules"."key" ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
	CONSTRAINT "referral_benefit_rules_kind_check" CHECK ("referral_benefit_rules"."kind" in ('first_purchase_discount', 'service_credit')),
	CONSTRAINT "referral_benefit_rules_basis_check" CHECK ("referral_benefit_rules"."basis" in ('order_subtotal', 'contribution_profit')),
	CONSTRAINT "referral_benefit_rules_status_check" CHECK ("referral_benefit_rules"."status" in ('draft', 'retired')),
	CONSTRAINT "referral_benefit_rules_currency_check" CHECK ("referral_benefit_rules"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "referral_benefit_rules_rate_check" CHECK ("referral_benefit_rules"."rate_bp" between 1 and 10000),
	CONSTRAINT "referral_benefit_rules_cap_check" CHECK ("referral_benefit_rules"."cap_cents" between 1 and 1000000),
	CONSTRAINT "referral_benefit_rules_min_order_check" CHECK ("referral_benefit_rules"."min_order_cents" is null or "referral_benefit_rules"."min_order_cents" >= 0),
	CONSTRAINT "referral_benefit_rules_margin_check" CHECK ("referral_benefit_rules"."min_margin_bp" is null or "referral_benefit_rules"."min_margin_bp" between 0 and 10000),
	CONSTRAINT "referral_benefit_rules_days_check" CHECK ("referral_benefit_rules"."hold_days" between 0 and 365 and ("referral_benefit_rules"."expiry_days" is null or "referral_benefit_rules"."expiry_days" between 1 and 3650)),
	CONSTRAINT "referral_benefit_rules_no_stacking_check" CHECK ("referral_benefit_rules"."stackable" = false),
	CONSTRAINT "referral_benefit_rules_per_customer_check" CHECK ("referral_benefit_rules"."per_referred_customer" = 1)
);
--> statement-breakpoint
ALTER TABLE "referral_benefit_assessments" ADD CONSTRAINT "referral_benefit_assessments_rule_id_referral_benefit_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."referral_benefit_rules"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_benefit_assessments" ADD CONSTRAINT "referral_benefit_assessments_beneficiary_customer_id_customers_id_fk" FOREIGN KEY ("beneficiary_customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_benefit_assessments" ADD CONSTRAINT "referral_benefit_assessments_referral_id_referrals_id_fk" FOREIGN KEY ("referral_id") REFERENCES "public"."referrals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_benefit_assessments" ADD CONSTRAINT "referral_benefit_assessments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_benefit_events" ADD CONSTRAINT "referral_benefit_events_assessment_id_referral_benefit_assessments_id_fk" FOREIGN KEY ("assessment_id") REFERENCES "public"."referral_benefit_assessments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_benefit_rules" ADD CONSTRAINT "referral_benefit_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "referral_benefit_assessments_rule_referral_key" ON "referral_benefit_assessments" USING btree ("rule_key","referral_id");--> statement-breakpoint
CREATE INDEX "referral_benefit_assessments_status_idx" ON "referral_benefit_assessments" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "referral_benefit_events_assessment_idx" ON "referral_benefit_events" USING btree ("assessment_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "referral_benefit_rules_key_version_key" ON "referral_benefit_rules" USING btree ("key","version");--> statement-breakpoint
CREATE UNIQUE INDEX "referral_benefit_rules_one_draft_key" ON "referral_benefit_rules" USING btree ("key") WHERE "referral_benefit_rules"."status" = 'draft';--> statement-breakpoint
-- REF-03: no referral benefit can be approved, made available or used. Lifting this needs the reviewed
-- activation migration described in docs/referrals/BENEFITS_ACTIVATION.md.
CREATE FUNCTION sv_referral_benefit_locked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status IN ('approved', 'available', 'used') THEN
    RAISE EXCEPTION 'sv:benefits: financial referral benefits are not activated' USING ERRCODE = 'SV014';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER referral_benefit_assessments_locked BEFORE INSERT OR UPDATE ON referral_benefit_assessments FOR EACH ROW EXECUTE FUNCTION sv_referral_benefit_locked();
--> statement-breakpoint
-- The proposed program as DRAFT version 1. Minimum order, margin floor and eligible services are undecided (null),
-- so nothing could qualify even if the lock were lifted.
INSERT INTO "referral_benefit_rules" ("key", "version", "kind", "name", "rate_bp", "cap_cents", "basis", "hold_days", "expiry_days", "terms_note") VALUES
  ('friend-discount', 1, 'first_purchase_discount', 'Friend discount', 500, 200, 'order_subtotal', 0, NULL, 'Proposed: 5% off the first eligible paid purchase, capped at $2. One use. Cannot stack with another promotion. Not approved.'),
  ('referrer-credit', 1, 'service_credit', 'Referrer service credit', 1000, 500, 'contribution_profit', 14, 365, 'Proposed: non-cash service credit of 10% of the first order''s contribution profit, capped at $5 per referred customer, after paid fulfilment, refund checks and a 14-day hold; expires after 12 months. No cash, transfers or commissions. Not approved.');
