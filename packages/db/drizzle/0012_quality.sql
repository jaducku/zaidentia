CREATE TABLE "inspection_lots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"receipt_id" uuid NOT NULL,
	"receipt_line_id" uuid NOT NULL,
	"po_id" uuid NOT NULL,
	"po_line_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"plan_id" uuid,
	"plan_revision" integer,
	"lot_no" text,
	"lot_qty" numeric(18, 6) NOT NULL,
	"received_on" date NOT NULL,
	"sampling" jsonb NOT NULL,
	"characteristics" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"results" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"defects" integer,
	"note" text,
	"inspected_by" uuid,
	"inspected_at" timestamp with time zone,
	"ncr_id" uuid,
	"reminder_stage" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inspection_lots_code_unique" UNIQUE("code"),
	CONSTRAINT "inspection_lots_receiptLineId_unique" UNIQUE("receipt_line_id")
);
--> statement-breakpoint
CREATE TABLE "inspection_plans" (
	"id" uuid PRIMARY KEY NOT NULL,
	"item_id" uuid NOT NULL,
	"supplier_id" uuid,
	"mode" text NOT NULL,
	"aql" numeric(6, 3),
	"sample_size" integer,
	"accept_no" integer,
	"characteristics" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"note" text,
	"active" boolean DEFAULT true NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ncr_attachments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ncr_id" uuid NOT NULL,
	"file_id" uuid NOT NULL,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ncrs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"source" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"defect_type" text DEFAULT 'other' NOT NULL,
	"severity" text DEFAULT 'major' NOT NULL,
	"supplier_id" uuid NOT NULL,
	"item_id" uuid,
	"po_id" uuid,
	"inspection_lot_id" uuid,
	"lot_no" text,
	"affected_qty" numeric(18, 6),
	"defect_qty" numeric(18, 6),
	"disposition" text,
	"rejected_qty" numeric(18, 6),
	"disposition_note" text,
	"dispositioned_at" timestamp with time zone,
	"dispositioned_by" uuid,
	"claim_amount" numeric(20, 4),
	"claim_currency" text,
	"claim_note" text,
	"car_id" uuid,
	"owner_id" uuid,
	"issued_at" timestamp with time zone,
	"ack_at" timestamp with time zone,
	"ack_by" uuid,
	"ack_comment" text,
	"disputed" boolean DEFAULT false NOT NULL,
	"closed_at" timestamp with time zone,
	"close_comment" text,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ncrs_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "ppap_elements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ppap_id" uuid NOT NULL,
	"element" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"note" text,
	"comment" text,
	"submitted_at" timestamp with time zone,
	"reviewed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ppap_files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ppap_id" uuid NOT NULL,
	"element" integer NOT NULL,
	"file_id" uuid NOT NULL,
	"round" integer NOT NULL,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ppap_reviews" (
	"id" uuid PRIMARY KEY NOT NULL,
	"ppap_id" uuid NOT NULL,
	"round" integer NOT NULL,
	"decision" text NOT NULL,
	"comment" text,
	"elements" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"interim_until" date,
	"decided_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ppap_submissions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"supplier_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"level" integer DEFAULT 3 NOT NULL,
	"reason" text NOT NULL,
	"drawing_revision" text,
	"request_note" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"round" integer DEFAULT 0 NOT NULL,
	"due_date" date,
	"interim_until" date,
	"owner_id" uuid,
	"requested_at" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	"submitted_by" uuid,
	"submit_note" text,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"decision_comment" text,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"reminder_stage" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ppap_submissions_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "inspection_lots" ADD CONSTRAINT "inspection_lots_receipt_id_goods_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."goods_receipts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_lots" ADD CONSTRAINT "inspection_lots_receipt_line_id_goods_receipt_lines_id_fk" FOREIGN KEY ("receipt_line_id") REFERENCES "public"."goods_receipt_lines"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_lots" ADD CONSTRAINT "inspection_lots_po_id_purchase_orders_id_fk" FOREIGN KEY ("po_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_lots" ADD CONSTRAINT "inspection_lots_po_line_id_po_lines_id_fk" FOREIGN KEY ("po_line_id") REFERENCES "public"."po_lines"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_lots" ADD CONSTRAINT "inspection_lots_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_lots" ADD CONSTRAINT "inspection_lots_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_lots" ADD CONSTRAINT "inspection_lots_plan_id_inspection_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."inspection_plans"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_lots" ADD CONSTRAINT "inspection_lots_inspected_by_users_id_fk" FOREIGN KEY ("inspected_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_plans" ADD CONSTRAINT "inspection_plans_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_plans" ADD CONSTRAINT "inspection_plans_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inspection_plans" ADD CONSTRAINT "inspection_plans_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncr_attachments" ADD CONSTRAINT "ncr_attachments_ncr_id_ncrs_id_fk" FOREIGN KEY ("ncr_id") REFERENCES "public"."ncrs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncr_attachments" ADD CONSTRAINT "ncr_attachments_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncr_attachments" ADD CONSTRAINT "ncr_attachments_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_po_id_purchase_orders_id_fk" FOREIGN KEY ("po_id") REFERENCES "public"."purchase_orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_inspection_lot_id_inspection_lots_id_fk" FOREIGN KEY ("inspection_lot_id") REFERENCES "public"."inspection_lots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_dispositioned_by_users_id_fk" FOREIGN KEY ("dispositioned_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_car_id_corrective_actions_id_fk" FOREIGN KEY ("car_id") REFERENCES "public"."corrective_actions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ncrs" ADD CONSTRAINT "ncrs_ack_by_users_id_fk" FOREIGN KEY ("ack_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ppap_elements" ADD CONSTRAINT "ppap_elements_ppap_id_ppap_submissions_id_fk" FOREIGN KEY ("ppap_id") REFERENCES "public"."ppap_submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ppap_files" ADD CONSTRAINT "ppap_files_ppap_id_ppap_submissions_id_fk" FOREIGN KEY ("ppap_id") REFERENCES "public"."ppap_submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ppap_files" ADD CONSTRAINT "ppap_files_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ppap_files" ADD CONSTRAINT "ppap_files_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ppap_reviews" ADD CONSTRAINT "ppap_reviews_ppap_id_ppap_submissions_id_fk" FOREIGN KEY ("ppap_id") REFERENCES "public"."ppap_submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ppap_reviews" ADD CONSTRAINT "ppap_reviews_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ppap_submissions" ADD CONSTRAINT "ppap_submissions_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ppap_submissions" ADD CONSTRAINT "ppap_submissions_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ppap_submissions" ADD CONSTRAINT "ppap_submissions_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ppap_submissions" ADD CONSTRAINT "ppap_submissions_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ppap_submissions" ADD CONSTRAINT "ppap_submissions_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inspection_lots_status_idx" ON "inspection_lots" USING btree ("status","received_on");--> statement-breakpoint
CREATE INDEX "inspection_lots_supplier_idx" ON "inspection_lots" USING btree ("supplier_id","inspected_at");--> statement-breakpoint
CREATE INDEX "inspection_lots_po_idx" ON "inspection_lots" USING btree ("po_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_plans_item_uq" ON "inspection_plans" USING btree ("item_id") WHERE "inspection_plans"."supplier_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "inspection_plans_item_supplier_uq" ON "inspection_plans" USING btree ("item_id","supplier_id") WHERE "inspection_plans"."supplier_id" is not null;--> statement-breakpoint
CREATE INDEX "ncr_attachments_ncr_idx" ON "ncr_attachments" USING btree ("ncr_id");--> statement-breakpoint
CREATE INDEX "ncrs_supplier_idx" ON "ncrs" USING btree ("supplier_id","created_at");--> statement-breakpoint
CREATE INDEX "ncrs_status_idx" ON "ncrs" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "ppap_elements_uq" ON "ppap_elements" USING btree ("ppap_id","element");--> statement-breakpoint
CREATE INDEX "ppap_files_ppap_idx" ON "ppap_files" USING btree ("ppap_id","element");--> statement-breakpoint
CREATE INDEX "ppap_reviews_ppap_idx" ON "ppap_reviews" USING btree ("ppap_id");--> statement-breakpoint
CREATE INDEX "ppap_supplier_idx" ON "ppap_submissions" USING btree ("supplier_id","status");--> statement-breakpoint
CREATE INDEX "ppap_item_idx" ON "ppap_submissions" USING btree ("item_id");