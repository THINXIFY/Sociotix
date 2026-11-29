CREATE TABLE "crypto_held_funds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"chain" text NOT NULL,
	"txid" text NOT NULL,
	"option_id" text,
	"asset" text,
	"deposit_id" uuid,
	"customer_id" uuid,
	"reason" text NOT NULL,
	"received_base" numeric(78, 0),
	"held_base" numeric(78, 0),
	"decimals" integer,
	"rate_usd" numeric(30, 8),
	"usd_cents" bigint,
	"hold_entry_id" uuid,
	"note" text,
	"recorded_by" uuid,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"resolution_txid" text,
	"resolution_note" text,
	"credited_customer_id" uuid,
	"release_entry_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crypto_held_funds_chain_check" CHECK ("crypto_held_funds"."chain" in ('bsc', 'tron', 'bitcoin', 'ethereum')),
	CONSTRAINT "crypto_held_funds_reason_check" CHECK ("crypto_held_funds"."reason" in ('overpaid', 'underpaid', 'after_quote_expiry', 'wrong_asset', 'unmatched', 'rejected')),
	CONSTRAINT "crypto_held_funds_status_check" CHECK ("crypto_held_funds"."status" in ('open', 'returned', 'credited')),
	CONSTRAINT "crypto_held_funds_txid_check" CHECK ("crypto_held_funds"."txid" ~ '^(0x)?[0-9a-f]{64}$'),
	CONSTRAINT "crypto_held_funds_value_check" CHECK (("crypto_held_funds"."usd_cents" is null or "crypto_held_funds"."usd_cents" > 0) and ("crypto_held_funds"."usd_cents" is null) = ("crypto_held_funds"."hold_entry_id" is null) and ("crypto_held_funds"."held_base" is null or "crypto_held_funds"."held_base" > 0)),
	CONSTRAINT "crypto_held_funds_resolution_check" CHECK (("crypto_held_funds"."status" = 'open') = ("crypto_held_funds"."resolved_at" is null) and ("crypto_held_funds"."status" = 'open') = ("crypto_held_funds"."resolved_by" is null)),
	CONSTRAINT "crypto_held_funds_four_eyes_check" CHECK ("crypto_held_funds"."resolved_by" is null or "crypto_held_funds"."recorded_by" is null or "crypto_held_funds"."resolved_by" <> "crypto_held_funds"."recorded_by"),
	CONSTRAINT "crypto_held_funds_returned_check" CHECK ("crypto_held_funds"."status" <> 'returned' or ("crypto_held_funds"."resolution_txid" is not null and ("crypto_held_funds"."usd_cents" is null) = ("crypto_held_funds"."release_entry_id" is null))),
	CONSTRAINT "crypto_held_funds_credited_check" CHECK ("crypto_held_funds"."status" <> 'credited' or ("crypto_held_funds"."credited_customer_id" is not null and "crypto_held_funds"."release_entry_id" is not null and "crypto_held_funds"."usd_cents" is not null))
);
--> statement-breakpoint
CREATE TABLE "crypto_payment_options" (
	"id" text PRIMARY KEY NOT NULL,
	"address" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"min_cents" bigint NOT NULL,
	"max_cents" bigint NOT NULL,
	"confirmations" integer NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"address_set_by" uuid,
	"address_set_at" timestamp with time zone DEFAULT now() NOT NULL,
	"address_confirmed_by" uuid,
	"address_confirmed_at" timestamp with time zone,
	"ownership_verified_by" uuid,
	"ownership_verified_at" timestamp with time zone,
	"ownership_evidence" text,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crypto_payment_options_id_check" CHECK ("crypto_payment_options"."id" in ('usdt_bep20', 'usdt_trc20', 'btc', 'eth', 'bnb_bep20')),
	CONSTRAINT "crypto_payment_options_limits_check" CHECK ("crypto_payment_options"."min_cents" >= 100 and "crypto_payment_options"."max_cents" >= "crypto_payment_options"."min_cents" and "crypto_payment_options"."max_cents" <= 1000000),
	CONSTRAINT "crypto_payment_options_confirmations_check" CHECK ("crypto_payment_options"."confirmations" between 1 and 500),
	CONSTRAINT "crypto_payment_options_address_check" CHECK (length("crypto_payment_options"."address") between 26 and 100),
	CONSTRAINT "crypto_payment_options_confirm_check" CHECK (("crypto_payment_options"."address_confirmed_by" is null) = ("crypto_payment_options"."address_confirmed_at" is null) and ("crypto_payment_options"."address_confirmed_by" is null or "crypto_payment_options"."address_set_by" is null or "crypto_payment_options"."address_confirmed_by" <> "crypto_payment_options"."address_set_by")),
	CONSTRAINT "crypto_payment_options_ownership_check" CHECK (("crypto_payment_options"."ownership_verified_at" is null) = ("crypto_payment_options"."ownership_verified_by" is null) and ("crypto_payment_options"."ownership_verified_at" is null or length("crypto_payment_options"."ownership_evidence") between 10 and 500)),
	CONSTRAINT "crypto_payment_options_enable_check" CHECK (not "crypto_payment_options"."enabled" or ("crypto_payment_options"."address_confirmed_at" is not null and "crypto_payment_options"."ownership_verified_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "crypto_payments" (
	"deposit_id" uuid PRIMARY KEY NOT NULL,
	"option_id" text NOT NULL,
	"chain" text NOT NULL,
	"asset" text NOT NULL,
	"address" text NOT NULL,
	"amount_base" numeric(78, 0) NOT NULL,
	"decimals" integer NOT NULL,
	"display_decimals" integer NOT NULL,
	"rate_usd" numeric(30, 8) NOT NULL,
	"rate_sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"quoted_at" timestamp with time zone NOT NULL,
	"quote_expires_at" timestamp with time zone NOT NULL,
	"submit_by" timestamp with time zone NOT NULL,
	"order_intent" jsonb,
	"txid" text,
	"submitted_at" timestamp with time zone,
	"screenshot_id" uuid,
	"last_check" jsonb,
	"last_checked_at" timestamp with time zone,
	"order_id" uuid,
	"order_outcome" text,
	"order_outcome_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crypto_payments_chain_check" CHECK ("crypto_payments"."chain" in ('bsc', 'tron', 'bitcoin', 'ethereum')),
	CONSTRAINT "crypto_payments_asset_check" CHECK ("crypto_payments"."asset" in ('USDT', 'BTC', 'ETH', 'BNB')),
	CONSTRAINT "crypto_payments_amount_check" CHECK ("crypto_payments"."amount_base" > 0 and "crypto_payments"."rate_usd" > 0 and "crypto_payments"."decimals" between 0 and 30 and "crypto_payments"."display_decimals" between 0 and "crypto_payments"."decimals"),
	CONSTRAINT "crypto_payments_quote_check" CHECK ("crypto_payments"."quote_expires_at" > "crypto_payments"."quoted_at" and "crypto_payments"."submit_by" >= "crypto_payments"."quote_expires_at"),
	CONSTRAINT "crypto_payments_proof_check" CHECK (("crypto_payments"."txid" is null) = ("crypto_payments"."submitted_at" is null) and ("crypto_payments"."txid" is null or "crypto_payments"."txid" ~ '^(0x)?[0-9a-f]{64}$') and ("crypto_payments"."screenshot_id" is null or "crypto_payments"."txid" is not null)),
	CONSTRAINT "crypto_payments_outcome_check" CHECK (("crypto_payments"."order_outcome" is null or "crypto_payments"."order_outcome" in ('pending', 'placed', 'not_placed')) and ((coalesce("crypto_payments"."order_outcome", '') = 'placed') = ("crypto_payments"."order_id" is not null)) and (("crypto_payments"."order_intent" is null) = ("crypto_payments"."order_outcome" is null)))
);
--> statement-breakpoint
CREATE TABLE "payment_evidence_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"deposit_id" uuid NOT NULL,
	"mime" text NOT NULL,
	"bytes" "bytea" NOT NULL,
	"size_bytes" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"sha256" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_evidence_files_mime_check" CHECK ("payment_evidence_files"."mime" in ('image/jpeg', 'image/png', 'image/webp')),
	CONSTRAINT "payment_evidence_files_size_check" CHECK ("payment_evidence_files"."size_bytes" between 1 and 5242880 and octet_length("payment_evidence_files"."bytes") = "payment_evidence_files"."size_bytes")
);
--> statement-breakpoint
ALTER TABLE "journal_entries" DROP CONSTRAINT "journal_entries_kind_check";--> statement-breakpoint
ALTER TABLE "crypto_held_funds" ADD CONSTRAINT "crypto_held_funds_option_id_crypto_payment_options_id_fk" FOREIGN KEY ("option_id") REFERENCES "public"."crypto_payment_options"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crypto_held_funds" ADD CONSTRAINT "crypto_held_funds_deposit_id_deposits_id_fk" FOREIGN KEY ("deposit_id") REFERENCES "public"."deposits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crypto_held_funds" ADD CONSTRAINT "crypto_held_funds_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crypto_held_funds" ADD CONSTRAINT "crypto_held_funds_hold_entry_id_journal_entries_id_fk" FOREIGN KEY ("hold_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crypto_held_funds" ADD CONSTRAINT "crypto_held_funds_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crypto_held_funds" ADD CONSTRAINT "crypto_held_funds_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crypto_held_funds" ADD CONSTRAINT "crypto_held_funds_credited_customer_id_customers_id_fk" FOREIGN KEY ("credited_customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crypto_held_funds" ADD CONSTRAINT "crypto_held_funds_release_entry_id_journal_entries_id_fk" FOREIGN KEY ("release_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crypto_payment_options" ADD CONSTRAINT "crypto_payment_options_address_set_by_users_id_fk" FOREIGN KEY ("address_set_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crypto_payment_options" ADD CONSTRAINT "crypto_payment_options_address_confirmed_by_users_id_fk" FOREIGN KEY ("address_confirmed_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crypto_payment_options" ADD CONSTRAINT "crypto_payment_options_ownership_verified_by_users_id_fk" FOREIGN KEY ("ownership_verified_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crypto_payment_options" ADD CONSTRAINT "crypto_payment_options_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crypto_payments" ADD CONSTRAINT "crypto_payments_deposit_id_deposits_id_fk" FOREIGN KEY ("deposit_id") REFERENCES "public"."deposits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crypto_payments" ADD CONSTRAINT "crypto_payments_option_id_crypto_payment_options_id_fk" FOREIGN KEY ("option_id") REFERENCES "public"."crypto_payment_options"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crypto_payments" ADD CONSTRAINT "crypto_payments_screenshot_id_payment_evidence_files_id_fk" FOREIGN KEY ("screenshot_id") REFERENCES "public"."payment_evidence_files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crypto_payments" ADD CONSTRAINT "crypto_payments_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_evidence_files" ADD CONSTRAINT "payment_evidence_files_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_evidence_files" ADD CONSTRAINT "payment_evidence_files_deposit_id_deposits_id_fk" FOREIGN KEY ("deposit_id") REFERENCES "public"."deposits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "crypto_held_funds_tx_key" ON "crypto_held_funds" USING btree ("chain","txid");--> statement-breakpoint
CREATE INDEX "crypto_held_funds_open_idx" ON "crypto_held_funds" USING btree ("status","recorded_at");--> statement-breakpoint
CREATE INDEX "crypto_held_funds_deposit_idx" ON "crypto_held_funds" USING btree ("deposit_id");--> statement-breakpoint
CREATE INDEX "crypto_payments_txid_idx" ON "crypto_payments" USING btree ("chain","txid");--> statement-breakpoint
CREATE INDEX "crypto_payments_option_idx" ON "crypto_payments" USING btree ("option_id");--> statement-breakpoint
CREATE INDEX "payment_evidence_files_deposit_idx" ON "payment_evidence_files" USING btree ("deposit_id");--> statement-breakpoint
CREATE INDEX "payment_evidence_files_sha_idx" ON "payment_evidence_files" USING btree ("sha256");--> statement-breakpoint
ALTER TABLE "deposits" ADD CONSTRAINT "deposits_crypto_processor_check" CHECK ("deposits"."method" <> 'crypto' or "deposits"."processor" in ('crypto_bsc', 'crypto_tron', 'crypto_bitcoin', 'crypto_ethereum'));--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_kind_check" CHECK ("journal_entries"."kind" in ('deposit_credit', 'order_debit', 'order_revenue', 'order_cancel', 'refund', 'reward_credit', 'provider_cost', 'adjustment', 'reversal', 'crypto_hold', 'crypto_hold_release'));--> statement-breakpoint
-- PAY-CRYPTO-01 safeguards — SQLSTATE SV015 ---------------------------------
-- Receiving wallets: a new address is never live. Changing it switches the option off and clears the second-person
-- confirmation and the ownership check, so both must be done again for the new address. Wallets are never deleted.
CREATE FUNCTION sv_crypto_option_change() RETURNS trigger LANGUAGE plpgsql AS $$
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
--> statement-breakpoint
CREATE TRIGGER crypto_payment_options_change BEFORE UPDATE ON crypto_payment_options FOR EACH ROW EXECUTE FUNCTION sv_crypto_option_change();
--> statement-breakpoint
CREATE TRIGGER crypto_payment_options_no_delete BEFORE DELETE ON crypto_payment_options FOR EACH ROW EXECUTE FUNCTION sv_forbid_mutation();
--> statement-breakpoint
-- Crypto payments: the quote, the receiving address and the linked order are frozen when the quote is issued; the
-- customer's transaction hash and screenshot can be set once and never changed; a placed order link is final.
CREATE FUNCTION sv_crypto_payment_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.deposit_id <> OLD.deposit_id OR NEW.option_id <> OLD.option_id OR NEW.chain <> OLD.chain OR NEW.asset <> OLD.asset
     OR NEW.address <> OLD.address OR NEW.amount_base <> OLD.amount_base OR NEW.decimals <> OLD.decimals
     OR NEW.display_decimals <> OLD.display_decimals OR NEW.rate_usd <> OLD.rate_usd OR NEW.rate_sources IS DISTINCT FROM OLD.rate_sources
     OR NEW.quoted_at <> OLD.quoted_at OR NEW.quote_expires_at <> OLD.quote_expires_at OR NEW.submit_by <> OLD.submit_by
     OR NEW.order_intent IS DISTINCT FROM OLD.order_intent THEN
    RAISE EXCEPTION 'a crypto payment quote cannot change' USING ERRCODE = 'SV015';
  END IF;
  IF (OLD.txid IS NOT NULL AND NEW.txid IS DISTINCT FROM OLD.txid) OR (OLD.submitted_at IS NOT NULL AND NEW.submitted_at IS DISTINCT FROM OLD.submitted_at)
     OR (OLD.screenshot_id IS NOT NULL AND NEW.screenshot_id IS DISTINCT FROM OLD.screenshot_id) THEN
    RAISE EXCEPTION 'submitted payment proof cannot change' USING ERRCODE = 'SV015';
  END IF;
  IF (OLD.order_id IS NOT NULL AND NEW.order_id IS DISTINCT FROM OLD.order_id) OR (OLD.order_outcome IN ('placed', 'not_placed') AND NEW.order_outcome IS DISTINCT FROM OLD.order_outcome) THEN
    RAISE EXCEPTION 'the order outcome of a crypto payment is final' USING ERRCODE = 'SV015';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER crypto_payments_change BEFORE UPDATE ON crypto_payments FOR EACH ROW EXECUTE FUNCTION sv_crypto_payment_change();
--> statement-breakpoint
CREATE TRIGGER crypto_payments_no_delete BEFORE DELETE ON crypto_payments FOR EACH ROW EXECUTE FUNCTION sv_forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER payment_evidence_files_append_only BEFORE UPDATE OR DELETE ON payment_evidence_files FOR EACH ROW EXECUTE FUNCTION sv_forbid_mutation();
--> statement-breakpoint
-- A crypto deposit is recorded and credited only against its own on-chain transaction: the payment reference must be
-- the customer's submitted hash, on the chain the quote was for. Together with the unique (processor, processor_ref)
-- index this means one blockchain transaction can be credited at most once, ever.
CREATE FUNCTION sv_check_crypto_deposit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  cp crypto_payments%ROWTYPE;
BEGIN
  IF NEW.method = 'crypto' AND NEW.status IN ('under_review', 'credited') AND NEW.status IS DISTINCT FROM OLD.status THEN
    SELECT * INTO cp FROM crypto_payments WHERE deposit_id = NEW.id;
    IF NOT FOUND OR cp.txid IS NULL OR NEW.processor_ref IS DISTINCT FROM cp.txid OR NEW.processor <> 'crypto_' || cp.chain THEN
      RAISE EXCEPTION 'a crypto deposit must be verified against its own submitted transaction' USING ERRCODE = 'SV015';
    END IF;
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER deposits_crypto_check BEFORE UPDATE ON deposits FOR EACH ROW EXECUTE FUNCTION sv_check_crypto_deposit();
--> statement-breakpoint
-- Held funds: crypto owed to someone. What arrived, why and its value never change; an open item can only be closed
-- once (returned on-chain or credited to a balance), and nothing is ever deleted.
CREATE FUNCTION sv_crypto_held_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.chain <> OLD.chain OR NEW.txid <> OLD.txid OR NEW.option_id IS DISTINCT FROM OLD.option_id OR NEW.asset IS DISTINCT FROM OLD.asset
     OR NEW.deposit_id IS DISTINCT FROM OLD.deposit_id OR NEW.reason <> OLD.reason OR NEW.received_base IS DISTINCT FROM OLD.received_base
     OR NEW.held_base IS DISTINCT FROM OLD.held_base OR NEW.decimals IS DISTINCT FROM OLD.decimals OR NEW.rate_usd IS DISTINCT FROM OLD.rate_usd
     OR NEW.usd_cents IS DISTINCT FROM OLD.usd_cents OR NEW.hold_entry_id IS DISTINCT FROM OLD.hold_entry_id
     OR NEW.recorded_by IS DISTINCT FROM OLD.recorded_by OR NEW.recorded_at <> OLD.recorded_at THEN
    RAISE EXCEPTION 'held crypto funds: what arrived and its value cannot change' USING ERRCODE = 'SV015';
  END IF;
  IF OLD.status <> 'open' AND ROW(NEW.*) IS DISTINCT FROM ROW(OLD.*) THEN
    RAISE EXCEPTION 'held crypto funds: a resolved item is final' USING ERRCODE = 'SV015';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER crypto_held_funds_change BEFORE UPDATE ON crypto_held_funds FOR EACH ROW EXECUTE FUNCTION sv_crypto_held_change();
--> statement-breakpoint
CREATE TRIGGER crypto_held_funds_no_delete BEFORE DELETE ON crypto_held_funds FOR EACH ROW EXECUTE FUNCTION sv_forbid_mutation();
