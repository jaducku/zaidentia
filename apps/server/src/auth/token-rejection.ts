import { OAuthError, OAuthErrorCode } from '@modelcontextprotocol/server';

/**
 * Why a bearer token was refused, recorded as the request's error code in `mcp_requests`
 * (ADR-0029). Clients still get the standard `invalid_token` answer; the reason is only for the
 * console, so an operator can tell an outage of the identity provider from a bad token.
 */
export type TokenRejectReason =
  | 'token_expired'
  | 'token_invalid'
  | 'bad_signature'
  | 'unknown_signing_key'
  | 'issuer_mismatch'
  | 'audience_mismatch'
  | 'insufficient_scope'
  | 'idp_unreachable'
  | 'user_unknown'
  | 'user_disabled'
  | 'user_not_internal'
  | 'pat_invalid'
  | 'pat_expired'
  | 'pat_revoked'
  | 'pat_disabled'
  | 'pat_not_permitted';

export class TokenRejected extends OAuthError {
  constructor(
    readonly reason: TokenRejectReason,
    message: string,
    code: OAuthErrorCode = OAuthErrorCode.InvalidToken,
  ) {
    super(code, message);
  }
}

/** The error code to record for a failed authentication. */
export function rejectionCode(err: unknown, hadToken: boolean): string {
  if (!hadToken) return 'no_token';
  if (err instanceof TokenRejected) return err.reason;
  if (!(err instanceof OAuthError)) return 'auth_server_error';
  // Checks the SDK makes after the verifier.
  if (/not issued for this resource/i.test(err.message)) return 'audience_mismatch';
  if (/expired/i.test(err.message)) return 'token_expired';
  if (err.code === OAuthErrorCode.InsufficientScope) return 'insufficient_scope';
  return err.code === OAuthErrorCode.InvalidToken ? 'token_invalid' : String(err.code);
}
