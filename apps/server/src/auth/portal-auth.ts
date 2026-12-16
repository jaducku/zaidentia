import { type Db, portalCredentials, users } from '@zaidentia/db';
import { t } from '@zaidentia/shared/i18n';
import { and, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { decryptField, encryptField } from '../platform/crypto.js';
import { DomainError, isUniqueViolation } from '../platform/errors.js';
import {
  burnPasswordCheck,
  generateTemporaryPassword,
  hashPassword,
  passwordPolicyViolation,
  verifyPassword,
} from './password.js';
import { generateTotpSecret, otpauthUri, verifyTotp } from './totp.js';

/** What the browser must do next to finish signing in. */
export type PortalNext = 'totp' | 'change_password' | 'setup_totp' | 'done';

/** Server-side state of a sign-in in progress (kept in Redis, keyed by an httpOnly cookie). */
export interface PendingLogin {
  userId: string;
  loginId: string;
  totpVerified: boolean;
  /** Secret offered during enrollment, persisted only once a code from it is confirmed. */
  setupSecret?: string;
}

export type LoginResult =
  | { ok: true; pending: PendingLogin }
  | { ok: false; reason: 'invalid' | 'locked' | 'disabled'; userId?: string };

export interface PortalAuthOptions {
  totpKey: Buffer;
  mfaRequired: boolean;
  lockoutThreshold: number;
  lockoutMinutes: number;
  totpIssuer: string;
}

const PASSWORD_HISTORY = 5;
export const normalizeLoginId = (v: string) => v.trim().toLowerCase();

/**
 * Supplier-portal credentials: SRM-managed ID/password with scrypt hashes, account lockout,
 * password history and TOTP. Internal users never authenticate here (they use the IdP).
 */
export class PortalAuthService {
  constructor(
    private readonly db: Db,
    private readonly opts: PortalAuthOptions,
  ) {}

  get mfaRequired() {
    return this.opts.mfaRequired;
  }

  async login(loginIdInput: string, password: string): Promise<LoginResult> {
    const loginId = normalizeLoginId(loginIdInput);
    const [row] = await this.db
      .select({ cred: portalCredentials, status: users.status, userType: users.userType })
      .from(portalCredentials)
      .innerJoin(users, eq(users.id, portalCredentials.userId))
      .where(eq(portalCredentials.loginId, loginId))
      .limit(1);
    if (row?.userType !== 'supplier') {
      await burnPasswordCheck(password);
      return { ok: false, reason: 'invalid' };
    }
    const { cred } = row;
    if (cred.lockedUntil && cred.lockedUntil > new Date()) {
      await burnPasswordCheck(password);
      return { ok: false, reason: 'locked', userId: cred.userId };
    }
    if (!(await verifyPassword(password, cred.passwordHash))) {
      const locked = await this.registerFailure(cred.userId);
      return { ok: false, reason: locked ? 'locked' : 'invalid', userId: cred.userId };
    }
    if (row.status !== 'active') return { ok: false, reason: 'disabled', userId: cred.userId };
    await this.db
      .update(portalCredentials)
      .set({ failedAttempts: 0, lockedUntil: null })
      .where(eq(portalCredentials.userId, cred.userId));
    return { ok: true, pending: { userId: cred.userId, loginId, totpVerified: false } };
  }

  /** Counts a failed password/OTP attempt; returns true when this attempt locked the account. */
  private async registerFailure(userId: string): Promise<boolean> {
    const threshold = this.opts.lockoutThreshold;
    const [r] = await this.db
      .update(portalCredentials)
      .set({
        failedAttempts: sql`case when ${portalCredentials.failedAttempts} + 1 >= ${threshold} then 0 else ${portalCredentials.failedAttempts} + 1 end`,
        lockedUntil: sql`case when ${portalCredentials.failedAttempts} + 1 >= ${threshold} then now() + make_interval(mins => ${this.opts.lockoutMinutes}) else ${portalCredentials.lockedUntil} end`,
      })
      .where(eq(portalCredentials.userId, userId))
      .returning({ lockedUntil: portalCredentials.lockedUntil });
    return !!r?.lockedUntil && r.lockedUntil > new Date();
  }

  async next(pending: PendingLogin): Promise<PortalNext> {
    const cred = await this.credential(pending.userId);
    if (!cred) throw new DomainError('UNAUTHENTICATED', t`로그인 정보가 없습니다.`);
    // An enrolled second factor is checked before anything else (also before a forced
    // password change), so a leaked password alone never gets past this point.
    if (cred.totpEnabledAt && !pending.totpVerified) return 'totp';
    if (cred.mustChangePassword) return 'change_password';
    if (this.opts.mfaRequired && !cred.totpEnabledAt) return 'setup_totp';
    return 'done';
  }

  async verifyTotp(pending: PendingLogin, code: string): Promise<'ok' | 'invalid' | 'locked'> {
    const cred = await this.credential(pending.userId);
    if (!cred?.totpSecretEnc) return 'invalid';
    if (cred.lockedUntil && cred.lockedUntil > new Date()) return 'locked';
    const secret = decryptField(this.opts.totpKey, cred.totpSecretEnc);
    const step = verifyTotp(secret, code.trim(), { lastStep: cred.totpLastStep });
    if (step === null) return (await this.registerFailure(pending.userId)) ? 'locked' : 'invalid';
    // Conditional update: two concurrent requests with the same code cannot both succeed.
    const [won] = await this.db
      .update(portalCredentials)
      .set({ totpLastStep: step, failedAttempts: 0 })
      .where(
        and(
          eq(portalCredentials.userId, pending.userId),
          or(isNull(portalCredentials.totpLastStep), lt(portalCredentials.totpLastStep, step)),
        ),
      )
      .returning({ userId: portalCredentials.userId });
    if (!won) return 'invalid';
    pending.totpVerified = true;
    return 'ok';
  }

  /** Starts (or resumes) authenticator enrollment for a pending sign-in. */
  beginTotpSetup(pending: PendingLogin): { secret: string; otpauthUri: string } {
    pending.setupSecret ??= generateTotpSecret();
    return {
      secret: pending.setupSecret,
      otpauthUri: otpauthUri(pending.setupSecret, pending.loginId, this.opts.totpIssuer),
    };
  }

  async confirmTotpSetup(pending: PendingLogin, code: string): Promise<boolean> {
    if (!pending.setupSecret) return false;
    if (!(await this.enrollTotp(pending.userId, pending.setupSecret, code))) return false;
    delete pending.setupSecret;
    pending.totpVerified = true;
    return true;
  }

  // ---------- self-service second factor (account settings) ----------

  /**
   * Authenticator enrollment for a signed-in user: a fresh secret, or the one already offered.
   * Saved only once a code is confirmed with `enrollTotp`.
   */
  totpEnrollment(loginId: string, secret = generateTotpSecret()): { secret: string; otpauthUri: string } {
    return { secret, otpauthUri: otpauthUri(secret, loginId, this.opts.totpIssuer) };
  }

  /** Saves `secret` as the user's authenticator once `code` proves the app holds it. */
  async enrollTotp(userId: string, secret: string, code: string): Promise<boolean> {
    const step = verifyTotp(secret, code.trim());
    if (step === null) return false;
    const [updated] = await this.db
      .update(portalCredentials)
      .set({
        totpSecretEnc: encryptField(this.opts.totpKey, secret),
        totpEnabledAt: new Date(),
        totpLastStep: step,
      })
      .where(and(eq(portalCredentials.userId, userId), isNull(portalCredentials.totpEnabledAt)))
      .returning({ userId: portalCredentials.userId });
    return !!updated;
  }

  /**
   * Turns the second factor off at the user's own request, proven with a current code.
   * Not allowed while the installation requires MFA for every supplier.
   */
  async disableTotp(userId: string, code: string): Promise<'ok' | 'invalid' | 'locked' | 'required'> {
    if (this.opts.mfaRequired) return 'required';
    const cred = await this.credential(userId);
    if (!cred?.totpSecretEnc) return 'invalid';
    if (cred.lockedUntil && cred.lockedUntil > new Date()) return 'locked';
    const secret = decryptField(this.opts.totpKey, cred.totpSecretEnc);
    const step = verifyTotp(secret, code.trim(), { lastStep: cred.totpLastStep });
    if (step === null) return (await this.registerFailure(userId)) ? 'locked' : 'invalid';
    await this.resetTotp(userId);
    return 'ok';
  }

  /**
   * Sets a new password chosen by the user. `current` is required when changing from an
   * authenticated session; during a forced change the sign-in already proved the old one.
   */
  async changePassword(userId: string, newPassword: string, current?: string): Promise<void> {
    const cred = await this.credential(userId);
    if (!cred) throw new DomainError('NOT_FOUND', t`포털 계정이 없습니다.`);
    if (current !== undefined && !(await verifyPassword(current, cred.passwordHash))) {
      throw new DomainError('VALIDATION', t`현재 비밀번호가 올바르지 않습니다.`);
    }
    const violation = passwordPolicyViolation(newPassword, cred.loginId);
    if (violation) throw new DomainError('VALIDATION', violation);
    for (const old of [cred.passwordHash, ...cred.passwordHistory]) {
      if (await verifyPassword(newPassword, old)) {
        throw new DomainError(
          'VALIDATION',
          t`최근 ${PASSWORD_HISTORY}회 이내에 사용한 비밀번호는 다시 쓸 수 없습니다.`,
        );
      }
    }
    await this.db
      .update(portalCredentials)
      .set({
        passwordHash: await hashPassword(newPassword),
        passwordHistory: [cred.passwordHash, ...cred.passwordHistory].slice(0, PASSWORD_HISTORY - 1),
        mustChangePassword: false,
        passwordChangedAt: new Date(),
      })
      .where(eq(portalCredentials.userId, userId));
  }

  async markLoggedIn(userId: string): Promise<void> {
    await this.db
      .update(portalCredentials)
      .set({ lastLoginAt: new Date() })
      .where(eq(portalCredentials.userId, userId));
  }

  // ---------- administration (console) ----------

  /**
   * Creates the portal account, or replaces its password, with a one-time temporary password
   * that must be changed at the next sign-in. Clears any lockout.
   */
  async issueTemporaryPassword(
    userId: string,
    loginIdInput?: string,
  ): Promise<{ loginId: string; temporaryPassword: string }> {
    const existing = await this.credential(userId);
    const loginId = normalizeLoginId(loginIdInput ?? existing?.loginId ?? (await this.emailOf(userId)));
    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await hashPassword(temporaryPassword);
    try {
      if (existing) {
        await this.db
          .update(portalCredentials)
          .set({
            loginId,
            passwordHash,
            passwordHistory: [existing.passwordHash, ...existing.passwordHistory].slice(
              0,
              PASSWORD_HISTORY - 1,
            ),
            mustChangePassword: true,
            passwordChangedAt: new Date(),
            failedAttempts: 0,
            lockedUntil: null,
          })
          .where(eq(portalCredentials.userId, userId));
      } else {
        await this.db
          .insert(portalCredentials)
          .values({ userId, loginId, passwordHash, mustChangePassword: true });
      }
    } catch (err) {
      if (isUniqueViolation(err, 'portal_credentials_login_id_uq'))
        throw new DomainError('CONFLICT', t`이미 사용 중인 로그인 ID입니다: ${loginId}`);
      throw err;
    }
    return { loginId, temporaryPassword };
  }

  /** Removes the authenticator; the user enrolls a new one at the next sign-in. */
  async resetTotp(userId: string): Promise<boolean> {
    const rows = await this.db
      .update(portalCredentials)
      .set({ totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null })
      .where(eq(portalCredentials.userId, userId))
      .returning({ userId: portalCredentials.userId });
    return rows.length > 0;
  }

  async unlock(userId: string): Promise<boolean> {
    const rows = await this.db
      .update(portalCredentials)
      .set({ failedAttempts: 0, lockedUntil: null })
      .where(eq(portalCredentials.userId, userId))
      .returning({ userId: portalCredentials.userId });
    return rows.length > 0;
  }

  /** Account state for the console's user list. */
  async statusOf(userIds: string[]) {
    if (!userIds.length) return new Map<string, PortalAccountStatus>();
    const rows = await this.db
      .select({
        userId: portalCredentials.userId,
        loginId: portalCredentials.loginId,
        mustChangePassword: portalCredentials.mustChangePassword,
        totpEnabled: sql<boolean>`${portalCredentials.totpEnabledAt} is not null`,
        locked: sql<boolean>`coalesce(${portalCredentials.lockedUntil} > now(), false)`,
        lastLoginAt: portalCredentials.lastLoginAt,
      })
      .from(portalCredentials)
      .where(inArray(portalCredentials.userId, userIds));
    return new Map(rows.map(({ userId, ...s }) => [userId, s]));
  }

  private async credential(userId: string) {
    const [cred] = await this.db
      .select()
      .from(portalCredentials)
      .where(eq(portalCredentials.userId, userId))
      .limit(1);
    return cred;
  }

  private async emailOf(userId: string): Promise<string> {
    const [u] = await this.db.select({ email: users.email }).from(users).where(eq(users.id, userId));
    if (!u) throw new DomainError('NOT_FOUND', t`사용자를 찾을 수 없습니다: ${userId}`);
    return u.email;
  }
}

export interface PortalAccountStatus {
  loginId: string;
  mustChangePassword: boolean;
  totpEnabled: boolean;
  locked: boolean;
  lastLoginAt: Date | null;
}
