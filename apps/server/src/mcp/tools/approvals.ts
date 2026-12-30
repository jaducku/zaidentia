import {
  approvalDecideInput,
  approvalListInput,
  delegationCandidatesInput,
  delegationCreateInput,
  delegationListInput,
  delegationRevokeInput,
} from '@zaidentia/shared';
import { intlLocale, t } from '@zaidentia/shared/i18n';
import { z } from 'zod';
import type { ApprovalView } from '../../modules/approvals/approval.service.js';
import type { DelegationView, MyDelegations } from '../../modules/approvals/delegation.service.js';
import { defineTool } from '../types.js';

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const DECISION = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;

const refInput = z.object({ requestId: z.uuid().describe('결재 문서 ID') });

const period = (d: DelegationView) => (d.startsOn === d.endsOn ? d.startsOn : `${d.startsOn}~${d.endsOn}`);

function delegationText(prefix: string, m: MyDelegations) {
  const line = (d: DelegationView, other: string) =>
    `  ${other} · ${period(d)} · ${d.scopeLabel} · ${d.statusLabel}${d.decided ? t` · 대결 ${d.decided}건` : ''} · delegationId=${d.id}`;
  const given = m.given.map((d) => line(d, `→ ${d.delegate.name}`));
  const received = m.received.map((d) => line(d, `← ${d.delegator.name}`));
  return [
    prefix,
    given.length
      ? t`내가 위임한 결재:\n${given.join('\n')}`
      : m.canDelegate
        ? t`내가 위임한 결재가 없습니다.`
        : '',
    received.length ? t`내가 대신 결재하는 위임:\n${received.join('\n')}` : '',
    m.canDelegate ? t`위임 등록·취소는 사용자가 화면에서 직접 합니다.` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

const amount = (a: ApprovalView) =>
  a.amount !== null ? ` ${a.amount.toLocaleString(intlLocale())} ${a.currency ?? ''}` : '';

function viewText(prefix: string, a: ApprovalView) {
  const steps = a.steps
    .map(
      (s) =>
        `${s.stepNo}.${s.label} ${s.status}${s.decidedBy ? `(${s.decidedBy}${s.onBehalfOf ? t`, ${s.onBehalfOf} 대결` : ''})` : ''}${s.comment ? ` "${s.comment}"` : ''}`,
    )
    .join(' → ');
  const next = a.canDecide
    ? t`\n결재 차례입니다${a.actingFor ? t` (${a.actingFor}님 대결)` : ''}. 승인/반려는 사용자가 결재 화면에서 직접 합니다.`
    : a.canWithdraw
      ? t`\n올린 사람은 화면에서 회수할 수 있습니다.`
      : '';
  return t`${prefix}${a.code} [${a.subjectLabel}] ${a.title}${amount(a)} — ${a.statusLabel} (요청 ${a.requestedBy ?? '-'}) · requestId=${a.id}\n결재선: ${steps}${a.reason ? t`\n상신 사유: ${a.reason}` : ''}${next}`;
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
          ? t`결재 문서 ${page.total}건:\n${page.items
              .map(
                (a) =>
                  `  ${a.code} [${a.subjectLabel}] ${a.title}${amount(a)} — ${a.statusLabel}${a.canDecide ? (a.actingFor ? t` (대결: ${a.actingFor})` : t` (내 차례)`) : ''} · requestId=${a.id}`,
              )
              .join('\n')}`
          : input.box === 'inbox'
            ? t`결재할 문서가 없습니다.`
            : t`결재 문서가 없습니다.`,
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
    // Approvers (approval:act) and their delegates; the service checks who may decide the step.
    permission: 'rfx:read',
    input: approvalDecideInput,
    annotations: DECISION,
    ui: { view: 'approvals', visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const a = await services.approvals.decide(input, actor);
      return {
        text: viewText(input.decision === 'approve' ? t`승인했습니다: ` : t`반려했습니다: `, a),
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
      return { text: viewText(t`회수했습니다: `, a), data: { kind: 'approval', approval: a } };
    },
  }),

  defineTool({
    name: 'approval_delegation_list',
    title: '결재 위임',
    description:
      '내가 위임한 결재와 내가 대신 결재(대결)하는 위임을 보여줍니다. 부재(휴가·출장) 중 결재를 맡기려는 요청이면 draft에 대결자·기간·사유를 채워 호출하세요. 등록은 사용자가 화면에서 확인 후 직접 합니다.',
    permission: 'rfx:read',
    input: delegationListInput,
    annotations: READ,
    ui: { view: 'approvals' },
    handler: async ({ draft }, { services, actor, profile }) => {
      const mine = await services.delegations.mine(actor);
      const matches = draft?.delegate ? await services.delegations.candidates(draft.delegate, actor, 5) : [];
      // The form is in the view; a connection without views (ADR-0032) has nowhere to put it,
      // and a read-only one has no tool to send it with.
      const noScreen = profile?.ui === false;
      const readOnly = profile?.readOnly === true;
      const hint = !draft
        ? ''
        : !mine.canDelegate
          ? t`결재 권한이 없어 위임을 등록할 수 없습니다.`
          : noScreen
            ? t`이 연결에는 화면이 없어 위임을 등록할 수 없습니다. 사용자에게 SRM 화면의 결재 위임에서 직접 등록하라고 안내하세요.`
            : readOnly
              ? t`이 연결은 조회 전용이라 위임을 등록할 수 없습니다. 사용자에게 SRM 화면의 결재 위임에서 직접 등록하라고 안내하세요.`
              : t`화면에 위임 등록 양식을 채워 두었습니다${draft.delegate ? t` (대결자 후보 ${matches.length}명)` : ''}. 사용자가 확인하고 [위임 등록]을 누르면 적용됩니다.`;
      return {
        text: delegationText(hint, mine),
        data: { kind: 'delegations', mine, draft: draft && !readOnly ? { ...draft, matches } : null },
      };
    },
  }),

  defineTool({
    name: 'approval_delegation_candidates',
    title: '대결자 찾기',
    description: '결재 위임을 받을 수 있는 사내 사용자를 이름·이메일·부서로 찾습니다. 화면에서 사용합니다.',
    permission: 'rfx:read',
    input: delegationCandidatesInput,
    annotations: READ,
    ui: { view: 'approvals', visibility: ['app'] },
    handler: async ({ q }, { services, actor }) => {
      const people = await services.delegations.candidates(q, actor);
      return {
        text:
          people.map((p) => `${p.name} <${p.email}>${p.department ? ` ${p.department}` : ''}`).join('\n') ||
          t`없음`,
        data: { kind: 'delegation_candidates', people },
      };
    },
  }),

  defineTool({
    name: 'approval_delegation_create',
    title: '결재 위임 등록',
    description:
      '기간을 정해 내 결재 권한을 다른 사람에게 위임합니다(대결). 사용자가 화면에서 직접 실행합니다.',
    permission: 'approval:act',
    input: delegationCreateInput.omit({ delegatorId: true }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    ui: { view: 'approvals', visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const d = await services.delegations.create(input, actor);
      const mine = await services.delegations.mine(actor);
      return {
        text: delegationText(
          t`결재를 위임했습니다: ${d.delegate.name}님, ${period(d)}, ${d.scopeLabel}.`,
          mine,
        ),
        data: { kind: 'delegations', mine, draft: null },
      };
    },
  }),

  defineTool({
    name: 'approval_delegation_revoke',
    title: '결재 위임 취소',
    description: '진행중이거나 예정된 결재 위임을 지금 끝냅니다. 위임자·대결자가 화면에서 실행합니다.',
    permission: 'rfx:read',
    input: delegationRevokeInput,
    annotations: DECISION,
    ui: { view: 'approvals', visibility: ['app'] },
    handler: async ({ delegationId }, { services, actor }) => {
      const d = await services.delegations.revoke(delegationId, actor);
      const mine = await services.delegations.mine(actor);
      return {
        text: delegationText(
          d.status === 'revoked'
            ? t`결재 위임을 취소했습니다: ${d.delegator.name} → ${d.delegate.name} (${period(d)}).`
            : t`결재 위임을 종료했습니다: ${d.delegator.name} → ${d.delegate.name} (${period(d)}).`,
          mine,
        ),
        data: { kind: 'delegations', mine, draft: null },
      };
    },
  }),
];
