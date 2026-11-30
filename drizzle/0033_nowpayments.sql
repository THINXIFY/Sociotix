CREATE TABLE "nowpayments_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"deposit_id" uuid NOT NULL,
	"invoice_id" text NOT NULL,
	"invoice_url" text NOT NULL,
	"payment_id" text,
	"payment_status" text,
	"pay_currency" text,
	"pay_amount" text,
	"actually_paid" text,
	"last_event_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nowpayments_invoices_url_check" CHECK ("nowpayments_invoices"."invoice_url" ~ '^https://')
);
--> statement-breakpoint
ALTER TABLE "deposits" DROP CONSTRAINT "deposits_method_check";--> statement-breakpoint
ALTER TABLE "nowpayments_invoices" ADD CONSTRAINT "nowpayments_invoices_deposit_id_deposits_id_fk" FOREIGN KEY ("deposit_id") REFERENCES "public"."deposits"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "nowpayments_invoices_deposit_key" ON "nowpayments_invoices" USING btree ("deposit_id");--> statement-breakpoint
CREATE UNIQUE INDEX "nowpayments_invoices_invoice_key" ON "nowpayments_invoices" USING btree ("invoice_id");--> statement-breakpoint
ALTER TABLE "deposits" ADD CONSTRAINT "deposits_nowpayments_processor_check" CHECK (("deposits"."method" = 'nowpayments') = ("deposits"."processor" = 'nowpayments'));--> statement-breakpoint
ALTER TABLE "deposits" ADD CONSTRAINT "deposits_method_check" CHECK ("deposits"."method" in ('crypto', 'card', 'bank', 'paypal', 'nowpayments'));