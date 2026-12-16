import type { Permission } from '@zaidentia/shared';
import { t } from '@zaidentia/shared/i18n';
import type { AuditEntry } from '../platform/audit.js';
import { forbidden } from '../platform/errors.js';

/** Who is performing a domain operation, and how to attribute it in the audit trail. */
export interface Actor {
  userId: string | null;
  name: string;
  permissions: ReadonlySet<Permission>;
  supplierId: string | null;
  audit: Pick<AuditEntry, 'channel' | 'actorType' | 'actorUserId' | 'clientId' | 'ip' | 'requestId'>;
}

export function requirePermission(actor: Actor, permission: Permission): void {
  if (!actor.permissions.has(permission)) throw forbidden(t`권한이 없습니다 (${permission})`);
}

export const SYSTEM_ACTOR: Actor = {
  userId: null,
  name: 'system',
  permissions: new Set(),
  supplierId: null,
  audit: { channel: 'system', actorType: 'system' },
};
