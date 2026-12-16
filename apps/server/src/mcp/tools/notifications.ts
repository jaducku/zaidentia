import {
  agendaInput,
  notificationListInput,
  notificationMarkReadInput,
  notificationPreferencesSetInput,
} from '@zaidentia/shared';
import { t } from '@zaidentia/shared/i18n';
import { z } from 'zod';
import type { AgendaItem } from '../../modules/notifications/agenda.service.js';
import { defineTool } from '../types.js';

const VIEW = 'notifications';
const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
/** "12-14 15:00" in Korean time. */
function shortTime(iso: string): string {
  return new Date(Date.parse(iso) + KST_OFFSET_MS).toISOString().slice(5, 16).replace('T', ' ');
}

function agendaLine(i: AgendaItem): string {
  const when = i.dueAt ? shortTime(i.dueAt) : i.due ? i.due.slice(5) : '';
  const head = i.state === 'none' ? '' : `[${i.stateLabel}${when ? ` ${when}` : ''}] `;
  const who = i.waitingOn === 'me' ? '' : ` (${i.waitingOnLabel})`;
  return `- ${head}${i.title} · ${i.subject}${who}`;
}

export const notificationTools = [
  defineTool({
    name: 'agenda_get',
    title: '내 할 일',
    description:
      '내가 처리할 일(결재, 개찰·낙찰, 협력사 제안 검토, 부적합 처분, PPAP·시정조치 검토, 평가 입력 등)과 협력사 회신을 기다리는 일(발주 확인, 납기, 견적 마감 등)을 기한 순으로 보여줍니다. "오늘 할 일", "급한 일", "밀린 일"을 물으면 먼저 호출하세요.',
    permission: 'masterdata:read',
    input: agendaInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const agenda = await services.agenda.forActor(input, actor);
      const unread = await services.notifications.unreadCount(actor);
      const s = agenda.summary;
      const lines = agenda.items.slice(0, 20).map(agendaLine);
      return {
        text:
          t`할 일 ${s.total}건 (내 처리 ${s.mine}) · 기한 지남 ${s.overdue}, 오늘 ${s.today}, 7일 이내 ${s.soon} · 읽지 않은 알림 ${unread}건` +
          (lines.length ? `\n${lines.join('\n')}` : `\n${t`처리할 일이 없습니다.`}`) +
          (agenda.items.length > lines.length ? `\n${t`…외 ${agenda.items.length - lines.length}건`}` : ''),
        data: { kind: 'agenda', agenda, unread, query: input },
      };
    },
  }),

  defineTool({
    name: 'notification_list',
    title: '내 알림',
    description:
      '나에게 온 알림(결재 요청, 협력사 회신, 마감·납기 리마인더 등)을 최근 순으로 보여줍니다. 메일로 받은 내용도 모두 여기에 있습니다.',
    permission: 'masterdata:read',
    input: notificationListInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const list = await services.notifications.list(input, actor);
      const lines = list.items
        .slice(0, 15)
        .map((n) => `- ${n.read ? '' : '● '}${shortTime(n.createdAt)} ${n.title}`);
      return {
        text: `${t`읽지 않은 알림 ${list.unread}건`}${lines.length ? `\n${lines.join('\n')}` : `\n${t`알림이 없습니다.`}`}`,
        data: { kind: 'notifications', list, query: input },
      };
    },
  }),

  defineTool({
    name: 'notification_read',
    title: '알림 읽음 처리',
    description: '알림을 읽음으로 표시합니다. all=true면 내 알림을 모두 읽음 처리합니다.',
    permission: 'masterdata:read',
    input: notificationMarkReadInput,
    annotations: WRITE,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const r = await services.notifications.markRead(input, actor);
      const list = await services.notifications.list({ unreadOnly: false, limit: 30 }, actor);
      return {
        text: t`${r.marked}건 읽음 처리 · 남은 알림 ${r.unread}건`,
        data: { kind: 'notifications', list, query: {} },
      };
    },
  }),

  defineTool({
    name: 'notification_settings',
    title: '알림 메일 설정',
    description: '주제(결재, RFx·역경매, 계약, 발주·납품, 품질 등)별 알림 메일 수신 방식을 보여줍니다.',
    permission: 'masterdata:read',
    input: z.object({}),
    annotations: READ,
    ui: { view: VIEW },
    handler: async (_input, { services, actor }) => {
      const preferences = await services.notifications.preferences(actor);
      return {
        text: preferences.map((p) => `- ${p.label}: ${p.emailLabel}`).join('\n'),
        data: { kind: 'settings', preferences },
      };
    },
  }),

  defineTool({
    name: 'notification_settings_set',
    title: '알림 메일 설정 변경',
    description:
      '주제별 알림 메일 수신 방식을 바꿉니다: immediate 즉시, digest 하루 한 번 요약(오전 8시), off 받지 않음. 어떤 경우에도 알림함에는 남습니다.',
    permission: 'masterdata:read',
    input: notificationPreferencesSetInput,
    annotations: WRITE,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const preferences = await services.notifications.setPreferences(input, actor);
      return {
        text: t`알림 메일 설정을 저장했습니다.\n${preferences.map((p) => `- ${p.label}: ${p.emailLabel}`).join('\n')}`,
        data: { kind: 'settings', preferences, saved: true },
      };
    },
  }),
];
