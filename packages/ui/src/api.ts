import { localized } from '@zaidentia/shared/i18n';
import { requestFailed } from './locale';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** JSON API client for a BFF-protected app (`/console/api`, `/portal/api`). */
export function createApi(app: 'console' | 'portal') {
  const base = `/${app}/api`;
  async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${base}${path}`, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'content-type': 'application/json' } : {},
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : undefined;
    if (!res.ok) {
      throw new ApiError(res.status, data?.error ?? 'error', data?.message ?? requestFailed(res.status));
    }
    return data as T;
  }
  return {
    get: <T>(path: string) => request<T>('GET', path),
    post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
    put: <T>(path: string, body?: unknown) => request<T>('PUT', path, body ?? {}),
    patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body ?? {}),
    loginUrl: (returnTo = `/${app}/`) => `/${app}/auth/login?returnTo=${encodeURIComponent(returnTo)}`,
    async logout() {
      const res = await request<{ logoutUrl: string | null }>('POST', '/auth/logout', {});
      window.location.href = res.logoutUrl ?? `/${app}/`;
    },
  };
}

export const LOGIN_ERRORS: Record<string, string> = localized({
  not_provisioned: 'SRM에 등록되지 않은 계정입니다. 관리자에게 사용자 등록을 요청하세요.',
  not_permitted: '이 화면을 사용할 권한이 없습니다.',
  disabled: '비활성화된 계정입니다.',
  state_mismatch: '로그인 요청이 만료되었거나 올바르지 않습니다. 다시 시도하세요.',
  flow_expired: '로그인 요청이 만료되었습니다. 다시 시도하세요.',
  token_exchange_failed: '인증 서버와 통신하지 못했습니다.',
  access_denied: '로그인이 취소되었습니다.',
});
