-- MCP tools were merged (ADR-0031). A tool that now does the work of two starts switched off if an
-- administrator had switched either of them off.
INSERT INTO "mcp_tool_policies" ("tool_name", "enabled", "note", "updated_by")
SELECT DISTINCT ON (m.new_name) m.new_name, false, p."note", p."updated_by"
FROM "mcp_tool_policies" p
JOIN (VALUES
	('contract_renew', 'contract_derive'),
	('contract_amend', 'contract_derive'),
	('analytics_delivery', 'analytics_performance'),
	('analytics_quality', 'analytics_performance')
) AS m(old_name, new_name) ON m.old_name = p."tool_name"
WHERE NOT p."enabled"
ORDER BY m.new_name, p."updated_at" DESC
ON CONFLICT ("tool_name") DO NOTHING;
--> statement-breakpoint
DELETE FROM "mcp_tool_policies" WHERE "tool_name" IN (
	'supplier_check_duplicates', 'bom_sourcing_coverage', 'rfx_suggest_suppliers', 'rfx_cost',
	'contract_renew', 'contract_amend', 'contract_template_get', 'evaluation_template_get',
	'esg_questionnaire_get', 'inspection_sampling', 'import_get', 'notification_settings_set',
	'analytics_delivery', 'analytics_quality'
);
