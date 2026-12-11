import * as client from 'openid-client';
import type { AppConfig } from '../config.js';

export interface IssuerMetadata {
  issuer: string;
  jwks_uri: string;
  authorization_endpoint: string;
  token_endpoint: string;
  end_session_endpoint?: string;
}

const insecure = (url: string) => url.startsWith('http://');

/**
 * Lazily discovers the identity provider. The IdP may start after this service (or be
 * briefly unavailable), so failures are not cached and the next call retries.
 */
export class OidcDiscovery {
  private metadata?: Promise<IssuerMetadata>;
  private readonly clients = new Map<string, Promise<client.Configuration>>();

  constructor(private readonly config: Pick<AppConfig, 'OIDC_ISSUER'>) {}

  getMetadata(): Promise<IssuerMetadata> {
    if (!this.metadata) {
      const url = `${this.config.OIDC_ISSUER}/.well-known/openid-configuration`;
      this.metadata = fetch(url, { signal: AbortSignal.timeout(10_000) })
        .then(async (res) => {
          if (!res.ok) throw new Error(`OIDC discovery failed: ${res.status} ${url}`);
          const meta = (await res.json()) as IssuerMetadata;
          if (meta.issuer.replace(/\/+$/, '') !== this.config.OIDC_ISSUER) {
            throw new Error(`OIDC issuer mismatch: expected ${this.config.OIDC_ISSUER}, got ${meta.issuer}`);
          }
          return meta;
        })
        .catch((err) => {
          this.metadata = undefined;
          throw err;
        });
    }
    return this.metadata;
  }

  /** openid-client configuration for a confidential web client (console / portal). */
  getClient(clientId: string, clientSecret: string | undefined): Promise<client.Configuration> {
    const key = clientId;
    let cfg = this.clients.get(key);
    if (!cfg) {
      cfg = client
        .discovery(
          new URL(this.config.OIDC_ISSUER),
          clientId,
          undefined,
          clientSecret ? client.ClientSecretPost(clientSecret) : client.None(),
          insecure(this.config.OIDC_ISSUER) ? { execute: [client.allowInsecureRequests] } : undefined,
        )
        .catch((err) => {
          this.clients.delete(key);
          throw err;
        });
      this.clients.set(key, cfg);
    }
    return cfg;
  }
}
