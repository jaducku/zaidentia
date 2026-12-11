import { z } from 'zod';

export const uuidSchema = z.uuid();

export const paginationInput = z.object({
  page: z.number().int().min(1).default(1).describe('1부터 시작하는 페이지 번호'),
  pageSize: z.number().int().min(1).max(200).default(20).describe('페이지 크기 (최대 200)'),
});

export type PaginationInput = z.infer<typeof paginationInput>;

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export const DOMAIN_ERROR_CODES = [
  'NOT_FOUND',
  'CONFLICT',
  'VALIDATION',
  'FORBIDDEN',
  'INVALID_STATE',
  'UNAUTHENTICATED',
] as const;

export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[number];
