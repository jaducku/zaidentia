import type { AuthInfo, OAuthTokenVerifier } from '@modelcontextprotocol/server';
import { type Db, mcpAccessTokens, systemSettings, users } from '@zaidentia/db';
import { t } from '@zaidentia/shared/i18n';
import { and, count, desc, eq, gt, isNull, lt, or, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { appendAudit } from '../platform/audit.js';
import { randomToken, sha256Hex } from '../platform/crypto.js';
import { DomainError, forbidden, invalidState, notFound } from '../platform/errors.js';
import type { McpAuthInfo } from './access-token.js';
import { loadPrincipal } from './principal.js';
import { TokenRejected, type TokenRejectReason } from './token-rejection.js';

/**
 * Personal access tokens (PAT) for the MCP endpoint (ADR-0021).
 *
 * A PAT is a long random secret prefixed `zsrm_pat_` that a user creates for clients which
 * can send a fixed `Authorization: Bearer` header (Claude Code, the Claude API, scripts).
 * It acts as its owner with the owner's current roles, so disabling the user, removing the
 * `mcp:pat` permission or turning PATs off stops every token immediately. Only the SHA-256
 * of the secret is stored; the secret is shown once, when it is created.
 */
export const PAT_PREFIX = 'zsrm_pat_';
export const PAT_SETTINGS_KEY = 'mcp.pat';
/** Active (unexpired, unrevoked) tokens a single user may hold. */
export const PAT_MAX_ACTIVE_PER_USER = 10;

export const patPolicySchema = z.object({
  enabled: z.boolean(),
  /** Longest lifetime a user may choose, in days. */
  maxDays: z.number().int().min(1).max(730),
  /** Lifetime pre-selected in the console, in days. */
  defaultDays: z.number().int().min(1).max(730),
});
export type PatPolicy = z.infer<typeof patPolicySchema>;
export const DEFAULT_PAT_POLICY: PatPolicy = { enabled: true, maxDays: 365, defaultDays: 90 };

export const patCreateInput = z.object({
  name: z.string().trim().min(1, '이름을 입력하세요').max(60),
  expiresInDays: z.number().int().min(1).max(730),
});
export const patListInput = z.object({
  status: z.enum(['active', 'inactive', 'all']).default('active'),
  q: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export function isPatToken(token: string): boolean {
  return token.startsWith(PAT_PREFIX);
}

export function hashPat(token: string): string {
  return sha256Hex(token);
}

export function generatePat(): { token: string; prefix: string; hash: string } {
  // 32 random bytes → 43 base64url characters (256 bits).
  const token = `${PAT_PREFIX}${randomToken(32)}`;
  return { token, prefix: token.slice(0, PAT_PREFIX.length + 6), hash: hashPat(token) };
}

export type PatStatus = 'active' | 'expired' | 'revoked';

export interface PatView {
  id: string;
  name: string;
  tokenPrefix: string;
  status: PatStatus;
  expiresAt: string;
  createdAt: string;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  revokedAt: string | null;
}

export interface PatAdminView extends PatView {
  userId: string;
  userName: string;
  userEmail: string;
  userStatus: string;
}

type TokenRow = typeof mcpAccessTokens.$inferSelect;

function statusOf(row: Pick<TokenRow, 'revokedAt' | 'expiresAt'>, now = new Date()): PatStatus {
  if (row.revokedAt) return 'revoked';
  if (row.expiresAt <= now) return 'expired';
  return 'active';
}

function viewOf(row: TokenRow): PatView {
  return {
    id: row.id,
    name: row.name,
    tokenPrefix: row.tokenPrefix,
    status: statusOf(row),
    expiresAt: row.expiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    lastUsedIp: row.lastUsedIp ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}

const activeCond = () => and(isNull(mcpAccessTokens.revokedAt), gt(mcpAccessTokens.expiresAt, sql`now()`));

export interface PatActor {
  userId: string;
  clientId?: string | null;
}

export class PatService {
  private policyCache: { value: PatPolicy; at: number } | undefined;

  constructor(
    private readonly db: Db,
    private readonly opts: { policyCacheMs?: number } = {},
  ) {}

  async policy(): Promise<PatPolicy> {
    const ttl = this.opts.policyCacheMs ?? 15_000;
    if (this.policyCache && Date.now() - this.policyCache.at < ttl) return this.policyCache.value;
    const [row] = await this.db
      .select({ value: systemSettings.value })
      .from(systemSettings)
      .where(eq(systemSettings.key, PAT_SETTINGS_KEY))
      .limit(1);
    const parsed = patPolicySchema.safeParse({
      ...DEFAULT_PAT_POLICY,
      ...(row?.value as object | undefined),
    });
    const value = parsed.success ? parsed.data : DEFAULT_PAT_POLICY;
    this.policyCache = { value, at: Date.now() };
    return value;
  }

  async setPolicy(input: PatPolicy, actor: PatActor): Promise<PatPolicy> {
    const value = patPolicySchema.parse(input);
    if (value.defaultDays > value.maxDays) {
      throw new DomainError('VALIDATION', t`기본 유효기간은 최대 유효기간보다 길 수 없습니다`);
    }
    await this.db.transaction(async (tx) => {
      await tx
        .insert(systemSettings)
        .values({ key: PAT_SETTINGS_KEY, value, updatedBy: actor.userId })
        .onConflictDoUpdate({
          target: systemSettings.key,
          set: { value, updatedBy: actor.userId, updatedAt: new Date() },
        });
      await appendAudit(tx, {
        channel: 'console',
        actorType: 'user',
        actorUserId: actor.userId,
        action: 'mcp.pat.policy',
        entityType: 'system_setting',
        entityId: PAT_SETTINGS_KEY,
        summary: value.enabled
          ? t`PAT 정책 변경 (사용 허용, 최대 ${value.maxDays}일)`
          : t`PAT 정책 변경 (사용 중지, 최대 ${value.maxDays}일)`,
        data: value,
      });
    });
    this.policyCache = { value, at: Date.now() };
    return value;
  }

  async listMine(userId: string): Promise<PatView[]> {
    // Own list: every active token plus the last 30 days of expired/revoked ones.
    const since = new Date(Date.now() - 30 * 86_400_000);
    const rows = await this.db
      .select()
      .from(mcpAccessTokens)
      .where(
        and(
          eq(mcpAccessTokens.userId, userId),
          or(activeCond(), gt(mcpAccessTokens.expiresAt, since), gt(mcpAccessTokens.revokedAt, since)),
        ),
      )
      .orderBy(desc(mcpAccessTokens.createdAt))
      .limit(100);
    return rows.map(viewOf);
  }

  async create(
    userId: string,
    input: z.input<typeof patCreateInput>,
    actor: PatActor,
  ): Promise<{ token: string; item: PatView }> {
    const { name, expiresInDays } = patCreateInput.parse(input);
    const policy = await this.policy();
    if (!policy.enabled) throw invalidState(t`관리자가 개인 액세스 토큰 발급을 중지했습니다`);
    if (expiresInDays > policy.maxDays) {
      throw new DomainError('VALIDATION', t`유효기간은 최대 ${policy.maxDays}일까지 정할 수 있습니다`);
    }
    const principal = await loadPrincipal(this.db, userId);
    if (principal?.userType !== 'internal' || !principal.permissions.has('mcp:pat')) {
      throw forbidden(t`개인 액세스 토큰을 발급할 권한이 없습니다 (mcp:pat)`);
    }
    const generated = generatePat();
    const expiresAt = new Date(Date.now() + expiresInDays * 86_400_000);
    const row = await this.db.transaction(async (tx) => {
      // Serialise per user so two parallel requests cannot both pass the active-token limit.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`pat:${userId}`}))`);
      const [active] = await tx
        .select({ n: count() })
        .from(mcpAccessTokens)
        .where(and(eq(mcpAccessTokens.userId, userId), activeCond()));
      if ((active?.n ?? 0) >= PAT_MAX_ACTIVE_PER_USER) {
        throw invalidState(
          t`사용 중인 토큰이 ${PAT_MAX_ACTIVE_PER_USER}개입니다. 쓰지 않는 토큰을 폐기한 뒤 발급하세요`,
        );
      }
      const [inserted] = await tx
        .insert(mcpAccessTokens)
        .values({
          userId,
          name,
          tokenPrefix: generated.prefix,
          tokenHash: generated.hash,
          expiresAt,
          createdBy: actor.userId,
        })
        .returning();
      if (!inserted) throw new Error('token insert returned no row');
      await appendAudit(tx, {
        channel: 'console',
        actorType: 'user',
        actorUserId: actor.userId,
        action: 'mcp.pat.create',
        entityType: 'mcp_access_token',
        entityId: inserted.id,
        summary: t`개인 액세스 토큰 발급: ${name} (${expiresInDays}일)`,
        data: { ownerId: userId, name, tokenPrefix: generated.prefix, expiresAt: expiresAt.toISOString() },
      });
      return inserted;
    });
    return { token: generated.token, item: viewOf(row) };
  }

  /** Revokes a token. `ownerId` restricts it to the caller's own tokens (self-service). */
  async revoke(id: string, actor: PatActor, ownerId?: string): Promise<PatView> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(mcpAccessTokens)
        .where(
          ownerId
            ? and(eq(mcpAccessTokens.id, id), eq(mcpAccessTokens.userId, ownerId))
            : eq(mcpAccessTokens.id, id),
        )
        .limit(1)
        .for('update');
      if (!row) throw notFound(t`토큰`, id);
      if (row.revokedAt) return viewOf(row);
      const [updated] = await tx
        .update(mcpAccessTokens)
        .set({ revokedAt: new Date(), revokedBy: actor.userId })
        .where(eq(mcpAccessTokens.id, id))
        .returning();
      await appendAudit(tx, {
        channel: 'console',
        actorType: 'user',
        actorUserId: actor.userId,
        action: 'mcp.pat.revoke',
        entityType: 'mcp_access_token',
        entityId: id,
        summary: ownerId
          ? t`개인 액세스 토큰 폐기: ${row.name}`
          : t`개인 액세스 토큰 폐기: ${row.name} (관리자)`,
        data: { ownerId: row.userId, name: row.name, tokenPrefix: row.tokenPrefix },
      });
      return viewOf(updated ?? row);
    });
  }

  async listAll(
    input: z.input<typeof patListInput>,
  ): Promise<{ items: PatAdminView[]; summary: PatSummary }> {
    const { status, q, limit } = patListInput.parse(input);
    const conds: SQL[] = [];
    if (status === 'active') conds.push(activeCond() as SQL);
    if (status === 'inactive') {
      conds.push(
        or(sql`${mcpAccessTokens.revokedAt} is not null`, lt(mcpAccessTokens.expiresAt, sql`now()`)) as SQL,
      );
    }
    if (q) {
      const like = `%${q}%`;
      conds.push(
        sql`(${users.name} ilike ${like} or ${users.email} ilike ${like} or ${mcpAccessTokens.name} ilike ${like} or ${mcpAccessTokens.tokenPrefix} ilike ${like})`,
      );
    }
    const rows = await this.db
      .select({
        token: mcpAccessTokens,
        userName: users.name,
        userEmail: users.email,
        userStatus: users.status,
      })
      .from(mcpAccessTokens)
      .innerJoin(users, eq(users.id, mcpAccessTokens.userId))
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(mcpAccessTokens.createdAt))
      .limit(limit);
    return {
      items: rows.map((r) => ({
        ...viewOf(r.token),
        userId: r.token.userId,
        userName: r.userName,
        userEmail: r.userEmail,
        userStatus: r.userStatus,
      })),
      summary: await this.summary(),
    };
  }

  async summary(): Promise<PatSummary> {
    const [row] = await this.db.execute<{
      active: number;
      owners: number;
      used_7d: number;
      expiring_14d: number;
      never_used: number;
    }>(sql`
      select count(*)::int as active,
             count(distinct user_id)::int as owners,
             count(*) filter (where last_used_at >= now() - interval '7 days')::int as used_7d,
             count(*) filter (where expires_at < now() + interval '14 days')::int as expiring_14d,
             count(*) filter (where last_used_at is null)::int as never_used
        from mcp_access_tokens
       where revoked_at is null and expires_at > now()`);
    return {
      active: row?.active ?? 0,
      owners: row?.owners ?? 0,
      usedLast7d: row?.used_7d ?? 0,
      expiringIn14d: row?.expiring_14d ?? 0,
      neverUsed: row?.never_used ?? 0,
    };
  }
}

export interface PatSummary {
  active: number;
  owners: number;
  usedLast7d: number;
  expiringIn14d: number;
  neverUsed: number;
}

const LAST_USED_GRANULARITY_MS = 60_000;

/**
 * Verifies `zsrm_pat_` bearer tokens. Rejections use the same `invalid_token` error as the
 * OAuth path so clients re-authenticate; the message says why for the console's traffic log.
 */
export function createPatVerifier(opts: {
  db: Db;
  service: PatService;
  resourceUrl: string;
}): OAuthTokenVerifier & { verifyPat(token: string, ip?: string): Promise<McpAuthInfo> } {
  const reject = (message: string, reason: TokenRejectReason = 'pat_invalid'): never => {
    throw new TokenRejected(reason, message);
  };

  async function verifyPat(token: string, ip?: string): Promise<McpAuthInfo> {
    if (!isPatToken(token) || token.length > 200) reject('invalid token');
    const policy = await opts.service.policy();
    if (!policy.enabled) reject('personal access tokens are disabled', 'pat_disabled');
    const [row] = await opts.db
      .select({ token: mcpAccessTokens, userStatus: users.status, userType: users.userType })
      .from(mcpAccessTokens)
      .innerJoin(users, eq(users.id, mcpAccessTokens.userId))
      .where(eq(mcpAccessTokens.tokenHash, hashPat(token)))
      .limit(1);
    if (!row) return reject('invalid token');
    const status = statusOf(row.token);
    if (status === 'revoked') reject('token revoked', 'pat_revoked');
    if (status === 'expired') reject('token expired', 'pat_expired');
    if (row.userType !== 'internal') reject('MCP access is limited to internal users', 'user_not_internal');
    if (row.userStatus !== 'active') reject('user disabled', 'user_disabled');
    const principal = await loadPrincipal(opts.db, row.token.userId);
    if (!principal?.permissions.has('mcp:pat'))
      reject('user is no longer allowed to use personal access tokens', 'pat_not_permitted');

    const last = row.token.lastUsedAt?.getTime() ?? 0;
    if (Date.now() - last > LAST_USED_GRANULARITY_MS) {
      void opts.db
        .update(mcpAccessTokens)
        .set({ lastUsedAt: new Date(), lastUsedIp: ip?.slice(0, 64) ?? null })
        .where(eq(mcpAccessTokens.id, row.token.id))
        .catch(() => undefined);
    }

    return {
      token,
      clientId: `pat:${row.token.tokenPrefix}`,
      scopes: [],
      expiresAt: Math.floor(row.token.expiresAt.getTime() / 1000),
      resource: new URL(opts.resourceUrl),
      extra: {
        userId: row.token.userId,
        subject: `pat:${row.token.id}`,
        authMethod: 'pat',
        tokenId: row.token.id,
      },
    };
  }

  return {
    verifyPat,
    verifyAccessToken: (token: string): Promise<AuthInfo> => verifyPat(token),
  };
}

/** OAuth access tokens and PATs on one endpoint: the `zsrm_pat_` prefix picks the verifier. */
export function combineVerifiers(oauth: OAuthTokenVerifier, pat: OAuthTokenVerifier): OAuthTokenVerifier {
  return {
    verifyAccessToken: (token: string) =>
      isPatToken(token) ? pat.verifyAccessToken(token) : oauth.verifyAccessToken(token),
  };
}
