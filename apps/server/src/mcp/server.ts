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
import {
  COMPACT_LIST_TOKENS,
  COMPACT_RECORD_TOKENS,
  cutMiddle,
  estimateTokens,
  nextPageSize,
  smallerPage,
} from './budget.js';
import { TOOL_CATALOG, TOOL_GROUPS } from './catalog.js';
import { exposureOf, type McpProfile, STANDARD_PROFILE, withoutActions } from './profile.js';
import { type SchemaDetail, slimJsonSchema } from './schema-diet.js';
import type { ToolContext, ToolDefinition, ToolOutput } from './types.js';
import { VIEW_NAMES, viewUri } from './views.js';

interface Rule {
  text: string;
  /** Absent: said on every connection. */
  when?: (profile: McpProfile, tools: ReadonlySet<string>) => boolean;
}

const offers =
  (...names: string[]): NonNullable<Rule['when']> =>
  (_profile, tools) =>
    names.some((name) => tools.has(name));
const offersAll =
  (...names: string[]): NonNullable<Rule['when']> =>
  (_profile, tools) =>
    names.every((name) => tools.has(name));
/** The list tools the first rule names as examples. */
const LIST_EXAMPLES = offersAll('bom_list', 'supplier_search', 'item_search', 'po_list');
const reviewsOnScreen: NonNullable<Rule['when']> = (profile, tools) =>
  profile.ui && tools.has('onboarding_queue') && tools.has('onboarding_get');
/** The buttons a decision is made with call write tools, so a read-only connection has none. */
const decidesOnScreen = (profile: McpProfile) => profile.ui && !profile.readOnly;

const DECIDE_ELSEWHERE = msg(
  '- 승인·낙찰·개찰·발송처럼 되돌리기 어려운 결정은 이 연결에서 할 수 없습니다. 사용자에게 SRM 화면에서 직접 하라고 안내하세요.',
);
const READ_ONLY = msg('- 이 연결은 조회 전용입니다. 등록·수정 요청은 할 수 없다고 안내하세요.');
/** Tool descriptions were written for hosts that show views; this corrects them where there are none. */
const NO_SCREEN = msg(
  '- 이 연결에는 화면이 없습니다. 도구 설명이 화면을 말하더라도 사용자는 볼 수 없으니, 결과는 글로 전하세요.',
);

/**
 * What the model is told at `initialize`. A rule is said only where the connection offers what
 * it is about (ADR-0032): a read-only connection is not told how to revise a BOM, and one
 * without views is not sent to a screen. A rule that names a tool is said only where that tool
 * is offered, whatever took it away: the profile, the account's role or the tool being switched
 * off. An account that may use everything, on a connection that narrows nothing, gets all of
 * the rules without a condition on `ui` being off.
 */
const STANDARD_RULES: readonly Rule[] = [
  { text: msg('Zaidentia SRM (제조업 협력사 관리) 서버입니다.') },
  { text: msg('- 업무 데이터는 항상 도구로 조회하고 추측하지 마세요.') },
  {
    text: msg(
      '- 여러 건(목록)을 보여 달라는 요청에는 목록 도구(bom_list, supplier_search, item_search, po_list, *_list 등)를 한 번 호출하세요. 목록 화면에서 사용자가 행을 눌러 세부로 들어갑니다. 단건 조회 도구(*_get)를 여러 번 불러 목록을 만들지 마세요.',
    ),
    when: (profile, tools) => profile.ui && LIST_EXAMPLES(profile, tools),
  },
  {
    text: msg(
      '- 여러 건(목록)을 보여 달라는 요청에는 목록 도구(*_list, *_search)를 한 번 호출하세요. 단건 조회 도구(*_get)를 여러 번 불러 목록을 만들지 마세요.',
    ),
    when: (profile, tools) => !(profile.ui && LIST_EXAMPLES(profile, tools)),
  },
  {
    text: msg(
      '- 협력사·품목 등록과 협력사 초대는 중복을 스스로 확인합니다. 비슷한 후보가 있다는 응답을 받으면 사용자에게 보여주고, 다른 회사·품목이라고 확인받은 뒤에만 allowSimilar=true로 다시 실행하세요.',
    ),
    when: offers('supplier_create', 'item_create', 'onboarding_invite'),
  },
  {
    text: msg(
      '- BOM은 작성중(draft)일 때만 수정할 수 있습니다. 확정본을 바꾸려면 bom_revise로 새 리비전을 만드세요. 소싱 리스크는 bom_explode(sourcing=true)로 확인합니다.',
    ),
    when: offersAll('bom_revise', 'bom_explode'),
  },
  {
    text: msg(
      '- BOM은 작성중(draft)일 때만 수정할 수 있습니다. 확정본을 바꾸려면 bom_revise로 새 리비전을 만드세요.',
    ),
    when: (_profile, tools) => tools.has('bom_revise') && !tools.has('bom_explode'),
  },
  {
    text: msg('- 소싱 리스크는 bom_explode(sourcing=true)로 확인합니다.'),
    when: (_profile, tools) => !tools.has('bom_revise') && tools.has('bom_explode'),
  },
  {
    text: msg('- AVL에서 usable=true인 협력사만 견적·발주 대상으로 제안하세요.'),
    when: offers('avl_list'),
  },
  {
    text: msg(
      '- 신규 협력사는 직접 등록하기보다 onboarding_invite로 초대해 협력사가 포털에서 정보·서류를 직접 제출하게 하세요. 심사는 onboarding_queue → onboarding_get 화면에서 합니다.',
    ),
    when: (profile, tools) => tools.has('onboarding_invite') && reviewsOnScreen(profile, tools),
  },
  {
    text: msg(
      '- 신규 협력사는 직접 등록하기보다 onboarding_invite로 초대해 협력사가 포털에서 정보·서류를 직접 제출하게 하세요.',
    ),
    when: (profile, tools) => tools.has('onboarding_invite') && !reviewsOnScreen(profile, tools),
  },
  {
    // Staged rows are applied from the view, so without one there is nothing to explain.
    text: msg(
      '- 여러 건을 한꺼번에 등록할 때는 import_template으로 양식을 안내하고, 붙여넣은 표는 import_stage로 검증합니다. 반영은 사용자가 검증 결과 화면에서 직접 합니다. 순서: 품목 → BOM.',
    ),
    when: (profile, tools) => profile.ui && offersAll('import_template', 'import_stage')(profile, tools),
  },
  {
    text: msg(
      '- 승인/낙찰/개찰처럼 되돌리기 어려운 결정은 화면(MCP App)에서 사용자가 직접 수행합니다. 대신 처리할 수 없다고 안내하세요. 첨부 파일 열기, 초대 재발송, 알림 읽음 처리도 화면에서 합니다.',
    ),
    when: decidesOnScreen,
  },
  { text: DECIDE_ELSEWHERE, when: (profile) => !decidesOnScreen(profile) },
  {
    text: msg(
      '- 사용자가 직접 입력할 화면(등록·수정 폼)을 원하면 form_open으로 해당 도구의 입력 화면을 여세요.',
    ),
    when: offers('form_open'),
  },
  {
    text: msg(
      '- 사용자에게 권한이 없는 도구는 노출되지 않습니다. 필요한 업무가 안 보이면 srm_whoami로 권한을 확인하세요.',
    ),
    when: offers('srm_whoami'),
  },
  {
    text: msg('- 사용자에게 권한이 없는 도구는 노출되지 않습니다.'),
    when: (_profile, tools) => !tools.has('srm_whoami'),
  },
  {
    text: msg(
      '- 응답·화면 언어는 사용자 계정 설정을 따릅니다. 사용자가 언어 변경을 원하면 srm_preferences_set으로 바꾸세요.',
    ),
    when: offers('srm_preferences_set'),
  },
  {
    text: msg('- 응답 언어는 사용자 계정 설정을 따릅니다.'),
    when: (_profile, tools) => !tools.has('srm_preferences_set'),
  },
  { text: READ_ONLY, when: (profile) => profile.readOnly },
  { text: NO_SCREEN, when: (profile) => !profile.ui },
];

/**
 * The rules of a compact connection (ADR-0032): what holds for every tool, in a third of the
 * tokens. What is particular to one area (BOM revisions, AVL, imports) is in the descriptions
 * of its tools, which a host with deferred tool loading reads only when needed.
 */
const COMPACT_RULES: readonly Rule[] = [
  { text: msg('Zaidentia SRM(제조업 협력사 관리) 서버입니다.') },
  {
    text: msg(
      '- 업무 데이터는 반드시 도구로 조회하고 추측하지 마세요. ID는 조회 결과에 나온 값을 그대로 쓰고 지어내지 마세요.',
    ),
  },
  {
    text: msg(
      '- 여러 건을 보여 달라는 요청에는 목록 도구(*_list, *_search)를 한 번만 호출하세요. 목록이 길면 글에는 앞의 몇 건만 오고 전체는 화면에 표시됩니다. 이어서 봐야 하면 결과 끝에 적힌 page·pageSize로 조회하세요.',
    ),
    when: (profile) => profile.ui,
  },
  {
    text: msg(
      '- 여러 건을 보여 달라는 요청에는 목록 도구(*_list, *_search)를 한 번만 호출하세요. 목록이 길면 앞의 몇 건만 옵니다. 더 필요하면 조건을 좁히거나 결과 끝에 적힌 page·pageSize로 이어서 조회하세요.',
    ),
    when: (profile) => !profile.ui,
  },
  {
    text: msg(
      '- 승인·낙찰·개찰·발송처럼 되돌리기 어려운 결정은 사용자가 화면에서 직접 합니다. 대신 처리할 수 없다고 안내하세요.',
    ),
    when: decidesOnScreen,
  },
  { text: DECIDE_ELSEWHERE, when: (profile) => !decidesOnScreen(profile) },
  {
    text: msg('- 등록·수정에 넣을 값이 많으면 form_open으로 입력 화면을 열어 사용자가 직접 입력하게 하세요.'),
    when: offers('form_open'),
  },
  { text: READ_ONLY, when: (profile) => profile.readOnly },
  { text: NO_SCREEN, when: (profile) => !profile.ui },
];
const TOOL_NAMES = msg('- 업무별 도구 이름: {0}');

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
export function instructionsFor(profile: McpProfile, locale: Locale, modelTools: readonly string[]): string {
  const tools = new Set(modelTools);
  const lines = (profile.compact ? COMPACT_RULES : STANDARD_RULES)
    .filter((rule) => !rule.when || rule.when(profile, tools))
    .map((rule) => tr(rule.text, locale));
  const glossary = profile.compact ? toolGlossary(modelTools) : '';
  if (glossary) lines.push(translate(TOOL_NAMES, [glossary], locale));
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
      // The call is validated in `wrap`, in the account's language and with the VALIDATION code.
      // Validated here, the SDK would answer before that, in the language of the process.
      validate: (value: unknown) => ({ value }),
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

/** How many rows a list result holds, where its data says so (`items`, `page.items`, `entries`). */
function rowsIn(data: Record<string, unknown> | undefined): number | undefined {
  if (!data) return undefined;
  const page = data.page;
  const holders = page && typeof page === 'object' ? [data, page as Record<string, unknown>] : [data];
  for (const holder of holders) {
    for (const key of ['items', 'entries', 'rows']) {
      const value = holder[key];
      if (Array.isArray(value)) return value.length;
    }
  }
  return undefined;
}

/** How many rows the whole list has, where its data says so (`total`, `page.total`). */
function totalIn(data: Record<string, unknown> | undefined): number | undefined {
  if (!data) return undefined;
  const page = data.page;
  const holders = page && typeof page === 'object' ? [data, page as Record<string, unknown>] : [data];
  for (const holder of holders) {
    if (typeof holder.total === 'number') return holder.total;
  }
  return undefined;
}

/**
 * The line that stands where a text was cut: how much is missing and, for a result, where the
 * rest is (`rest`: on the screen, or behind a narrower query).
 */
function cutNote(omitted: number, rest?: 'screen' | 'narrower'): string {
  const cut = omitted ? t`… 가운데 ${omitted}줄은 줄였습니다.` : t`… 긴 줄은 뒷부분을 줄였습니다.`;
  if (!rest) return cut;
  return `${cut} ${rest === 'screen' ? t`전체 내용은 화면에 표시됩니다.` : t`조건을 좁힐 수 있으면 좁혀서 다시 조회하세요.`}`;
}

/**
 * The line a list page ends with on a compact connection when rows follow it, so that going on
 * is the same step on every page and a page without the line is the last. `shown`: the rows
 * of this page when they are fewer than were asked for.
 */
function pageNote(next: { page: number; pageSize: number }, onScreen: boolean, shown?: number): string {
  if (shown === undefined)
    return t`… 이어서 보려면 page=${next.page}, pageSize=${next.pageSize}로 조회하세요.`;
  const line = t`… 글이 길어 ${shown}건만 담았습니다. 이어서 보려면 page=${next.page}, pageSize=${next.pageSize}로 조회하세요.`;
  return onScreen ? `${line} ${t`전체 목록은 화면에 표시됩니다.`}` : line;
}

/**
 * `_meta.locale` tells views which language to render in (the account's, ADR-0027). A compact
 * connection gets a long text with its middle left out; the view still gets the whole result
 * (`hasView`: the tool opens one). Without views nothing reads the structured result, so a
 * compact connection leaves it out as well: a host that hands it to the model would spend
 * several times the text on it. A read-only connection has none of the tools behind a view's
 * buttons, so its results say that nothing may be done (`withoutActions`) and the view is told
 * why (`_meta.readOnly`). Must be called in the account's locale.
 */
export function toResult(
  out: ToolOutput,
  locale: Locale,
  profile: McpProfile,
  hasView = true,
): CallToolResult {
  const onScreen = profile.ui && hasView;
  const text = profile.compact
    ? cutMiddle(out.text, COMPACT_RECORD_TOKENS, (omitted) =>
        cutNote(omitted, onScreen ? 'screen' : 'narrower'),
      )
    : out.text;
  const forView = <T>(value: T): T => (profile.readOnly ? withoutActions(value) : value);
  const structured = profile.compact && !profile.ui ? undefined : forView(out.data);
  return {
    content: [{ type: 'text', text }],
    ...(structured ? { structuredContent: structured } : {}),
    _meta: {
      locale,
      ...(profile.ui && profile.readOnly ? { readOnly: true } : {}),
      ...(profile.ui && out.viewOnly ? { viewOnly: forView(out.viewOnly) } : {}),
    },
  };
}

/**
 * The structured error repeats the text; a text-only compact connection gets it once, and its
 * code in `_meta`, which costs the model nothing and is what the traffic log reads. A compact
 * connection gets a long message (one line per wrong row of a table) with its middle left out.
 * Must be called in the account's locale.
 */
function errorResult(message: string, code: string, locale: Locale, profile: McpProfile): CallToolResult {
  const textOnly = profile.compact && !profile.ui;
  const text = profile.compact
    ? cutMiddle(message, COMPACT_RECORD_TOKENS, (omitted) => cutNote(omitted))
    : message;
  return {
    isError: true,
    content: [{ type: 'text', text }],
    ...(textOnly ? {} : { structuredContent: { error: { code, message: text } } }),
    _meta: { locale, ...(textOnly ? { code } : {}) },
  };
}

/** How many of the things wrong with a call a compact connection is told at once. */
const COMPACT_ISSUES = 5;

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
        // PostgreSQL refuses U+0000 in text, and a message may repeat a value of the call.
        errorMessage: error?.message.replaceAll('\u0000', '').slice(0, 1000) ?? null,
      });
    } catch (err) {
      deps.logger.warn({ err }, 'failed to record tool call');
    }
  }

  function wrap(def: ToolDefinition, toolCtx: ToolContext, clientId: string) {
    const locale = toolCtx.principal.locale;
    const profile = toolCtx.profile ?? STANDARD_PROFILE;
    const onScreen = profile.ui && !!def.ui;
    return (args: unknown): Promise<CallToolResult> => runWithLocale(locale, () => run(args));

    /**
     * A page of a list on a compact connection. One too long is asked for again in a smaller
     * page: cutting its text would lose rows for good, since the next page of the size first
     * asked for starts after them. Every page that has rows after it says how to go on.
     */
    async function fitPage(args: unknown, parsed: unknown, out: ToolOutput): Promise<ToolOutput> {
      if (def.annotations?.readOnlyHint !== true) return out;
      const { page, pageSize } = parsed as { page?: unknown; pageSize?: unknown };
      if (typeof page !== 'number' || typeof pageSize !== 'number') return out;
      const rows = rowsIn(out.data);
      const total = totalIn(out.data);
      // Without a total the rows were not read by page: the "next page" would be the same rows.
      if (rows === undefined || total === undefined) return out;
      const offset = (page - 1) * pageSize;
      // Room for the rows: the budget less the longest line that can follow them.
      const longest = pageNote({ page: offset + 2, pageSize: Math.max(pageSize, 50) }, onScreen, pageSize);
      const room = COMPACT_LIST_TOKENS - estimateTokens(longest) - 3;
      /** Where to go on after a page of `size` that held `shown` rows, in pages as large as fit. */
      const after = (text: string, shown: number, size: number) => {
        // A page that was not full: the one after it, by the same size.
        if (shown !== size) return { page: offset / size + 2, pageSize: size };
        const next = offset + shown;
        const nextSize = nextPageSize(text, shown, next, size, room);
        return { page: next / nextSize + 1, pageSize: nextSize };
      };

      const more = offset + rows < total;
      const whole = more
        ? { ...out, text: `${out.text}\n${pageNote(after(out.text, rows, pageSize), onScreen)}` }
        : out;
      if (estimateTokens(whole.text) <= COMPACT_LIST_TOKENS) return whole;

      try {
        const smaller = await smallerPage(
          { text: out.text, rows },
          page,
          pageSize,
          room,
          async (nextPage, size) => {
            const again = await def.handler(
              def.input.parse({ ...(args as object), page: nextPage, pageSize: size }),
              toolCtx,
            );
            return { text: again.text, rows: rowsIn(again.data) };
          },
        );
        if (!smaller) return whole;
        // The view keeps the page that was asked for; only the text is the smaller one.
        const next = after(smaller.text, smaller.pageSize, smaller.pageSize);
        return { ...out, text: `${smaller.text}\n${pageNote(next, onScreen, smaller.pageSize)}` };
      } catch (err) {
        // The page that was asked for is there; reading it again in parts is what failed.
        deps.logger.warn({ err, tool: def.name }, 'could not read a smaller page');
        return whole;
      }
    }

    async function run(args: unknown): Promise<CallToolResult> {
      const started = performance.now();
      try {
        const parsed = def.input.parse(args ?? {});
        const whole = await def.handler(parsed, toolCtx);
        const out = profile.compact ? await fitPage(args ?? {}, parsed, whole) : whole;
        void logCall(toolCtx.principal, clientId, def.name, 'success', started);
        return toResult(out, locale, profile, !!def.ui);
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
          return errorResult(err.message, err.code, locale, profile);
        }
        if (err instanceof ZodError) {
          const issues = err.issues.map((i) => `${i.path.join('.') || t`입력`}: ${tr(i.message)}`);
          const message = issues.join('; ');
          void logCall(toolCtx.principal, clientId, def.name, 'error', started, {
            code: 'VALIDATION',
            message,
          });
          // A pasted table can be wrong in every row; a small window is told where to start.
          const said =
            profile.compact && issues.length > COMPACT_ISSUES
              ? `${issues.slice(0, COMPACT_ISSUES).join('; ')} ${t`…외 ${issues.length - COMPACT_ISSUES}건`}`
              : message;
          return errorResult(t`입력값 오류 - ${said}`, 'VALIDATION', locale, profile);
        }
        deps.logger.error({ err, tool: def.name }, 'tool failed');
        void logCall(toolCtx.principal, clientId, def.name, 'error', started, {
          code: 'INTERNAL',
          message: err instanceof Error ? err.message : String(err),
        });
        return errorResult(
          t`처리 중 오류가 발생했습니다. 잠시 후 다시 시도하세요.`,
          'INTERNAL',
          locale,
          profile,
        );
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
        // In the account's locale: a description may be composed when it is read (form_open).
        description: runWithLocale(locale, () =>
          tr((profile.compact && def.compactDescription) || def.description, locale),
        ),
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
    /** The language answers to this caller are written in, for what is said before `build`. */
    async localeOf(authInfo: McpAuthInfo | undefined): Promise<Locale> {
      const userId = authInfo?.extra?.userId;
      return (userId ? await principalFor(userId) : null)?.locale ?? defaultLocale();
    },
    invalidate() {
      principals.clear();
      policies.clear();
    },
  };
}
