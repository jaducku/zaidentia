import { approvalDecideInput, approvalListInput } from '@zaidentia/shared';
import { z } from 'zod';
import type { ApprovalView } from '../../modules/approvals/approval.service.js';
import { defineTool } from '../types.js';

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const DECISION = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;

const refInput = z.object({ requestId: z.uuid().describe('결재 문서 ID') });

const amount = (a: ApprovalView) =>
  a.amount !== null ? ` ${a.amount.toLocaleString('ko-KR')} ${a.currency ?? ''}` : '';

function viewText(prefix: string, a: ApprovalView) {
  const steps = a.steps
    .map(
      (s) =>
        `${s.stepNo}.${s.label} ${s.status}${s.decidedBy ? `(${s.decidedBy})` : ''}${s.comment ? ` "${s.comment}"` : ''}`,
    )
    .join(' → ');
  const next = a.canDecide
    ? '\n결재 차례입니다. 승인/반려는 사용자가 결재 화면에서 직접 합니다.'
    : a.canWithdraw
      ? '\n올린 사람은 화면에서 회수할 수 있습니다.'
      : '';
  return `${prefix}${a.code} [${a.subjectLabel}] ${a.title}${amount(a)} — ${a.statusLabel} (요청 ${a.requestedBy ?? '-'}) · requestId=${a.id}\n결재선: ${steps}${a.reason ? `\n상신 사유: ${a.reason}` : ''}${next}`;
}

export const approvalTools = [
  defineTool({
    name: 'approval_list',
    title: '결재함',
    description:
      '결재 문서 목록입니다. box=inbox 내가 결재할 문서(기본), requested 내가 올린 문서, all 전체(결재 권한 필요).',
    permission: 'rfx:read',
    input: approvalListInput,
    annotations: READ,
    ui: { view: 'approvals' },
    handler: async (input, { services, actor }) => {
      const page = await services.approvals.list(input, actor);
      return {
        text: page.items.length
          ? `결재 문서 ${page.total}건:\n${page.items
              .map(
                (a) =>
                  `  ${a.code} [${a.subjectLabel}] ${a.title}${amount(a)} — ${a.statusLabel}${a.canDecide ? ' (내 차례)' : ''} · requestId=${a.id}`,
              )
              .join('\n')}`
          : input.box === 'inbox'
            ? '결재할 문서가 없습니다.'
            : '결재 문서가 없습니다.',
        data: { kind: 'approval_list', page, query: input },
      };
    },
  }),

  defineTool({
    name: 'approval_get',
    title: '결재 문서',
    description: '결재 문서의 내용(상신 당시 스냅샷), 결재선과 진행 상태를 보여줍니다.',
    permission: 'rfx:read',
    input: refInput,
    annotations: READ,
    ui: { view: 'approvals' },
    handler: async ({ requestId }, { services, actor }) => {
      const a = await services.approvals.get(requestId, actor);
      return { text: viewText('', a), data: { kind: 'approval', approval: a } };
    },
  }),

  defineTool({
    name: 'approval_decide',
    title: '결재 승인/반려',
    description:
      '현재 결재 단계를 승인하거나 반려합니다(반려는 사유 필수). 결재자가 화면에서 직접 실행합니다.',
    permission: 'approval:act',
    input: approvalDecideInput,
    annotations: DECISION,
    ui: { view: 'approvals', visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const a = await services.approvals.decide(input, actor);
      return {
        text: viewText(input.decision === 'approve' ? '승인했습니다: ' : '반려했습니다: ', a),
        data: { kind: 'approval', approval: a },
      };
    },
  }),

  defineTool({
    name: 'approval_withdraw',
    title: '결재 회수',
    description: '내가 올린 진행중 결재를 회수합니다. 화면에서 실행합니다.',
    permission: 'rfx:read',
    input: refInput,
    annotations: DECISION,
    ui: { view: 'approvals', visibility: ['app'] },
    handler: async ({ requestId }, { services, actor }) => {
      const a = await services.approvals.withdraw(requestId, actor);
      return { text: viewText('회수했습니다: ', a), data: { kind: 'approval', approval: a } };
    },
  }),
];
