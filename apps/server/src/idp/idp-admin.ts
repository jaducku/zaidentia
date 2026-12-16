import { randomBytes } from 'node:crypto';
import type { OidcDiscovery } from '../auth/oidc.js';
import type { AppConfig } from '../config.js';
import type { Logger } from '../logger.js';

export interface ProvisionResult {
  status: 'created' | 'exists' | 'skipped';
  subject?: string;
  /** One-time temporary password (shown once to the administrator). */
  temporaryPassword?: string;
}

/** Account lifecycle at the identity provider, driven by the admin console. */
export interface IdpAdmin {
  readonly provider: 'keycloak' | 'none';
  provisionUser(input: {
    email: string;
    name: string;
    userType: 'internal' | 'supplier';
  }): Promise<ProvisionResult>;
  setEnabled(email: string, enabled: boolean): Promise<void>;
  resetPassword(email: string): Promise<{ temporaryPassword: string } | null>;
  /**
   * Whether the user has enrolled an authenticator app (OTP) at the IdP; null when this
   * cannot be known (no IdP administration, or the user is not at the IdP).
   */
  otpEnrolled(email: string): Promise<boolean | null>;
}

export const noopIdpAdmin: IdpAdmin = {
  provider: 'none',
  async provisionUser() {
    return { status: 'skipped' };
  },
  async setEnabled() {},
  async resetPassword() {
    return null;
  },
  async otpEnrolled() {
    return null;
  },
};

function temporaryPassword(): string {
  // 16 chars from an unambiguous alphabet + guaranteed class mix.
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = randomBytes(16);
  const body = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
  return `${body}#9a`;
}

/** Keycloak Admin REST API via a service-account client (client credentials). */
export class KeycloakIdpAdmin implements IdpAdmin {
  readonly provider = 'keycloak' as const;
  private token?: { value: string; expires: number };

  constructor(
    private readonly config: Pick<
      AppConfig,
      'OIDC_ISSUER' | 'IDP_ADMIN_CLIENT_ID' | 'IDP_ADMIN_CLIENT_SECRET' | 'KEYCLOAK_MFA_REQUIRED'
    >,
    private readonly discovery: OidcDiscovery,
    private readonly logger: Logger,
  ) {
    if (!config.IDP_ADMIN_CLIENT_ID || !config.IDP_ADMIN_CLIENT_SECRET) {
      throw new Error('IDP_ADMIN=keycloak requires IDP_ADMIN_CLIENT_ID and IDP_ADMIN_CLIENT_SECRET');
    }
  }

  private get adminBase(): string {
    // https://host/realms/<realm>  →  https://host/admin/realms/<realm>
    return this.config.OIDC_ISSUER.replace(/\/realms\//, '/admin/realms/');
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expires > Date.now() + 10_000) return this.token.value;
    const meta = await this.discovery.getMetadata();
    const res = await fetch(meta.token_endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: this.config.IDP_ADMIN_CLIENT_ID!,
        client_secret: this.config.IDP_ADMIN_CLIENT_SECRET!,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Keycloak admin token request failed: ${res.status}`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    this.token = { value: body.access_token, expires: Date.now() + body.expires_in * 1000 };
    return body.access_token;
  }

  private async api(path: string, init: RequestInit = {}): Promise<Response> {
    const res = await fetch(`${this.adminBase}${path}`, {
      ...init,
      headers: {
        authorization: `Bearer ${await this.accessToken()}`,
        'content-type': 'application/json',
        ...init.headers,
      },
      signal: AbortSignal.timeout(10_000),
    });
    return res;
  }

  private async findByEmail(email: string): Promise<{ id: string } | undefined> {
    const res = await this.api(`/users?email=${encodeURIComponent(email)}&exact=true`);
    if (!res.ok) throw new Error(`Keycloak user lookup failed: ${res.status}`);
    const list = (await res.json()) as Array<{ id: string }>;
    return list[0];
  }

  async provisionUser(input: {
    email: string;
    name: string;
    userType: 'internal' | 'supplier';
  }): Promise<ProvisionResult> {
    const existing = await this.findByEmail(input.email);
    if (existing) return { status: 'exists', subject: existing.id };
    const password = temporaryPassword();
    const res = await this.api('/users', {
      method: 'POST',
      body: JSON.stringify({
        username: input.email,
        email: input.email,
        firstName: input.name,
        enabled: true,
        emailVerified: true,
        // MFA is optional unless required: users enroll an authenticator in their own settings.
        requiredActions: this.config.KEYCLOAK_MFA_REQUIRED
          ? ['UPDATE_PASSWORD', 'CONFIGURE_TOTP']
          : ['UPDATE_PASSWORD'],
        credentials: [{ type: 'password', value: password, temporary: true }],
      }),
    });
    if (res.status === 409) return { status: 'exists' };
    if (!res.ok) throw new Error(`Keycloak user creation failed: ${res.status} ${await res.text()}`);
    const subject = res.headers.get('location')?.split('/').pop();
    this.logger.info({ email: input.email }, 'provisioned user at Keycloak');
    return { status: 'created', ...(subject ? { subject } : {}), temporaryPassword: password };
  }

  async setEnabled(email: string, enabled: boolean): Promise<void> {
    const user = await this.findByEmail(email);
    if (!user) return;
    const res = await this.api(`/users/${user.id}`, { method: 'PUT', body: JSON.stringify({ enabled }) });
    if (!res.ok) throw new Error(`Keycloak user update failed: ${res.status}`);
    if (!enabled) await this.api(`/users/${user.id}/logout`, { method: 'POST' });
  }

  async resetPassword(email: string): Promise<{ temporaryPassword: string } | null> {
    const user = await this.findByEmail(email);
    if (!user) return null;
    const password = temporaryPassword();
    const res = await this.api(`/users/${user.id}/reset-password`, {
      method: 'PUT',
      body: JSON.stringify({ type: 'password', value: password, temporary: true }),
    });
    if (!res.ok) throw new Error(`Keycloak password reset failed: ${res.status}`);
    return { temporaryPassword: password };
  }

  async otpEnrolled(email: string): Promise<boolean | null> {
    const user = await this.findByEmail(email);
    if (!user) return null;
    const res = await this.api(`/users/${user.id}/credentials`);
    if (!res.ok) throw new Error(`Keycloak credential lookup failed: ${res.status}`);
    const list = (await res.json()) as Array<{ type: string }>;
    return list.some((c) => c.type === 'otp');
  }
}

export function createIdpAdmin(config: AppConfig, discovery: OidcDiscovery, logger: Logger): IdpAdmin {
  return config.IDP_ADMIN === 'keycloak' ? new KeycloakIdpAdmin(config, discovery, logger) : noopIdpAdmin;
}
