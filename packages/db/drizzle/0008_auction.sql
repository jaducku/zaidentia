CREATE TABLE "auction_bids" (
	"id" uuid PRIMARY KEY NOT NULL,
	"auction_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"user_id" uuid,
	"total" numeric(20, 4) NOT NULL,
	"lines" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auction_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"auction_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"item_id" uuid NOT NULL,
	"qty" numeric(18, 6) NOT NULL,
	"uom" text NOT NULL,
	"target_price" numeric(20, 4),
	"note" text
);
--> statement-breakpoint
CREATE TABLE "auction_suppliers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"auction_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"accepted_at" timestamp with time zone,
	"accepted_by" uuid,
	"viewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auctions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"currency" text DEFAULT 'KRW' NOT NULL,
	"visibility" text DEFAULT 'rank' NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"planned_ends_at" timestamp with time zone NOT NULL,
	"extension_minutes" smallint DEFAULT 3 NOT NULL,
	"max_extensions" smallint DEFAULT 10 NOT NULL,
	"extension_count" smallint DEFAULT 0 NOT NULL,
	"decrement_type" text DEFAULT 'percent' NOT NULL,
	"decrement_value" numeric(20, 4) DEFAULT 0.5 NOT NULL,
	"ceiling_total" numeric(20, 4),
	"baseline_total" numeric(20, 4),
	"payment_terms" text,
	"delivery_terms" text,
	"rfx_id" uuid,
	"owner_id" uuid,
	"award_supplier_id" uuid,
	"award_total" numeric(20, 4),
	"approval_request_id" uuid,
	"published_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"awarded_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "auctions_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "price_records" ADD COLUMN "auction_id" uuid;--> statement-breakpoint
ALTER TABLE "auction_bids" ADD CONSTRAINT "auction_bids_auction_id_auctions_id_fk" FOREIGN KEY ("auction_id") REFERENCES "public"."auctions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auction_bids" ADD CONSTRAINT "auction_bids_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auction_bids" ADD CONSTRAINT "auction_bids_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auction_lines" ADD CONSTRAINT "auction_lines_auction_id_auctions_id_fk" FOREIGN KEY ("auction_id") REFERENCES "public"."auctions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auction_lines" ADD CONSTRAINT "auction_lines_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auction_lines" ADD CONSTRAINT "auction_lines_uom_uoms_code_fk" FOREIGN KEY ("uom") REFERENCES "public"."uoms"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auction_suppliers" ADD CONSTRAINT "auction_suppliers_auction_id_auctions_id_fk" FOREIGN KEY ("auction_id") REFERENCES "public"."auctions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auction_suppliers" ADD CONSTRAINT "auction_suppliers_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auction_suppliers" ADD CONSTRAINT "auction_suppliers_accepted_by_users_id_fk" FOREIGN KEY ("accepted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auctions" ADD CONSTRAINT "auctions_rfx_id_rfx_events_id_fk" FOREIGN KEY ("rfx_id") REFERENCES "public"."rfx_events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auctions" ADD CONSTRAINT "auctions_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auctions" ADD CONSTRAINT "auctions_award_supplier_id_suppliers_id_fk" FOREIGN KEY ("award_supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "auctions" ADD CONSTRAINT "auctions_approval_request_id_approval_requests_id_fk" FOREIGN KEY ("approval_request_id") REFERENCES "public"."approval_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "auction_bids_supplier_idx" ON "auction_bids" USING btree ("auction_id","supplier_id","total");--> statement-breakpoint
CREATE INDEX "auction_bids_time_idx" ON "auction_bids" USING btree ("auction_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "auction_lines_no_uq" ON "auction_lines" USING btree ("auction_id","line_no");--> statement-breakpoint
CREATE UNIQUE INDEX "auction_suppliers_uq" ON "auction_suppliers" USING btree ("auction_id","supplier_id");--> statement-breakpoint
CREATE INDEX "auctions_status_idx" ON "auctions" USING btree ("status","ends_at");--> statement-breakpoint
ALTER TABLE "price_records" ADD CONSTRAINT "price_records_auction_id_auctions_id_fk" FOREIGN KEY ("auction_id") REFERENCES "public"."auctions"("id") ON DELETE set null ON UPDATE no action;