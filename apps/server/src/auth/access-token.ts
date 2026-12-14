import {
  type AuthInfo,
  OAuthError,
  OAuthErrorCode,
  type OAuthTokenVerifier,
} from '@modelcontextprotocol/server';
import type { Db } from '@zaidentia/db';
import { createRemoteJWKSet, type JWTPayload, errors as joseErrors, jwtVerify } from 'jose';
import { resolveUser } from './identity.js';
import type { OidcDiscovery } from './oidc.js';

export interface McpAuthInfo extends AuthInfo {
  extra: {
    userId: string;
    subject: string;
    /** `oauth` for IdP access tokens, `pat` for personal access tokens (ADR-0021). */
    authMethod: 'oauth' | 'pat';
    tokenId?: string;
  };
}

function audienceMatches(aud: JWTPayload['aud'], expected: string): boolean {
  const norm = (v: string) => v.replace(/\/+$/, '');
  const list = Array.isArray(aud) ? aud : aud ? [aud] : [];
  return list.some((a) => norm(a) === norm(expected));
}

/**
 * OAuth 2.0 Resource Server token verification for the MCP endpoint. Access tokens are
 * issued by the external IdP (Keycloak/Okta) and verified against its JWKS; the token's
 * subject is then mapped to an SRM user whose roles decide which tools are exposed.
 */
export function createAccessTokenVerifier(opts: {
  db: Db;
  discovery: OidcDiscovery;
  issuer: string;
  audience: string;
  resourceUrl: string;
  algorithms: string[];
  requiredScope?: string | undefined;
}): OAuthTokenVerifier {
  let jwks: ReturnType<typeof createRemoteJWKSet> | undefined;
  const getJwks = async () => {
    if (!jwks) {
      const meta = await opts.discovery.getMetadata();
      jwks = createRemoteJWKSet(new URL(meta.jwks_uri), {
        cooldownDuration: 30_000,
        cacheMaxAge: 10 * 60_000,
      });
    }
    return jwks;
  };

  return {
    async verifyAccessToken(token: string): Promise<AuthInfo> {
      let payload: JWTPayload;
      try {
        ({ payload } = await jwtVerify(token, await getJwks(), {
          issuer: opts.issuer,
          algorithms: opts.algorithms,
        }));
      } catch (err) {
        const message = err instanceof joseErrors.JWTExpired ? 'token expired' : 'invalid token';
        throw new OAuthError(OAuthErrorCode.InvalidToken, message);
      }
      if (!audienceMatches(payload.aud, opts.audience)) {
        throw new OAuthError(OAuthErrorCode.InvalidToken, 'token audience does not match this resource');
      }
      if (!payload.sub || typeof payload.exp !== 'number') {
        throw new OAuthError(OAuthErrorCode.InvalidToken, 'token is missing sub or exp');
      }
      const scopes =
        typeof payload.scope === 'string'
          ? payload.scope.split(' ').filter(Boolean)
          : Array.isArray(payload.scp)
            ? (payload.scp as string[])
            : [];
      if (opts.requiredScope && !scopes.includes(opts.requiredScope)) {
        throw new OAuthError(OAuthErrorCode.InsufficientScope, `scope ${opts.requiredScope} required`);
      }

      const resolved = await resolveUser(opts.db, {
        sub: payload.sub,
        email: typeof payload.email === 'string' ? payload.email : undefined,
        emailVerified: typeof payload.email_verified === 'boolean' ? payload.email_verified : undefined,
      });
      if (!resolved.ok || resolved.userType !== 'internal') {
        throw new OAuthError(
          OAuthErrorCode.InvalidToken,
          resolved.ok ? 'MCP access is limited to internal users' : `user ${resolved.reason}`,
        );
      }

      const info: McpAuthInfo = {
        token,
        clientId: String(payload.azp ?? payload.client_id ?? payload.cid ?? ''),
        scopes,
        expiresAt: payload.exp,
        resource: new URL(opts.resourceUrl),
        extra: { userId: resolved.userId, subject: payload.sub, authMethod: 'oauth' },
      };
      return info;
    },
  };
}
