CREATE TABLE "car_attachments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"car_id" uuid NOT NULL,
	"response_id" uuid,
	"file_id" uuid NOT NULL,
	"party" text NOT NULL,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "car_responses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"car_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"round" smallint NOT NULL,
	"content" jsonb NOT NULL,
	"submitted_by" uuid,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decision" text,
	"review_comment" text,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "corrective_actions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"title" text NOT NULL,
	"supplier_id" uuid NOT NULL,
	"source" text DEFAULT 'other' NOT NULL,
	"scorecard_id" uuid,
	"severity" text DEFAULT 'minor' NOT NULL,
	"description" text NOT NULL,
	"findings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"owner_id" uuid,
	"response_due_date" date,
	"completion_due_date" date,
	"issued_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"close_comment" text,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"reminder_stage" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "corrective_actions_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "evaluation_cycles" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"template_id" uuid,
	"template_code" text NOT NULL,
	"template_revision" integer NOT NULL,
	"criteria" jsonb NOT NULL,
	"grades" jsonb NOT NULL,
	"car_grades" text[] DEFAULT '{}'::text[] NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"due_date" date NOT NULL,
	"objection_days" smallint DEFAULT 14 NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"owner_id" uuid,
	"approval_request_id" uuid,
	"started_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"reminder_stage" smallint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "evaluation_cycles_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "evaluation_evaluators" (
	"cycle_id" uuid NOT NULL,
	"area" text NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "evaluation_evaluators_cycle_id_area_user_id_pk" PRIMARY KEY("cycle_id","area","user_id")
);
--> statement-breakpoint
CREATE TABLE "evaluation_objections" (
	"id" uuid PRIMARY KEY NOT NULL,
	"scorecard_id" uuid NOT NULL,
	"criterion_key" text,
	"body" text NOT NULL,
	"submitted_by" uuid,
	"status" text DEFAULT 'open' NOT NULL,
	"response" text,
	"responded_by" uuid,
	"responded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "evaluation_scorecards" (
	"id" uuid PRIMARY KEY NOT NULL,
	"cycle_id" uuid NOT NULL,
	"supplier_id" uuid NOT NULL,
	"metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"metrics_at" timestamp with time zone,
	"adjustments" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"total_score" numeric(7, 2),
	"grade" text,
	"rank" integer,
	"previous_grade" text,
	"previous_score" numeric(7, 2),
	"feedback" text,
	"acknowledged_at" timestamp with time zone,
	"acknowledged_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "evaluation_scores" (
	"id" uuid PRIMARY KEY NOT NULL,
	"scorecard_id" uuid NOT NULL,
	"criterion_key" text NOT NULL,
	"evaluator_id" uuid NOT NULL,
	"rating" smallint,
	"value" numeric(20, 4),
	"na" boolean DEFAULT false NOT NULL,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "evaluation_templates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"criteria" jsonb NOT NULL,
	"grades" jsonb NOT NULL,
	"car_grades" text[] DEFAULT '{}'::text[] NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "evaluation_templates_code_unique" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "car_attachments" ADD CONSTRAINT "car_attachments_car_id_corrective_actions_id_fk" FOREIGN KEY ("car_id") REFERENCES "public"."corrective_actions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "car_attachments" ADD CONSTRAINT "car_attachments_response_id_car_responses_id_fk" FOREIGN KEY ("response_id") REFERENCES "public"."car_responses"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "car_attachments" ADD CONSTRAINT "car_attachments_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "car_attachments" ADD CONSTRAINT "car_attachments_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "car_responses" ADD CONSTRAINT "car_responses_car_id_corrective_actions_id_fk" FOREIGN KEY ("car_id") REFERENCES "public"."corrective_actions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "car_responses" ADD CONSTRAINT "car_responses_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "car_responses" ADD CONSTRAINT "car_responses_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_scorecard_id_evaluation_scorecards_id_fk" FOREIGN KEY ("scorecard_id") REFERENCES "public"."evaluation_scorecards"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corrective_actions" ADD CONSTRAINT "corrective_actions_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evaluation_cycles" ADD CONSTRAINT "evaluation_cycles_template_id_evaluation_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."evaluation_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evaluation_cycles" ADD CONSTRAINT "evaluation_cycles_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evaluation_cycles" ADD CONSTRAINT "evaluation_cycles_approval_request_id_approval_requests_id_fk" FOREIGN KEY ("approval_request_id") REFERENCES "public"."approval_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evaluation_evaluators" ADD CONSTRAINT "evaluation_evaluators_cycle_id_evaluation_cycles_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "public"."evaluation_cycles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evaluation_evaluators" ADD CONSTRAINT "evaluation_evaluators_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evaluation_objections" ADD CONSTRAINT "evaluation_objections_scorecard_id_evaluation_scorecards_id_fk" FOREIGN KEY ("scorecard_id") REFERENCES "public"."evaluation_scorecards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evaluation_objections" ADD CONSTRAINT "evaluation_objections_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evaluation_objections" ADD CONSTRAINT "evaluation_objections_responded_by_users_id_fk" FOREIGN KEY ("responded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evaluation_scorecards" ADD CONSTRAINT "evaluation_scorecards_cycle_id_evaluation_cycles_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "public"."evaluation_cycles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evaluation_scorecards" ADD CONSTRAINT "evaluation_scorecards_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evaluation_scorecards" ADD CONSTRAINT "evaluation_scorecards_acknowledged_by_users_id_fk" FOREIGN KEY ("acknowledged_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evaluation_scores" ADD CONSTRAINT "evaluation_scores_scorecard_id_evaluation_scorecards_id_fk" FOREIGN KEY ("scorecard_id") REFERENCES "public"."evaluation_scorecards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evaluation_scores" ADD CONSTRAINT "evaluation_scores_evaluator_id_users_id_fk" FOREIGN KEY ("evaluator_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evaluation_templates" ADD CONSTRAINT "evaluation_templates_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "car_attachments_car_idx" ON "car_attachments" USING btree ("car_id");--> statement-breakpoint
CREATE UNIQUE INDEX "car_responses_uq" ON "car_responses" USING btree ("car_id","kind","round");--> statement-breakpoint
CREATE INDEX "corrective_actions_supplier_idx" ON "corrective_actions" USING btree ("supplier_id");--> statement-breakpoint
CREATE INDEX "corrective_actions_status_idx" ON "corrective_actions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "corrective_actions_scorecard_idx" ON "corrective_actions" USING btree ("scorecard_id");--> statement-breakpoint
CREATE INDEX "evaluation_cycles_status_idx" ON "evaluation_cycles" USING btree ("status");--> statement-breakpoint
CREATE INDEX "evaluation_evaluators_user_idx" ON "evaluation_evaluators" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "evaluation_objections_scorecard_idx" ON "evaluation_objections" USING btree ("scorecard_id");--> statement-breakpoint
CREATE UNIQUE INDEX "evaluation_scorecards_uq" ON "evaluation_scorecards" USING btree ("cycle_id","supplier_id");--> statement-breakpoint
CREATE INDEX "evaluation_scorecards_supplier_idx" ON "evaluation_scorecards" USING btree ("supplier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "evaluation_scores_uq" ON "evaluation_scores" USING btree ("scorecard_id","criterion_key","evaluator_id");