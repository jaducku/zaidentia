import { z } from 'zod';
import { IMPORT_KINDS, IMPORT_MAX_FILE_BYTES, IMPORT_MAX_ROWS, IMPORT_STATUSES } from '../labels.js';

export const importKindSchema = z
  .enum(IMPORT_KINDS)
  .describe('대상: suppliers 협력사, items 품목, bom BOM 구성');

const cell = z.union([z.string().max(2000), z.number(), z.boolean(), z.null()]);

export const importTemplateInput = z.object({ kind: importKindSchema });

export const importStageRowsInput = z.object({
  kind: importKindSchema,
  rows: z
    .array(z.record(z.string().max(100), cell))
    .min(1)
    .max(IMPORT_MAX_ROWS)
    .describe(
      '한 행 = 한 레코드. 키는 import_template의 열 이름(한글 머리글) 또는 영문 key. 빈 값은 생략하세요.',
    ),
  title: z.string().trim().max(200).optional().describe('출처 메모 (예: 붙여넣은 표 이름)'),
});
export type ImportStageRowsInput = z.infer<typeof importStageRowsInput>;

/** base64 grows by 4/3; allow the max file size plus padding. */
const MAX_B64 = Math.ceil((IMPORT_MAX_FILE_BYTES * 4) / 3) + 16;

export const importStageFileInput = z.object({
  kind: importKindSchema,
  fileName: z.string().trim().min(1).max(200),
  contentBase64: z.string().min(4).max(MAX_B64).describe('xlsx 또는 csv(UTF-8) 파일 내용 (base64)'),
});
export type ImportStageFileInput = z.infer<typeof importStageFileInput>;

export const importRefInput = z.object({
  batchId: z.uuid().describe('일괄 등록 배치 ID'),
});

export const importCommitInput = z.object({
  batchId: z.uuid(),
  mode: z
    .enum(['all', 'valid_only'])
    .default('all')
    .describe('all: 오류가 하나라도 있으면 반영하지 않음, valid_only: 오류 행은 제외하고 반영'),
});
export type ImportCommitInput = z.infer<typeof importCommitInput>;

export const importListInput = z.object({
  kind: z
    .union([importKindSchema, z.array(importKindSchema)])
    .optional()
    .describe('대상 (하나 또는 여러 개)'),
  status: z.array(z.enum(IMPORT_STATUSES)).optional(),
  batchId: z.uuid().optional().describe('주면 이 배치 한 건의 행별 검증 결과와 반영 결과'),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(20),
});
export type ImportListInput = z.infer<typeof importListInput>;
