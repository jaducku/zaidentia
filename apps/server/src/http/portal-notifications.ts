import {
  agendaInput,
  notificationListInput,
  notificationMarkReadInput,
  notificationPreferencesSetInput,
} from '@zaidentia/shared';
import type { FastifyInstance, preHandlerHookHandler } from 'fastify';
import type { Services } from '../services.js';
import { actorFrom } from './session-auth.js';

/** The supplier user's own notifications, e-mail preferences and to-do list (ADR-0018). */
export async function registerPortalNotifications(
  api: FastifyInstance,
  services: Services,
  requireSession: preHandlerHookHandler,
) {
  api.addHook('preHandler', requireSession);

  api.get('/agenda', async (request) => {
    const q = request.query as { days?: string };
    const input = agendaInput.parse({ days: q.days ? Number(q.days) : undefined });
    return services.agenda.forActor(input, actorFrom(request, 'portal'));
  });

  api.get('/notifications', async (request) => {
    const q = request.query as { unreadOnly?: string; topic?: string; before?: string; limit?: string };
    const input = notificationListInput.parse({
      unreadOnly: q.unreadOnly === 'true',
      topic: q.topic || undefined,
      before: q.before || undefined,
      limit: q.limit ? Number(q.limit) : undefined,
    });
    return services.notifications.list(input, actorFrom(request, 'portal'));
  });

  api.get('/notifications/unread', async (request) => ({
    unread: await services.notifications.unreadCount(actorFrom(request, 'portal')),
  }));

  api.post('/notifications/read', async (request) => {
    const input = notificationMarkReadInput.parse(request.body ?? {});
    return services.notifications.markRead(input, actorFrom(request, 'portal'));
  });

  api.get('/notifications/preferences', async (request) => ({
    preferences: await services.notifications.preferences(actorFrom(request, 'portal')),
  }));

  api.put('/notifications/preferences', async (request) => {
    const input = notificationPreferencesSetInput.parse(request.body ?? {});
    return { preferences: await services.notifications.setPreferences(input, actorFrom(request, 'portal')) };
  });
}
