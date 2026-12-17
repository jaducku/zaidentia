import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { id, timestamps } from './_common.js';
import { suppliers } from './masterdata.js';

export const users = pgTable(
  'users',
  {
    id: id(),
    email: text().notNull(),
    name: text().notNull(),
    /** internal: 사내 사용자 (MCP/콘솔), supplier: 협력사 포털 사용자 */
    userType: text({ enum: ['internal', 'supplier'] }).notNull(),
    supplierId: uuid().references(() => suppliers.id, { onDelete: 'restrict' }),
    /** Subject (`sub`) at the identity provider (Keycloak/Okta). Linked on first login by verified email. */
    idpSubject: text(),
    status: text({ enum: ['active', 'disabled'] })
      .notNull()
      .default('active'),
    lastLoginAt: timestamp({ withTimezone: true }),
    locale: text().notNull().default('ko'),
    department: text(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('users_email_uq').on(sql`lower(${t.email})`),
    uniqueIndex('users_idp_subject_uq').on(t.idpSubject),
    index('users_supplier_idx').on(t.supplierId),
  ],
);

export const roles = pgTable('roles', {
  id: id(),
  code: text().notNull().unique(),
  name: text().notNull(),
  description: text(),
  permissions: text().array().notNull().default(sql`'{}'::text[]`),
  isSystem: boolean().notNull().default(false),
  ...timestamps,
});

export const userRoles = pgTable(
  'user_roles',
  {
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: uuid()
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.roleId] })],
);

/** Browser sessions for the supplier portal and the admin console. Token is stored hashed. */
export const sessions = pgTable(
  'sessions',
  {
    id: text().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    app: text({ enum: ['console', 'portal'] }).notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    /** id_token kept only to build the IdP logout (end_session) URL. */
    idTokenHint: text(),
    ip: text(),
    userAgent: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('sessions_user_idx').on(t.userId), index('sessions_expires_idx').on(t.expiresAt)],
);

/**
 * Supplier-portal credentials. Suppliers sign in with an SRM-managed ID/password (+ TOTP),
 * independent of the corporate IdP used by internal users.
 */
export const portalCredentials = pgTable(
  'portal_credentials',
  {
    userId: uuid()
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Login ID, stored lowercased. Defaults to the user's email. */
    loginId: text().notNull(),
    /** scrypt$N$r$p$salt$hash (base64url). */
    passwordHash: text().notNull(),
    /** Hashes of the previous passwords (most recent first) to block reuse. */
    passwordHistory: jsonb().$type<string[]>().notNull().default([]),
    mustChangePassword: boolean().notNull().default(true),
    passwordChangedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    failedAttempts: integer().notNull().default(0),
    lockedUntil: timestamp({ withTimezone: true }),
    /** TOTP secret, AES-GCM encrypted with a key derived from APP_SECRET. */
    totpSecretEnc: text(),
    totpEnabledAt: timestamp({ withTimezone: true }),
    /** Last accepted TOTP time step (replay protection). */
    totpLastStep: integer(),
    lastLoginAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex('portal_credentials_login_id_uq').on(t.loginId)],
);

export const systemSettings = pgTable('system_settings', {
  key: text().primaryKey(),
  value: jsonb().notNull(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid(),
});

/** Per-tool exposure policy managed from the admin console. Absent row = enabled. */
export const mcpToolPolicies = pgTable('mcp_tool_policies', {
  toolName: text().primaryKey(),
  enabled: boolean().notNull().default(true),
  note: text(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid(),
});

/**
 * Append-only, hash-chained audit trail. Each row's hash covers the previous row's
 * hash, so any edit or deletion breaks the chain and is detectable.
 */
export const auditEvents = pgTable(
  'audit_events',
  {
    id: bigserial({ mode: 'number' }).primaryKey(),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    channel: text({ enum: ['mcp', 'portal', 'console', 'worker', 'system'] }).notNull(),
    actorType: text({ enum: ['user', 'supplier', 'system'] }).notNull(),
    actorUserId: uuid(),
    clientId: text(),
    action: text().notNull(),
    entityType: text(),
    entityId: text(),
    outcome: text({ enum: ['success', 'failure', 'denied'] })
      .notNull()
      .default('success'),
    summary: text(),
    data: jsonb(),
    ip: text(),
    requestId: text(),
    prevHash: text(),
    hash: text().notNull(),
  },
  (t) => [
    index('audit_events_occurred_idx').on(t.occurredAt),
    index('audit_events_entity_idx').on(t.entityType, t.entityId),
    index('audit_events_actor_idx').on(t.actorUserId),
    index('audit_events_action_idx').on(t.action),
    // Links an MCP request to the changes it made (ADR-0029).
    index('audit_events_request_idx').on(t.requestId).where(sql`${t.requestId} is not null`),
  ],
);

/** Document numbering rules (채번), e.g. SUP-000123, RFQ-2026-00042. */
export const numberSequences = pgTable(
  'number_sequences',
  {
    code: text().notNull(),
    period: text().notNull().default(''),
    nextValue: integer().notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.code, t.period] })],
);

/**
 * Every request to the MCP endpoint, for traffic observability (ADR-0020). One row per HTTP
 * request: the JSON-RPC method, who and which client, the outcome and timings. Kept for
 * `MCP_TRAFFIC_RETENTION_DAYS`. Tool-level detail stays in `mcp_tool_calls`.
 */
export const mcpRequests = pgTable(
  'mcp_requests',
  {
    id: bigserial({ mode: 'number' }).primaryKey(),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    userId: uuid(),
    clientId: text(),
    /** claude | chatgpt | other | unknown, from the client's name or user agent. */
    host: text().notNull().default('unknown'),
    clientName: text(),
    clientVersion: text(),
    /** JSON-RPC method (`tools/call`, `resources/read`, ...), `batch`, or `http:<verb>`. */
    method: text().notNull(),
    /** Tool name, resource URI or prompt name. */
    target: text(),
    status: text({ enum: ['ok', 'rpc_error', 'tool_error', 'unauthorized', 'http_error'] }).notNull(),
    /** How the request authenticated: `oauth` (IdP access token) or `pat` (ADR-0021). */
    authMethod: text({ enum: ['oauth', 'pat'] }),
    httpStatus: integer().notNull(),
    errorCode: text(),
    errorMessage: text(),
    durationMs: integer().notNull(),
    requestBytes: integer().notNull().default(0),
    responseBytes: integer().notNull().default(0),
    /** The HTTP request id (`x-request-id`), shared with `mcp_tool_calls` and `audit_events` (ADR-0029). */
    requestId: text(),
    /** Client address and User-Agent, to trace authentication failures to their source. */
    ip: text(),
    userAgent: text(),
  },
  (t) => [
    index('mcp_requests_occurred_idx').on(t.occurredAt),
    index('mcp_requests_method_idx').on(t.method, t.occurredAt),
    index('mcp_requests_user_idx').on(t.userId, t.occurredAt),
    index('mcp_requests_target_idx').on(t.target, t.occurredAt),
    index('mcp_requests_request_idx').on(t.requestId),
  ],
);

/**
 * MCP tool-call log (usage, latency, failures). Kept outside the hash-chained audit
 * trail so read traffic never contends on the chain lock; data changes are audited
 * by the domain services themselves. Calls the SDK rejects before the handler runs
 * (invalid input, unavailable tool) are recorded too (ADR-0029).
 */
export const mcpToolCalls = pgTable(
  'mcp_tool_calls',
  {
    id: bigserial({ mode: 'number' }).primaryKey(),
    occurredAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    userId: uuid(),
    clientId: text(),
    toolName: text().notNull(),
    outcome: text({ enum: ['success', 'error', 'denied'] }).notNull(),
    durationMs: integer().notNull(),
    errorCode: text(),
    errorMessage: text(),
    requestId: text(),
  },
  (t) => [
    index('mcp_tool_calls_occurred_idx').on(t.occurredAt),
    index('mcp_tool_calls_tool_idx').on(t.toolName, t.occurredAt),
    index('mcp_tool_calls_user_idx').on(t.userId, t.occurredAt),
    index('mcp_tool_calls_request_idx').on(t.requestId),
  ],
);

/**
 * MCP traffic alerts (ADR-0029). A row opens when a rule's threshold is crossed and closes when
 * the metric is back under it. At most one open row per rule.
 */
export const mcpAlerts = pgTable(
  'mcp_alerts',
  {
    id: bigserial({ mode: 'number' }).primaryKey(),
    /** server_error_rate | auth_failures | slow_p95 | rate_limited */
    rule: text().notNull(),
    openedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp({ withTimezone: true }),
    threshold: doublePrecision().notNull(),
    /** Value when the alert opened, its worst value since, and its latest value. */
    openValue: doublePrecision().notNull(),
    peakValue: doublePrecision().notNull(),
    lastValue: doublePrecision().notNull(),
    lastEvaluatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('mcp_alerts_opened_idx').on(t.openedAt),
    uniqueIndex('mcp_alerts_open_uq').on(t.rule).where(sql`${t.resolvedAt} is null`),
  ],
);

/**
 * Personal access tokens for the MCP endpoint (ADR-0021). A token acts as its owner with the
 * owner's current roles; only the SHA-256 of the secret is stored and the secret is shown once.
 */
export const mcpAccessTokens = pgTable(
  'mcp_access_tokens',
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    /** First characters of the secret (`zsrm_pat_xxxx`), shown so people can tell tokens apart. */
    tokenPrefix: text().notNull(),
    tokenHash: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    lastUsedAt: timestamp({ withTimezone: true }),
    lastUsedIp: text(),
    revokedAt: timestamp({ withTimezone: true }),
    revokedBy: uuid(),
    createdBy: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('mcp_access_tokens_hash_uq').on(t.tokenHash),
    index('mcp_access_tokens_user_idx').on(t.userId),
  ],
);
