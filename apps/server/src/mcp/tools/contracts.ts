import {
  clauseListInput,
  clauseSaveInput,
  contractCancelInput,
  contractCommentInput,
  contractCreateInput,
  contractDeriveInput,
  contractDiffInput,
  contractListInput,
  contractSubmitInput,
  contractTerminateInput,
  contractUpdateInput,
  templateListInput,
  templateRefInput,
  templateSaveInput,
} from '@zaidentia/shared';
import { intlLocale, t, tx } from '@zaidentia/shared/i18n';
import { z } from 'zod';
import type { ContractDetail } from '../../modules/contracts/contract.service.js';
import { defineTool } from '../types.js';

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const DRAFT = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;
const OUTWARD = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
} as const;

const won = (n: number | null | undefined) =>
  n === null || n === undefined ? '-' : n.toLocaleString(intlLocale(), { maximumFractionDigits: 2 });

function period(d: { startDate: string; endDate: string | null; autoRenew: boolean }) {
  return `${d.startDate} ~ ${d.endDate ?? t`기간 없음`}${d.autoRenew ? t` (자동 갱신)` : ''}`;
}

function detailText(prefix: string, d: ContractDetail) {
  const head = `${prefix}${d.code} ${d.title} — ${d.statusLabel} · ${d.kindLabel}${d.relation !== 'new' ? ` (${d.relationLabel}${d.previous ? ` ← ${d.previous.code}` : ''})` : ''} · contractId=${d.id}`;
  const terms = [
    t`협력사: ${d.supplier.name} (${d.supplier.code})`,
    t`기간: ${period(d)}${d.autoRenew ? t`, ${d.renewalMonths}개월씩, 통지 기한 ${d.noticeDays}일 전${d.noticeDeadline ? ` (${d.noticeDeadline})` : ''}` : ''}`,
    t`금액: ${d.amount !== null ? `${won(d.amount)} ${d.currency}` : t`없음`} · 지급: ${d.paymentTerms ?? '-'} · 납품: ${d.deliveryTerms ?? '-'}`,
    t`변수: ${
      Object.entries(d.variables)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ') || t`없음`
    }`,
  ];
  const version = t`본문 v${d.version.no}${d.version.note ? ` (${d.version.note})` : ''} · sha256 ${d.version.sha256.slice(0, 12)}…`;
  const clauses = d.version.clauses.map(
    (c) =>
      t`제${c.no}조 ${c.title} [key=${c.key}${c.code ? `, ${c.code}` : t`, 직접 작성`}${c.mandatory ? t`, 필수` : ''}${c.deviates ? t`, 표준과 다름` : ''}]\n${c.text}`,
  );
  const notes: string[] = [];
  if (d.missing.length) notes.push(t`값이 없는 자리표시자: ${d.missing.map((m) => `{{${m}}}`).join(', ')}`);
  const supplierComments = d.comments.filter(
    (c) => c.party === 'supplier' && c.versionNo === d.approvedVersion,
  );
  if (d.status === 'changes_requested' && supplierComments.length) {
    notes.push(
      t`협력사 수정 요청:\n${supplierComments.map((c) => `  - ${c.clauseTitle ? `${c.clauseTitle}: ` : ''}${c.body}`).join('\n')}`,
    );
  }
  if (d.can.submit) notes.push(t`결재 상신은 사용자가 화면에서 [결재 올리기]를 눌러야 합니다.`);
  if (d.approval) notes.push(t`결재 ${d.approval.code}: ${d.approval.statusLabel}`);
  if (d.signatures.length) {
    notes.push(
      t`서명: ${d.signatures.map((s) => `${s.partyLabel} ${s.signerName} v${s.versionNo} ${s.signedAt.slice(0, 10)}`).join(', ')}`,
    );
  }
  return [head, ...terms, version, '', ...clauses, '', ...notes].join('\n');
}

const out = (prefix: string, d: ContractDetail) => ({
  text: detailText(prefix, d),
  data: { kind: 'contract', contract: d },
});

export const contractTools = [
  defineTool({
    name: 'contract_clause_list',
    title: '계약 조항 라이브러리',
    description: '계약서에 쓰는 표준 조항을 검색합니다. 조항 코드는 템플릿과 계약 수정에 씁니다.',
    permission: 'contract:read',
    input: clauseListInput,
    annotations: READ,
    ui: { view: 'contracts' },
    handler: async (input, { services, actor }) => {
      const page = await services.contracts.listClauses(input, actor);
      return {
        text: page.items.length
          ? t`조항 ${page.total}개:\n${page.items
              .map(
                (c) =>
                  t`  ${c.code} ${c.title} [${c.categoryLabel}${c.mandatory ? t`, 필수` : ''}${c.active ? '' : t`, 사용 중지`}] rev${c.revision} · 템플릿 ${c.usedBy.join(', ') || t`없음`}\n    ${c.body.replace(/\n/g, ' ').slice(0, 160)}`,
              )
              .join('\n')}`
          : t`조항이 없습니다.`,
        data: { kind: 'contract_clauses', page, query: input },
      };
    },
  }),

  defineTool({
    name: 'contract_clause_save',
    title: '계약 조항 등록·수정',
    description:
      '표준 조항을 등록하거나 고칩니다(clauseId가 있으면 수정). 고쳐도 이미 만든 계약의 본문은 바뀌지 않습니다.',
    permission: 'contract:write',
    input: clauseSaveInput,
    annotations: DRAFT,
    ui: { view: 'contracts' },
    handler: async (input, { services, actor }) => {
      const clause = await services.contracts.saveClause(input, actor);
      return {
        text: input.clauseId
          ? t`조항을 수정했습니다: ${clause.code} ${clause.title} (rev ${clause.revision})`
          : t`조항을 등록했습니다: ${clause.code} ${clause.title} (rev ${clause.revision})`,
        data: {
          kind: 'contract_clauses',
          page: { items: [clause], page: 1, pageSize: 1, total: 1 },
          query: { query: clause.code },
        },
      };
    },
  }),

  defineTool({
    name: 'contract_template_list',
    title: '계약 템플릿 목록',
    description: '계약서 템플릿(기본거래계약서, 품질보증협약서, 비밀유지계약서 등)을 보여줍니다.',
    permission: 'contract:read',
    input: templateListInput,
    annotations: READ,
    ui: { view: 'contracts' },
    handler: async (input, { services, actor }) => {
      const templates = await services.contracts.listTemplates(input, actor);
      return {
        text: templates.length
          ? t`템플릿 ${templates.length}개:\n${templates
              .map(
                (tpl) =>
                  t`  ${tpl.code} ${tpl.name} [${tpl.kindLabel}] 조항 ${tpl.clauses.length}개, 기본 ${tpl.defaultTermMonths ? t`${tpl.defaultTermMonths}개월` : t`기간 없음`}${tpl.defaultAutoRenew ? t` 자동 갱신` : ''}${tpl.active ? '' : t` (사용 중지)`} · templateId=${tpl.id}`,
              )
              .join('\n')}`
          : t`템플릿이 없습니다.`,
        data: { kind: 'contract_templates', templates },
      };
    },
  }),

  defineTool({
    name: 'contract_template_get',
    title: '계약 템플릿 보기',
    description: '템플릿의 조항 구성과 본문, 기본 변수를 보여줍니다.',
    permission: 'contract:read',
    input: templateRefInput,
    annotations: READ,
    ui: { view: 'contracts' },
    handler: async (input, { services, actor }) => {
      const tpl = await services.contracts.getTemplate(input, actor);
      return {
        text: [
          `${tpl.code} ${tpl.name} [${tpl.kindLabel}] · templateId=${tpl.id}`,
          tpl.description ?? '',
          t`기본 변수: ${
            Object.entries(tpl.variables)
              .map(([k, v]) => `${k}=${v}`)
              .join(', ') || t`없음`
          }`,
          ...tpl.clauses.map(
            (c) => t`제${c.no}조 ${c.title} [${c.code}${c.mandatory ? t`, 필수` : ''}]\n${c.body}`,
          ),
        ].join('\n'),
        data: { kind: 'contract_template', template: tpl },
      };
    },
  }),

  defineTool({
    name: 'contract_template_save',
    title: '계약 템플릿 등록·수정',
    description: '템플릿을 등록하거나 고칩니다. clauseCodes는 조항 코드를 계약서 순서대로 줍니다.',
    permission: 'contract:write',
    input: templateSaveInput,
    annotations: DRAFT,
    ui: { view: 'contracts' },
    handler: async (input, { services, actor }) => {
      const tpl = await services.contracts.saveTemplate(input, actor);
      return {
        text: input.templateId
          ? t`템플릿을 수정했습니다: ${tpl.code} ${tpl.name} (조항 ${tpl.clauses.length}개)`
          : t`템플릿을 등록했습니다: ${tpl.code} ${tpl.name} (조항 ${tpl.clauses.length}개)`,
        data: { kind: 'contract_template', template: tpl },
      };
    },
  }),

  defineTool({
    name: 'contract_list',
    title: '계약 목록',
    description:
      '계약을 검색합니다. 상태·유형·협력사로 거를 수 있고, expiringWithinDays로 곧 끝나는 체결 계약만 볼 수 있습니다.',
    permission: 'contract:read',
    input: contractListInput,
    annotations: READ,
    ui: { view: 'contracts' },
    handler: async (input, { services, actor }) => {
      const page = await services.contracts.list(input, actor);
      return {
        text: page.items.length
          ? t`계약 ${page.total}건:\n${page.items
              .map(
                (c) =>
                  `  ${c.code} ${c.title} — ${c.statusLabel}, ${c.supplier.name}, ${period(c)}${c.daysToEnd !== null && c.status === 'active' ? t`, ${c.daysToEnd}일 남음` : ''} · contractId=${c.id}`,
              )
              .join('\n')}`
          : t`조건에 맞는 계약이 없습니다.`,
        data: { kind: 'contract_list', page, query: input },
      };
    },
  }),

  defineTool({
    name: 'contract_get',
    title: '계약 보기',
    description:
      '계약의 조건, 조항 본문(조항 key 포함), 버전, 협력사 의견, 결재·서명 현황을 보여줍니다. versionNo로 지난 버전을 볼 수 있습니다.',
    permission: 'contract:read',
    input: z.object({
      contractId: z.uuid(),
      versionNo: z.number().int().min(1).optional(),
    }),
    annotations: READ,
    ui: { view: 'contracts' },
    handler: async ({ contractId, versionNo }, { services, actor }) =>
      out('', await services.contracts.detail(contractId, actor, undefined, versionNo)),
  }),

  defineTool({
    name: 'contract_create',
    title: '계약 작성',
    description:
      '템플릿과 협력사로 계약서 초안(작성중, v1)을 만듭니다. 종료일·자동 갱신은 생략하면 템플릿 기본값을 씁니다. 조항의 {{자리표시자}}는 계약 조건과 variables로 채워집니다. 결재 상신은 사용자가 화면에서 합니다.',
    permission: 'contract:write',
    input: contractCreateInput,
    annotations: DRAFT,
    ui: { view: 'contracts' },
    handler: async (input, { services, actor }) =>
      out(t`작성했습니다: `, await services.contracts.create(input, actor)),
  }),

  defineTool({
    name: 'contract_update',
    title: '계약 수정 (새 버전)',
    description:
      '작성중이거나 협력사가 수정을 요청한 계약의 조건과 조항을 고쳐 새 버전을 만듭니다. clauseEdits: edit(key, title/body), add(clauseCode 또는 title+body, afterKey), remove(key, 필수 조항 불가), move(key, afterKey). note에 변경 요약을 적으면 협력사에게도 보입니다.',
    permission: 'contract:write',
    input: contractUpdateInput,
    annotations: DRAFT,
    ui: { view: 'contracts' },
    handler: async (input, { services, actor }) =>
      out(t`수정했습니다: `, await services.contracts.update(input, actor)),
  }),

  defineTool({
    name: 'contract_diff',
    title: '계약 버전 비교',
    description: '두 버전 사이에 바뀐 계약 조건과 조항(추가·삭제·변경·이동)을 줄 단위로 보여줍니다.',
    permission: 'contract:read',
    input: contractDiffInput,
    annotations: READ,
    ui: { view: 'contracts' },
    handler: async (input, { services, actor }) => {
      const r = await services.contracts.diff(input, actor);
      const { diff } = r;
      const changed = diff.clauses.filter((c) => c.change !== 'same');
      return {
        text: [
          t`${r.contract.code} v${r.from} → v${r.to}: 추가 ${diff.summary.added}, 삭제 ${diff.summary.removed}, 변경 ${diff.summary.changed}, 이동 ${diff.summary.moved}`,
          ...diff.header.map((h) => `  ${h.label}: ${String(h.from ?? '-')} → ${String(h.to ?? '-')}`),
          ...changed.map(
            (c) =>
              `  [${
                {
                  added: tx('diff')`추가`,
                  removed: tx('diff')`삭제`,
                  changed: tx('diff')`변경`,
                  moved: tx('diff')`이동`,
                  same: '',
                }[c.change]
              }] ${c.title}${c.titleFrom ? ` (← ${c.titleFrom})` : ''}${
                c.lines
                  ? `\n${c.lines
                      .filter((l) => l.op !== 'same')
                      .map((l) => `    ${l.op === 'add' ? '+' : '-'} ${l.text}`)
                      .join('\n')}`
                  : ''
              }`,
          ),
        ].join('\n'),
        data: { kind: 'contract_diff', ...r },
      };
    },
  }),

  defineTool({
    name: 'contract_comment',
    title: '계약 의견 남기기',
    description:
      '계약(또는 조항)에 구매 측 의견을 남깁니다. 협력사에게 보낸 적이 있는 계약이면 협력사에게 메일과 포털로 전달됩니다.',
    permission: 'contract:write',
    input: contractCommentInput,
    annotations: OUTWARD,
    ui: { view: 'contracts' },
    handler: async (input, { services, actor }) =>
      out(t`의견을 남겼습니다: `, await services.contracts.comment(input, actor)),
  }),

  defineTool({
    name: 'contract_submit',
    title: '계약 결재 상신',
    description:
      '현재 버전으로 계약 결재를 올립니다. 승인되면 협력사에게 서명 요청이 나갑니다. 화면에서 실행합니다.',
    permission: 'contract:write',
    input: contractSubmitInput,
    annotations: OUTWARD,
    ui: { view: 'contracts', visibility: ['app'] },
    handler: async (input, { services, actor }) =>
      out(t`결재를 올렸습니다: `, await services.contracts.submit(input, actor)),
  }),

  defineTool({
    name: 'contract_cancel',
    title: '계약 진행 취소',
    description: '체결 전 계약을 취소합니다. 서명 요청을 보낸 경우 협력사에게 알립니다. 화면에서 실행합니다.',
    permission: 'contract:write',
    input: contractCancelInput,
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    ui: { view: 'contracts', visibility: ['app'] },
    handler: async (input, { services, actor }) =>
      out(t`취소했습니다: `, await services.contracts.cancel(input, actor)),
  }),

  defineTool({
    name: 'contract_terminate',
    title: '계약 해지',
    description: '체결된 계약을 해지일을 정해 해지하고 협력사에 통지합니다. 화면에서 실행합니다.',
    permission: 'contract:write',
    input: contractTerminateInput,
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    ui: { view: 'contracts', visibility: ['app'] },
    handler: async (input, { services, actor }) =>
      out(t`해지했습니다: `, await services.contracts.terminate(input, actor)),
  }),

  defineTool({
    name: 'contract_renew',
    title: '갱신 계약 작성',
    description:
      '체결(또는 만료)된 계약을 바탕으로 다음 기간의 갱신 계약 초안을 만듭니다. 기본 시작일은 기존 종료일 다음 날, 기간은 같습니다.',
    permission: 'contract:write',
    input: contractDeriveInput,
    annotations: DRAFT,
    ui: { view: 'contracts' },
    handler: async (input, { services, actor }) =>
      out(t`갱신 계약을 작성했습니다: `, await services.contracts.derive(input, 'renewal', actor)),
  }),

  defineTool({
    name: 'contract_amend',
    title: '변경 계약 작성',
    description:
      '체결된 계약의 조건이나 조항을 바꾸는 변경 계약 초안을 만듭니다. 변경 계약이 체결되면 기존 계약은 "변경계약으로 대체" 상태가 됩니다.',
    permission: 'contract:write',
    input: contractDeriveInput,
    annotations: DRAFT,
    ui: { view: 'contracts' },
    handler: async (input, { services, actor }) =>
      out(t`변경 계약을 작성했습니다: `, await services.contracts.derive(input, 'amendment', actor)),
  }),
];
