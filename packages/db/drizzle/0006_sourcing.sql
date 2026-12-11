CREATE TABLE "approval_policies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject_type" text NOT NULL,
	"name" text NOT NULL,
	"currency" text DEFAULT 'KRW' NOT NULL,
	"min_amount" numeric(20, 4) DEFAULT 0 NOT NULL,
	"steps" jsonb NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "approval_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"subject_type" text NOT NULL,
	"subject_id" uuid NOT NULL,
	"title" text NOT NULL,
	"snapshot" jsonb NOT NULL,
	"amount" numeric(20, 4),
	"currency" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"current_step" smallint DEFAULT 1 NOT NULL,
	"requested_by" uuid,
	"reason" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_requests_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "approval_steps" (
	"id" uuid PRIMARY KEY NOT NULL,
	"request_id" uuid NOT NULL,
	"step_no" smallint NOT NULL,
	"role_code" text NOT NULL,
	"label" text NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"comment" text
);
--> statement-breakpoint
CREATE TABLE "rfx_awards" (
	"id" uuid PRIMARY KEY NOT NULL,
	"rfx_id" uuid NOT NULL,
	"rfx_line_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"quote_line_id" uuid NOT NULL,
	"qty" numeric(18, 6) NOT NULL,
	"unit_price" numeric(20, 4) NOT NULL,
	"currency" text NOT NULL,
	"lead_time_days" integer,
	"status" text DEFAULT 'proposed' NOT NULL,
	"approval_request_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rfx_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"rfx_type" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"status" text DEFAULT 'draft' NOT NULL,
	"currency" text DEFAULT 'KRW' NOT NULL,
	"payment_terms" text,
	"delivery_terms" text,
	"sealed" boolean DEFAULT true NOT NULL,
	"current_round" smallint DEFAULT 1 NOT NULL,
	"source_bom_id" uuid,
	"owner_id" uuid,
	"published_at" timestamp with time zone,
	"awarded_at" timestamp with time zone,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rfx_events_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "rfx_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"rfx_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"item_id" uuid NOT NULL,
	"qty" numeric(18, 6) NOT NULL,
	"uom" text NOT NULL,
	"need_by" date,
	"target_price" numeric(20, 4),
	"note" text
);
--> statement-breakpoint
CREATE TABLE "rfx_messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"rfx_id" uuid NOT NULL,
	"supplier_id" uuid,
	"parent_id" uuid,
	"author_type" text NOT NULL,
	"author_user_id" uuid,
	"body" text NOT NULL,
	"is_public" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rfx_quote_lines" (
	"id" uuid PRIMARY KEY NOT NULL,
	"quote_id" uuid NOT NULL,
	"rfx_line_id" uuid NOT NULL,
	"no_bid" boolean DEFAULT false NOT NULL,
	"unit_price" numeric(20, 4),
	"lead_time_days" integer,
	"moq" numeric(18, 6),
	"tooling_cost" numeric(20, 4),
	"remark" text
);
--> statement-breakpoint
CREATE TABLE "rfx_quotes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"rfx_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"round" smallint NOT NULL,
	"status" text DEFAULT 'submitted' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"currency" text NOT NULL,
	"valid_until" date,
	"payment_terms" text,
	"note" text,
	"total_amount" numeric(20, 4),
	"submitted_by" uuid,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rfx_rounds" (
	"id" uuid PRIMARY KEY NOT NULL,
	"rfx_id" uuid NOT NULL,
	"round" smallint NOT NULL,
	"due_at" timestamp with time zone NOT NULL,
	"message" text,
	"started_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"opened_at" timestamp with time zone,
	"opened_by" uuid
);
--> statement-breakpoint
CREATE TABLE "rfx_suppliers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"rfx_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"active_round" smallint DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'invited' NOT NULL,
	"source" text DEFAULT 'manual' NOT NULL,
	"viewed_at" timestamp with time zone,
	"decline_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_request_id_approval_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."approval_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_steps" ADD CONSTRAINT "approval_steps_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_awards" ADD CONSTRAINT "rfx_awards_rfx_id_rfx_events_id_fk" FOREIGN KEY ("rfx_id") REFERENCES "public"."rfx_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_awards" ADD CONSTRAINT "rfx_awards_rfx_line_id_rfx_lines_id_fk" FOREIGN KEY ("rfx_line_id") REFERENCES "public"."rfx_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_awards" ADD CONSTRAINT "rfx_awards_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_awards" ADD CONSTRAINT "rfx_awards_quote_line_id_rfx_quote_lines_id_fk" FOREIGN KEY ("quote_line_id") REFERENCES "public"."rfx_quote_lines"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_awards" ADD CONSTRAINT "rfx_awards_approval_request_id_approval_requests_id_fk" FOREIGN KEY ("approval_request_id") REFERENCES "public"."approval_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_events" ADD CONSTRAINT "rfx_events_source_bom_id_bom_headers_id_fk" FOREIGN KEY ("source_bom_id") REFERENCES "public"."bom_headers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_events" ADD CONSTRAINT "rfx_events_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_lines" ADD CONSTRAINT "rfx_lines_rfx_id_rfx_events_id_fk" FOREIGN KEY ("rfx_id") REFERENCES "public"."rfx_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_lines" ADD CONSTRAINT "rfx_lines_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_lines" ADD CONSTRAINT "rfx_lines_uom_uoms_code_fk" FOREIGN KEY ("uom") REFERENCES "public"."uoms"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_messages" ADD CONSTRAINT "rfx_messages_rfx_id_rfx_events_id_fk" FOREIGN KEY ("rfx_id") REFERENCES "public"."rfx_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_messages" ADD CONSTRAINT "rfx_messages_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_messages" ADD CONSTRAINT "rfx_messages_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_quote_lines" ADD CONSTRAINT "rfx_quote_lines_quote_id_rfx_quotes_id_fk" FOREIGN KEY ("quote_id") REFERENCES "public"."rfx_quotes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_quote_lines" ADD CONSTRAINT "rfx_quote_lines_rfx_line_id_rfx_lines_id_fk" FOREIGN KEY ("rfx_line_id") REFERENCES "public"."rfx_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_quotes" ADD CONSTRAINT "rfx_quotes_rfx_id_rfx_events_id_fk" FOREIGN KEY ("rfx_id") REFERENCES "public"."rfx_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_quotes" ADD CONSTRAINT "rfx_quotes_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_quotes" ADD CONSTRAINT "rfx_quotes_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_rounds" ADD CONSTRAINT "rfx_rounds_rfx_id_rfx_events_id_fk" FOREIGN KEY ("rfx_id") REFERENCES "public"."rfx_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_rounds" ADD CONSTRAINT "rfx_rounds_opened_by_users_id_fk" FOREIGN KEY ("opened_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_suppliers" ADD CONSTRAINT "rfx_suppliers_rfx_id_rfx_events_id_fk" FOREIGN KEY ("rfx_id") REFERENCES "public"."rfx_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfx_suppliers" ADD CONSTRAINT "rfx_suppliers_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approval_policies_subject_idx" ON "approval_policies" USING btree ("subject_type","min_amount");--> statement-breakpoint
CREATE INDEX "approval_requests_subject_idx" ON "approval_requests" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "approval_requests_status_idx" ON "approval_requests" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "approval_requests_open_uq" ON "approval_requests" USING btree ("subject_type","subject_id") WHERE "approval_requests"."status" = 'pending';--> statement-breakpoint
CREATE UNIQUE INDEX "approval_steps_request_step_uq" ON "approval_steps" USING btree ("request_id","step_no");--> statement-breakpoint
CREATE INDEX "approval_steps_pending_idx" ON "approval_steps" USING btree ("role_code") WHERE "approval_steps"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "rfx_awards_rfx_idx" ON "rfx_awards" USING btree ("rfx_id");--> statement-breakpoint
CREATE INDEX "rfx_awards_supplier_idx" ON "rfx_awards" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "rfx_events_status_idx" ON "rfx_events" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "rfx_lines_no_uq" ON "rfx_lines" USING btree ("rfx_id","line_no");--> statement-breakpoint
CREATE INDEX "rfx_lines_item_idx" ON "rfx_lines" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "rfx_messages_rfx_idx" ON "rfx_messages" USING btree ("rfx_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "rfx_quote_lines_uq" ON "rfx_quote_lines" USING btree ("quote_id","rfx_line_id");--> statement-breakpoint
CREATE UNIQUE INDEX "rfx_quotes_uq" ON "rfx_quotes" USING btree ("rfx_id","supplier_id","round");--> statement-breakpoint
CREATE UNIQUE INDEX "rfx_rounds_uq" ON "rfx_rounds" USING btree ("rfx_id","round");--> statement-breakpoint
CREATE UNIQUE INDEX "rfx_suppliers_uq" ON "rfx_suppliers" USING btree ("rfx_id","supplier_id");