import {
  auditEvents,
  mcpToolCalls,
  mcpToolPolicies,
  roles,
  sessions,
  suppliers,
  userRoles,
  users,
} from '@zaidentia/db';
import {
  ALL_PERMISSIONS,
  delegationAdminListInput,
  delegationCandidatesInput,
  delegationCreateInput,
  isPermission,
  outboxListInput,
  PERMISSIONS,
} from '@zaidentia/shared';
import { LOCALES, t, tr } from '@zaidentia/shared/i18n';
import { and, asc, count, desc, eq, gte, ilike, inArray, or, type SQL, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { OidcDiscovery } from '../auth/oidc.js';
import { type PatService, patCreateInput, patListInput, patPolicySchema } from '../auth/pat.js';
import type { PortalAuthService } from '../auth/portal-auth.js';
import type { SessionStore } from '../auth/sessions.js';
import type { IdpAdmin } from '../idp/idp-admin.js';
import { alertRulesSchema, McpAlerts } from '../mcp/alerts.js';
import { TOOL_CATALOG, toolGroup } from '../mcp/catalog.js';
import { McpRequestLog, requestLogQuery } from '../mcp/request-log.js';
import { toolParams } from '../mcp/tool-params.js';
import { FORM_TOOLS } from '../mcp/tools/forms.js';
import { McpTrafficMetrics, TRAFFIC_RANGES, type TrafficRange } from '../mcp/traffic-metrics.js';
import { AccountService } from '../modules/account/preferences.js';
import { DelegationService } from '../modules/approvals/delegation.service.js';
import { NotificationService } from '../modules/notifications/notification.service.js';
import { appendAudit, recordAudit, verifyAuditChain } from '../platform/audit.js';
import type { AppContext } from '../platform/context.js';
import { isUniqueViolation } from '../platform/errors.js';
import { defaultLocale, toolTitle } from '../platform/i18n.js';
import { actorFrom, principalView, registerSessionAuth, requirePerm } from './session-auth.js';

const userCreate = z.object({
  email: z.email().max(200),
  name: z.string().trim().min(1).max(100),
  userType: z.enum(['internal', 'supplier']),
  supplierId: z.uuid().optional(),
  /** Supplier users only: portal login ID (defaults to the email). */
  loginId: z
    .string()
    .trim()
    .min(3)
    .max(200)
    .regex(/^[A-Za-z0-9._@+-]+$/, '영문/숫자/._@+- 만 사용할 수 있습니다')
    .optional(),
  department: z.string().trim().max(100).optional(),
  roleIds: z.array(z.uuid()).default([]),
});
const userUpdate = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  department: z.string().trim().max(100).nullable().optional(),
  status: z.enum(['active', 'disabled']).optional(),
  roleIds: z.array(z.uuid()).optional(),
});
const roleInput = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]{1,40}$/, '영문 소문자/숫자/밑줄'),
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).optional(),
  permissions: z
    .array(z.string())
    .refine((ps) => ps.every(isPermission), '알 수 없는 권한이 포함되어 있습니다'),
});

const preferencesInput = z.object({ locale: z.enum(LOCALES) });

const ADMIN_PERMISSIONS = ['admin:users', 'admin:mcp', 'admin:system', 'admin:audit'] as const;
const SELF_SERVICE_ROUTE = /^\/console\/api\/me(\/|$)/;

export async function registerConsoleApi(
  app: FastifyInstance,
  ctx: AppContext,
  deps: {
    version: string;
    sessions: SessionStore;
    discovery: OidcDiscovery;
    idpAdmin: IdpAdmin;
    portalAuth: PortalAuthService;
    pats: PatService;
    invalidateMcp?: () => void;
  },
) {
  const { db } = ctx;
  const mail = new NotificationService(db);
  const delegations = new DelegationService(db);
  const traffic = new McpTrafficMetrics(db, { retentionDays: ctx.config.MCP_TRAFFIC_RETENTION_DAYS });
  const requestLog = new McpRequestLog(db);
  const alerts = new McpAlerts(db, { consoleUrl: ctx.config.consoleUrl });
  const requireSession = await registerSessionAuth(app, ctx, {
    app: 'console',
    userType: 'internal',
    // `mcp:pat` alone signs a user in to the self-service token page only (ADR-0021).
    anyOf: [...ADMIN_PERMISSIONS, 'mcp:pat'],
    sessions: deps.sessions,
    oidc: {
      discovery: deps.discovery,
      clientId: ctx.config.CONSOLE_OIDC_CLIENT_ID,
      clientSecret: ctx.config.CONSOLE_OIDC_CLIENT_SECRET,
      baseUrl: ctx.config.consoleUrl,
      otpEnrolled: (email) => deps.idpAdmin.otpEnrolled(email),
    },
  });

  await app.register(
    async (api) => {
      api.addHook('preHandler', requireSession);
      // Users without an admin permission reach only their own pages (`/me`, `/me/...`).
      api.addHook('preHandler', async (request, reply) => {
        const p = request.principal;
        if (!p || ADMIN_PERMISSIONS.some((perm) => p.permissions.has(perm))) return;
        if (SELF_SERVICE_ROUTE.test(request.routeOptions.url ?? '')) return;
        return reply.code(403).send({ error: 'forbidden', message: t`관리자 권한이 없습니다` });
      });

      api.get('/me', async (request) => principalView(request.principal!));

      // Personal language (ADR-0027); the same setting as MCP `srm_preferences_set`.
      api.put('/me/preferences', async (request) => {
        const input = preferencesInput.parse(request.body);
        await new AccountService(db).setLocale(actorFrom(request, 'console'), input.locale);
        deps.invalidateMcp?.();
        return { ok: true, locale: input.locale };
      });

      // Sign-in security: MFA is optional and enrolled by the user at the IdP.
      api.get('/me/security', async (request) => {
        const otpEnrolled = await deps.idpAdmin
          .otpEnrolled(request.principal!.email)
          .catch((err: unknown) => {
            request.log.warn({ err }, 'could not read MFA enrollment from the IdP');
            return null;
          });
        const keycloak = /\/realms\/[^/]+$/.test(ctx.config.OIDC_ISSUER);
        return {
          otpEnrolled,
          /** Starts authenticator enrollment at the IdP (Keycloak application-initiated action). */
          setupUrl: keycloak ? '/console/auth/login?action=setup_otp&returnTo=/console/me/security' : null,
          /** The IdP's own account page, where enrolled authenticators are replaced or removed. */
          manageUrl: keycloak ? `${ctx.config.OIDC_ISSUER}/account/account-security/signing-in` : null,
        };
      });

      // Personal access tokens: self-service (ADR-0021).
      api.get('/me/tokens', async (request, reply) => {
        if (!requirePerm(request, reply, 'mcp:pat')) return;
        const [items, policy] = await Promise.all([
          deps.pats.listMine(request.principal!.userId),
          deps.pats.policy(),
        ]);
        return { items, policy, mcpUrl: ctx.config.mcpResourceUrl };
      });
      api.post('/me/tokens', async (request, reply) => {
        if (!requirePerm(request, reply, 'mcp:pat')) return;
        const input = patCreateInput.parse(request.body);
        const userId = request.principal!.userId;
        return deps.pats.create(userId, input, { userId });
      });
      api.post<{ Params: { id: string } }>('/me/tokens/:id/revoke', async (request, reply) => {
        if (!requirePerm(request, reply, 'mcp:pat')) return;
        const { id } = z.object({ id: z.uuid() }).parse(request.params);
        const userId = request.principal!.userId;
        return deps.pats.revoke(id, { userId }, userId);
      });

      // Personal access tokens: administration.
      api.get('/mcp/tokens', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:mcp')) return;
        const input = patListInput.parse(request.query ?? {});
        const [list, policy] = await Promise.all([deps.pats.listAll(input), deps.pats.policy()]);
        return { ...list, policy };
      });
      api.post<{ Params: { id: string } }>('/mcp/tokens/:id/revoke', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:mcp')) return;
        const { id } = z.object({ id: z.uuid() }).parse(request.params);
        return deps.pats.revoke(id, { userId: request.principal!.userId });
      });
      api.put('/mcp/token-policy', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:mcp')) return;
        const input = patPolicySchema.parse(request.body);
        return deps.pats.setPolicy(input, { userId: request.principal!.userId });
      });

      api.get('/overview', async (request) => {
        const now = Date.now();
        // 24 whole hours ending with the current one, so every hour has a bar (zero when idle).
        const end = Math.ceil(now / 3_600_000) * 3_600_000;
        const since = new Date(end - 24 * 3_600_000);
        const canMcp = request.principal!.permissions.has('admin:mcp');
        const [[u], [s], [calls], [failed], [audits], toolsByCount, hourly, openAlerts] = await Promise.all([
          db.select({ n: count() }).from(users).where(eq(users.status, 'active')),
          db.select({ n: count() }).from(suppliers),
          db.select({ n: count() }).from(mcpToolCalls).where(gte(mcpToolCalls.occurredAt, since)),
          db
            .select({ n: count() })
            .from(mcpToolCalls)
            .where(and(gte(mcpToolCalls.occurredAt, since), sql`${mcpToolCalls.outcome} <> 'success'`)),
          db.select({ n: count() }).from(auditEvents).where(gte(auditEvents.occurredAt, since)),
          db
            .select({ tool: mcpToolCalls.toolName, n: count() })
            .from(mcpToolCalls)
            .where(gte(mcpToolCalls.occurredAt, since))
            .groupBy(mcpToolCalls.toolName)
            .orderBy(desc(count()))
            .limit(8),
          db.execute<{ bucket: number; calls: number; errors: number }>(sql`
            select floor(extract(epoch from occurred_at) / 3600)::bigint * 3600 as bucket,
                   count(*)::int as calls,
                   count(*) filter (where outcome <> 'success')::int as errors
              from mcp_tool_calls
             where occurred_at >= ${since.toISOString()}::timestamptz
             group by 1 order by 1`),
          canMcp ? alerts.state().then((a) => a.open) : Promise.resolve([]),
        ]);
        const byHour = new Map(hourly.map((h) => [Number(h.bucket), h]));
        const series = [];
        for (let b = since.getTime() / 1000; b < end / 1000; b += 3600) {
          const h = byHour.get(b);
          series.push({ t: new Date(b * 1000).toISOString(), calls: h?.calls ?? 0, errors: h?.errors ?? 0 });
        }
        return {
          activeUsers: u?.n ?? 0,
          suppliers: s?.n ?? 0,
          toolCalls24h: calls?.n ?? 0,
          toolFailures24h: failed?.n ?? 0,
          auditEvents24h: audits?.n ?? 0,
          topTools: toolsByCount,
          hourly: series,
          openAlerts,
        };
      });

      // ---------- users ----------
      api.get<{ Querystring: { query?: string; userType?: string; page?: string } }>(
        '/users',
        async (request, reply) => {
          if (!requirePerm(request, reply, 'admin:users')) return;
          const page = Math.max(1, Number(request.query.page ?? 1));
          const filters: SQL[] = [];
          if (request.query.query) {
            const like = `%${request.query.query}%`;
            filters.push(or(ilike(users.email, like), ilike(users.name, like))!);
          }
          if (request.query.userType === 'internal' || request.query.userType === 'supplier') {
            filters.push(eq(users.userType, request.query.userType));
          }
          const where = filters.length ? and(...filters) : undefined;
          const rows = await db
            .select({
              id: users.id,
              email: users.email,
              name: users.name,
              userType: users.userType,
              status: users.status,
              department: users.department,
              supplierId: users.supplierId,
              supplierName: suppliers.name,
              linked: sql<boolean>`${users.idpSubject} is not null`,
              lastLoginAt: users.lastLoginAt,
              createdAt: users.createdAt,
            })
            .from(users)
            .leftJoin(suppliers, eq(suppliers.id, users.supplierId))
            .where(where)
            .orderBy(asc(users.name))
            .limit(50)
            .offset((page - 1) * 50);
          const ids = rows.map((r) => r.id);
          const roleRows = ids.length
            ? await db
                .select({ userId: userRoles.userId, id: roles.id, code: roles.code, name: roles.name })
                .from(userRoles)
                .innerJoin(roles, eq(roles.id, userRoles.roleId))
                .where(inArray(userRoles.userId, ids))
            : [];
          const [total] = await db.select({ n: count() }).from(users).where(where);
          const portal = await deps.portalAuth.statusOf(
            rows.filter((r) => r.userType === 'supplier').map((r) => r.id),
          );
          return {
            items: rows.map((r) => ({
              ...r,
              portal: portal.get(r.id) ?? null,
              roles: roleRows
                .filter((x) => x.userId === r.id)
                .map(({ userId: _u, ...x }) => ({ ...x, name: tr(x.name) })),
            })),
            total: total?.n ?? 0,
            page,
            pageSize: 50,
          };
        },
      );

      api.post('/users', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:users')) return;
        const input = userCreate.parse(request.body);
        if (input.userType === 'supplier' && !input.supplierId) {
          return reply
            .code(400)
            .send({ error: 'validation', message: t`협력사 사용자는 소속 협력사를 지정해야 합니다.` });
        }
        const actor = actorFrom(request, 'console');
        let created: { id: string };
        try {
          created = await db.transaction(async (tx) => {
            const [row] = await tx
              .insert(users)
              .values({
                email: input.email,
                name: input.name,
                userType: input.userType,
                supplierId: input.userType === 'supplier' ? input.supplierId : null,
                department: input.department,
                locale: defaultLocale(),
              })
              .returning({ id: users.id });
            if (input.roleIds.length) {
              await tx.insert(userRoles).values(input.roleIds.map((roleId) => ({ userId: row!.id, roleId })));
            }
            await appendAudit(tx, {
              ...actor.audit,
              action: 'admin.user.create',
              entityType: 'user',
              entityId: row!.id,
              summary: t`사용자 등록: ${input.name} <${input.email}>`,
              data: { userType: input.userType, roleIds: input.roleIds },
            });
            return row!;
          });
        } catch (err) {
          if (isUniqueViolation(err))
            return reply.code(409).send({ error: 'conflict', message: t`이미 등록된 이메일입니다.` });
          throw err;
        }
        if (input.userType === 'supplier') {
          // Suppliers get an SRM-managed portal account, never an IdP account.
          try {
            const portal = await deps.portalAuth.issueTemporaryPassword(created.id, input.loginId);
            return reply.code(201).send({
              id: created.id,
              access: { kind: 'portal', status: 'created', ...portal },
            });
          } catch (err) {
            await db.delete(users).where(eq(users.id, created.id));
            throw err;
          }
        }
        let idp: Awaited<ReturnType<IdpAdmin['provisionUser']>> = { status: 'skipped' };
        try {
          idp = await deps.idpAdmin.provisionUser({
            email: input.email,
            name: input.name,
            userType: input.userType,
          });
        } catch (err) {
          ctx.logger.error({ err }, 'IdP provisioning failed');
          idp = { status: 'skipped' };
        }
        return reply.code(201).send({
          id: created.id,
          access: {
            kind: 'idp',
            status: idp.status,
            ...(idp.temporaryPassword
              ? { temporaryPassword: idp.temporaryPassword, loginId: input.email }
              : {}),
          },
        });
      });

      api.patch<{ Params: { id: string } }>('/users/:id', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:users')) return;
        const input = userUpdate.parse(request.body);
        const id = z.uuid().parse(request.params.id);
        const actor = actorFrom(request, 'console');
        const [before] = await db.select().from(users).where(eq(users.id, id)).limit(1);
        if (!before) return reply.code(404).send({ error: 'not_found' });
        if (id === actor.userId && input.status === 'disabled') {
          return reply
            .code(400)
            .send({ error: 'validation', message: t`자기 자신은 비활성화할 수 없습니다.` });
        }
        await db.transaction(async (tx) => {
          const { roleIds, ...fields } = input;
          const changes = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
          if (Object.keys(changes).length) await tx.update(users).set(changes).where(eq(users.id, id));
          if (roleIds) {
            await tx.delete(userRoles).where(eq(userRoles.userId, id));
            if (roleIds.length)
              await tx.insert(userRoles).values(roleIds.map((roleId) => ({ userId: id, roleId })));
          }
          if (input.status === 'disabled') await tx.delete(sessions).where(eq(sessions.userId, id));
          await appendAudit(tx, {
            ...actor.audit,
            action: 'admin.user.update',
            entityType: 'user',
            entityId: id,
            summary: t`사용자 수정: ${before.name}`,
            data: input,
          });
        });
        if (input.status && before.userType === 'internal') {
          await deps.idpAdmin.setEnabled(before.email, input.status === 'active').catch((err) => {
            ctx.logger.error({ err }, 'IdP enable/disable failed');
          });
        }
        deps.invalidateMcp?.();
        return { ok: true };
      });

      api.post<{ Params: { id: string } }>('/users/:id/reset-password', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:users')) return;
        const id = z.uuid().parse(request.params.id);
        const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);
        if (!user) return reply.code(404).send({ error: 'not_found' });
        const audit = actorFrom(request, 'console').audit;
        if (user.userType === 'supplier') {
          const portal = await deps.portalAuth.issueTemporaryPassword(id);
          await deps.sessions.destroyAllForUser(id);
          await recordAudit(db, {
            ...audit,
            action: 'admin.user.reset_password',
            entityType: 'user',
            entityId: id,
            summary: t`포털 임시 비밀번호 발급: ${portal.loginId}`,
          });
          return portal;
        }
        if (deps.idpAdmin.provider === 'none') {
          return reply.code(409).send({
            error: 'unsupported',
            message: t`IdP 관리 연동이 설정되지 않았습니다. IdP에서 직접 재설정하세요.`,
          });
        }
        const result = await deps.idpAdmin.resetPassword(user.email);
        await recordAudit(db, {
          ...audit,
          action: 'admin.user.reset_password',
          entityType: 'user',
          entityId: id,
          summary: t`임시 비밀번호 발급: ${user.email}`,
        });
        return result
          ? { ...result, loginId: user.email }
          : reply.code(404).send({ error: 'idp_user_not_found' });
      });

      /** Supplier portal accounts: remove the authenticator so it is enrolled again. */
      api.post<{ Params: { id: string } }>('/users/:id/reset-mfa', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:users')) return;
        const id = z.uuid().parse(request.params.id);
        const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);
        if (user?.userType !== 'supplier') return reply.code(404).send({ error: 'not_found' });
        if (!(await deps.portalAuth.resetTotp(id)))
          return reply.code(404).send({ error: 'no_portal_account', message: t`포털 계정이 없습니다.` });
        await deps.sessions.destroyAllForUser(id);
        await recordAudit(db, {
          ...actorFrom(request, 'console').audit,
          action: 'admin.user.reset_mfa',
          entityType: 'user',
          entityId: id,
          summary: t`포털 OTP 초기화: ${user.email}`,
        });
        return { ok: true };
      });

      api.post<{ Params: { id: string } }>('/users/:id/unlock', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:users')) return;
        const id = z.uuid().parse(request.params.id);
        const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);
        if (user?.userType !== 'supplier') return reply.code(404).send({ error: 'not_found' });
        if (!(await deps.portalAuth.unlock(id)))
          return reply.code(404).send({ error: 'no_portal_account', message: t`포털 계정이 없습니다.` });
        await recordAudit(db, {
          ...actorFrom(request, 'console').audit,
          action: 'admin.user.unlock',
          entityType: 'user',
          entityId: id,
          summary: t`포털 계정 잠금 해제: ${user.email}`,
        });
        return { ok: true };
      });

      // ---------- roles ----------
      api.get('/permissions', async () =>
        ALL_PERMISSIONS.map((code) => ({ code, label: PERMISSIONS[code] })),
      );

      api.get('/roles', async () => {
        const rows = await db.select().from(roles).orderBy(desc(roles.isSystem), asc(roles.name));
        const counts = await db
          .select({ roleId: userRoles.roleId, n: count() })
          .from(userRoles)
          .groupBy(userRoles.roleId);
        return rows.map((r) => ({
          ...r,
          name: tr(r.name),
          description: tr(r.description),
          userCount: counts.find((c) => c.roleId === r.id)?.n ?? 0,
        }));
      });

      api.post('/roles', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:users')) return;
        const input = roleInput.parse(request.body);
        try {
          const [row] = await db.transaction(async (tx) => {
            const inserted = await tx
              .insert(roles)
              .values({ ...input, isSystem: false })
              .returning();
            await appendAudit(tx, {
              ...actorFrom(request, 'console').audit,
              action: 'admin.role.create',
              entityType: 'role',
              entityId: inserted[0]!.id,
              summary: t`역할 생성: ${input.name}`,
              data: input,
            });
            return inserted;
          });
          return reply.code(201).send(row);
        } catch (err) {
          if (isUniqueViolation(err))
            return reply.code(409).send({ error: 'conflict', message: t`이미 존재하는 역할 코드입니다.` });
          throw err;
        }
      });

      api.patch<{ Params: { id: string } }>('/roles/:id', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:users')) return;
        const id = z.uuid().parse(request.params.id);
        const input = roleInput.omit({ code: true }).partial().parse(request.body);
        const [before] = await db.select().from(roles).where(eq(roles.id, id)).limit(1);
        if (!before) return reply.code(404).send({ error: 'not_found' });
        await db.transaction(async (tx) => {
          await tx.update(roles).set(input).where(eq(roles.id, id));
          await appendAudit(tx, {
            ...actorFrom(request, 'console').audit,
            action: 'admin.role.update',
            entityType: 'role',
            entityId: id,
            summary: t`역할 수정: ${before.name}`,
            data: { before: { permissions: before.permissions }, after: input },
          });
        });
        deps.invalidateMcp?.();
        return { ok: true };
      });

      // ---------- MCP ----------
      // Traffic observability (ADR-0020).
      api.get('/mcp/traffic', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:mcp')) return;
        const { range } = z
          .object({
            range: z.enum(Object.keys(TRAFFIC_RANGES) as [TrafficRange, ...TrafficRange[]]).default('24h'),
          })
          .parse(request.query ?? {});
        return traffic.overview(range);
      });
      // Individual requests and what they did (ADR-0029).
      api.get('/mcp/requests', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:mcp')) return;
        return requestLog.list(requestLogQuery.parse(request.query ?? {}));
      });
      api.get<{ Params: { id: string } }>('/mcp/requests/:id', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:mcp')) return;
        const { id } = z.object({ id: z.coerce.number().int().positive() }).parse(request.params);
        return requestLog.get(id);
      });
      // Threshold alerts (ADR-0029).
      api.get('/mcp/alerts', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:mcp')) return;
        return alerts.state();
      });
      api.put('/mcp/alert-rules', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:mcp')) return;
        const input = alertRulesSchema.parse(request.body);
        await alerts.setRules(input, { userId: request.principal!.userId, ip: request.ip });
        return alerts.state();
      });
      api.get('/mcp/tools', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:mcp')) return;
        const since = new Date(Date.now() - 7 * 24 * 3600_000);
        const [policies, usage] = await Promise.all([
          db.select().from(mcpToolPolicies),
          db
            .select({
              tool: mcpToolCalls.toolName,
              calls: count(),
              errors: sql<number>`count(*) filter (where ${mcpToolCalls.outcome} <> 'success')::int`,
              p95: sql<number>`coalesce(percentile_cont(0.95) within group (order by ${mcpToolCalls.durationMs}), 0)::int`,
            })
            .from(mcpToolCalls)
            .where(gte(mcpToolCalls.occurredAt, since))
            .groupBy(mcpToolCalls.toolName),
        ]);
        return TOOL_CATALOG.map((tool) => {
          const policy = policies.find((p) => p.toolName === tool.name);
          const u = usage.find((x) => x.tool === tool.name);
          return {
            name: tool.name,
            title: toolTitle(tool.title),
            description: tr(tool.description),
            group: tr(toolGroup(tool.name)),
            permission: tool.permission,
            permissionLabel: PERMISSIONS[tool.permission],
            hasView: Boolean(tool.ui),
            appOnly: tool.ui?.visibility?.length === 1 && tool.ui.visibility[0] === 'app',
            hasForm: (FORM_TOOLS as readonly string[]).includes(tool.name),
            readOnly: tool.annotations?.readOnlyHint ?? false,
            enabled: policy?.enabled ?? true,
            note: policy?.note ?? null,
            calls7d: u?.calls ?? 0,
            errors7d: u?.errors ?? 0,
            p95Ms: u?.p95 ?? 0,
          };
        });
      });

      // Input parameters and MCP App wiring of one tool, for the catalog's detail view.
      api.get<{ Params: { name: string } }>('/mcp/tools/:name', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:mcp')) return;
        const def = TOOL_CATALOG.find((tool) => tool.name === request.params.name);
        if (!def) return reply.code(404).send({ error: 'not_found' });
        return {
          name: def.name,
          view: def.ui?.view ?? null,
          resourceUri: def.ui ? `ui://zaidentia/${def.ui.view}.html` : null,
          visibility: def.ui?.visibility ?? ['model', 'app'],
          annotations: def.annotations ?? {},
          params: toolParams(def),
        };
      });

      api.put<{ Params: { name: string } }>('/mcp/tools/:name', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:mcp')) return;
        const name = request.params.name;
        if (!TOOL_CATALOG.some((tool) => tool.name === name))
          return reply.code(404).send({ error: 'not_found' });
        const input = z
          .object({ enabled: z.boolean(), note: z.string().max(500).optional() })
          .parse(request.body);
        const actor = actorFrom(request, 'console');
        await db.transaction(async (tx) => {
          await tx
            .insert(mcpToolPolicies)
            .values({ toolName: name, enabled: input.enabled, note: input.note, updatedBy: actor.userId })
            .onConflictDoUpdate({
              target: mcpToolPolicies.toolName,
              set: {
                enabled: input.enabled,
                note: input.note ?? null,
                updatedBy: actor.userId,
                updatedAt: new Date(),
              },
            });
          await appendAudit(tx, {
            ...actor.audit,
            action: 'admin.mcp.tool_policy',
            entityType: 'mcp_tool',
            entityId: name,
            summary: input.enabled ? t`MCP 도구 활성화: ${name}` : t`MCP 도구 비활성화: ${name}`,
            data: input,
          });
        });
        deps.invalidateMcp?.();
        return { ok: true };
      });

      api.get('/mcp/connection', async () => ({
        mcpUrl: ctx.config.mcpResourceUrl,
        issuer: ctx.config.OIDC_ISSUER,
        audience: ctx.config.mcpTokenAudience,
        requiredScope: ctx.config.MCP_REQUIRED_SCOPE ?? null,
        idpAdmin: deps.idpAdmin.provider,
        portal: {
          url: `${ctx.config.portalUrl}/portal/`,
          mfaRequired: ctx.config.PORTAL_MFA_REQUIRED,
          lockoutThreshold: ctx.config.PORTAL_LOCKOUT_THRESHOLD,
          lockoutMinutes: ctx.config.PORTAL_LOCKOUT_MINUTES,
        },
      }));

      // ---------- audit ----------
      api.get<{
        Querystring: {
          action?: string;
          entityType?: string;
          entityId?: string;
          actor?: string;
          before?: string;
        };
      }>('/audit', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:audit')) return;
        const q = request.query;
        const filters: SQL[] = [];
        if (q.action) filters.push(ilike(auditEvents.action, `${q.action}%`));
        if (q.entityType) filters.push(eq(auditEvents.entityType, q.entityType));
        if (q.entityId) filters.push(eq(auditEvents.entityId, q.entityId));
        if (q.actor) filters.push(eq(auditEvents.actorUserId, q.actor));
        if (q.before) filters.push(sql`${auditEvents.id} < ${Number(q.before)}`);
        return db
          .select({
            id: auditEvents.id,
            occurredAt: auditEvents.occurredAt,
            channel: auditEvents.channel,
            actorType: auditEvents.actorType,
            actorName: users.name,
            actorEmail: users.email,
            clientId: auditEvents.clientId,
            action: auditEvents.action,
            entityType: auditEvents.entityType,
            entityId: auditEvents.entityId,
            outcome: auditEvents.outcome,
            summary: auditEvents.summary,
            data: auditEvents.data,
            ip: auditEvents.ip,
          })
          .from(auditEvents)
          .leftJoin(users, eq(users.id, auditEvents.actorUserId))
          .where(filters.length ? and(...filters) : undefined)
          .orderBy(desc(auditEvents.id))
          .limit(100);
      });

      api.post('/audit/verify', async (request: FastifyRequest, reply) => {
        if (!requirePerm(request, reply, 'admin:audit')) return;
        return verifyAuditChain(db);
      });

      // ---------- suppliers (for user assignment) ----------
      api.get<{ Querystring: { query?: string } }>('/lookup/suppliers', async (request) => {
        const q = request.query.query?.trim();
        return db
          .select({ id: suppliers.id, code: suppliers.code, name: suppliers.name })
          .from(suppliers)
          .where(q ? or(ilike(suppliers.name, `%${q}%`), ilike(suppliers.code, `%${q}%`)) : undefined)
          .orderBy(asc(suppliers.name))
          .limit(20);
      });

      // Mail outbox (ADR-0007, ADR-0018): delivery status and retry after fixing SMTP.
      api.get('/mail', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:system')) return;
        const input = outboxListInput.parse(request.query ?? {});
        return mail.outbox(input, actorFrom(request, 'console'));
      });
      api.post<{ Params: { id: string } }>('/mail/:id/retry', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:system')) return;
        const { id } = z.object({ id: z.uuid() }).parse(request.params);
        return mail.retry(id, actorFrom(request, 'console'));
      });

      // Approval delegation (ADR-0019): an administrator registers one for an absent approver.
      api.get('/delegations', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:users')) return;
        const input = delegationAdminListInput.parse(request.query ?? {});
        return delegations.adminList(input, actorFrom(request, 'console'));
      });
      api.get('/delegations/options', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:users')) return;
        const { q } = delegationCandidatesInput.parse(request.query ?? {});
        const actor = actorFrom(request, 'console');
        const [approvers, candidates] = await Promise.all([
          delegations.approvers(),
          delegations.candidates(q, { ...actor, userId: null }, 50),
        ]);
        return { approvers, candidates };
      });
      api.post('/delegations', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:users')) return;
        const input = delegationCreateInput.required({ delegatorId: true }).parse(request.body);
        return delegations.create(input, actorFrom(request, 'console'));
      });
      api.post<{ Params: { id: string } }>('/delegations/:id/revoke', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:users')) return;
        const { id } = z.object({ id: z.uuid() }).parse(request.params);
        return delegations.revoke(id, actorFrom(request, 'console'));
      });

      api.get('/system', async (request, reply) => {
        if (!requirePerm(request, reply, 'admin:system')) return;
        return {
          version: deps.version,
          role: ctx.config.SRM_ROLE,
          nodeVersion: process.version,
          publicUrl: ctx.config.PUBLIC_URL,
          consoleUrl: ctx.config.consoleUrl,
          portalUrl: ctx.config.portalUrl,
          issuer: ctx.config.OIDC_ISSUER,
        };
      });
    },
    { prefix: '/console/api' },
  );
}
