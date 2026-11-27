CREATE TABLE "referral_link_visits" (
	"code_id" uuid NOT NULL,
	"visitor_hash" text NOT NULL,
	"visits" integer DEFAULT 1 NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "referral_link_visits_code_id_visitor_hash_pk" PRIMARY KEY("code_id","visitor_hash"),
	CONSTRAINT "referral_link_visits_visits_check" CHECK ("referral_link_visits"."visits" >= 1),
	CONSTRAINT "referral_link_visits_hash_check" CHECK ("referral_link_visits"."visitor_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_kind_check";--> statement-breakpoint
ALTER TABLE "referral_link_visits" ADD CONSTRAINT "referral_link_visits_code_id_referral_codes_id_fk" FOREIGN KEY ("code_id") REFERENCES "public"."referral_codes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_kind_check" CHECK ("notifications"."kind" in ('support', 'order', 'security', 'referral'));--> statement-breakpoint
-- REF-01: qualification is no longer tied to rewards. A referral may be qualified only once the referred
-- customer has verified their email, and it records when. Rewards stay locked: reward policies still can't be
-- activated and reward rows still can't be written (sv_referral_policy_locked, sv_referral_reward_locked).
CREATE OR REPLACE FUNCTION sv_referral_qualify_locked() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'qualified' AND (NEW.verified_at IS NULL OR NEW.qualified_at IS NULL) THEN
    RAISE EXCEPTION 'sv:referrals: only a verified referral can be qualified' USING ERRCODE = 'SV014';
  END IF;
  RETURN NEW;
END $$;
