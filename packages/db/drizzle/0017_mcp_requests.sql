CREATE TABLE "mcp_requests" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"user_id" uuid,
	"client_id" text,
	"host" text DEFAULT 'unknown' NOT NULL,
	"client_name" text,
	"client_version" text,
	"method" text NOT NULL,
	"target" text,
	"status" text NOT NULL,
	"http_status" integer NOT NULL,
	"error_code" text,
	"error_message" text,
	"duration_ms" integer NOT NULL,
	"request_bytes" integer DEFAULT 0 NOT NULL,
	"response_bytes" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX "mcp_requests_occurred_idx" ON "mcp_requests" USING btree ("occurred_at");--> statement-breakpoint
CREATE INDEX "mcp_requests_method_idx" ON "mcp_requests" USING btree ("method","occurred_at");--> statement-breakpoint
CREATE INDEX "mcp_requests_user_idx" ON "mcp_requests" USING btree ("user_id","occurred_at");