import type { Catalog } from '@zaidentia/shared/i18n';

/** English for mcp/tools/system.ts (profile and language settings). */
export const en: Catalog = {
  '내 정보 및 권한': 'My profile and permissions',
  '현재 로그인한 SRM 사용자와 역할/권한, 언어 설정을 반환합니다. 사용자가 할 수 있는 업무 범위를 판단할 때 먼저 호출하세요.':
    'Returns the signed-in SRM user, their roles and permissions, and their language setting. Call it first to judge which tasks the user can perform.',
  없음: 'None',
  '{0}({1}) · 역할: {2} · 언어: {3}': '{0} ({1}) · Roles: {2} · Language: {3}',
  '이 연결: {0}': 'This connection: {0}',
  '소형 컨텍스트(compact)': 'small context (compact)',
  '표준(standard)': 'standard',
  '도구 묶음 {0}': 'toolsets {0}',
  '조회 전용': 'read-only',
  '화면 없음': 'no views',
  '언어 설정 변경': 'Change language',
  'tool\u0004협력사 통보': 'Notify supplier',
  '이 계정의 언어를 바꿉니다. 도구 응답, 화면(MCP App), 알림·메일이 이 언어로 표시됩니다. 사용자가 다른 언어로 보고 싶다고 하면 호출하세요. 도구 설명은 다음 연결(새 대화)부터 바뀔 수 있습니다.':
    "Changes this account's language. Tool responses, views (MCP Apps), notifications and e-mails are shown in it. Call this when the user asks to see things in another language. Tool descriptions may change from the next connection (a new conversation).",
  '언어 코드 (ko: 한국어, en: English)': 'Language code (ko: Korean, en: English)',
  '언어를 {0}(으)로 바꿨습니다. 이제부터 응답과 화면이 이 언어로 표시됩니다. 도구 목록의 설명은 새 대화에서 바뀔 수 있습니다.':
    'Language changed to {0}. Responses and views are now shown in this language. Tool descriptions may change in a new conversation.',
};
