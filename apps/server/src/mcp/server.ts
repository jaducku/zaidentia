import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from '@modelcontextprotocol/ext-apps/server';
import { type CallToolResult, McpServer } from '@modelcontextprotocol/server';
import { type Db, mcpToolCalls, mcpToolPolicies } from '@zaidentia/db';
import { type Locale, msg, t, tr, translate, translateJsonSchema } from '@zaidentia/shared/i18n';
import { eq } from 'drizzle-orm';
import { ZodError } from 'zod';
import type { McpAuthInfo } from '../auth/access-token.js';
import { loadPrincipal, type Principal } from '../auth/principal.js';
import type { Logger } from '../logger.js';
import type { Actor } from '../modules/actor.js';
import { DomainError } from '../platform/errors.js';
import { defaultLocale, runWithLocale, toolTitle } from '../platform/i18n.js';
import type { Services } from '../services.js';
import { COMPACT_TEXT_TOKENS, fitText } from './budget.js';
import { TOOL_CATALOG, TOOL_GROUPS } from './catalog.js';
import { exposureOf, type McpProfile, STANDARD_PROFILE } from './profile.js';
import { type SchemaDetail, slimJsonSchema } from './schema-diet.js';
import type { ToolContext, ToolDefinition, ToolOutput } from './types.js';
import { VIEW_NAMES, viewUri } from './views.js';

export const SERVER_INSTRUCTIONS = msg(`Zaidentia SRM (제조업 협력사 관리) 서버입니다.
- 업무 데이터는 항상 도구로 조회하고 추측하지 마세요.
- 여러 건(목록)을 보여 달라는 요청에는 목록 도구(bom_list, supplier_search, item_search, po_list, *_list 등)를 한 번 호출하세요. 목록 화면에서 사용자가 행을 눌러 세부로 들어갑니다. 단건 조회 도구(*_get)를 여러 번 불러 목록을 만들지 마세요.
- 협력사·품목 등록과 협력사 초대는 중복을 스스로 확인합니다. 비슷한 후보가 있다는 응답을 받으면 사용자에게 보여주고, 다른 회사·품목이라고 확인받은 뒤에만 allowSimilar=true로 다시 실행하세요.
- BOM은 작성중(draft)일 때만 수정할 수 있습니다. 확정본을 바꾸려면 bom_revise로 새 리비전을 만드세요. 소싱 리스크는 bom_explode(sourcing=true)로 확인합니다.
- AVL에서 usable=true인 협력사만 견적·발주 대상으로 제안하세요.
- 신규 협력사는 직접 등록하기보다 onboarding_invite로 초대해 협력사가 포털에서 정보·서류를 직접 제출하게 하세요. 심사는 onboarding_queue → onboarding_get 화면에서 합니다.
- 여러 건을 한꺼번에 등록할 때는 import_template으로 양식을 안내하고, 붙여넣은 표는 import_stage로 검증합니다. 반영은 사용자가 검증 결과 화면에서 직접 합니다. 순서: 품목 → BOM.
- 승인/낙찰/개찰처럼 되돌리기 어려운 결정은 화면(MCP App)에서 사용자가 직접 수행합니다. 대신 처리할 수 없다고 안내하세요. 첨부 파일 열기, 초대 재발송, 알림 읽음 처리도 화면에서 합니다.
- 사용자가 직접 입력할 화면(등록·수정 폼)을 원하면 form_open으로 해당 도구의 입력 화면을 여세요.
- 사용자에게 권한이 없는 도구는 노출되지 않습니다. 필요한 업무가 안 보이면 srm_whoami로 권한을 확인하세요.
- 응답·화면 언어는 사용자 계정 설정을 따릅니다. 사용자가 언어 변경을 원하면 srm_preferences_set으로 바꾸세요.`);

/**
 * Instructions for a compact connection (ADR-0032): the rules that hold for every tool, in a
 * third of the tokens. What is particular to one area (BOM revisions, AVL, imports) is in the
 * descriptions of its tools, which a host with deferred tool loading reads only when needed.
 */
const COMPACT_INTRO = msg('Zaidentia SRM(제조업 협력사 관리) 서버입니다.');
const COMPACT_RULES = {
  data: msg(
    '- 업무 데이터는 반드시 도구로 조회하고 추측하지 마세요. ID는 조회 결과에 나온 값을 그대로 쓰고 지어내지 마세요.',
  ),
  listOnScreen: msg(
    '- 여러 건을 보여 달라는 요청에는 목록 도구(*_list, *_search)를 한 번만 호출하세요. 결과 글은 앞부분만 오고 전체 목록은 화면에 표시됩니다. 더 필요하면 조건을 좁혀 다시 조회하세요.',
  ),
  listTextOnly: msg(
    '- 여러 건을 보여 달라는 요청에는 목록 도구(*_list, *_search)를 한 번만 호출하세요. 결과 글은 앞부분만 옵니다. 더 필요하면 조건을 좁히거나 다음 페이지를 조회하세요.',
  ),
  decideOnScreen: msg(
    '- 승인·낙찰·개찰·발송처럼 되돌리기 어려운 결정은 사용자가 화면에서 직접 합니다. 대신 처리할 수 없다고 안내하세요.',
  ),
  decideElsewhere: msg(
    '- 승인·낙찰·개찰·발송처럼 되돌리기 어려운 결정은 이 연결에서 할 수 없습니다. 사용자에게 SRM 화면에서 직접 하라고 안내하세요.',
  ),
  form: msg('- 등록·수정에 넣을 값이 많으면 form_open으로 입력 화면을 열어 사용자가 직접 입력하게 하세요.'),
  readOnly: msg('- 이 연결은 조회 전용입니다. 등록·수정 요청은 할 수 없다고 안내하세요.'),
  names: msg('- 업무별 도구 이름: {0}'),
} as const;

/** "협력사 supplier_*, 발주 po_*": maps the words people use to the tool names a host lists. */
function toolGlossary(names: readonly string[]): string {
  const byLabel = new Map<string, string[]>();
  for (const name of names) {
    const prefix = name.split('_')[0] ?? '';
    const label = TOOL_GROUPS[prefix];
    if (!label) continue;
    const prefixes = byLabel.get(label) ?? [];
    if (!prefixes.includes(prefix)) prefixes.push(prefix);
    byLabel.set(label, prefixes);
  }
  return [...byLabel]
    .map(([label, prefixes]) => `${label} ${prefixes.map((p) => `${p}_*`).join('/')}`)
    .join(', ');
}

/** Must be called in the account's locale: the group labels are read in the current one. */
function instructionsFor(profile: McpProfile, locale: Locale, modelTools: readonly string[]): string {
  if (!profile.compact) return tr(SERVER_INSTRUCTIONS, locale);
  const rules: string[] = [COMPACT_INTRO, COMPACT_RULES.data];
  rules.push(profile.ui ? COMPACT_RULES.listOnScreen : COMPACT_RULES.listTextOnly);
  rules.push(profile.ui ? COMPACT_RULES.decideOnScreen : COMPACT_RULES.decideElsewhere);
  if (modelTools.includes('form_open')) rules.push(COMPACT_RULES.form);
  if (profile.readOnly) rules.push(COMPACT_RULES.readOnly);
  const lines = rules.map((rule) => tr(rule, locale));
  const glossary = toolGlossary(modelTools);
  if (glossary) lines.push(translate(COMPACT_RULES.names, [glossary], locale));
  return lines.join('\n');
}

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
 * The tool's zod input schema, listed with its descriptions in `locale` and without what a
 * model does not need (ADR-0032). Validation stays zod's own; only the JSON Schema shown to
 * the client changes.
 */
function listedSchema(def: ToolDefinition, locale: Locale, detail: SchemaDetail) {
  const std = def.input['~standard'] as unknown as {
    jsonSchema: {
      input: (o: unknown) => Record<string, unknown>;
      output: (o: unknown) => Record<string, unknown>;
    };
  };
  const convert = (io: 'input' | 'output') => (options: unknown) => {
    const key = `${def.name}|${io}|${locale}|${detail}|${JSON.stringify(options)}`;
    let json = schemaCache.get(key);
    if (!json) {
      json = slimJsonSchema(translateJsonSchema(std.jsonSchema[io](options), locale), detail);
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

/**
 * `_meta.locale` tells views which language to render in (the account's, ADR-0027). A compact
 * connection gets the text cut to its budget; the view still gets the whole result. Without
 * views nothing reads the structured result, so a compact connection leaves it out as well:
 * a host that hands it to the model would spend several times the text on it.
 */
export function toResult(out: ToolOutput, locale: Locale, profile: McpProfile): CallToolResult {
  const text = profile.compact ? fitText(out.text, COMPACT_TEXT_TOKENS, profile.ui) : out.text;
  const structured = profile.compact && !profile.ui ? undefined : out.data;
  return {
    content: [{ type: 'text', text }],
    ...(structured ? { structuredContent: structured } : {}),
    _meta: { locale, ...(profile.ui && out.viewOnly ? { viewOnly: out.viewOnly } : {}) },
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
        outcome,
        durationMs: Math.round(performance.now() - started),
        errorCode: error?.code ?? null,
        errorMessage: error?.message.slice(0, 1000) ?? null,
      });
    } catch (err) {
      deps.logger.warn({ err }, 'failed to record tool call');
    }
  }

  function wrap(def: ToolDefinition, toolCtx: ToolContext, clientId: string) {
    const locale = toolCtx.principal.locale;
    const profile = toolCtx.profile ?? STANDARD_PROFILE;
    return (args: unknown): Promise<CallToolResult> => runWithLocale(locale, () => run(args));
    async function run(args: unknown): Promise<CallToolResult> {
      const started = performance.now();
      try {
        const parsed = def.input.parse(args ?? {});
        const out = await def.handler(parsed, toolCtx);
        void logCall(toolCtx.principal, clientId, def.name, 'success', started);
        return toResult(out, locale, profile);
      } catch (err) {
        if (err instanceof DomainError) {
          void logCall(
            toolCtx.principal,
            clientId,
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
          void logCall(toolCtx.principal, clientId, def.name, 'error', started, {
            code: 'VALIDATION',
            message,
          });
          return errorResult(t`입력값 오류 - ${message}`, 'VALIDATION', locale);
        }
        deps.logger.error({ err, tool: def.name }, 'tool failed');
        void logCall(toolCtx.principal, clientId, def.name, 'error', started, {
          code: 'INTERNAL',
          message: err instanceof Error ? err.message : String(err),
        });
        return errorResult(t`처리 중 오류가 발생했습니다. 잠시 후 다시 시도하세요.`, 'INTERNAL', locale);
      }
    }
  }

  /**
   * Builds an McpServer exposing only the tools this user may use, in the user's language,
   * narrowed to what the connection's profile asks for (ADR-0032).
   */
  async function build(
    authInfo: McpAuthInfo | undefined,
    profile: McpProfile = STANDARD_PROFILE,
  ): Promise<McpServer> {
    const userId = authInfo?.extra?.userId;
    const principal = userId ? await principalFor(userId) : null;
    const locale = principal?.locale ?? defaultLocale();
    const internal = principal?.userType === 'internal' ? principal : null;
    const disabled = internal ? await disabledTools() : new Set<string>();

    const listed = internal
      ? TOOL_CATALOG.filter((def) => !disabled.has(def.name) && internal.permissions.has(def.permission))
          .map((def) => ({ def, exposure: exposureOf(def, profile) }))
          .filter((entry) => entry.exposure !== 'none')
      : [];
    const modelTools = listed.filter((entry) => entry.exposure === 'model').map((entry) => entry.def.name);

    const server = new McpServer(
      { name: 'zaidentia-srm', title: 'Zaidentia SRM', version: deps.version },
      { instructions: runWithLocale(locale, () => instructionsFor(profile, locale, modelTools)) },
    );

    if (profile.ui) {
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
    }

    if (!internal) return server;

    const clientId = authInfo?.clientId ?? '';
    const actor: Actor = {
      userId: internal.userId,
      name: internal.name,
      permissions: internal.permissions,
      supplierId: null,
      audit: { channel: 'mcp', actorType: 'user', actorUserId: internal.userId, clientId },
    };
    const byName = new Map(TOOL_CATALOG.map((t) => [t.name, t]));
    const isAvailable = (name: string) => {
      const def = byName.get(name);
      return !!def && !disabled.has(name) && internal.permissions.has(def.permission);
    };
    const toolCtx: ToolContext = {
      principal: internal,
      actor,
      services: deps.services,
      isAvailable,
      refreshPrincipal: () => principals.delete(internal.userId),
      profile,
    };

    const detail: SchemaDetail = profile.compact ? 'compact' : 'standard';
    for (const { def, exposure } of listed) {
      const config = {
        title: toolTitle(def.title, locale),
        description: tr((profile.compact && def.compactDescription) || def.description, locale),
        inputSchema: listedSchema(def, locale, detail),
        ...(def.annotations ? { annotations: def.annotations } : {}),
      };
      const handler = wrap(def, toolCtx, clientId);
      if (def.ui && profile.ui) {
        // Outside the chosen toolsets a tool stays callable from views, hidden from the model.
        const visibility = exposure === 'app' ? (['app'] as const) : def.ui.visibility;
        registerAppTool(
          server,
          def.name,
          {
            ...config,
            _meta: {
              ui: {
                resourceUri: viewUri(def.ui.view),
                ...(visibility ? { visibility: [...visibility] } : {}),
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
