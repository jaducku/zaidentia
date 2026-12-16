import type { Logger } from '../logger.js';

export interface KeycloakSetupOptions {
  /** Keycloak base URL, e.g. https://sso.example.com */
  baseUrl: string;
  realm: string;
  adminUser: string;
  adminPassword: string;
  /** `aud` the MCP server expects in access tokens. */
  mcpAudience: string;
  /** Redirect-URI hosts dynamically registered MCP clients may use (Claude, ChatGPT). */
  trustedHosts: string[];
  /** Every user must enroll an authenticator app (otherwise MFA is optional, ADR-0028). */
  mfaRequired: boolean;
  /** Realm login theme (e.g. `zaidentia`); left unchanged when undefined. */
  loginTheme?: string | undefined;
  console: { clientId: string; secret: string; baseUrl: string };
  admin: { clientId: string; secret: string };
  initialUser?: { email: string; name: string; temporaryPassword: string } | undefined;
}

const CRP_TYPE = 'org.keycloak.services.clientregistration.policy.ClientRegistrationPolicy';

/**
 * Idempotently configures a Keycloak realm for Zaidentia SRM:
 *  - realm security settings (brute-force protection, password policy, optional OTP)
 *  - `srm` client scope that stamps the MCP audience into access tokens (default for all clients)
 *  - anonymous Dynamic Client Registration limited to trusted redirect hosts (Claude / ChatGPT)
 *  - a confidential web client for the admin console (suppliers use SRM-managed portal logins)
 *  - a service-account client the SRM server uses to provision users
 * Safe to re-run on every deploy.
 */
export async function setupKeycloak(opts: KeycloakSetupOptions, logger: Logger): Promise<void> {
  const base = opts.baseUrl.replace(/\/+$/, '');
  const tokenRes = await fetch(`${base}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'password',
      client_id: 'admin-cli',
      username: opts.adminUser,
      password: opts.adminPassword,
    }),
  });
  if (!tokenRes.ok)
    throw new Error(`Keycloak admin login failed: ${tokenRes.status} ${await tokenRes.text()}`);
  const { access_token: token } = (await tokenRes.json()) as { access_token: string };

  const api = async <T = unknown>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ status: number; data: T; location: string | null }> => {
    const res = await fetch(`${base}/admin/realms${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    if (res.status >= 400 && res.status !== 404 && res.status !== 409) {
      throw new Error(`Keycloak ${method} ${path} failed: ${res.status} ${text}`);
    }
    return {
      status: res.status,
      data: (text ? JSON.parse(text) : undefined) as T,
      location: res.headers.get('location'),
    };
  };
  const r = `/${encodeURIComponent(opts.realm)}`;

  // 1. Realm
  const realm = await api('GET', r);
  if (realm.status === 404) {
    await api('POST', '', { realm: opts.realm, enabled: true });
    logger.info({ realm: opts.realm }, 'keycloak realm created');
  }
  await api('PUT', r, {
    realm: opts.realm,
    enabled: true,
    displayName: 'Zaidentia SRM',
    internationalizationEnabled: true,
    supportedLocales: ['ko', 'en'],
    defaultLocale: 'ko',
    registrationAllowed: false,
    loginWithEmailAllowed: true,
    duplicateEmailsAllowed: false,
    rememberMe: true,
    sslRequired: base.startsWith('https://') ? 'external' : 'none',
    bruteForceProtected: true,
    failureFactor: 5,
    waitIncrementSeconds: 60,
    maxFailureWaitSeconds: 900,
    passwordPolicy:
      'length(12) and upperCase(1) and lowerCase(1) and digits(1) and notUsername and passwordHistory(5)',
    accessTokenLifespan: 1800,
    ssoSessionIdleTimeout: 8 * 3600,
    ssoSessionMaxLifespan: 24 * 3600,
    offlineSessionIdleTimeout: 30 * 24 * 3600,
    otpPolicyType: 'totp',
    otpPolicyAlgorithm: 'HmacSHA1',
    otpPolicyDigits: 6,
    otpPolicyPeriod: 30,
    ...(opts.loginTheme ? { loginTheme: opts.loginTheme } : {}),
  });

  // 2. MFA is optional: users sign in with email + password and may enroll an authenticator app
  //    from their account settings (console: My account → Sign-in security). The default browser
  //    flow's conditional OTP step then asks for a code only from users who enrolled one.
  //    The action stays enabled (application-initiated enrollment) and is imposed on everyone
  //    only with KEYCLOAK_MFA_REQUIRED.
  const totp = await api<Record<string, unknown>>(
    'GET',
    `${r}/authentication/required-actions/CONFIGURE_TOTP`,
  );
  if (totp.status === 200) {
    await api('PUT', `${r}/authentication/required-actions/CONFIGURE_TOTP`, {
      ...totp.data,
      enabled: true,
      defaultAction: opts.mfaRequired,
    });
  }

  // 2b. Korean names don't split into first/last: make both optional in the user profile.
  const profile = await api<{ attributes: Array<{ name: string; required?: unknown }> }>(
    'GET',
    `${r}/users/profile`,
  );
  if (profile.status === 200 && profile.data?.attributes) {
    let changed = false;
    for (const attr of profile.data.attributes) {
      if ((attr.name === 'firstName' || attr.name === 'lastName') && attr.required) {
        delete attr.required;
        changed = true;
      }
    }
    if (changed) await api('PUT', `${r}/users/profile`, profile.data);
  }

  // 3. `srm` client scope carrying the MCP audience.
  const scopes = await api<
    Array<{ id: string; name: string; protocolMappers?: Array<{ id: string; name: string }> }>
  >('GET', `${r}/client-scopes`);
  const audienceMapper = {
    name: 'srm-audience',
    protocol: 'openid-connect',
    protocolMapper: 'oidc-audience-mapper',
    config: {
      'included.custom.audience': opts.mcpAudience,
      'access.token.claim': 'true',
      'id.token.claim': 'false',
      'introspection.token.claim': 'true',
    },
  };
  let srmScope = scopes.data.find((s) => s.name === 'srm');
  if (!srmScope) {
    const created = await api('POST', `${r}/client-scopes`, {
      name: 'srm',
      description: 'Zaidentia SRM MCP access',
      protocol: 'openid-connect',
      attributes: {
        'include.in.token.scope': 'true',
        'display.on.consent.screen': 'true',
        // i18n-ignore: consent text stored in the IdP's client-scope configuration at setup time
        'consent.screen.text': 'Zaidentia SRM 업무 데이터 접근 (본인 권한 범위)',
      },
      protocolMappers: [audienceMapper],
    });
    const id = created.location?.split('/').pop() ?? '';
    srmScope = { id, name: 'srm' };
    logger.info('keycloak client scope srm created');
  } else {
    const mapper = srmScope.protocolMappers?.find((m) => m.name === 'srm-audience');
    if (mapper) {
      await api('PUT', `${r}/client-scopes/${srmScope.id}/protocol-mappers/models/${mapper.id}`, {
        id: mapper.id,
        ...audienceMapper,
      });
    } else {
      await api('POST', `${r}/client-scopes/${srmScope.id}/protocol-mappers/models`, audienceMapper);
    }
  }
  await api('PUT', `${r}/default-default-client-scopes/${srmScope.id}`);

  // 4. Anonymous Dynamic Client Registration policies.
  const policies = await api<
    Array<{ id: string; providerId: string; subType: string; config: Record<string, string[]> }>
  >('GET', `${r}/components?type=${encodeURIComponent(CRP_TYPE)}`);
  const trusted = policies.data.find((p) => p.subType === 'anonymous' && p.providerId === 'trusted-hosts');
  const trustedConfig = {
    'trusted-hosts': opts.trustedHosts,
    'host-sending-registration-request-must-match': ['false'],
    'client-uris-must-match': ['true'],
  };
  if (trusted) {
    await api('PUT', `${r}/components/${trusted.id}`, { ...trusted, config: trustedConfig });
  } else {
    await api('POST', `${r}/components`, {
      name: 'Trusted Hosts',
      providerId: 'trusted-hosts',
      providerType: CRP_TYPE,
      subType: 'anonymous',
      config: trustedConfig,
    });
  }
  const allowedScopes = policies.data.find(
    (p) => p.subType === 'anonymous' && p.providerId === 'allowed-client-templates',
  );
  if (allowedScopes) {
    await api('PUT', `${r}/components/${allowedScopes.id}`, {
      ...allowedScopes,
      config: { ...allowedScopes.config, 'allow-default-scopes': ['true'] },
    });
  }

  // 5. Console web client and the provisioning service account.
  const upsertClient = async (rep: Record<string, unknown> & { clientId: string }) => {
    const found = await api<Array<{ id: string }>>(
      'GET',
      `${r}/clients?clientId=${encodeURIComponent(rep.clientId)}`,
    );
    const existing = found.data[0];
    if (existing) {
      await api('PUT', `${r}/clients/${existing.id}`, { id: existing.id, ...rep });
      return existing.id;
    }
    const created = await api('POST', `${r}/clients`, rep);
    logger.info({ clientId: rep.clientId }, 'keycloak client created');
    return created.location?.split('/').pop() ?? '';
  };
  const webClient = (
    c: { clientId: string; secret: string; baseUrl: string },
    app: 'console',
    name: string,
  ) => ({
    clientId: c.clientId,
    name,
    enabled: true,
    protocol: 'openid-connect',
    publicClient: false,
    clientAuthenticatorType: 'client-secret',
    secret: c.secret,
    standardFlowEnabled: true,
    directAccessGrantsEnabled: false,
    implicitFlowEnabled: false,
    serviceAccountsEnabled: false,
    redirectUris: [`${c.baseUrl}/${app}/auth/callback`],
    webOrigins: [c.baseUrl],
    rootUrl: c.baseUrl,
    attributes: {
      'pkce.code.challenge.method': 'S256',
      'post.logout.redirect.uris': `${c.baseUrl}/${app}/*`,
    },
  });
  // i18n-ignore: client display name stored in the IdP configuration at setup time
  await upsertClient(webClient(opts.console, 'console', 'Zaidentia 관리 콘솔'));
  // Earlier versions signed suppliers in through Keycloak; that client is no longer used.
  const legacyPortal = await api<Array<{ id: string; enabled?: boolean } & Record<string, unknown>>>(
    'GET',
    `${r}/clients?clientId=srm-portal`,
  );
  const legacy = legacyPortal.data[0];
  if (legacy?.enabled) {
    await api('PUT', `${r}/clients/${legacy.id}`, { ...legacy, enabled: false });
    logger.info('disabled legacy keycloak client srm-portal (portal now uses its own logins)');
  }
  const adminClientId = await upsertClient({
    clientId: opts.admin.clientId,
    name: 'Zaidentia SRM provisioning',
    enabled: true,
    protocol: 'openid-connect',
    publicClient: false,
    clientAuthenticatorType: 'client-secret',
    secret: opts.admin.secret,
    standardFlowEnabled: false,
    directAccessGrantsEnabled: false,
    serviceAccountsEnabled: true,
  });
  const sa = await api<{ id: string }>('GET', `${r}/clients/${adminClientId}/service-account-user`);
  const rm = await api<Array<{ id: string }>>('GET', `${r}/clients?clientId=realm-management`);
  const rmId = rm.data[0]?.id;
  if (sa.status === 200 && rmId) {
    const rmRoles = await api<Array<{ id: string; name: string }>>('GET', `${r}/clients/${rmId}/roles`);
    const wanted = rmRoles.data.filter((x) => ['manage-users', 'view-users', 'query-users'].includes(x.name));
    await api('POST', `${r}/users/${sa.data.id}/role-mappings/clients/${rmId}`, wanted);
  }
  // Keycloak ≥26.6 only accepts Admin API tokens carrying the `kc-admin-api` scope (audience =
  // realm admin URL). The service account does not need the MCP audience, so drop `srm` there.
  const allScopes = await api<Array<{ id: string; name: string }>>('GET', `${r}/client-scopes`);
  const adminApiScope = allScopes.data.find((s) => s.name === 'kc-admin-api');
  if (adminApiScope)
    await api('PUT', `${r}/clients/${adminClientId}/default-client-scopes/${adminApiScope.id}`);
  const srmScopeForAdmin = allScopes.data.find((s) => s.name === 'srm');
  if (srmScopeForAdmin)
    await api('DELETE', `${r}/clients/${adminClientId}/default-client-scopes/${srmScopeForAdmin.id}`);

  // 6. Optional initial administrator account at the IdP.
  if (opts.initialUser) {
    const u = opts.initialUser;
    const found = await api<Array<{ id: string }>>(
      'GET',
      `${r}/users?email=${encodeURIComponent(u.email)}&exact=true`,
    );
    if (!found.data[0]) {
      await api('POST', `${r}/users`, {
        username: u.email,
        email: u.email,
        firstName: u.name,
        enabled: true,
        emailVerified: true,
        requiredActions: opts.mfaRequired ? ['UPDATE_PASSWORD', 'CONFIGURE_TOTP'] : ['UPDATE_PASSWORD'],
        credentials: [{ type: 'password', value: u.temporaryPassword, temporary: true }],
      });
      logger.info({ email: u.email }, 'keycloak initial user created');
    }
  }
  logger.info({ realm: opts.realm }, 'keycloak realm configured');
}

/** Builds setup options from application configuration. */
export function keycloakSetupFromConfig(config: import('../config.js').AppConfig): KeycloakSetupOptions {
  const match = /^(https?:\/\/.+?)\/realms\/([^/]+)$/.exec(config.OIDC_ISSUER);
  if (!match) throw new Error(`OIDC_ISSUER is not a Keycloak realm URL: ${config.OIDC_ISSUER}`);
  const required = (name: string, value: string | undefined) => {
    if (!value) throw new Error(`${name} is required for Keycloak setup`);
    return value;
  };
  return {
    baseUrl: config.KEYCLOAK_URL ?? match[1]!,
    realm: decodeURIComponent(match[2]!),
    adminUser: required('KEYCLOAK_ADMIN_USER', config.KEYCLOAK_ADMIN_USER),
    adminPassword: required('KEYCLOAK_ADMIN_PASSWORD', config.KEYCLOAK_ADMIN_PASSWORD),
    mcpAudience: config.mcpTokenAudience,
    trustedHosts: config.KEYCLOAK_TRUSTED_HOSTS,
    loginTheme: config.KEYCLOAK_LOGIN_THEME,
    mfaRequired: config.KEYCLOAK_MFA_REQUIRED,
    console: {
      clientId: config.CONSOLE_OIDC_CLIENT_ID,
      secret: required('CONSOLE_OIDC_CLIENT_SECRET', config.CONSOLE_OIDC_CLIENT_SECRET),
      baseUrl: config.consoleUrl,
    },
    admin: {
      clientId: config.IDP_ADMIN_CLIENT_ID ?? 'srm-admin',
      secret: required('IDP_ADMIN_CLIENT_SECRET', config.IDP_ADMIN_CLIENT_SECRET),
    },
    initialUser:
      config.INITIAL_ADMIN_EMAIL && config.KEYCLOAK_INITIAL_ADMIN_PASSWORD
        ? {
            email: config.INITIAL_ADMIN_EMAIL,
            name: config.INITIAL_ADMIN_NAME,
            temporaryPassword: config.KEYCLOAK_INITIAL_ADMIN_PASSWORD,
          }
        : undefined,
  };
}
