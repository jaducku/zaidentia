CREATE TABLE "avl_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"supplier_id" uuid NOT NULL,
	"item_id" uuid,
	"category_id" uuid,
	"status" text DEFAULT 'candidate' NOT NULL,
	"priority" integer DEFAULT 1 NOT NULL,
	"share_pct" numeric(5, 2),
	"supplier_part_no" text,
	"lead_time_days" integer,
	"moq" numeric(18, 6),
	"valid_from" date,
	"valid_to" date,
	"note" text,
	"status_reason" text,
	"approved_at" timestamp with time zone,
	"approved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "avl_entries_target_ck" CHECK (("avl_entries"."item_id" is null) <> ("avl_entries"."category_id" is null))
);
--> statement-breakpoint
CREATE TABLE "bom_headers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"item_id" uuid NOT NULL,
	"bom_type" text DEFAULT 'manufacturing' NOT NULL,
	"revision" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"base_qty" numeric(18, 6) DEFAULT 1 NOT NULL,
	"description" text,
	"eco_no" text,
	"change_reason" text,
	"effective_from" date,
	"effective_to" date,
	"released_at" timestamp with time zone,
	"released_by" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bom_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"bom_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"component_item_id" uuid NOT NULL,
	"qty" numeric(18, 6) NOT NULL,
	"uom" text NOT NULL,
	"scrap_pct" numeric(6, 3) DEFAULT 0 NOT NULL,
	"procurement" text DEFAULT 'buy' NOT NULL,
	"position" text,
	"remark" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "avl_entries" ADD CONSTRAINT "avl_entries_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avl_entries" ADD CONSTRAINT "avl_entries_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "avl_entries" ADD CONSTRAINT "avl_entries_category_id_item_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."item_categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bom_headers" ADD CONSTRAINT "bom_headers_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bom_lines" ADD CONSTRAINT "bom_lines_bom_id_bom_headers_id_fk" FOREIGN KEY ("bom_id") REFERENCES "public"."bom_headers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bom_lines" ADD CONSTRAINT "bom_lines_component_item_id_items_id_fk" FOREIGN KEY ("component_item_id") REFERENCES "public"."items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bom_lines" ADD CONSTRAINT "bom_lines_uom_uoms_code_fk" FOREIGN KEY ("uom") REFERENCES "public"."uoms"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "avl_entries_item_supplier_uq" ON "avl_entries" USING btree ("item_id","supplier_id") WHERE "avl_entries"."item_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "avl_entries_category_supplier_uq" ON "avl_entries" USING btree ("category_id","supplier_id") WHERE "avl_entries"."category_id" is not null;--> statement-breakpoint
CREATE INDEX "avl_entries_supplier_idx" ON "avl_entries" USING btree ("supplier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bom_headers_item_type_rev_uq" ON "bom_headers" USING btree ("item_id","bom_type","revision");--> statement-breakpoint
CREATE UNIQUE INDEX "bom_headers_one_released_uq" ON "bom_headers" USING btree ("item_id","bom_type") WHERE "bom_headers"."status" = 'released';--> statement-breakpoint
CREATE INDEX "bom_headers_item_idx" ON "bom_headers" USING btree ("item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "bom_lines_bom_line_uq" ON "bom_lines" USING btree ("bom_id","line_no");--> statement-breakpoint
CREATE INDEX "bom_lines_component_idx" ON "bom_lines" USING btree ("component_item_id");