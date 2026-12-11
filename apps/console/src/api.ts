import { createApi } from '@zaidentia/ui';

export const api = createApi('console');

export interface Me {
  id: string;
  email: string;
  name: string;
  userType: 'internal' | 'supplier';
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
  readOnly: boolean;
  enabled: boolean;
  note: string | null;
  calls7d: number;
  errors7d: number;
  p95Ms: number;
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
