import type { Locale } from '@zaidentia/shared/i18n';
import { createApi } from '@zaidentia/ui';

export const api = createApi('console');

export interface Me {
  id: string;
  email: string;
  name: string;
  userType: 'internal' | 'supplier';
  /** Preferred language (ADR-0027). */
  locale: Locale;
  roles: string[];
  permissions: string[];
}
export interface RoleRef {
  id: string;
  code: string;
  name: string;
}
export interface UserRow {
  id: string;
  email: string;
  name: string;
  userType: 'internal' | 'supplier';
  status: 'active' | 'disabled';
  department: string | null;
  /** Language of the account (ADR-0027). */
  locale: Locale;
  supplierId: string | null;
  supplierName: string | null;
  linked: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  roles: RoleRef[];
  /** Supplier users: their SRM-managed portal account (null when none was issued). */
  portal: {
    loginId: string;
    mustChangePassword: boolean;
    totpEnabled: boolean;
    locked: boolean;
    lastLoginAt: string | null;
  } | null;
}
export interface Role extends RoleRef {
  description: string | null;
  permissions: string[];
  isSystem: boolean;
  userCount: number;
}
export interface ToolRow {
  name: string;
  title: string;
  description: string;
  group: string;
  permission: string;
  permissionLabel: string;
  hasView: boolean;
  appOnly: boolean;
  /** Opened as an input form by `form_open`. */
  hasForm: boolean;
  readOnly: boolean;
  enabled: boolean;
  note: string | null;
  calls7d: number;
  errors7d: number;
  p95Ms: number;
}
export interface ToolParam {
  name: string;
  label: string | null;
  type: string;
  required: boolean;
  nullable: boolean;
  description: string | null;
  enumValues: string[] | null;
  defaultValue: unknown;
  children: ToolParam[] | null;
}
export interface ToolDetail {
  name: string;
  view: string | null;
  resourceUri: string | null;
  visibility: Array<'model' | 'app'>;
  annotations: Record<string, boolean | string | undefined>;
  params: ToolParam[];
}
export interface ToolCall {
  id: number;
  occurredAt: string;
  toolName: string;
  outcome: string;
  durationMs: number;
  errorCode: string | null;
  errorMessage: string | null;
  clientId: string | null;
  userName: string | null;
  userEmail: string | null;
}
export interface AuditRow {
  id: number;
  occurredAt: string;
  channel: string;
  actorType: string;
  actorName: string | null;
  actorEmail: string | null;
  clientId: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  outcome: string;
  summary: string;
  data: unknown;
  ip: string | null;
}
export interface Overview {
  activeUsers: number;
  suppliers: number;
  toolCalls24h: number;
  toolFailures24h: number;
  auditEvents24h: number;
  topTools: { tool: string; n: number }[];
  hourly: { hour: string; calls: number; errors: number }[];
}

export type TrafficRange = '1h' | '6h' | '24h' | '7d' | '30d';
export interface TrafficSummary {
  requests: number;
  toolCalls: number;
  errors: number;
  errorRate: number | null;
  p50: number | null;
  p95: number | null;
  p99: number | null;
  activeUsers: number;
  clients: number;
  authFailures: number;
  discovery: number;
  viewLoads: number;
  bytesIn: number;
  bytesOut: number;
}
/** GET /console/api/mcp/traffic (ADR-0020). */
export interface TrafficOverview {
  range: TrafficRange;
  from: string;
  to: string;
  bucketSec: number;
  generatedAt: string;
  perMinuteNow: number;
  summary: TrafficSummary;
  previous: TrafficSummary;
  series: {
    t: string;
    ok: number;
    failed: number;
    unauthorized: number;
    p50: number | null;
    p95: number | null;
  }[];
  methods: {
    method: string;
    requests: number;
    errors: number;
    p50: number | null;
    p95: number | null;
    avgBytes: number;
  }[];
  hosts: {
    host: string;
    label: string;
    clientName: string | null;
    clientVersion: string | null;
    requests: number;
    users: number;
    errors: number;
    p95: number | null;
    lastSeen: string | null;
  }[];
  tools: {
    tool: string;
    title: string;
    group: string;
    calls: number;
    errors: number;
    denied: number;
    users: number;
    p50: number | null;
    p95: number | null;
    max: number | null;
    last: string | null;
  }[];
  users: {
    userId: string;
    name: string;
    email: string | null;
    department: string | null;
    requests: number;
    toolCalls: number;
    errors: number;
    hosts: string[];
    authMethods: Array<'oauth' | 'pat'>;
    last: string | null;
  }[];
  views: { view: string; uri: string; loads: number; p95: number | null; avgBytes: number }[];
  authMethods: {
    method: 'oauth' | 'pat';
    requests: number;
    users: number;
    tokens: number;
    errors: number;
    rejected: number;
  }[];
  errorCodes: { source: string; code: string; count: number }[];
  recentErrors: {
    at: string | null;
    source: 'request' | 'tool';
    subject: string;
    kind: string;
    code: string | null;
    message: string | null;
    httpStatus: number | null;
    user: string | null;
    host: string | null;
  }[];
}

/** Personal access tokens for the MCP endpoint (ADR-0021). */
export type PatStatus = 'active' | 'expired' | 'revoked';
export interface PatPolicy {
  enabled: boolean;
  maxDays: number;
  defaultDays: number;
}
export interface PatItem {
  id: string;
  name: string;
  tokenPrefix: string;
  status: PatStatus;
  expiresAt: string;
  createdAt: string;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  revokedAt: string | null;
}
export interface PatAdminItem extends PatItem {
  userId: string;
  userName: string;
  userEmail: string;
  userStatus: string;
}
export interface PatSummary {
  active: number;
  owners: number;
  usedLast7d: number;
  expiringIn14d: number;
  neverUsed: number;
}
