import type { DomainErrorCode } from '@zaidentia/shared';
import { t } from '@zaidentia/shared/i18n';

/** Expected business errors. Mapped to HTTP status / MCP tool errors at the edge. */
export class DomainError extends Error {
  constructor(
    public readonly code: DomainErrorCode,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}

export const notFound = (entity: string, id: string) =>
  new DomainError('NOT_FOUND', t`${entity}을(를) 찾을 수 없습니다: ${id}`, { entity, id });

export const conflict = (message: string, details?: Record<string, unknown>) =>
  new DomainError('CONFLICT', message, details);

export const forbidden = (message = t`권한이 없습니다`) => new DomainError('FORBIDDEN', message);

export const invalidState = (message: string, details?: Record<string, unknown>) =>
  new DomainError('INVALID_STATE', message, details);

export const HTTP_STATUS: Record<DomainErrorCode, number> = {
  NOT_FOUND: 404,
  CONFLICT: 409,
  VALIDATION: 400,
  FORBIDDEN: 403,
  INVALID_STATE: 409,
  UNAUTHENTICATED: 401,
};

/** Finds the PostgreSQL error behind driver/ORM wrappers (Drizzle wraps it in `cause`). */
export function pgErrorOf(err: unknown): { code: string; constraint_name?: string } | undefined {
  for (let e = err, depth = 0; e && typeof e === 'object' && depth < 5; depth++) {
    if (
      typeof (e as { code?: unknown }).code === 'string' &&
      /^[0-9A-Z]{5}$/.test((e as { code: string }).code)
    ) {
      return e as { code: string; constraint_name?: string };
    }
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

/** Postgres unique_violation (23505), however deeply wrapped; optionally of one constraint. */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const pg = pgErrorOf(err);
  return pg?.code === '23505' && (!constraint || pg.constraint_name === constraint);
}
