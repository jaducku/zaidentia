import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { currentLocale, t } from '@zaidentia/shared/i18n';

export const VIEW_NAMES = [
  'suppliers',
  'items',
  'bom',
  'avl',
  'onboarding',
  'imports',
  'rfx',
  'approvals',
  'prices',
  'auctions',
  'contracts',
  'performance',
  'orders',
  'quality',
  'risk',
  'analytics',
  'notifications',
  'forms',
] as const;
export type ViewName = (typeof VIEW_NAMES)[number];

export const viewUri = (view: string) => `ui://zaidentia/${view}.html`;

const FALLBACK = (
  view: string,
) => `<!doctype html><html lang="${currentLocale()}"><head><meta charset="utf-8"></head>
<body style="font-family:system-ui;padding:16px">${t`화면(${view})이 빌드되지 않았습니다. <code>pnpm --filter @zaidentia/mcp-ui build</code>를 실행하세요.`}</body></html>`;

/** Loads the single-file MCP App views produced by apps/mcp-ui. */
export function loadViews(dir: string | undefined): Map<string, string> {
  const map = new Map<string, string>();
  for (const view of VIEW_NAMES) {
    try {
      map.set(view, dir ? readFileSync(join(dir, `${view}.html`), 'utf8') : FALLBACK(view));
    } catch {
      map.set(view, FALLBACK(view));
    }
  }
  return map;
}
