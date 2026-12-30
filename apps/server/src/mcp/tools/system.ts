import { PERMISSIONS } from '@zaidentia/shared';
import { LOCALE_NAMES, LOCALES, t, tr } from '@zaidentia/shared/i18n';
import { z } from 'zod';
import { runWithLocale } from '../../platform/i18n.js';
import { isStandard, type McpProfile } from '../profile.js';
import { defineTool } from '../types.js';

const languages = () => LOCALES.map((code) => ({ code, name: LOCALE_NAMES[code] }));

/** How this connection was narrowed (ADR-0032), so a person can check the URL they configured. */
function connectionText(profile: McpProfile): string {
  return [
    profile.compact ? t`소형 컨텍스트(compact)` : t`표준(standard)`,
    ...(profile.toolsets ? [t`도구 묶음 ${[...profile.toolsets].join(', ')}`] : []),
    ...(profile.readOnly ? [t`조회 전용`] : []),
    ...(profile.ui ? [] : [t`화면 없음`]),
  ].join(' · ');
}

export const systemTools = [
  defineTool({
    name: 'srm_whoami',
    title: '내 정보 및 권한',
    description:
      '현재 로그인한 SRM 사용자와 역할/권한, 언어 설정을 반환합니다. 사용자가 할 수 있는 업무 범위를 판단할 때 먼저 호출하세요.',
    permission: 'masterdata:read',
    input: z.object({}),
    annotations: { readOnlyHint: true, openWorldHint: false },
    handler: async (_args, { principal, profile }) => {
      const permissions = [...principal.permissions].map((p) => ({ code: p, label: tr(PERMISSIONS[p]) }));
      const roles = principal.roles.join(', ') || t`없음`;
      const narrowed = profile && !isStandard(profile) ? profile : null;
      return {
        text: [
          t`${principal.name}(${principal.email}) · 역할: ${roles} · 언어: ${LOCALE_NAMES[principal.locale]}`,
          ...(narrowed ? [t`이 연결: ${connectionText(narrowed)}`] : []),
        ].join('\n'),
        data: {
          name: principal.name,
          email: principal.email,
          roles: principal.roles,
          locale: principal.locale,
          languages: languages(),
          permissions,
          ...(narrowed
            ? {
                connection: {
                  profile: narrowed.compact ? 'compact' : 'standard',
                  toolsets: narrowed.toolsets ? [...narrowed.toolsets] : null,
                  readOnly: narrowed.readOnly,
                  ui: narrowed.ui,
                },
              }
            : {}),
        },
      };
    },
  }),

  defineTool({
    name: 'srm_preferences_set',
    title: '언어 설정 변경',
    description:
      '이 계정의 언어를 바꿉니다. 도구 응답, 화면(MCP App), 알림·메일이 이 언어로 표시됩니다. 사용자가 다른 언어로 보고 싶다고 하면 호출하세요. 도구 설명은 다음 연결(새 대화)부터 바뀔 수 있습니다.',
    permission: 'masterdata:read',
    input: z.object({
      locale: z.enum(LOCALES).describe('언어 코드 (ko: 한국어, en: English)'),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    handler: async ({ locale }, { services, actor, refreshPrincipal }) => {
      await services.account.setLocale(actor, locale);
      refreshPrincipal?.();
      // Answer in the new language, so the user sees the change at once.
      return runWithLocale(locale, () => ({
        text: t`언어를 ${LOCALE_NAMES[locale]}(으)로 바꿨습니다. 이제부터 응답과 화면이 이 언어로 표시됩니다. 도구 목록의 설명은 새 대화에서 바뀔 수 있습니다.`,
        data: { locale, languages: languages() },
      }));
    },
  }),
];
