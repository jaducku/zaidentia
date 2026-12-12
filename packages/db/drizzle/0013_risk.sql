CREATE TABLE "esg_campaigns" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"questionnaire_id" uuid NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"due_date" date,
	"message" text,
	"owner_id" uuid,
	"launched_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "esg_campaigns_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "esg_questionnaires" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"questions" jsonb NOT NULL,
	"include_minerals" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "esg_response_files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"response_id" uuid NOT NULL,
	"question_key" text NOT NULL,
	"file_id" uuid NOT NULL,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "esg_responses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"campaign_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"round" integer DEFAULT 1 NOT NULL,
	"answers" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"minerals" jsonb,
	"score" numeric(5, 1),
	"section_scores" jsonb,
	"rating" text,
	"submitted_at" timestamp with time zone,
	"submitted_by" uuid,
	"reviewed_at" timestamp with time zone,
	"reviewed_by" uuid,
	"review_comment" text,
	"reminder_stage" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "risk_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"supplier_id" uuid NOT NULL,
	"category" text NOT NULL,
	"severity" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"occurred_on" date NOT NULL,
	"source" text,
	"impact" text,
	"mitigation" text,
	"notes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"reported_by" uuid,
	"closed_at" timestamp with time zone,
	"closed_by" uuid,
	"close_comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "risk_events_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "supplier_financials" (
	"id" uuid PRIMARY KEY NOT NULL,
	"supplier_id" uuid NOT NULL,
	"fiscal_year" integer NOT NULL,
	"revenue" numeric(20, 2),
	"operating_profit" numeric(20, 2),
	"net_income" numeric(20, 2),
	"total_assets" numeric(20, 2),
	"total_liabilities" numeric(20, 2),
	"current_assets" numeric(20, 2),
	"current_liabilities" numeric(20, 2),
	"credit_rating" text,
	"rated_by" text,
	"source" text,
	"note" text,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "supplier_risk_scores" (
	"supplier_id" uuid PRIMARY KEY NOT NULL,
	"score" numeric(5, 1) NOT NULL,
	"level" text NOT NULL,
	"dimensions" jsonb NOT NULL,
	"previous_level" text,
	"level_changed_at" timestamp with time zone,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "esg_campaigns" ADD CONSTRAINT "esg_campaigns_questionnaire_id_esg_questionnaires_id_fk" FOREIGN KEY ("questionnaire_id") REFERENCES "public"."esg_questionnaires"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "esg_campaigns" ADD CONSTRAINT "esg_campaigns_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "esg_questionnaires" ADD CONSTRAINT "esg_questionnaires_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "esg_response_files" ADD CONSTRAINT "esg_response_files_response_id_esg_responses_id_fk" FOREIGN KEY ("response_id") REFERENCES "public"."esg_responses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "esg_response_files" ADD CONSTRAINT "esg_response_files_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "esg_response_files" ADD CONSTRAINT "esg_response_files_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "esg_responses" ADD CONSTRAINT "esg_responses_campaign_id_esg_campaigns_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."esg_campaigns"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "esg_responses" ADD CONSTRAINT "esg_responses_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "esg_responses" ADD CONSTRAINT "esg_responses_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "esg_responses" ADD CONSTRAINT "esg_responses_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_events" ADD CONSTRAINT "risk_events_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_events" ADD CONSTRAINT "risk_events_reported_by_users_id_fk" FOREIGN KEY ("reported_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "risk_events" ADD CONSTRAINT "risk_events_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_financials" ADD CONSTRAINT "supplier_financials_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_financials" ADD CONSTRAINT "supplier_financials_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_risk_scores" ADD CONSTRAINT "supplier_risk_scores_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "esg_campaigns_status_idx" ON "esg_campaigns" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "esg_questionnaires_uq" ON "esg_questionnaires" USING btree ("code","version");--> statement-breakpoint
CREATE INDEX "esg_response_files_response_idx" ON "esg_response_files" USING btree ("response_id","question_key");--> statement-breakpoint
CREATE UNIQUE INDEX "esg_responses_uq" ON "esg_responses" USING btree ("campaign_id","supplier_id");--> statement-breakpoint
CREATE INDEX "esg_responses_supplier_idx" ON "esg_responses" USING btree ("supplier_id","status");--> statement-breakpoint
CREATE INDEX "risk_events_supplier_idx" ON "risk_events" USING btree ("supplier_id","status");--> statement-breakpoint
CREATE INDEX "risk_events_status_idx" ON "risk_events" USING btree ("status","severity");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_financials_uq" ON "supplier_financials" USING btree ("supplier_id","fiscal_year");--> statement-breakpoint
CREATE INDEX "supplier_risk_scores_level_idx" ON "supplier_risk_scores" USING btree ("level","score");