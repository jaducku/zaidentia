import { z } from 'zod';
import { EMAIL_MODES, NOTIFICATION_TOPICS } from '../labels.js';

export const notificationListInput = z.object({
  unreadOnly: z.boolean().default(false).describe('true면 읽지 않은 알림만'),
  topic: z
    .union([z.enum(NOTIFICATION_TOPICS), z.array(z.enum(NOTIFICATION_TOPICS))])
    .optional()
    .describe('주제로 거르기 (하나 또는 여러 개)'),
  limit: z.number().int().min(1).max(100).default(30),
  before: z.iso.datetime({ offset: true }).optional().describe('이 시각 이전 알림 (다음 페이지)'),
});
export type NotificationListInput = z.infer<typeof notificationListInput>;

export const notificationMarkReadInput = z
  .object({
    ids: z.array(z.uuid()).max(200).optional().describe('읽음 처리할 알림 id'),
    all: z.boolean().optional().describe('true면 내 알림을 모두 읽음 처리'),
  })
  .refine((v) => v.all === true || (v.ids?.length ?? 0) > 0, { message: 'ids 또는 all을 지정하세요.' });
export type NotificationMarkReadInput = z.infer<typeof notificationMarkReadInput>;

/** `notification_settings`: shows the settings, and saves the given ones first. */
export const notificationSettingsInput = z.object({
  preferences: z
    .array(z.object({ topic: z.enum(NOTIFICATION_TOPICS), email: z.enum(EMAIL_MODES) }))
    .min(1)
    .max(NOTIFICATION_TOPICS.length)
    .optional()
    .describe('바꿀 주제별 이메일 수신 방식: immediate 즉시, digest 하루 한 번 요약, off 받지 않음'),
});

export const notificationPreferencesSetInput = z.object({
  preferences: z
    .array(z.object({ topic: z.enum(NOTIFICATION_TOPICS), email: z.enum(EMAIL_MODES) }))
    .min(1)
    .max(NOTIFICATION_TOPICS.length)
    .describe('주제별 이메일 수신 방식: immediate 즉시, digest 하루 한 번 요약, off 받지 않음'),
});
export type NotificationPreferencesSetInput = z.infer<typeof notificationPreferencesSetInput>;

export const agendaInput = z.object({
  days: z
    .number()
    .int()
    .min(1)
    .max(90)
    .default(14)
    .describe('앞으로 며칠 안의 기한까지 볼지 (지난 기한은 항상 포함)'),
  waitingOn: z
    .enum(['me', 'others', 'all'])
    .default('all')
    .describe('me 내가 처리할 일만, others 협력사·결재자 회신 대기만'),
});
export type AgendaInput = z.infer<typeof agendaInput>;

export const outboxListInput = z.object({
  status: z.enum(['queued', 'sent', 'failed', 'not_configured']).optional(),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});
export type OutboxListInput = z.infer<typeof outboxListInput>;
