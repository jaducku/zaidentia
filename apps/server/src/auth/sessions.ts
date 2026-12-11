import { type Db, sessions } from '@zaidentia/db';
import { and, eq, gt, lt } from 'drizzle-orm';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { randomToken, sha256Hex } from '../platform/crypto.js';

export type SessionApp = 'console' | 'portal';

export const cookieName = (app: SessionApp) => `zsrm_${app}`;

export interface SessionRecord {
  id: string;
  userId: string;
  idTokenHint: string | null;
}

export class SessionStore {
  constructor(
    private readonly db: Db,
    private readonly ttlHours: number,
    private readonly secureCookies: boolean,
  ) {}

  async create(
    reply: FastifyReply,
    app: SessionApp,
    userId: string,
    meta: { ip?: string; userAgent?: string; idTokenHint?: string },
  ): Promise<void> {
    const token = randomToken(32);
    const expiresAt = new Date(Date.now() + this.ttlHours * 3600_000);
    await this.db.insert(sessions).values({
      id: sha256Hex(token),
      userId,
      app,
      expiresAt,
      idTokenHint: meta.idTokenHint ?? null,
      ip: meta.ip,
      userAgent: meta.userAgent?.slice(0, 300),
    });
    reply.setCookie(cookieName(app), token, {
      path: `/${app}`,
      httpOnly: true,
      secure: this.secureCookies,
      sameSite: 'lax',
      expires: expiresAt,
      signed: true,
    });
  }

  async read(request: FastifyRequest, app: SessionApp): Promise<SessionRecord | null> {
    const raw = request.cookies[cookieName(app)];
    if (!raw) return null;
    const unsigned = request.unsignCookie(raw);
    if (!unsigned.valid || !unsigned.value) return null;
    const id = sha256Hex(unsigned.value);
    const [row] = await this.db
      .select({ id: sessions.id, userId: sessions.userId, idTokenHint: sessions.idTokenHint })
      .from(sessions)
      .where(and(eq(sessions.id, id), eq(sessions.app, app), gt(sessions.expiresAt, new Date())))
      .limit(1);
    if (!row) return null;
    void this.db
      .update(sessions)
      .set({ lastSeenAt: new Date() })
      .where(eq(sessions.id, id))
      .catch(() => {});
    return row;
  }

  async destroy(request: FastifyRequest, reply: FastifyReply, app: SessionApp): Promise<void> {
    const raw = request.cookies[cookieName(app)];
    if (raw) {
      const unsigned = request.unsignCookie(raw);
      if (unsigned.valid && unsigned.value) {
        await this.db.delete(sessions).where(eq(sessions.id, sha256Hex(unsigned.value)));
      }
    }
    reply.clearCookie(cookieName(app), { path: `/${app}` });
  }

  async destroyAllForUser(userId: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.userId, userId));
  }

  async purgeExpired(): Promise<number> {
    const rows = await this.db
      .delete(sessions)
      .where(lt(sessions.expiresAt, new Date()))
      .returning({ id: sessions.id });
    return rows.length;
  }
}
