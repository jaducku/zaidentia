import { LOCALES } from '@zaidentia/shared/i18n';
import { z } from 'zod';

const csv = (fallback: string[]) =>
  z
    .string()
    .optional()
    .transform((v) =>
      v === undefined || v.trim() === ''
        ? fallback
        : v
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
    );

const bool = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((v) =>
      v === undefined || v === '' ? fallback : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()),
    );

export const ROLES = ['all', 'mcp', 'portal', 'console', 'worker'] as const;
export type ServerRole = (typeof ROLES)[number];

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SRM_ROLE: z.enum(ROLES).default('all'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  /** Public origin of the MCP endpoint + OAuth issuer, e.g. https://srm.example.com */
  PUBLIC_URL: z.url(),
  PORTAL_URL: z.url().optional(),
  CONSOLE_URL: z.url().optional(),

  DATABASE_URL: z.string().min(1),
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(200).default(10),
  REDIS_URL: z.string().min(1),

  /** Root secret for cookie signing and field encryption. 32+ chars. Rotate with care. */
  APP_SECRET: z.string().min(32, 'APP_SECRET must be at least 32 characters'),

  TRUST_PROXY: bool(true),
  RUN_MIGRATIONS_ON_START: bool(true),
  /** Run BullMQ workers inside the web process (single-process installs). */
  EMBEDDED_WORKER: bool(false),
  /** Load demo suppliers/items on startup when the database has no suppliers (evaluation installs). */
  SEED_DEMO_ON_START: bool(false),
  /**
   * Demo installs only (with SEED_DEMO_ON_START): a new value empties the database once at the
   * next start so the demo is seeded again, e.g. after changing DEFAULT_LOCALE. Unset to keep data.
   */
  DEMO_RESET: z.string().trim().min(1).optional(),

  /**
   * OpenID Connect issuer that authenticates every person (Keycloak realm or Okta
   * authorization server), e.g. https://sso.example.com/realms/zaidentia
   */
  OIDC_ISSUER: z.url(),
  /** `aud` value MCP access tokens must carry. Defaults to `${PUBLIC_URL}/mcp`. */
  MCP_TOKEN_AUDIENCE: z.string().optional(),
  /** Optional scope MCP access tokens must carry (e.g. `srm`). */
  MCP_REQUIRED_SCOPE: z.string().optional(),
  /** Scopes advertised to MCP clients in Protected Resource Metadata (clients request these). */
  MCP_ADVERTISED_SCOPES: csv(['srm']),
  /** Days of MCP request traffic kept for the console's observability page (ADR-0020). */
  MCP_TRAFFIC_RETENTION_DAYS: z.coerce.number().int().min(1).max(400).default(30),
  /** Signing algorithms accepted for access tokens. */
  OIDC_ALLOWED_ALGS: csv(['RS256', 'ES256', 'PS256']),

  CONSOLE_OIDC_CLIENT_ID: z.string().default('srm-console'),
  CONSOLE_OIDC_CLIENT_SECRET: z.string().optional(),

  /** Identity provider admin integration for user provisioning: keycloak | none */
  IDP_ADMIN: z.enum(['keycloak', 'none']).default('none'),
  /** Service-account client with realm-management manage-users (Keycloak). */
  IDP_ADMIN_CLIENT_ID: z.string().optional(),
  IDP_ADMIN_CLIENT_SECRET: z.string().optional(),

  /** Keycloak realm auto-configuration (CLI `idp:keycloak-setup`, or on start). */
  KEYCLOAK_SETUP_ON_START: bool(false),
  /** Base URL used for admin calls; defaults to the issuer's origin. */
  KEYCLOAK_URL: z.url().optional(),
  KEYCLOAK_ADMIN_USER: z.string().optional(),
  KEYCLOAK_ADMIN_PASSWORD: z.string().optional(),
  KEYCLOAK_TRUSTED_HOSTS: csv(['claude.ai', 'claude.com', 'chatgpt.com']),
  /**
   * Realm login theme. `zaidentia` needs the theme baked into the Keycloak image
   * (infra/keycloak/Dockerfile). Unset leaves the realm's current theme alone.
   */
  KEYCLOAK_LOGIN_THEME: z
    .string()
    .regex(/^[a-zA-Z0-9._-]+$/)
    .optional(),
  /**
   * Internal users (Keycloak): MFA is optional by default (enrolled in the console's
   * Sign-in security, ADR-0028). When on, every user must enroll an authenticator app.
   */
  KEYCLOAK_MFA_REQUIRED: bool(false),
  /** Temporary password for INITIAL_ADMIN_EMAIL at Keycloak (must be changed at first login). */
  KEYCLOAK_INITIAL_ADMIN_PASSWORD: z.string().min(12).optional(),

  /**
   * Supplier portal: suppliers sign in with SRM-managed ID/password. TOTP (authenticator app)
   * is optional by default: users enroll it in their account settings and are reminded at every
   * sign-in until they do. When this is on, it is enrolled at first login and always required.
   */
  PORTAL_MFA_REQUIRED: bool(false),
  /** Failed sign-ins (password or OTP) before the portal account is locked. */
  PORTAL_LOCKOUT_THRESHOLD: z.coerce.number().int().min(3).max(20).default(5),
  PORTAL_LOCKOUT_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  /** Issuer label shown in authenticator apps. */
  PORTAL_TOTP_ISSUER: z.string().default('Zaidentia SRM'),

  /** Where uploaded files are kept: `db` (PostgreSQL, default; backed up with the database) or `fs`. */
  FILE_STORAGE: z.enum(['db', 'fs']).default('db'),
  /** Directory for FILE_STORAGE=fs (a persistent volume shared by all replicas). */
  FILE_STORAGE_DIR: z.string().optional(),
  FILE_MAX_MB: z.coerce.number().int().min(1).max(100).default(20),

  /** Outgoing mail, e.g. smtp://user:pass@mail.example.com:587 (smtps:// for implicit TLS). Unset: no mail is sent. */
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().default('Zaidentia SRM <no-reply@localhost>'),

  /** Legal name of the buying company: party "갑" in contracts and the sender in supplier mails. */
  COMPANY_NAME: z.string().trim().min(1).default('(주)발주사'), // i18n-ignore: company legal name (installation data)

  /**
   * Language for new accounts, and for screens and mail when nobody's preference is known
   * (ko | en). Each user can change their own language (ADR-0027).
   */
  DEFAULT_LOCALE: z.enum(LOCALES).default('ko'),

  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(12),

  /** Bootstrap: this email becomes system_admin on first boot (must exist at the IdP). */
  INITIAL_ADMIN_EMAIL: z.email().optional(),
  INITIAL_ADMIN_NAME: z.string().default('시스템 관리자'), // i18n-ignore: stored user name (data)

  /** Directory holding built SPAs (console, portal) and MCP App views (mcp-ui). */
  STATIC_ROOT: z.string().optional(),
  /** Directory holding SQL migrations. */
  MIGRATIONS_DIR: z.string().optional(),
});

export type Env = z.infer<typeof envSchema>;

export interface AppConfig extends Env {
  mcpResourceUrl: string;
  mcpTokenAudience: string;
  consoleUrl: string;
  portalUrl: string;
  isProduction: boolean;
}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid configuration:\n${issues}`);
  }
  const env = parsed.data;
  const publicUrl = env.PUBLIC_URL.replace(/\/+$/, '');
  const trim = (u: string | undefined) => (u ?? publicUrl).replace(/\/+$/, '');
  return {
    ...env,
    PUBLIC_URL: publicUrl,
    OIDC_ISSUER: env.OIDC_ISSUER.replace(/\/+$/, ''),
    mcpResourceUrl: `${publicUrl}/mcp`,
    mcpTokenAudience: env.MCP_TOKEN_AUDIENCE ?? `${publicUrl}/mcp`,
    consoleUrl: trim(env.CONSOLE_URL),
    portalUrl: trim(env.PORTAL_URL),
    isProduction: env.NODE_ENV === 'production',
  };
}
