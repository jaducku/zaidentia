CREATE TABLE "mcp_alerts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"rule" text NOT NULL,
	"opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"resolved_at" timestamp with time zone,
	"threshold" double precision NOT NULL,
	"open_value" double precision NOT NULL,
	"peak_value" double precision NOT NULL,
	"last_value" double precision NOT NULL,
	"last_evaluated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mcp_requests" ADD COLUMN "request_id" text;--> statement-breakpoint
ALTER TABLE "mcp_requests" ADD COLUMN "ip" text;--> statement-breakpoint
ALTER TABLE "mcp_requests" ADD COLUMN "user_agent" text;--> statement-breakpoint
ALTER TABLE "mcp_tool_calls" ADD COLUMN "request_id" text;--> statement-breakpoint
CREATE INDEX "mcp_alerts_opened_idx" ON "mcp_alerts" USING btree ("opened_at");--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_alerts_open_uq" ON "mcp_alerts" USING btree ("rule") WHERE "mcp_alerts"."resolved_at" is null;--> statement-breakpoint
CREATE INDEX "audit_events_request_idx" ON "audit_events" USING btree ("request_id") WHERE "audit_events"."request_id" is not null;--> statement-breakpoint
CREATE INDEX "mcp_requests_target_idx" ON "mcp_requests" USING btree ("target","occurred_at");--> statement-breakpoint
CREATE INDEX "mcp_requests_request_idx" ON "mcp_requests" USING btree ("request_id");--> statement-breakpoint
CREATE INDEX "mcp_tool_calls_request_idx" ON "mcp_tool_calls" USING btree ("request_id");