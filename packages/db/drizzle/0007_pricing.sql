CREATE TABLE "cost_breakdowns" (
	"id" uuid PRIMARY KEY NOT NULL,
	"quote_line_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"total" numeric(20, 4) NOT NULL,
	"totals" jsonb NOT NULL,
	"lines" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "price_records" (
	"id" uuid PRIMARY KEY NOT NULL,
	"item_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"unit_price" numeric(20, 4) NOT NULL,
	"uom" text NOT NULL,
	"min_qty" numeric(18, 6) DEFAULT 0 NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"lead_time_days" integer,
	"moq" numeric(18, 6),
	"payment_terms" text,
	"delivery_terms" text,
	"status" text DEFAULT 'active' NOT NULL,
	"source" text NOT NULL,
	"rfx_id" uuid,
	"rfx_award_id" uuid,
	"reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "should_costs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"item_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"total" numeric(20, 4) NOT NULL,
	"totals" jsonb NOT NULL,
	"lines" jsonb NOT NULL,
	"basis" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "rfx_events" ADD COLUMN "cost_breakdown" text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "cost_breakdowns" ADD CONSTRAINT "cost_breakdowns_quote_line_id_rfx_quote_lines_id_fk" FOREIGN KEY ("quote_line_id") REFERENCES "public"."rfx_quote_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_records" ADD CONSTRAINT "price_records_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_records" ADD CONSTRAINT "price_records_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_records" ADD CONSTRAINT "price_records_uom_uoms_code_fk" FOREIGN KEY ("uom") REFERENCES "public"."uoms"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_records" ADD CONSTRAINT "price_records_rfx_id_rfx_events_id_fk" FOREIGN KEY ("rfx_id") REFERENCES "public"."rfx_events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_records" ADD CONSTRAINT "price_records_rfx_award_id_rfx_awards_id_fk" FOREIGN KEY ("rfx_award_id") REFERENCES "public"."rfx_awards"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_records" ADD CONSTRAINT "price_records_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "should_costs" ADD CONSTRAINT "should_costs_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "should_costs" ADD CONSTRAINT "should_costs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cost_breakdowns_quote_line_uq" ON "cost_breakdowns" USING btree ("quote_line_id");--> statement-breakpoint
CREATE INDEX "price_records_item_idx" ON "price_records" USING btree ("item_id","supplier_id","valid_from");--> statement-breakpoint
CREATE INDEX "price_records_supplier_idx" ON "price_records" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "should_costs_item_idx" ON "should_costs" USING btree ("item_id","created_at");