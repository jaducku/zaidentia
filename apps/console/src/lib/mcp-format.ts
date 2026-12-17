import { intlLocale, localized, t } from '@zaidentia/shared/i18n';
import type { AlertRule, McpRequestRow, RequestLogStatus } from '../api';

/** Formatting and labels shared by the MCP traffic dashboard and the request log (ADR-0029). */

export const fmtMs = (v: number | null | undefined) =>
  v === null || v === undefined ? '–' : v >= 1000 ? `${(v / 1000).toFixed(v >= 10_000 ? 0 : 1)}s` : `${v}ms`;

export const fmtPct = (v: number | null | undefined, digits = 1) =>
  v === null || v === undefined ? '–' : `${(v * 100).toFixed(digits)}%`;

export function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

export function fmtAgo(iso: string | null) {
  if (!iso) return '–';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return t`방금`;
  if (s < 3600) return t`${Math.floor(s / 60)}분 전`;
  if (s < 86_400) return t`${Math.floor(s / 3600)}시간 전`;
  return t`${Math.floor(s / 86_400)}일 전`;
}

/** Date and time to the second, in the viewer's time zone. */
export const fmtTimeSec = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString(intlLocale(), {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      })
    : '–';

export const HOST_OPTIONS = ['claude', 'chatgpt', 'other', 'unknown'] as const;
export const HOST_LABELS: Record<string, string> = localized({
  claude: 'Claude',
  chatgpt: 'ChatGPT',
  other: '기타 클라이언트',
  unknown: '알 수 없음',
});

export const STATUS_LABELS: Record<McpRequestRow['status'], string> = localized({
  ok: '정상',
  rpc_error: 'RPC 오류',
  tool_error: '도구 오류',
  unauthorized: '인증 실패',
  http_error: 'HTTP 오류',
});

export const LOG_STATUS_LABELS: Record<RequestLogStatus, string> = localized({
  all: '전체 (탐색 요청 제외)',
  ok: '정상',
  errors: '모든 오류',
  server: '서버 오류',
  client: '요청·입력 오류',
  auth: '인증 실패',
  discovery: '토큰 없는 탐색 요청',
});

/** What a recorded error code means, for the codes the server assigns itself. */
export const CODE_LABELS: Record<string, string> = localized({
  INTERNAL: '서버 내부 오류',
  TOOL_UNAVAILABLE: '도구를 쓸 수 없음 (없거나 꺼졌거나 권한 없음)',
  VALIDATION: '입력값 오류',
  NOT_FOUND: '대상을 찾을 수 없음',
  FORBIDDEN: '권한 없음',
  CONFLICT: '상태 충돌',
  INVALID_STATE: '처리할 수 없는 상태',
  TOOL_ERROR: '도구 오류',
  no_token: '토큰 없음 (OAuth 탐색)',
  token_expired: '토큰 만료',
  token_invalid: '잘못된 토큰',
  bad_signature: '서명 불일치',
  unknown_signing_key: '알 수 없는 서명 키',
  issuer_mismatch: '발급자 불일치',
  audience_mismatch: '대상(audience) 불일치',
  insufficient_scope: '권한 범위(scope) 부족',
  idp_unreachable: 'IdP에 연결할 수 없음',
  user_unknown: '등록되지 않은 사용자',
  user_disabled: '비활성 사용자',
  user_not_internal: '사내 사용자가 아님',
  pat_invalid: '잘못된 개인 액세스 토큰',
  pat_expired: '만료된 개인 액세스 토큰',
  pat_revoked: '폐기된 개인 액세스 토큰',
  pat_disabled: '개인 액세스 토큰 사용 중지됨',
  pat_not_permitted: '개인 액세스 토큰 권한 없음',
  auth_server_error: '토큰 확인 중 서버 오류',
  rate_limited: '요청 한도 초과',
  bad_request: '잘못된 요청 본문',
  payload_too_large: '요청 본문이 너무 큼',
  unsupported_media_type: '지원하지 않는 콘텐츠 형식',
  '-32600': '잘못된 JSON-RPC 요청',
  '-32601': '없는 메서드',
  '-32602': '잘못된 파라미터',
  '-32603': 'JSON-RPC 내부 오류',
});

export const ALERT_UNITS: Record<AlertRule, 'pct' | 'count' | 'ms'> = {
  server_error_rate: 'pct',
  auth_failures: 'count',
  slow_p95: 'ms',
  rate_limited: 'count',
};

export function fmtAlertValue(rule: AlertRule, v: number | null) {
  if (v === null) return '–';
  const unit = ALERT_UNITS[rule];
  if (unit === 'pct') return fmtPct(v);
  if (unit === 'ms') return fmtMs(Math.round(v));
  return t`${Math.round(v).toLocaleString(intlLocale())}건`;
}

/** Filters of the request log, as its URL carries them. */
export interface LogFilters {
  range?: string;
  from?: string;
  to?: string;
  status?: RequestLogStatus;
  host?: string;
  method?: string;
  target?: string;
  user?: string;
  code?: string;
  minMs?: string;
  q?: string;
  id?: string;
}

/** Console path of the request log with these filters. */
export function logPath(filters: LogFilters) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) if (v) p.set(k, String(v));
  const qs = p.toString();
  return `/mcp/requests${qs ? `?${qs}` : ''}`;
}
