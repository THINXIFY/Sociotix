CREATE TABLE "launch_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"service_id" text,
	"action" text NOT NULL,
	"item" text,
	"note" text NOT NULL,
	"actor_user_id" uuid,
	"request_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "launch_events_action_check" CHECK ("launch_events"."action" in ('approved', 'revoked', 'activated', 'suspended', 'signoff_recorded', 'signoff_revoked', 'checkout_opened', 'checkout_closed', 'crypto_suspended', 'crypto_resumed', 'request_created', 'request_declined', 'request_cancelled')),
	CONSTRAINT "launch_events_note_check" CHECK (length("launch_events"."note") between 1 and 2000),
	CONSTRAINT "launch_events_gate_check" CHECK ("launch_events"."action" not in ('approved', 'revoked') or ("launch_events"."service_id" is not null and "launch_events"."item" in ('policy', 'supplier', 'fulfillment', 'payment', 'legal', 'technical'))),
	CONSTRAINT "launch_events_signoff_check" CHECK ("launch_events"."action" not in ('signoff_recorded', 'signoff_revoked') or "launch_events"."item" in ('legal_tax', 'financial_controls'))
);
--> statement-breakpoint
CREATE TABLE "launch_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"action" text NOT NULL,
	"reason" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"requested_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	CONSTRAINT "launch_requests_action_check" CHECK ("launch_requests"."action" in ('open_checkout', 'resume_crypto')),
	CONSTRAINT "launch_requests_status_check" CHECK ("launch_requests"."status" in ('pending', 'approved', 'declined', 'cancelled')),
	CONSTRAINT "launch_requests_reason_check" CHECK (length("launch_requests"."reason") between 10 and 2000),
	CONSTRAINT "launch_requests_decided_check" CHECK (("launch_requests"."status" = 'pending') = ("launch_requests"."decided_at" is null) and ("launch_requests"."status" = 'pending') = ("launch_requests"."decided_by" is null)),
	CONSTRAINT "launch_requests_four_eyes_check" CHECK ("launch_requests"."status" not in ('approved', 'declined') or "launch_requests"."decided_by" <> "launch_requests"."requested_by"),
	CONSTRAINT "launch_requests_cancel_check" CHECK ("launch_requests"."status" <> 'cancelled' or "launch_requests"."decided_by" = "launch_requests"."requested_by")
);
--> statement-breakpoint
ALTER TABLE "service_eligibility" ADD COLUMN "activated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "service_eligibility" ADD COLUMN "activated_by" uuid;--> statement-breakpoint
ALTER TABLE "launch_events" ADD CONSTRAINT "launch_events_service_id_services_id_fk" FOREIGN KEY ("service_id") REFERENCES "public"."services"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "launch_events" ADD CONSTRAINT "launch_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "launch_requests" ADD CONSTRAINT "launch_requests_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "launch_requests" ADD CONSTRAINT "launch_requests_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "launch_events_service_idx" ON "launch_events" USING btree ("service_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "launch_events_created_idx" ON "launch_events" USING btree ("created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "launch_requests_one_pending" ON "launch_requests" USING btree ("action") WHERE "launch_requests"."status" = 'pending';--> statement-breakpoint
ALTER TABLE "service_eligibility" ADD CONSTRAINT "service_eligibility_activated_by_users_id_fk" FOREIGN KEY ("activated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_eligibility" ADD CONSTRAINT "service_eligibility_activation_check" CHECK ("service_eligibility"."activated_at" is null or ("service_eligibility"."policy_reviewed_at" is not null and "service_eligibility"."supplier_verified_at" is not null and "service_eligibility"."fulfillment_verified_at" is not null and "service_eligibility"."payment_accepted_at" is not null and "service_eligibility"."legal_reviewed_at" is not null and "service_eligibility"."technical_ready_at" is not null));--> statement-breakpoint
-- LAUNCH-01 safeguards (SV016) -------------------------------------------------
-- A service is purchasable only once the owner has activated it, on top of the six approvals and a current price.
CREATE OR REPLACE VIEW purchasable_services AS
SELECT s.id AS service_id, pv.id AS price_version_id
FROM services s
JOIN service_eligibility e ON e.service_id = s.id
JOIN LATERAL (
  SELECT v.id FROM service_price_versions v
  WHERE v.service_id = s.id AND v.effective_from <= now()
  ORDER BY v.effective_from DESC
  LIMIT 1
) pv ON true
WHERE s.visible
  AND s.archived_at IS NULL
  AND e.policy_reviewed_at IS NOT NULL
  AND e.supplier_verified_at IS NOT NULL
  AND e.fulfillment_verified_at IS NOT NULL
  AND e.payment_accepted_at IS NOT NULL
  AND e.legal_reviewed_at IS NOT NULL
  AND e.technical_ready_at IS NOT NULL
  AND e.activated_at IS NOT NULL;
--> statement-breakpoint
-- Revoking any approval also ends the activation, so a later re-approval never silently re-opens sales.
CREATE FUNCTION sv_eligibility_deactivate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.activated_at IS NOT NULL AND (NEW.policy_reviewed_at IS NULL OR NEW.supplier_verified_at IS NULL OR NEW.fulfillment_verified_at IS NULL
     OR NEW.payment_accepted_at IS NULL OR NEW.legal_reviewed_at IS NULL OR NEW.technical_ready_at IS NULL) THEN
    NEW.activated_at := NULL;
    NEW.activated_by := NULL;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER service_eligibility_deactivate BEFORE UPDATE ON service_eligibility FOR EACH ROW EXECUTE FUNCTION sv_eligibility_deactivate();
--> statement-breakpoint
-- The launch history is append-only.
CREATE TRIGGER launch_events_append_only BEFORE UPDATE OR DELETE ON launch_events FOR EACH ROW EXECUTE FUNCTION sv_forbid_mutation();
--> statement-breakpoint
-- A request can be decided once; what was asked, by whom and when never changes; nothing is deleted.
CREATE FUNCTION sv_launch_request_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'launch requests cannot be deleted' USING ERRCODE = 'SV016';
  END IF;
  IF OLD.status <> 'pending' OR NEW.action <> OLD.action OR NEW.reason <> OLD.reason OR NEW.requested_by <> OLD.requested_by
     OR NEW.created_at <> OLD.created_at OR NEW.expires_at <> OLD.expires_at THEN
    RAISE EXCEPTION 'a launch request is final once decided' USING ERRCODE = 'SV016';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER launch_requests_change BEFORE UPDATE OR DELETE ON launch_requests FOR EACH ROW EXECUTE FUNCTION sv_launch_request_change();
