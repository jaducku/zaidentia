import {
  IMPORT_KIND_LABELS,
  IMPORT_MAX_ROWS,
  importCommitInput,
  importListInput,
  importRefInput,
  importStageFileInput,
  importStageRowsInput,
  importTemplateInput,
} from '@zaidentia/shared';
import { t } from '@zaidentia/shared/i18n';
import { IMPORT_COLUMNS } from '../../modules/imports/columns.js';
import type { ImportBatchView, ImportReport } from '../../modules/imports/import.service.js';
import { signPathLink } from '../../platform/signed-link.js';
import type { Services } from '../../services.js';
import { defineTool } from '../types.js';

const READ = { readOnlyHint: true, openWorldHint: false } as const;
/** Staging writes a batch record only; master data is untouched until commit. */
const STAGE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;
const DECISION = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;

const MAX_ISSUES_FOR_MODEL = 15;

function summaryText(b: ImportBatchView) {
  const s = b.summary;
  return t`신규 ${s.create} · 수정 ${s.update} · 건너뜀 ${s.skip} · 오류 ${s.error}`;
}

/** Rows with errors or warnings, condensed for the model (the view shows them all). */
function issuesForModel(report: ImportReport) {
  return report.rows
    .filter((r) => r.issues.some((i) => i.level !== 'info'))
    .slice(0, MAX_ISSUES_FOR_MODEL)
    .map((r) => ({
      rowNo: r.rowNo,
      action: r.action,
      key: r.key,
      messages: r.issues.filter((i) => i.level !== 'info').map((i) => i.message),
    }));
}

function batchOutput(prefix: string, b: ImportBatchView, report: ImportReport) {
  const issues = issuesForModel(report);
  const lines = issues.map((i) => t`  ${i.rowNo}행 [${i.key}] ${i.messages.join(' / ')}`);
  const more = report.rows.filter((r) => r.issues.some((i) => i.level !== 'info')).length - issues.length;
  const next =
    b.status === 'validated'
      ? b.committable
        ? `\n${t`사용자가 화면에서 결과를 확인하고 [반영]을 눌러야 등록됩니다. 대신 반영할 수 없습니다.`}`
        : `\n${t`반영할 수 있는 행이 없습니다. 오류를 고쳐 다시 올리도록 안내하세요.`}`
      : '';
  return {
    text: [
      t`${prefix}${b.code} ${b.kindLabel} ${b.rowCount}행 (${b.statusLabel}): ${summaryText(b)} · batchId=${b.id}`,
      b.columns.missingRequired.length ? t`필수 열 없음: ${b.columns.missingRequired.join(', ')}` : '',
      b.columns.unknown.length ? t`인식하지 못한 열(무시): ${b.columns.unknown.join(', ')}` : '',
      ...lines,
      more > 0 ? t`  … 외 ${more}행` : '',
      b.result
        ? t`반영 결과: 신규 ${b.result.created}, 수정 ${b.result.updated}, 실패 ${b.result.failed}, 건너뜀 ${b.result.skipped}`
        : '',
    ]
      .filter(Boolean)
      .join('\n')
      .concat(next),
    data: { kind: 'import_batch', batch: b, issues },
    viewOnly: { rows: report.rows },
  };
}

const templateUrl = (services: Services, kind: string) =>
  signPathLink(services.options.fileLinkKey, services.options.publicUrl, `/imports/template/${kind}`);

export const importTools = [
  defineTool({
    name: 'import_template',
    title: '일괄 등록 양식',
    description:
      '협력사·품목·BOM 엑셀 일괄 등록 양식의 열 정의와 양식 파일 다운로드 링크(10분 유효)를 제공합니다. 사용자가 표를 대화에 붙여넣었다면 이 열 정의에 맞춰 import_stage로 넘기세요.',
    permission: 'masterdata:read',
    input: importTemplateInput,
    annotations: READ,
    ui: { view: 'imports' },
    handler: async ({ kind }, { services }) => {
      const columns = IMPORT_COLUMNS[kind].map((c) => ({
        key: c.key,
        header: c.header,
        required: !!c.required,
        description: c.description,
        ...(c.choices ? { choices: c.choices } : {}),
      }));
      const url = templateUrl(services, kind);
      return {
        text:
          t`${IMPORT_KIND_LABELS[kind]} 일괄 등록 양식 (최대 ${IMPORT_MAX_ROWS}행). 열: ${columns.map((c) => `${c.header}${c.required ? '*' : ''}(${c.key})`).join(', ')}` +
          `\n${t`양식 다운로드(10분 유효): ${url}`}`,
        data: {
          kind: 'import_template',
          importKind: kind,
          kindLabel: IMPORT_KIND_LABELS[kind],
          columns,
          url,
        },
      };
    },
  }),

  defineTool({
    name: 'import_stage',
    title: '일괄 등록 검증 (행 데이터)',
    description:
      '대화에 붙여넣은 표 등 행 데이터를 일괄 등록 배치로 만들고 검증합니다(드라이런, 아직 등록되지 않음). 키는 import_template의 열 이름이나 key를 쓰세요. 검증 결과 화면에서 사용자가 확인 후 반영합니다. 엑셀 파일은 이 도구 대신 화면의 파일 올리기를 안내하세요. 품목을 먼저, BOM은 그다음에 올립니다.',
    permission: 'masterdata:read',
    input: importStageRowsInput,
    annotations: STAGE,
    ui: { view: 'imports' },
    handler: async (args, { services, actor }) => {
      const { batch, report } = await services.imports.stageRows(args, actor);
      return batchOutput(t`검증 완료 `, batch, report);
    },
  }),

  defineTool({
    name: 'import_stage_file',
    title: '일괄 등록 파일 검증',
    description: '화면에서 고른 xlsx/csv 파일을 검증합니다 (화면 전용).',
    permission: 'masterdata:read',
    input: importStageFileInput,
    annotations: STAGE,
    ui: { view: 'imports', visibility: ['app'] },
    handler: async (args, { services, actor }) => {
      const { batch, report } = await services.imports.stageFile(args, actor);
      return batchOutput(t`검증 완료 `, batch, report);
    },
  }),

  defineTool({
    name: 'import_get',
    title: '일괄 등록 배치 조회',
    description: '일괄 등록 배치의 검증 결과(행별 신규/수정/건너뜀/오류)와 반영 결과를 보여줍니다.',
    permission: 'masterdata:read',
    input: importRefInput,
    annotations: READ,
    ui: { view: 'imports' },
    handler: async ({ batchId }, { services }) => {
      const { batch, report } = await services.imports.get(batchId);
      return batchOutput('', batch, report);
    },
  }),

  defineTool({
    name: 'import_batches',
    title: '일괄 등록 이력',
    description: '최근 일괄 등록 배치 목록입니다. 대상과 상태로 거를 수 있습니다.',
    permission: 'masterdata:read',
    input: importListInput,
    annotations: READ,
    ui: { view: 'imports' },
    handler: async (args, { services }) => {
      const page = await services.imports.list(args);
      const lines = page.items
        .slice(0, 15)
        .map(
          (b) =>
            t`- ${b.code} ${b.kindLabel} ${b.rowCount}행 ${b.statusLabel} (${summaryText(b)}) ${b.createdAt.slice(0, 16)} batchId=${b.id}`,
        );
      return {
        text: t`일괄 등록 ${page.total}건\n${lines.join('\n')}`,
        data: { kind: 'import_list', query: args, ...page },
      };
    },
  }),

  defineTool({
    name: 'import_commit',
    title: '일괄 등록 반영',
    description: '검증된 배치를 실제로 등록합니다 (화면 전용, 사용자 확인 필요).',
    permission: 'masterdata:read',
    input: importCommitInput,
    annotations: DECISION,
    ui: { view: 'imports', visibility: ['app'] },
    handler: async (args, { services, actor }) => {
      const res = await services.imports.commit(args, actor);
      const out = batchOutput(res.committed ? t`반영 완료 ` : t`반영하지 않음 `, res.batch, res.report);
      return res.committed ? out : { ...out, text: `${res.reason}\n${out.text}` };
    },
  }),

  defineTool({
    name: 'import_discard',
    title: '일괄 등록 취소',
    description: '검증만 하고 반영하지 않을 배치를 취소합니다 (화면 전용).',
    permission: 'masterdata:read',
    input: importRefInput,
    annotations: DECISION,
    ui: { view: 'imports', visibility: ['app'] },
    handler: async ({ batchId }, { services, actor }) => {
      const { batch, report } = await services.imports.discard(batchId, actor);
      return batchOutput(t`취소함 `, batch, report);
    },
  }),

  defineTool({
    name: 'import_report_link',
    title: '검증 결과 파일',
    description:
      '행별 검증 결과를 덧붙인 엑셀 파일 링크(10분 유효)를 발급합니다. 고쳐서 다시 올릴 때 씁니다 (화면 전용).',
    permission: 'masterdata:read',
    input: importRefInput,
    annotations: READ,
    ui: { view: 'imports', visibility: ['app'] },
    handler: async ({ batchId }, { services }) => {
      const { batch } = await services.imports.get(batchId);
      const url = signPathLink(
        services.options.fileLinkKey,
        services.options.publicUrl,
        `/imports/${batchId}/report`,
      );
      return {
        text: t`${batch.code} 검증 결과 파일 링크 (10분 유효): ${url}`,
        data: { kind: 'import_report_link', url },
      };
    },
  }),
];
