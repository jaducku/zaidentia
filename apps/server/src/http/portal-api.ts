import { sessions } from '@zaidentia/db';
import {
  portalBidInput,
  portalContractChangeInput,
  portalContractSignInput,
  portalDeclineInput,
  portalQuestionInput,
  portalQuoteInput,
  supplierSelfProfileInput,
} from '@zaidentia/shared';
import { LOCALES, t } from '@zaidentia/shared/i18n';
import { and, eq, ne } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import QRCode from 'qrcode';
import { z } from 'zod';
import type { PortalAuthService } from '../auth/portal-auth.js';
import type { SessionStore } from '../auth/sessions.js';
import { recordAudit } from '../platform/audit.js';
import type { AppContext } from '../platform/context.js';
import { sha256Hex } from '../platform/crypto.js';
import { DomainError } from '../platform/errors.js';
import type { Services } from '../services.js';
import { registerPortalAuth } from './portal-auth.js';
import { registerPortalEsg } from './portal-esg.js';
import { registerPortalNotifications } from './portal-notifications.js';
import { registerPortalOnboarding, registerPortalRegistration } from './portal-onboarding.js';
import { registerPortalOrders } from './portal-orders.js';
import { registerPortalPerformance } from './portal-performance.js';
import { registerPortalQuality } from './portal-quality.js';
import { actorFrom, principalView, registerSessionAuth } from './session-auth.js';

const rfxParams = z.object({ id: z.uuid() });

const totpCode = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, '6자리 숫자를 입력하세요'),
});
/** An authenticator offered in account settings waits here until a code from it is confirmed. */
const TOTP_ENROLL_TTL_SECONDS = 600;

const passwordChange = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: z.string().min(1).max(200),
});

/** Supplier portal API. Every query is scoped to the caller's own supplier. */
export async function registerPortalApi(
  app: FastifyInstance,
  ctx: AppContext,
  deps: { sessions: SessionStore; portalAuth: PortalAuthService; services: Services },
) {
  // Suppliers sign in with their own portal ID/password (+ TOTP), not the corporate IdP.
  await registerPortalAuth(app, ctx, { sessions: deps.sessions, portalAuth: deps.portalAuth });
  await registerPortalRegistration(app, ctx, deps.services);
  const requireSession = await registerSessionAuth(app, ctx, {
    app: 'portal',
    userType: 'supplier',
    anyOf: ['portal:access'],
    sessions: deps.sessions,
  });

  await app.register(
    async (api) => {
      api.addHook('preHandler', requireSession);

      api.get('/me', async (request) => {
        const p = request.principal!;
        const account = (await deps.portalAuth.statusOf([p.userId])).get(p.userId);
        return {
          ...principalView(p),
          loginId: account?.loginId ?? null,
          mfaEnabled: account?.totpEnabled ?? false,
          mfaRequired: deps.portalAuth.mfaRequired,
        };
      });

      // Second factor (optional unless PORTAL_MFA_REQUIRED): enrolled and removed by the user.
      const enrollKey = (sessionId: string) => `portal:totp-enroll:${sha256Hex(sessionId)}`;
      api.get('/account/totp/setup', async (request) => {
        const p = request.principal!;
        const account = (await deps.portalAuth.statusOf([p.userId])).get(p.userId);
        if (!account) throw new DomainError('NOT_FOUND', t`포털 계정이 없습니다.`);
        if (account.totpEnabled) throw new DomainError('CONFLICT', t`이미 인증 앱이 등록되어 있습니다.`);
        const key = enrollKey(request.sessionId!);
        const kept = await ctx.redis.get(key);
        const setup = deps.portalAuth.totpEnrollment(account.loginId, kept ?? undefined);
        if (!kept) await ctx.redis.set(key, setup.secret, 'EX', TOTP_ENROLL_TTL_SECONDS);
        const qrDataUrl = await QRCode.toDataURL(setup.otpauthUri, { margin: 1, width: 220 });
        return { ...setup, qrDataUrl, issuer: ctx.config.PORTAL_TOTP_ISSUER };
      });

      api.post('/account/totp/setup', async (request) => {
        const { code } = totpCode.parse(request.body);
        const key = enrollKey(request.sessionId!);
        const secret = await ctx.redis.get(key);
        if (!secret)
          throw new DomainError('INVALID_STATE', t`등록 시간이 지났습니다. 처음부터 다시 등록하세요.`);
        if (!(await deps.portalAuth.enrollTotp(request.principal!.userId, secret, code)))
          throw new DomainError('VALIDATION', t`인증 코드가 올바르지 않습니다.`);
        await ctx.redis.del(key);
        await recordAudit(ctx.db, {
          ...actorFrom(request, 'portal').audit,
          action: 'auth.mfa_enroll',
          summary: t`포털 OTP 등록`,
        });
        return { ok: true };
      });

      api.post('/account/totp/disable', async (request) => {
        const { code } = totpCode.parse(request.body);
        const result = await deps.portalAuth.disableTotp(request.principal!.userId, code);
        if (result === 'required')
          throw new DomainError('FORBIDDEN', t`이 포털은 2단계 인증이 필수라 해제할 수 없습니다.`);
        if (result === 'locked')
          throw new DomainError(
            'FORBIDDEN',
            t`인증 실패가 반복되어 계정이 잠겼습니다. 잠시 후 다시 시도하세요.`,
          );
        if (result === 'invalid') throw new DomainError('VALIDATION', t`인증 코드가 올바르지 않습니다.`);
        await recordAudit(ctx.db, {
          ...actorFrom(request, 'portal').audit,
          action: 'auth.mfa_disable',
          summary: t`포털 OTP 해제`,
        });
        return { ok: true };
      });

      // Personal language (ADR-0027): portal screens, notifications and mail.
      api.put('/account/preferences', async (request) => {
        const input = z.object({ locale: z.enum(LOCALES) }).parse(request.body);
        await deps.services.account.setLocale(actorFrom(request, 'portal'), input.locale);
        return { ok: true, locale: input.locale };
      });

      api.post('/account/password', async (request) => {
        const input = passwordChange.parse(request.body);
        const p = request.principal!;
        await deps.portalAuth.changePassword(p.userId, input.newPassword, input.currentPassword);
        // Sign out every other browser of this user; keep the current one.
        await ctx.db
          .delete(sessions)
          .where(and(eq(sessions.userId, p.userId), ne(sessions.id, request.sessionId!)));
        await recordAudit(ctx.db, {
          ...actorFrom(request, 'portal').audit,
          action: 'auth.password_change',
          summary: t`포털 비밀번호 변경`,
        });
        return { ok: true };
      });

      api.get('/company', async (request, reply) => {
        const supplierId = request.principal!.supplierId;
        if (!supplierId) return reply.code(403).send({ error: 'no_supplier' });
        return deps.services.suppliers.get(supplierId);
      });

      api.patch('/company', async (request) => {
        const input = supplierSelfProfileInput.parse(request.body);
        return deps.services.suppliers.updateOwnProfile(input, actorFrom(request, 'portal'));
      });

      // The supplier's own agreed prices (no internal notes).
      api.get('/prices', async (request) => ({
        items: await deps.services.prices.portalList(actorFrom(request, 'portal')),
      }));

      // Quotation requests addressed to this supplier. Never exposes target prices or competitors.
      api.get('/rfx', async (request) => ({
        items: await deps.services.rfx.portalList(actorFrom(request, 'portal')),
      }));

      api.get('/rfx/:id', async (request) => {
        const { id } = rfxParams.parse(request.params);
        return deps.services.rfx.portalGet(id, actorFrom(request, 'portal'));
      });

      api.put('/rfx/:id/quote', async (request) => {
        const { id } = rfxParams.parse(request.params);
        return deps.services.rfx.portalSubmitQuote(
          id,
          portalQuoteInput.parse(request.body),
          actorFrom(request, 'portal'),
        );
      });

      // Reverse auctions: the supplier sees its own bids and rank (and the best total if the
      // auction shows it); the page polls this while the auction runs.
      api.get('/auctions', async (request) => ({
        items: await deps.services.auctions.portalList(actorFrom(request, 'portal')),
      }));

      api.get('/auctions/:id', async (request) => {
        const { id } = rfxParams.parse(request.params);
        return deps.services.auctions.portalGet(id, actorFrom(request, 'portal'));
      });

      api.post('/auctions/:id/accept', async (request) => {
        const { id } = rfxParams.parse(request.params);
        return deps.services.auctions.portalAccept(id, actorFrom(request, 'portal'));
      });

      api.post('/auctions/:id/bids', async (request) => {
        const { id } = rfxParams.parse(request.params);
        return deps.services.auctions.portalBid(
          id,
          portalBidInput.parse(request.body),
          actorFrom(request, 'portal'),
        );
      });

      // Contracts sent for signature (never internal drafts). Signing records the exact text hash.
      api.get('/contracts', async (request) => ({
        items: await deps.services.contracts.portalList(actorFrom(request, 'portal')),
      }));

      api.get('/contracts/:id', async (request) => {
        const { id } = rfxParams.parse(request.params);
        return deps.services.contracts.portalGet(id, actorFrom(request, 'portal'));
      });

      api.post('/contracts/:id/sign', async (request) => {
        const { id } = rfxParams.parse(request.params);
        return deps.services.contracts.portalSign(
          id,
          portalContractSignInput.parse(request.body),
          actorFrom(request, 'portal'),
          { userAgent: request.headers['user-agent'] },
        );
      });

      api.post('/contracts/:id/changes', async (request) => {
        const { id } = rfxParams.parse(request.params);
        return deps.services.contracts.portalRequestChanges(
          id,
          portalContractChangeInput.parse(request.body),
          actorFrom(request, 'portal'),
        );
      });

      api.post('/rfx/:id/decline', async (request) => {
        const { id } = rfxParams.parse(request.params);
        const { reason } = portalDeclineInput.parse(request.body);
        return deps.services.rfx.portalDecline(id, reason, actorFrom(request, 'portal'));
      });

      api.post('/rfx/:id/questions', async (request) => {
        const { id } = rfxParams.parse(request.params);
        const { body } = portalQuestionInput.parse(request.body);
        return deps.services.rfx.portalAsk(id, body, actorFrom(request, 'portal'));
      });
    },
    { prefix: '/portal/api' },
  );
  await app.register(async (api) => registerPortalOnboarding(api, ctx, deps.services, requireSession), {
    prefix: '/portal/api',
  });
  await app.register(async (api) => registerPortalPerformance(api, ctx, deps.services, requireSession), {
    prefix: '/portal/api',
  });
  await app.register(async (api) => registerPortalOrders(api, ctx, deps.services, requireSession), {
    prefix: '/portal/api',
  });
  await app.register(async (api) => registerPortalQuality(api, ctx, deps.services, requireSession), {
    prefix: '/portal/api',
  });
  await app.register(async (api) => registerPortalEsg(api, ctx, deps.services, requireSession), {
    prefix: '/portal/api',
  });
  await app.register(async (api) => registerPortalNotifications(api, deps.services, requireSession), {
    prefix: '/portal/api',
  });
}
