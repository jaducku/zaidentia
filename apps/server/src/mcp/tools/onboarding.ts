import {
  APPLICATION_STATUS_LABELS,
  applicationDecisionInput,
  applicationListInput,
  applicationRefInput,
  documentListInput,
  documentReviewInput,
  invitationListInput,
  supplierInviteToolInput,
} from '@zaidentia/shared';
import { t, tr } from '@zaidentia/shared/i18n';
import { z } from 'zod';
import type { Principal } from '../../auth/principal.js';
import type { ApplicationDetail } from '../../modules/onboarding/onboarding.service.js';
import { signFileLink } from '../../platform/signed-link.js';
import { defineTool } from '../types.js';

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const DECISION = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;

function detailData(app: ApplicationDetail, principal: Principal) {
  return {
    kind: 'onboarding_detail',
    application: app,
    canReview: principal.permissions.has('supplier:write'),
    canApprove: principal.permissions.has('supplier:approve'),
  };
}

function detailText(app: ApplicationDetail) {
  const open = app.checklist.filter((c) => !c.ok).map((c) => c.label);
  return [
    t`${app.code} ${app.supplier.name} (${app.supplier.bizRegNo}) · 신청 ${app.statusLabel} · 협력사 ${app.supplier.statusLabel} · applicationId=${app.id}`,
    t`대표자 ${app.company.ceoName ?? '-'} · 품목군 ${app.categories.map((c) => tr(c.name)).join(', ') || '-'} · 계좌 ${app.bank.bankName ?? '-'} ${app.bank.accountNoMasked ?? ''}`,
    t`서류: ${app.documents.map((d) => `${d.docTypeLabel}(${d.statusLabel}${d.expiresOn ? `, ~${d.expiresOn}` : ''}) documentId=${d.id}`).join('; ') || t`없음`}`,
    open.length ? t`미완료: ${open.join(', ')}` : t`체크리스트 모두 충족`,
    app.decisionReason ? t`최근 심사 의견: ${app.decisionReason}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export const onboardingTools = [
  defineTool({
    name: 'onboarding_invite',
    title: '협력사 등록 초대',
    description:
      '신규 협력사 담당자에게 협력사 포털 자가 등록 초대를 보냅니다. 초대받은 담당자가 회사 정보·계정을 만들고 등록 신청서와 서류(사업자등록증, 통장 사본 등)를 제출하면 심사 대기열에 올라옵니다. 이미 잠재 협력사로 등록해 둔 회사면 supplierId를 지정하세요. 이름이 비슷한 협력사가 이미 있으면 초대하지 않고 후보를 알려줍니다.',
    permission: 'supplier:write',
    input: supplierInviteToolInput,
    annotations: WRITE,
    ui: { view: 'onboarding' },
    handler: async (args, { services, actor }) => {
      // The service refuses a registered business number itself (and says how to invite a prospect).
      if (!args.supplierId)
        await services.suppliers.assertNotDuplicate({
          name: args.companyName,
          allowSimilar: args.allowSimilar,
        });
      const { invitation, link } = await services.onboarding.invite(args, actor);
      const mail = services.options.mailEnabled
        ? t`${invitation.email}로 초대 메일을 발송합니다.`
        : t`메일 서버가 설정되지 않아 메일은 발송되지 않습니다. 아래 링크를 담당자에게 직접 전달하세요.`;
      return {
        text: t`초대 생성: ${invitation.code} ${invitation.companyName} <${invitation.email}> (만료 ${invitation.expiresAt.slice(0, 10)})\n${mail}\n등록 링크: ${link}`,
        data: { kind: 'onboarding_invitation', invitation, link, mailEnabled: services.options.mailEnabled },
      };
    },
  }),

  defineTool({
    name: 'onboarding_invitations',
    title: '협력사 초대 현황',
    description: '보낸 협력사 등록 초대 목록과 상태(초대됨/가입 완료/만료/취소)를 조회합니다.',
    permission: 'supplier:read',
    input: invitationListInput,
    annotations: READ,
    ui: { view: 'onboarding' },
    handler: async (args, { services, principal }) => {
      const page = await services.onboarding.listInvitations(args);
      return {
        text: page.items.length
          ? [
              t`초대 ${page.total}건:`,
              ...page.items.map(
                (i) =>
                  t`- ${i.code} ${i.companyName} <${i.email}> · ${i.statusLabel} · 만료 ${i.expiresAt.slice(0, 10)} id=${i.id}`,
              ),
            ].join('\n')
          : t`초대 내역이 없습니다.`,
        data: {
          kind: 'onboarding_invitations',
          query: args,
          ...page,
          canEdit: principal.permissions.has('supplier:write'),
        },
      };
    },
  }),

  defineTool({
    name: 'onboarding_invitation_resend',
    title: '협력사 초대 재발송',
    description: '아직 가입하지 않은 초대의 링크를 새로 발급해 다시 보냅니다 (이전 링크는 무효, 화면 전용).',
    permission: 'supplier:write',
    input: z.object({ invitationId: z.uuid(), validDays: z.number().int().min(1).max(60).default(14) }),
    annotations: WRITE,
    ui: { view: 'onboarding', visibility: ['app'] },
    handler: async ({ invitationId, validDays }, { services, actor }) => {
      const { invitation, link } = await services.onboarding.resendInvitation(invitationId, validDays, actor);
      return {
        text: t`초대 링크를 새로 발급했습니다 (만료 ${invitation.expiresAt.slice(0, 10)}).\n등록 링크: ${link}`,
        data: { kind: 'onboarding_invitation', invitation, link, mailEnabled: services.options.mailEnabled },
      };
    },
  }),

  defineTool({
    name: 'onboarding_invitation_revoke',
    title: '협력사 초대 취소',
    description: '아직 가입하지 않은 초대를 취소합니다 (화면 전용).',
    permission: 'supplier:write',
    input: z.object({ invitationId: z.uuid() }),
    annotations: DECISION,
    ui: { view: 'onboarding', visibility: ['app'] },
    handler: async ({ invitationId }, { services, actor }) => {
      const invitation = await services.onboarding.revokeInvitation(invitationId, actor);
      return {
        text: t`초대를 취소했습니다: ${invitation.companyName}`,
        data: {
          kind: 'onboarding_invitation',
          invitation,
          link: null,
          mailEnabled: services.options.mailEnabled,
        },
      };
    },
  }),

  defineTool({
    name: 'onboarding_queue',
    title: '협력사 등록 심사 목록',
    description:
      '협력사 등록 신청서 목록을 조회합니다. 기본은 심사 대기(submitted)이며, 작성중/보완 요청/승인/반려 상태도 조회할 수 있습니다.',
    permission: 'supplier:read',
    input: applicationListInput,
    annotations: READ,
    ui: { view: 'onboarding' },
    handler: async (args, { services }) => {
      const page = await services.onboarding.listApplications(args);
      return {
        text: page.items.length
          ? [
              t`등록 신청 ${page.total}건:`,
              ...page.items.map(
                (a) =>
                  `- ${a.code} ${a.supplier.name} (${a.supplier.bizRegNo}) · ${a.statusLabel}${a.submittedAt ? t` · 제출 ${a.submittedAt.slice(0, 10)}` : ''}${a.submitCount > 1 ? t` · ${a.submitCount}차 제출` : ''} applicationId=${a.id}`,
              ),
            ].join('\n')
          : t`${(args.status ?? ['submitted']).map((s) => APPLICATION_STATUS_LABELS[s]).join('/')} 상태의 신청서가 없습니다.`,
        data: { kind: 'onboarding_queue', query: args, ...page },
      };
    },
  }),

  defineTool({
    name: 'onboarding_get',
    title: '협력사 등록 신청서 상세',
    description:
      '등록 신청서의 회사 정보, 담당자, 공급 품목군, 대금 계좌(마스킹), 제출 서류와 심사 체크리스트를 보여줍니다. 서류 확인·승인·보완 요청·반려는 화면에서 합니다.',
    permission: 'supplier:read',
    input: applicationRefInput,
    annotations: READ,
    ui: { view: 'onboarding' },
    handler: async (args, { services, principal }) => {
      const app = await services.onboarding.getApplication(args);
      return { text: detailText(app), data: detailData(app, principal) };
    },
  }),

  defineTool({
    name: 'onboarding_decide',
    title: '협력사 등록 심사 결정',
    description:
      '등록 신청을 승인/보완 요청/반려합니다 (화면 전용). 승인·반려는 협력사 승인 권한이 필요합니다.',
    permission: 'supplier:write',
    input: applicationDecisionInput,
    annotations: DECISION,
    ui: { view: 'onboarding', visibility: ['app'] },
    handler: async (args, { services, actor, principal }) => {
      const app = await services.onboarding.decide(args, actor);
      return {
        text: t`등록 신청 ${app.code} ${app.supplier.name}: ${app.statusLabel} (협력사 ${app.supplier.statusLabel})`,
        data: detailData(app, principal),
      };
    },
  }),

  defineTool({
    name: 'onboarding_reveal_account',
    title: '대금 계좌번호 확인',
    description:
      '심사자가 통장 사본과 대조하기 위해 계좌번호 전체를 화면에 표시합니다 (화면 전용, 감사 기록).',
    permission: 'supplier:approve',
    input: z.object({ applicationId: z.uuid() }),
    annotations: READ,
    ui: { view: 'onboarding', visibility: ['app'] },
    handler: async ({ applicationId }, { services, actor }) => {
      const accountNo = await services.onboarding.revealAccount(applicationId, actor);
      return {
        text: t`계좌번호를 화면에 표시했습니다.`,
        data: { kind: 'account_revealed', applicationId },
        viewOnly: { accountNo },
      };
    },
  }),

  defineTool({
    name: 'supplier_documents',
    title: '협력사 서류 조회',
    description:
      '협력사 제출 서류(사업자등록증, 통장 사본, ISO/IATF 인증서 등)를 조회합니다. expiringWithinDays로 만료 임박·만료 서류를, status=["submitted"]로 확인 대기 서류를 찾을 수 있습니다.',
    permission: 'supplier:read',
    input: documentListInput,
    annotations: READ,
    ui: { view: 'onboarding' },
    handler: async (args, { services, principal }) => {
      const page = await services.documents.list(args);
      return {
        text: page.items.length
          ? [
              t`서류 ${page.total}건:`,
              ...page.items
                .slice(0, 40)
                .map(
                  (d) =>
                    `- ${d.supplier.name} · ${d.docTypeLabel} · ${d.statusLabel}${d.expiresOn ? t` · 만료 ${d.expiresOn}${d.daysToExpiry !== null && d.daysToExpiry < 0 ? t` (만료됨)` : d.daysToExpiry !== null ? t` (${d.daysToExpiry}일 남음)` : ''}` : ''} documentId=${d.id}`,
                ),
            ].join('\n')
          : t`조건에 맞는 서류가 없습니다.`,
        data: {
          kind: 'document_list',
          query: args,
          ...page,
          canReview: principal.permissions.has('supplier:write'),
        },
      };
    },
  }),

  defineTool({
    name: 'supplier_document_review',
    title: '협력사 서류 확인/반려',
    description: '제출된 서류를 확인 완료 또는 반려 처리합니다 (화면 전용).',
    permission: 'supplier:write',
    input: documentReviewInput,
    annotations: DECISION,
    ui: { view: 'onboarding', visibility: ['app'] },
    handler: async (args, { services, actor }) => {
      const doc = await services.documents.review(args, actor);
      return {
        text: `${doc.supplier.name} ${doc.docTypeLabel}: ${doc.statusLabel}`,
        data: { kind: 'document', document: doc },
      };
    },
  }),

  defineTool({
    name: 'supplier_document_open',
    title: '협력사 서류 파일 열기',
    description: '서류 파일을 여는 5분짜리 링크를 발급합니다 (화면 전용).',
    permission: 'supplier:read',
    input: z.object({ documentId: z.uuid() }),
    annotations: READ,
    ui: { view: 'onboarding', visibility: ['app'] },
    handler: async ({ documentId }, { services }) => {
      const doc = await services.documents.get(documentId);
      const url = signFileLink(services.options.fileLinkKey, services.options.publicUrl, doc.file.id);
      return {
        text: t`${doc.supplier.name} ${doc.docTypeLabel} 파일(${doc.file.name}) 링크 (5분간 유효): ${url}`,
        data: { kind: 'document_link', documentId, url, fileName: doc.file.name },
      };
    },
  }),
];
