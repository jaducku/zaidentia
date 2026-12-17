import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from '@modelcontextprotocol/ext-apps/server';
import { type CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { type Db, mcpToolCalls, mcpToolPolicies } from '@zaidentia/db';
import { type Locale, msg, t, tr, translateJsonSchema } from '@zaidentia/shared/i18n';
import { eq } from 'drizzle-orm';
import { ZodError } from 'zod';
import type { McpAuthInfo } from '../auth/access-token.js';
import { loadPrincipal, type Principal } from '../auth/principal.js';
import type { Logger } from '../logger.js';
import type { Actor } from '../modules/actor.js';
import { DomainError } from '../platform/errors.js';
import { defaultLocale, runWithLocale, toolTitle } from '../platform/i18n.js';
import type { Services } from '../services.js';
import { TOOL_CATALOG } from './catalog.js';
import type { ToolContext, ToolDefinition, ToolOutput } from './types.js';
import { VIEW_NAMES, viewUri } from './views.js';

export const SERVER_INSTRUCTIONS = msg(`Zaidentia SRM (제조업 협력사 관리) 서버입니다.
- 업무 데이터는 항상 도구로 조회하고 추측하지 마세요.
- 신규 협력사 등록 전에는 supplier_check_duplicates, 신규 품목 등록 전에는 item_search로 중복을 확인하세요.
- BOM은 작성중(draft)일 때만 수정할 수 있습니다. 확정본을 바꾸려면 bom_revise로 새 리비전을 만드세요. 소싱 리스크는 bom_sourcing_coverage로 확인합니다.
- AVL에서 usable=true인 협력사만 견적·발주 대상으로 제안하세요.
- 신규 협력사는 직접 등록하기보다 onboarding_invite로 초대해 협력사가 포털에서 정보·서류를 직접 제출하게 하세요. 심사는 onboarding_queue → onboarding_get 화면에서 합니다.
- 여러 건을 한꺼번에 등록할 때는 import_template으로 양식을 안내하고, 붙여넣은 표는 import_stage로 검증합니다. 반영은 사용자가 검증 결과 화면에서 직접 합니다. 순서: 품목 → BOM.
- 승인/낙찰/개찰처럼 되돌리기 어려운 결정은 화면(MCP App)에서 사용자가 직접 수행합니다. 대신 처리할 수 없다고 안내하세요.
- 사용자가 직접 입력할 화면(등록·수정 폼)을 원하면 form_open으로 해당 도구의 입력 화면을 여세요.
- 사용자에게 권한이 없는 도구는 노출되지 않습니다. 필요한 업무가 안 보이면 srm_whoami로 권한을 확인하세요.
- 응답·화면 언어는 사용자 계정 설정을 따릅니다. 사용자가 언어 변경을 원하면 srm_preferences_set으로 바꾸세요.`);

/** Sets `<html lang>` so a view renders in the account's language from its first paint. */
function withLang(html: string, locale: Locale): string {
  return html.replace(/<html(\s[^>]*)?>/i, (tag) =>
    /\slang=/i.test(tag)
      ? tag.replace(/\slang=("[^"]*"|'[^']*'|\S+)/i, ` lang="${locale}"`)
      : tag.replace(/>$/, ` lang="${locale}">`),
  );
}

const schemaCache = new Map<string, Record<string, unknown>>();

/**
 * The tool's zod input schema, listed with its descriptions in `locale`. Validation stays
 * zod's own; only the JSON Schema shown to the client is translated.
 */
function localizedSchema(def: ToolDefinition, locale: Locale) {
  const std = def.input['~standard'] as unknown as {
    jsonSchema: {
      input: (o: unknown) => Record<string, unknown>;
      output: (o: unknown) => Record<string, unknown>;
    };
  };
  const convert = (io: 'input' | 'output') => (options: unknown) => {
    const key = `${def.name}|${io}|${locale}|${JSON.stringify(options)}`;
    let json = schemaCache.get(key);
    if (!json) {
      json = translateJsonSchema(std.jsonSchema[io](options), locale);
      schemaCache.set(key, json);
    }
    return json;
  };
  return {
    '~standard': {
      ...def.input['~standard'],
      jsonSchema: { input: convert('input'), output: convert('output') },
    },
  } as unknown as typeof def.input;
}

interface Cached<T> {
  value: T;
  expires: number;
}

/** Short-lived caches so per-request server construction stays cheap. */
class TtlCache<T> {
  private readonly entries = new Map<string, Cached<T>>();
  constructor(
    private readonly ttlMs: number,
    private readonly max = 1000,
  ) {}
  get(key: string): T | undefined {
    const hit = this.entries.get(key);
    if (!hit) return undefined;
    if (hit.expires < Date.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return hit.value;
  }
  set(key: string, value: T): void {
    if (this.entries.size >= this.max) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, { value, expires: Date.now() + this.ttlMs });
  }
  delete(key: string): void {
    this.entries.delete(key);
  }
  clear(): void {
    this.entries.clear();
  }
}

export interface McpServerDeps {
  db: Db;
  services: Services;
  views: Map<string, string>;
  logger: Logger;
  version: string;
}

export function createMcpServerFactory(deps: McpServerDeps) {
  const principals = new TtlCache<Principal | null>(15_000);
  const policies = new TtlCache<Set<string>>(30_000);

  async function disabledTools(): Promise<Set<string>> {
    const cached = policies.get('disabled');
    if (cached) return cached;
    const rows = await deps.db
      .select({ toolName: mcpToolPolicies.toolName })
      .from(mcpToolPolicies)
      .where(eq(mcpToolPolicies.enabled, false));
    const set = new Set(rows.map((r) => r.toolName));
    policies.set('disabled', set);
    return set;
  }

  async function principalFor(userId: string): Promise<Principal | null> {
    const cached = principals.get(userId);
    if (cached !== undefined) return cached;
    const principal = await loadPrincipal(deps.db, userId);
    principals.set(userId, principal);
    return principal;
  }

  async function logCall(
    principal: Principal,
    clientId: string,
    requestId: string | null,
    tool: string,
    outcome: 'success' | 'error' | 'denied',
    started: number,
    error?: { code: string; message: string },
  ) {
    try {
      await deps.db.insert(mcpToolCalls).values({
        userId: principal.userId,
        clientId,
        toolName: tool,
        requestId,
        outcome,
        durationMs: Math.round(performance.now() - started),
        errorCode: error?.code ?? null,
        errorMessage: error?.message.slice(0, 1000) ?? null,
      });
    } catch (err) {
      deps.logger.warn({ err }, 'failed to record tool call');
    }
  }

  /** `_meta.locale` tells views which language to render in (the account's, ADR-0027). */
  function toResult(out: ToolOutput, locale: Locale): CallToolResult {
    return {
      content: [{ type: 'text', text: out.text }],
      ...(out.data ? { structuredContent: out.data } : {}),
      _meta: { locale, ...(out.viewOnly ? { viewOnly: out.viewOnly } : {}) },
    };
  }

  function errorResult(message: string, code: string, locale: Locale): CallToolResult {
    return {
      isError: true,
      content: [{ type: 'text', text: message }],
      structuredContent: { error: { code, message } },
      _meta: { locale },
    };
  }

  function wrap(def: ToolDefinition, toolCtx: ToolContext, clientId: string, requestId: string | null) {
    const locale = toolCtx.principal.locale;
    return (args: unknown): Promise<CallToolResult> => runWithLocale(locale, () => run(args));
    async function run(args: unknown): Promise<CallToolResult> {
      const started = performance.now();
      try {
        const parsed = def.input.parse(args ?? {});
        const out = await def.handler(parsed, toolCtx);
        void logCall(toolCtx.principal, clientId, requestId, def.name, 'success', started);
        return toResult(out, locale);
      } catch (err) {
        if (err instanceof DomainError) {
          void logCall(
            toolCtx.principal,
            clientId,
            requestId,
            def.name,
            err.code === 'FORBIDDEN' ? 'denied' : 'error',
            started,
            {
              code: err.code,
              message: err.message,
            },
          );
          return errorResult(err.message, err.code, locale);
        }
        if (err instanceof ZodError) {
          const message = err.issues
            .map((i) => `${i.path.join('.') || t`입력`}: ${tr(i.message)}`)
            .join('; ');
          void logCall(toolCtx.principal, clientId, requestId, def.name, 'error', started, {
            code: 'VALIDATION',
            message,
          });
          return errorResult(t`입력값 오류 - ${message}`, 'VALIDATION', locale);
        }
        deps.logger.error(
          { err, tool: def.name, requestId, userId: toolCtx.principal.userId },
          'tool failed',
        );
        void logCall(toolCtx.principal, clientId, requestId, def.name, 'error', started, {
          code: 'INTERNAL',
          message: err instanceof Error ? err.message : String(err),
        });
        return errorResult(t`처리 중 오류가 발생했습니다. 잠시 후 다시 시도하세요.`, 'INTERNAL', locale);
      }
    }
  }

  /** Builds an McpServer exposing only the tools this user may use, in the user's language. */
  async function build(authInfo: McpAuthInfo | undefined): Promise<McpServer> {
    const userId = authInfo?.extra?.userId;
    const principal = userId ? await principalFor(userId) : null;
    const locale = principal?.locale ?? defaultLocale();
    const server = new McpServer(
      { name: 'zaidentia-srm', title: 'Zaidentia SRM', version: deps.version },
      { instructions: tr(SERVER_INSTRUCTIONS, locale) },
    );

    for (const view of VIEW_NAMES) {
      const uri = viewUri(view);
      registerAppResource(
        server,
        `SRM ${view}`,
        uri,
        { description: `Zaidentia SRM ${view} view` },
        async () => ({
          contents: [
            { uri, mimeType: RESOURCE_MIME_TYPE, text: withLang(deps.views.get(view) ?? '', locale) },
          ],
        }),
      );
    }

    if (principal?.userType !== 'internal') return server;

    const clientId = authInfo?.clientId ?? '';
    const requestId = authInfo?.extra?.requestId ?? null;
    const actor: Actor = {
      userId: principal.userId,
      name: principal.name,
      permissions: principal.permissions,
      supplierId: null,
      audit: {
        channel: 'mcp',
        actorType: 'user',
        actorUserId: principal.userId,
        clientId,
        requestId,
        ip: authInfo?.extra?.ip ?? null,
      },
    };
    const disabled = await disabledTools();
    const byName = new Map(TOOL_CATALOG.map((t) => [t.name, t]));
    const isAvailable = (name: string) => {
      const def = byName.get(name);
      return !!def && !disabled.has(name) && principal.permissions.has(def.permission);
    };
    const toolCtx: ToolContext = {
      principal,
      actor,
      services: deps.services,
      isAvailable,
      refreshPrincipal: () => principals.delete(principal.userId),
    };

    for (const def of TOOL_CATALOG) {
      if (disabled.has(def.name) || !principal.permissions.has(def.permission)) continue;
      const config = {
        title: toolTitle(def.title, locale),
        description: tr(def.description, locale),
        inputSchema: localizedSchema(def, locale),
        ...(def.annotations ? { annotations: def.annotations } : {}),
      };
      const handler = wrap(def, toolCtx, clientId, requestId);
      if (def.ui) {
        registerAppTool(
          server,
          def.name,
          {
            ...config,
            _meta: {
              ui: {
                resourceUri: viewUri(def.ui.view),
                ...(def.ui.visibility ? { visibility: def.ui.visibility } : {}),
              },
            },
          },
          handler as never,
        );
      } else {
        server.registerTool(def.name, config, handler as never);
      }
    }
    return server;
  }

  return {
    build,
    invalidate() {
      principals.clear();
      policies.clear();
    },
  };
}
