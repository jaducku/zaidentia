import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { mcpToolCalls, roles, supplierRiskScores, suppliers, userRoles, users } from '@zaidentia/db';
import { ALL_PERMISSIONS } from '@zaidentia/shared';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { McpAuthInfo } from '../src/auth/access-token.js';
import { createLogger } from '../src/logger.js';
import {
  COMPACT_LIST_TOKENS,
  COMPACT_RECORD_TOKENS,
  cutMiddle,
  estimateTokens,
  nextPageSize,
  shareThatFits,
  smallerPage,
} from '../src/mcp/budget.js';
import { TOOL_CATALOG } from '../src/mcp/catalog.js';
import {
  exposureOf,
  ProfileError,
  parseProfile,
  STANDARD_PROFILE,
  TOOLSET_NAMES,
  toolsetOf,
  withoutActions,
} from '../src/mcp/profile.js';
import { slimJsonSchema } from '../src/mcp/schema-diet.js';
import { createMcpServerFactory, instructionsFor, toResult } from '../src/mcp/server.js';
import { outcomeOf } from '../src/mcp/traffic.js';
import { createServices } from '../src/services.js';
import { bizRegNo, describeDb, testDb } from './helpers.js';

const profile = (query: string) => parseProfile(new URLSearchParams(query));

/**
 * Budgets for the tool list a model reads, in estimated tokens (`estimateTokens`, within about
 * 1% of the Gemma tokenizer for a tool list), a little above what the catalog costs today. A
 * change that crosses one has to earn it: shorten a description, split a schema, or raise the
 * budget on purpose in the same change.
 */
const STANDARD_LIST_BUDGET = 35_000;
const COMPACT_LIST_BUDGET = 30_500;
/** One work area plus the core tools, on a compact connection. */
const TOOLSET_BUDGET = 4_500;

describe('MCP connection profile (ADR-0032)', () => {
  it('reads the profile from the endpoint URL', () => {
    expect(profile('')).toEqual(STANDARD_PROFILE);
    expect(profile('profile=standard&toolsets=all')).toEqual(STANDARD_PROFILE);
    expect(profile('profile=Compact')).toMatchObject({ compact: true, toolsets: null, ui: true });
    const narrowed = profile('profile=compact&toolsets=Orders,%20quality&toolsets=items&readonly=1&ui=off');
    expect(narrowed).toMatchObject({ compact: true, readOnly: true, ui: false });
    // The tools without a view (who am I, reference codes) come with every toolset.
    expect([...narrowed.toolsets!].sort()).toEqual(['core', 'items', 'orders', 'quality']);
    expect(profile('readonly=off&ui=TRUE')).toEqual(STANDARD_PROFILE);
    // The same option twice is fine as long as it says the same thing.
    expect(profile('readonly=1&readonly=on').readOnly).toBe(true);
  });

  it('reads an option name as it was meant', () => {
    // A connection asked to be read-only must not come out writable over a capital letter.
    expect(profile('readOnly=1').readOnly).toBe(true);
    expect(profile('read_only=true').readOnly).toBe(true);
    expect(profile('READ-ONLY=yes').readOnly).toBe(true);
    expect(profile('readonly').readOnly).toBe(true);
    expect(profile('Profile=compact&UI=off')).toMatchObject({ compact: true, ui: false });
    expect([...profile('toolset=orders').toolsets!].sort()).toEqual(['core', 'orders']);
  });

  it('rejects what it does not know instead of listing something else', () => {
    expect(() => profile('profile=tiny')).toThrow(ProfileError);
    expect(() => profile('toolsets=orders,order')).toThrow(/order/);
    expect(() => profile('readonly=maybe')).toThrow(ProfileError);
    expect(() => profile('ui=none')).toThrow(ProfileError);
    // A name it does not know is refused too: a typo would otherwise list everything.
    expect(() => profile('readonyl=1')).toThrow(/readonyl/);
    expect(() => profile('profile=compact&utm_source=x')).toThrow(/utm_source/);
    // Two answers to one question, and an unknown toolset hidden behind `all`.
    expect(() => profile('readonly=0&readonly=1')).toThrow(ProfileError);
    expect(() => profile('profile=compact&profile=standard')).toThrow(ProfileError);
    expect(() => profile('toolsets=all,bogus')).toThrow(/bogus/);
    // What it repeats from the address is short and has no control characters.
    const message = (query: string) => {
      try {
        profile(query);
        return '';
      } catch (err) {
        return (err as Error).message;
      }
    };
    expect(message('ui=a%00b%0Ac')).toContain("'abc'");
    expect(message(`profile=${'x'.repeat(500)}`).length).toBeLessThan(160);
    // A name every object answers to is an unknown option like any other, not a crash.
    for (const name of ['constructor', 'Constructor', 'toString', 'hasOwnProperty', '__proto__', 'valueOf']) {
      expect(() => profile(`${name}=1`), name).toThrow(ProfileError);
      expect(message(`${name}=1`), name).toContain(`'${name}'`);
    }
    // `toolsets` that names nothing is not "every toolset": that is the widest list there is.
    for (const query of [
      'toolsets=',
      'toolsets',
      'toolsets=,',
      'toolsets=%20',
      'toolsets=orders&toolsets=',
    ]) {
      expect(() => profile(query), query).toThrow(ProfileError);
      expect(message(query), query).toContain('toolsets');
    }
    expect([...profile('toolsets=orders,').toolsets!].sort()).toEqual(['core', 'orders']);
  });

  it('turns off what may be done on a read-only connection, and keeps what may be seen', () => {
    const data = {
      kind: 'supplier_detail',
      canEdit: true,
      canApprove: true,
      canSeeSuppliers: true,
      cancelled: true,
      canText: 'yes',
      supplier: { id: 's1', can: { edit: true, submit: true, spend: true, note: 'x' } },
      rows: [{ canRevoke: true, name: '가' }, { can: { review: true } }, null, 3],
      when: new Date(0),
    };
    const before = structuredClone(data);
    expect(withoutActions(data)).toEqual({
      kind: 'supplier_detail',
      canEdit: false,
      canApprove: false,
      canSeeSuppliers: true,
      cancelled: true,
      canText: 'yes',
      supplier: { id: 's1', can: { edit: false, submit: false, spend: true, note: 'x' } },
      rows: [{ canRevoke: false, name: '가' }, { can: { review: false } }, null, 3],
      when: new Date(0),
    });
    // What the handler built is left as it was.
    expect(data).toEqual(before);
    expect(withoutActions(undefined)).toBeUndefined();
    expect(withoutActions(null)).toBeNull();
  });

  it('names in its rules only tools the connection offers, whatever took one away', () => {
    const catalog = new Set(TOOL_CATALOG.map((def) => def.name));
    for (const query of [
      '',
      'ui=off',
      'readonly=1',
      'toolsets=bom,onboarding',
      'profile=compact',
      'profile=compact&ui=off',
    ]) {
      const narrowed = profile(query);
      const offered = TOOL_CATALOG.filter((def) => exposureOf(def, narrowed) === 'model').map(
        (def) => def.name,
      );
      expect(offered.length, query).toBeGreaterThan(10);
      // One tool less, as for a role without its permission or a tool an admin switched off.
      for (const gone of offered) {
        const rest = offered.filter((name) => name !== gone);
        const said = instructionsFor(narrowed, 'ko', rest).match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [];
        for (const name of said) {
          if (catalog.has(name)) expect(rest, `${query || 'standard'} without ${gone}`).toContain(name);
        }
      }
    }
    // What is left of a rule when the tool it sends the model to is gone.
    const all = TOOL_CATALOG.map((def) => def.name);
    const without = (...gone: string[]) =>
      instructionsFor(
        STANDARD_PROFILE,
        'ko',
        all.filter((name) => !gone.includes(name)),
      );
    expect(without('srm_whoami')).toContain('권한이 없는 도구는 노출되지 않습니다.');
    expect(without('bom_explode')).toContain('bom_revise로 새 리비전을 만드세요.');
    expect(without('bom_explode')).not.toContain('소싱 리스크');
    expect(without('onboarding_get')).toContain('onboarding_invite');
    expect(without('onboarding_get')).not.toContain('onboarding_queue');
    // Nothing taken away: the rules as they were before connections could be narrowed.
    expect(without()).toContain('bom_explode(sourcing=true)');
    expect(without()).toContain('onboarding_queue → onboarding_get');
    expect(without()).toContain('srm_whoami로 권한을 확인하세요.');
  });

  it('gives every tool a toolset and says whether it changes data', () => {
    for (const def of TOOL_CATALOG) {
      expect(TOOLSET_NAMES, def.name).toContain(toolsetOf(def));
      // `readonly=1` relies on this hint; a tool without it would silently count as a write.
      expect(typeof def.annotations?.readOnlyHint, def.name).toBe('boolean');
    }
  });

  it('decides who may call a tool', () => {
    const read = { ui: { view: 'orders' }, annotations: { readOnlyHint: true } };
    const write = { ui: { view: 'orders' }, annotations: { readOnlyHint: false } };
    const appOnly = {
      ui: { view: 'orders', visibility: ['app' as const] },
      annotations: { readOnlyHint: true },
    };
    const core = { annotations: { readOnlyHint: true } };
    const form = { ui: { view: 'forms' }, annotations: { readOnlyHint: true } };

    expect(exposureOf(read, STANDARD_PROFILE)).toBe('model');
    expect(exposureOf(appOnly, STANDARD_PROFILE)).toBe('app');

    // Outside the chosen toolsets a tool stays callable from views: they open records of other areas.
    const quality = profile('toolsets=quality');
    expect(exposureOf(read, quality)).toBe('app');
    expect(exposureOf(core, quality)).toBe('model');
    expect(exposureOf(read, profile('toolsets=orders'))).toBe('model');

    // Without views there is nobody left to call it.
    const textOnly = profile('toolsets=quality&ui=off');
    expect(exposureOf(read, textOnly)).toBe('none');
    expect(exposureOf(appOnly, profile('ui=off'))).toBe('none');
    expect(exposureOf(form, profile('ui=off'))).toBe('none');

    const readOnly = profile('readonly=1');
    expect(exposureOf(write, readOnly)).toBe('none');
    expect(exposureOf(read, readOnly)).toBe('model');
    expect(exposureOf(form, readOnly)).toBe('none');
  });
});

describe('listed schemas (ADR-0032)', () => {
  const uuid = '^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12})$';
  const schema = {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    properties: {
      id: { type: 'string', format: 'uuid', pattern: uuid },
      code: { type: 'string', pattern: '^[A-Z0-9-]{2,40}$', minLength: 2, maxLength: 40 },
      page: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER, default: 1 },
      delta: { type: 'integer', minimum: -Number.MAX_SAFE_INTEGER, maximum: 100 },
      // Property names that are also keywords must survive.
      pattern: { type: 'string', description: '무늬' },
      maxLength: { type: 'number', exclusiveMinimum: 0 },
      lines: {
        type: 'array',
        minItems: 1,
        maxItems: 200,
        items: {
          type: 'object',
          properties: {
            dueDate: {
              anyOf: [
                { type: 'string', format: 'date', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
                { type: 'null' },
              ],
            },
          },
          required: ['dueDate'],
        },
      },
    },
    required: ['id'],
  };

  it('drops only what says nothing new, for every host', () => {
    const before = JSON.stringify(schema);
    const listed = slimJsonSchema(schema) as typeof schema;
    expect(JSON.stringify(schema)).toBe(before);
    expect(listed).not.toHaveProperty('$schema');
    expect(listed.properties.id).toEqual({ type: 'string', format: 'uuid' });
    // An expression without a format is information; so are real limits.
    expect(listed.properties.code).toEqual(schema.properties.code);
    expect(listed.properties.page).toEqual({ type: 'integer', minimum: 1, default: 1 });
    expect(listed.properties.delta).toEqual({ type: 'integer', maximum: 100 });
    expect(listed.properties.pattern).toEqual(schema.properties.pattern);
    expect(listed.properties.maxLength).toEqual(schema.properties.maxLength);
    expect(listed.properties.lines.items.properties.dueDate.anyOf[0]).toEqual({
      type: 'string',
      format: 'date',
    });
    expect(listed.properties.lines).toMatchObject({ minItems: 1, maxItems: 200 });
    expect(listed.required).toEqual(['id']);
  });

  it('keeps an expression that is the only statement of its rule', () => {
    // zod names formats of its own; a model knows them only by the expression.
    const own = {
      type: 'object',
      properties: {
        poNo: { type: 'string', format: 'po-number', pattern: '^PO-\\d{4}-\\d{5}$' },
        lower: { type: 'string', format: 'lowercase', pattern: '^[^A-Z]*$' },
        when: { type: 'string', format: 'date-time', pattern: '^\\d{4}-.*Z$' },
      },
    };
    const listed = slimJsonSchema(own) as typeof own;
    expect(listed.properties.poNo).toEqual(own.properties.poNo);
    expect(listed.properties.lower).toEqual(own.properties.lower);
    expect(listed.properties.when).toEqual({ type: 'string', format: 'date-time' });
  });

  it('also drops lengths and upper limits on a compact connection, keeps lower limits', () => {
    const listed = slimJsonSchema(schema, 'compact') as typeof schema;
    expect(listed.properties.code).toEqual({ type: 'string', pattern: '^[A-Z0-9-]{2,40}$' });
    expect(listed.properties.delta).toEqual({ type: 'integer' });
    expect(listed.properties.lines).toMatchObject({ minItems: 1 });
    expect(listed.properties.lines).not.toHaveProperty('maxItems');
    expect(listed.properties.maxLength).toEqual({ type: 'number', exclusiveMinimum: 0 });
    expect(listed.properties).toHaveProperty('pattern');
  });
});

describe('result budget (ADR-0032)', () => {
  const row = (i: number) =>
    `- 협력사 ${i} (SUP-${String(i).padStart(6, '0')}, 승인) id=01a2a5da-0484-7845-af88-${String(i).padStart(12, '0')}`;
  const long = ['협력사 200건 중 60건을 표시합니다.', ...Array.from({ length: 60 }, (_, i) => row(i))].join(
    '\n',
  );

  it('estimates tokens from the kinds of characters', () => {
    expect(estimateTokens('')).toBe(0);
    // The Gemma tokenizer counts 15 and 35 tokens for these; the estimate has to stay near.
    const sentence = estimateTokens('협력사를 이름/코드/사업자등록번호로 검색합니다.');
    expect(sentence).toBeGreaterThanOrEqual(12);
    expect(sentence).toBeLessThanOrEqual(20);
    // An id costs about a token per character, a word about one token whatever its length.
    const id = estimateTokens('id=01a2a5da-0484-7845-af88-a70e26ee2870');
    expect(id).toBeGreaterThanOrEqual(30);
    expect(id).toBeLessThanOrEqual(40);
    expect(estimateTokens('supplier evaluation scorecard')).toBeLessThan(10);
    // Quotes and spaces join their neighbours, so JSON punctuation is not counted twice.
    expect(estimateTokens('"type": "string"')).toBe(estimateTokens('type:string'));
    // A line break costs: rows are what results are made of.
    expect(estimateTokens('가\n나')).toBeGreaterThan(estimateTokens('가 나') + 1);
  });

  const note = (omitted: number) => `… ${omitted}줄 생략`;

  it('leaves out the middle of a long text and says how much', () => {
    expect(cutMiddle('짧은 결과', 800, note)).toBe('짧은 결과');
    const total = '합계 60건 · 결재 APR-0001: 결재중';
    const cut = cutMiddle(`${long}\n${total}`, 400, note);
    const lines = cut.split('\n');
    // The summary at the top and the state at the bottom are what a record is read for.
    expect(lines[0]).toBe('협력사 200건 중 60건을 표시합니다.');
    expect(lines.at(-1)).toBe(total);
    const gap = lines.findIndex((line) => line.startsWith('… '));
    expect(gap).toBeGreaterThan(2);
    expect(gap).toBeLessThan(lines.length - 1);
    expect(lines[gap]).toBe(note(62 - (lines.length - 1)));
    expect(estimateTokens(cut)).toBeLessThanOrEqual(400);
    // Rows are whole, but for one that may end where the room did: never inside an id.
    const rows = lines.filter((line) => line.startsWith('- '));
    const shortened = rows.filter((line) => !/-\d{12}$/.test(line));
    expect(shortened.length).toBeLessThanOrEqual(1);
    for (const line of shortened) {
      expect(line.endsWith('…')).toBe(true);
      expect(line).not.toContain('id=');
    }
  });

  it('keeps the start of a line that is too long on its own', () => {
    // One line with every part on it: dropping it whole would leave nothing.
    const parts = Array.from({ length: 80 }, (_, i) => `RES-${1000 + i} 저항 ${i}kΩ`).join(', ');
    const cut = cutMiddle(`소싱 현황 80종\n공급처 1곳: ${parts}\n끝`, 300, note).split('\n');
    expect(cut[0]).toBe('소싱 현황 80종');
    expect(cut[1]).toMatch(/^공급처 1곳: RES-1000 저항 0kΩ, .*…$/);
    // Cut between parts, not inside one.
    expect(cut[1]).toMatch(/kΩ…$/);
    expect(cut[2]).toBe(note(0));
    expect(cut.at(-1)).toBe('끝');
    expect(estimateTokens(cut.join('\n'))).toBeLessThanOrEqual(300);
    // Not between the two halves of a character outside the basic plane.
    const emoji = cutMiddle('😀'.repeat(3000), 100, note).split('\n')[0]!;
    expect(emoji.endsWith('…')).toBe(true);
    expect(/[\ud800-\udbff]$/.test(emoji.slice(0, -1))).toBe(false);
  });

  it('shortens prose without spaces where the room ends, not after its first word', () => {
    // A cause analysis in Korean runs to thousands of characters with no space near the cut.
    const prose = '가'.repeat(6000);
    for (const line of [`  ${prose}`, `근거: ${prose}`, `  근본 원인: ${prose}`]) {
      const cut = cutMiddle(line, COMPACT_RECORD_TOKENS, note).split('\n');
      expect(cut, line.slice(0, 10)).toHaveLength(2);
      expect(cut[0]!.startsWith(line.slice(0, 30))).toBe(true);
      expect(cut[0]!.length).toBeGreaterThan(400);
      expect(cut[1]).toBe(note(0));
      expect(estimateTokens(cut.join('\n'))).toBeLessThanOrEqual(COMPACT_RECORD_TOKENS);
    }
    // In a record the lines after it are kept as well, within the same budget.
    const record = [
      'CAR-0001 시정조치 — 진행중',
      `  근본 원인: ${prose}`,
      ...Array.from({ length: 30 }, (_, i) => `  조치 ${i}: 완료`),
    ].join('\n');
    const cut = cutMiddle(record, COMPACT_RECORD_TOKENS, note);
    expect(estimateTokens(cut)).toBeLessThanOrEqual(COMPACT_RECORD_TOKENS);
    expect(cut.split('\n')[1]!.length).toBeGreaterThan(300);
    expect(cut.split('\n').at(-1)).toBe('  조치 29: 완료');
    // A value near the cut is still left whole.
    const ids = Array.from(
      { length: 200 },
      (_, i) => `supplierId=01a2a5da-0484-7845-af88-${String(i).padStart(12, '0')}`,
    );
    const first = cutMiddle(ids.join(' '), 400, note).split('\n')[0]!;
    expect(first).toMatch(/-\d{12}…$/);
  });

  it('never returns more than the budget', () => {
    let seed = 7;
    const random = (below: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % below;
    };
    const piece = () =>
      [
        () => '가'.repeat(1 + random(400)),
        () => 'word '.repeat(1 + random(80)),
        () => `id=01a2a5da-0484-7845-af88-${String(random(1_000_000_000)).padStart(12, '0')}`,
        () => '😀'.repeat(1 + random(50)),
        () => ' '.repeat(random(6)),
        () => 'x'.repeat(1 + random(300)),
        () => `${random(100000)},${random(1000)}.${random(100)} · `,
      ][random(7)]!();
    for (let round = 0; round < 300; round++) {
      const lines = Array.from({ length: 1 + random(40) }, () =>
        Array.from({ length: 1 + random(6) }, piece).join(random(2) ? ' ' : ''),
      );
      const text = lines.join('\n');
      for (const budget of [120, COMPACT_LIST_TOKENS, COMPACT_RECORD_TOKENS]) {
        const cut = cutMiddle(text, budget, note);
        expect(estimateTokens(cut), `round ${round}, budget ${budget}`).toBeLessThanOrEqual(budget);
        if (estimateTokens(text) > budget) expect(cut).toContain('…');
        else expect(cut).toBe(text);
      }
    }
  });

  it('says how much of a page fits', () => {
    expect(shareThatFits('한 줄', 100)).toBe(1);
    const share = shareThatFits(long, 400);
    expect(share).toBeGreaterThan(0.05);
    expect(share).toBeLessThan(0.2);
  });

  /** A list of `total` rows that answers like a paged tool. */
  const fakeList = (total: number, row: (n: number) => string, countsRows = true) => {
    const reads: Array<[number, number]> = [];
    const read = async (page: number, pageSize: number) => {
      reads.push([page, pageSize]);
      const rows = Array.from({ length: total }, (_, n) => row(n)).slice(
        (page - 1) * pageSize,
        page * pageSize,
      );
      return { text: [`전체 ${total}건`, ...rows].join('\n'), ...(countsRows ? { rows: rows.length } : {}) };
    };
    return { read, reads };
  };
  const order = (n: number) => `PO-2026-${String(n).padStart(5, '0')}`;
  const orderRow = (n: number) =>
    `  ${order(n)} 한울반도체(주) — 발주 확정 · 납기 2026-12-20 · id=01a2a5da-0484-7845-af88-a70e26ee${String(n).padStart(4, '0')}`;

  it('reads a smaller page that starts at the same row', async () => {
    const list = fakeList(60, orderRow);
    const fit = (await smallerPage(await list.read(1, 20), 1, 20, 400, list.read))!;
    expect(fit.page).toBe(1);
    expect(fit.pageSize).toBeGreaterThan(1);
    expect(fit.pageSize).toBeLessThan(20);
    expect(estimateTokens(fit.text)).toBeLessThanOrEqual(400);
    expect(fit.text).toContain(order(0));
    expect(fit.text).toContain(order(fit.pageSize - 1));
    expect(fit.text).not.toContain(order(fit.pageSize));
    // The page after it goes on with the next row.
    expect((await list.read(fit.page + 1, fit.pageSize)).text.split('\n')[1]).toContain(order(fit.pageSize));

    // Further in, the smaller page starts where the page asked for starts.
    const later = (await smallerPage(await list.read(3, 20), 3, 20, 400, list.read))!;
    expect((later.page - 1) * later.pageSize).toBe(40);
    expect(later.text.split('\n')[1]).toContain(order(40));
    expect(estimateTokens(later.text)).toBeLessThanOrEqual(400);
  });

  it('finds a smaller page when the list has fewer rows than were asked for', async () => {
    for (const countsRows of [true, false]) {
      const list = fakeList(7, orderRow, countsRows);
      const fit = (await smallerPage(await list.read(1, 20), 1, 20, 400, list.read))!;
      expect(fit.pageSize, `countsRows=${countsRows}`).toBeLessThan(7);
      expect(estimateTokens(fit.text)).toBeLessThanOrEqual(400);
      expect(fit.text).toContain(order(0));
    }
  });

  it('gives one row when even one is too long, rather than a larger page with a hole', async () => {
    const list = fakeList(5, (n) => `  ${order(n)} ${'긴 설명 '.repeat(300)}`);
    const fit = (await smallerPage(await list.read(1, 3), 1, 3, 400, list.read))!;
    expect(fit).toMatchObject({ page: 1, pageSize: 1 });
    expect(fit.text).toContain(order(0));
    expect(fit.text).not.toContain(order(1));
    expect(estimateTokens(fit.text)).toBeGreaterThan(400);
  });

  it('goes on in pages as large as fit', () => {
    const pageOf = (rows: number) =>
      ['전체 60건', ...Array.from({ length: rows }, (_, n) => orderRow(n))].join('\n');
    // One row came, because the page before it had to start at row 11. Eight would fit, and
    // row 12 is where a page of six starts.
    expect(nextPageSize(pageOf(1), 1, 12, 1, 760)).toBe(6);
    // No larger page starts at row 13.
    expect(nextPageSize(pageOf(1), 1, 13, 1, 760)).toBe(1);
    // A page as large as fits stays as it is, and a page is never made smaller here.
    expect(nextPageSize(pageOf(8), 8, 16, 8, 760)).toBe(8);
    expect(nextPageSize(pageOf(20), 20, 20, 20, 760)).toBe(20);
  });

  it('leaves a list alone that cannot be made smaller', async () => {
    // One row.
    const one = fakeList(1, orderRow);
    expect(await smallerPage({ text: long, rows: 1 }, 1, 20, 400, one.read)).toBeUndefined();
    expect(one.reads).toHaveLength(0);
    // A page size that does not shape the text: a few tries, then the page as it came.
    let reads = 0;
    const same = async () => {
      reads++;
      return { text: long, rows: 20 };
    };
    expect(await smallerPage({ text: long, rows: 20 }, 1, 20, 400, same)).toBeUndefined();
    expect(reads).toBeLessThanOrEqual(3);
  });

  it('keeps the whole result for the view and trims only what the model reads', () => {
    const out = { text: long, data: { kind: 'supplier_list', items: [1, 2, 3] }, viewOnly: { schema: {} } };
    const standard = toResult(out, 'ko', STANDARD_PROFILE);
    expect((standard.content[0] as { text: string }).text).toBe(long);
    expect(standard.structuredContent).toEqual(out.data);

    const compact = toResult(out, 'ko', profile('profile=compact'));
    const text = (compact.content[0] as { text: string }).text;
    expect(estimateTokens(text)).toBeLessThanOrEqual(COMPACT_RECORD_TOKENS);
    expect(estimateTokens(text)).toBeGreaterThan(COMPACT_RECORD_TOKENS * 0.8);
    expect(text).toContain('가운데');
    expect(text).toContain('화면에 표시됩니다');
    expect(compact.structuredContent).toEqual(out.data);
    expect(compact._meta).toMatchObject({ locale: 'ko', viewOnly: { schema: {} } });
    // A tool without a view has no screen to point at.
    const noView = toResult(out, 'ko', profile('profile=compact'), false);
    expect((noView.content[0] as { text: string }).text).not.toContain('화면');

    // Nothing renders the structured result on a text-only connection.
    const textOnly = toResult(out, 'ko', profile('profile=compact&ui=off'));
    expect(textOnly).not.toHaveProperty('structuredContent');
    expect(textOnly._meta).toEqual({ locale: 'ko' });
    expect((textOnly.content[0] as { text: string }).text).not.toContain('화면');
    expect(toResult(out, 'ko', profile('ui=off')).structuredContent).toEqual(out.data);

    // Read-only with views: no flag says something may be done, and the view is told why.
    const acting = {
      text: '발주 상세',
      data: { kind: 'po', can: { submit: true }, canEdit: true },
      viewOnly: { canEdit: true },
    };
    const readOnly = toResult(acting, 'ko', profile('readonly=1'));
    expect(readOnly.structuredContent).toEqual({ kind: 'po', can: { submit: false }, canEdit: false });
    expect(readOnly._meta).toEqual({ locale: 'ko', readOnly: true, viewOnly: { canEdit: false } });
    const writable = toResult(acting, 'ko', STANDARD_PROFILE);
    expect(writable.structuredContent).toEqual(acting.data);
    expect(writable._meta).toEqual({ locale: 'ko', viewOnly: { canEdit: true } });
  });
});

describeDb('MCP server per connection profile (ADR-0032)', () => {
  let db: Awaited<ReturnType<typeof testDb>>['db'];
  let factory: ReturnType<typeof createMcpServerFactory>;
  let everything: string;

  type Listed = Awaited<ReturnType<Client['listTools']>>['tools'][number];
  const visibility = (tool: Listed) =>
    (tool._meta as { ui?: { visibility?: string[] } } | undefined)?.ui?.visibility;
  const forModel = (tools: Listed[]) => tools.filter((tool) => visibility(tool)?.includes('model') ?? true);
  /** The tool list as an OpenAI-style host hands it to a model. */
  const cost = (tools: Listed[]) =>
    estimateTokens(
      JSON.stringify(
        tools.map((tool) => ({
          type: 'function',
          function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
        })),
      ),
    );

  async function connect(userId: string, query = '') {
    const authInfo = {
      token: 't',
      clientId: 'test-client',
      scopes: ['srm'],
      extra: { userId, subject: userId },
    } as unknown as McpAuthInfo;
    const server = await factory.build(authInfo, profile(query));
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(clientSide);
    return client;
  }
  const tools = async (query = '', userId = everything) =>
    (await (await connect(userId, query)).listTools()).tools;

  beforeAll(async () => {
    db = (await testDb()).db;
    factory = createMcpServerFactory({
      db,
      services: createServices(db),
      views: new Map(),
      logger: createLogger('silent', false),
      version: 'test',
    });
    const code = `profile_all_${Date.now()}`;
    const [role] = await db
      .insert(roles)
      .values({ code, name: code, permissions: [...ALL_PERMISSIONS] } as never)
      .returning();
    const [user] = await db
      .insert(users)
      .values({ email: `${code}@test.example`, name: '프로필 테스트', userType: 'internal' })
      .returning();
    await db.insert(userRoles).values({ userId: user!.id, roleId: role!.id });
    everything = user!.id;
  });
  afterAll(async () => (await testDb()).close());

  it('lists the same tools with smaller schemas, and validates as before', async () => {
    const client = await connect(everything);
    const listed = (await client.listTools()).tools;
    expect(listed.map((tool) => tool.name).sort()).toEqual(TOOL_CATALOG.map((def) => def.name).sort());
    const json = JSON.stringify(listed);
    expect(json).not.toContain('"$schema"');
    expect(json).not.toContain(String(Number.MAX_SAFE_INTEGER));
    const supplierGet = listed.find((tool) => tool.name === 'supplier_get')!;
    expect((supplierGet.inputSchema.properties as Record<string, unknown>).id).toEqual({
      type: 'string',
      format: 'uuid',
      description: '협력사 ID',
    });
    // The listing is thinner; zod still refuses what it refused, and says so as a tool error.
    await expect(
      client.callTool({ name: 'supplier_get', arguments: { id: 'not-a-uuid' } }),
    ).resolves.toMatchObject({
      isError: true,
      structuredContent: { error: { code: 'VALIDATION' } },
    });
  });

  it('keeps the tool list a model reads within budget', async () => {
    // Estimated tokens for an account with every permission. Measured with the Gemma tokenizer
    // when these were set: 58,775 before ADR-0032, 33,022 standard, 28,628 compact.
    const standard = forModel(await tools());
    const compact = forModel(await tools('profile=compact'));
    expect(standard.map((tool) => tool.name)).toEqual(compact.map((tool) => tool.name));
    expect(cost(standard)).toBeLessThan(STANDARD_LIST_BUDGET);
    expect(cost(compact)).toBeLessThan(COMPACT_LIST_BUDGET);

    // One work area has to fit a 16K window with room left for the conversation.
    for (const toolset of TOOLSET_NAMES) {
      const area = forModel(await tools(`profile=compact&ui=off&toolsets=${toolset}`));
      expect(cost(area), toolset).toBeLessThan(TOOLSET_BUDGET);
    }
  });

  it('gives a compact connection short instructions that name the tools by work area', async () => {
    const standard = (await connect(everything)).getInstructions()!;
    const compact = (await connect(everything, 'profile=compact')).getInstructions()!;
    expect(estimateTokens(compact)).toBeLessThan(estimateTokens(standard) * 0.8);
    expect(compact).toContain('발주 po_*');
    expect(compact).toContain('form_open');

    const orders = (
      await connect(everything, 'profile=compact&toolsets=orders&readonly=1&ui=off')
    ).getInstructions()!;
    expect(orders).toContain('발주 po_*');
    expect(orders).not.toContain('contract_*');
    expect(orders).not.toContain('form_open');
    expect(orders).toContain('조회 전용');
    expect(orders).not.toContain('화면에 표시');

    const listed = await tools('profile=compact');
    const formOpen = listed.find((tool) => tool.name === 'form_open')!;
    expect(formOpen.description).not.toContain('supplier_create');
    expect((formOpen.inputSchema.properties as { tool: { enum: string[] } }).tool.enum).toContain(
      'supplier_create',
    );
  });

  it('tells a narrowed connection only what it can use', async () => {
    const full = (await connect(everything)).getInstructions()!;
    for (const said of ['bom_revise', 'import_stage', 'form_open', '화면(MCP App)', 'allowSimilar']) {
      expect(full, said).toContain(said);
    }
    expect(full).not.toContain('화면이 없습니다');

    const noViews = (await connect(everything, 'ui=off')).getInstructions()!;
    expect(noViews).toContain('이 연결에는 화면이 없습니다');
    expect(noViews).toContain('이 연결에서 할 수 없습니다');
    for (const gone of ['form_open', '화면(MCP App)', 'import_stage', '목록 화면']) {
      expect(noViews, gone).not.toContain(gone);
    }
    expect(noViews).toContain('bom_revise');

    const readOnly = (await connect(everything, 'readonly=1')).getInstructions()!;
    expect(readOnly).toContain('조회 전용');
    expect(readOnly).toContain('bom_explode');
    // The buttons a decision is made with are write tools, so the screen cannot decide here either.
    expect(readOnly).toContain('이 연결에서 할 수 없습니다');
    for (const gone of [
      'bom_revise',
      'form_open',
      'allowSimilar',
      'srm_preferences_set',
      'onboarding_invite',
    ]) {
      expect(readOnly, gone).not.toContain(gone);
    }

    // Whatever the connection, a tool named in the instructions is one the model is offered.
    for (const query of [
      '',
      'ui=off',
      'readonly=1',
      'toolsets=orders',
      'toolsets=bom,avl,items&readonly=1&ui=off',
      'profile=compact',
      'profile=compact&readonly=1',
      'profile=compact&toolsets=quality&ui=off',
    ]) {
      const client = await connect(everything, query);
      const offered = new Set(forModel((await client.listTools()).tools).map((tool) => tool.name));
      const named = client.getInstructions()!.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [];
      for (const name of named) expect(offered.has(name), `${query}: ${name}`).toBe(true);
    }
  });

  it('offers the model the chosen toolsets and keeps the rest for views', async () => {
    const all = await tools();
    const narrowed = await tools('toolsets=orders');
    // Nothing disappears: views still call tools of other areas.
    expect(narrowed.map((tool) => tool.name).sort()).toEqual(all.map((tool) => tool.name).sort());
    const offered = forModel(narrowed).map((tool) => tool.name);
    expect(offered).toEqual(
      expect.arrayContaining(['po_list', 'po_create', 'asn_list', 'srm_whoami', 'masterdata_reference']),
    );
    expect(offered).not.toContain('supplier_search');
    expect(offered).not.toContain('form_open');
    expect(visibility(narrowed.find((tool) => tool.name === 'supplier_search')!)).toEqual(['app']);
    expect(offered.length).toBeLessThan(forModel(all).length / 5);

    const client = await connect(everything, 'toolsets=orders');
    const viaView = await client.callTool({ name: 'supplier_search', arguments: {} });
    expect(viaView.isError).toBeFalsy();
    expect(viaView.structuredContent).toMatchObject({ kind: 'supplier_list' });
  });

  it('lists only the chosen tools on a text-only connection', async () => {
    const client = await connect(everything, 'profile=compact&toolsets=suppliers&ui=off');
    const listed = (await client.listTools()).tools;
    expect(listed.map((tool) => tool.name).sort()).toEqual(
      [
        'masterdata_reference',
        'srm_preferences_set',
        'srm_whoami',
        'supplier_create',
        'supplier_get',
        'supplier_search',
        'supplier_update',
      ].sort(),
    );
    expect(listed.every((tool) => !(tool._meta as { ui?: unknown } | undefined)?.ui)).toBe(true);
    expect(client.getServerCapabilities()?.resources).toBeUndefined();

    const found = await client.callTool({ name: 'supplier_search', arguments: {} });
    expect(found.isError).toBeFalsy();
    expect(found).not.toHaveProperty('structuredContent');
    // The same call with views keeps the structured result they render.
    const withViews = await (await connect(everything, 'profile=compact')).callTool({
      name: 'supplier_search',
      arguments: {},
    });
    expect(withViews.structuredContent).toMatchObject({ kind: 'supplier_list' });
  });

  it('sends a long list in pages that fit, and loses no row on the way', async () => {
    const writer = await connect(everything);
    const tag = `쪽나눔${Date.now()}`;
    const seed = Date.now() % 800_000_000;
    for (let i = 0; i < 23; i++) {
      const created = await writer.callTool({
        name: 'supplier_create',
        arguments: { name: `${tag} 정밀공업 ${i}`, bizRegNo: bizRegNo(seed + i), allowSimilar: true },
      });
      expect(created.isError, JSON.stringify(created.content)).toBeFalsy();
    }
    const everyRow = await writer.callTool({
      name: 'supplier_search',
      arguments: { query: tag, pageSize: 200 },
    });
    const all = (everyRow.structuredContent as { items: Array<{ id: string }> }).items.map((s) => s.id);
    expect(all.length).toBeGreaterThanOrEqual(23);
    // Unnarrowed, the text names every row of the page it was asked for, and nothing is added.
    const wholeText = (everyRow.content as Array<{ text: string }>)[0]!.text;
    expect(wholeText.match(/id=/g)).toHaveLength(all.length);
    const firstTen = await writer.callTool({
      name: 'supplier_search',
      arguments: { query: tag, pageSize: 10 },
    });
    expect((firstTen.content as Array<{ text: string }>)[0]!.text).not.toContain('pageSize=');

    const idsIn = (text: string) => [...text.matchAll(/ id=([0-9a-f-]{36})/g)].map((m) => m[1]!);
    const client = await connect(everything, 'profile=compact&ui=off');
    const seen: string[] = [];
    let args: Record<string, unknown> | undefined = { query: tag };
    let pages = 0;
    while (args && pages < 30) {
      const result = await client.callTool({ name: 'supplier_search', arguments: args });
      const text = (result.content as Array<{ text: string }>)[0]!.text;
      expect(estimateTokens(text)).toBeLessThanOrEqual(COMPACT_LIST_TOKENS);
      seen.push(...idsIn(text));
      pages++;
      // Every page with rows after it says how to go on; the page without that line is the last.
      const next = /page=(\d+), pageSize=(\d+)/.exec(text);
      args = next ? { query: tag, page: Number(next[1]), pageSize: Number(next[2]) } : undefined;
    }
    expect(seen).toEqual(all);
    expect(pages).toBeGreaterThan(2);
    expect(pages).toBeLessThan(12);

    // A page that fits as it was asked for says so too, in fewer words.
    const five = await client.callTool({ name: 'supplier_search', arguments: { query: tag, pageSize: 5 } });
    const fiveText = (five.content as Array<{ text: string }>)[0]!.text;
    expect(idsIn(fiveText)).toEqual(all.slice(0, 5));
    expect(fiveText.split('\n').at(-1)).toMatch(/^… .*page=2, pageSize=5/);
    expect(fiveText).not.toContain('5건만');

    // A page further in is split where it starts, not from the top.
    const second = await client.callTool({
      name: 'supplier_search',
      arguments: { query: tag, page: 2, pageSize: 10 },
    });
    const secondText = (second.content as Array<{ text: string }>)[0]!.text;
    const secondRows = idsIn(secondText);
    expect(secondRows.length).toBeGreaterThan(0);
    expect(secondRows).toEqual(all.slice(10, 10 + secondRows.length));
    const after = /page=(\d+), pageSize=(\d+)/.exec(secondText)!;
    expect((Number(after[1]) - 1) * Number(after[2])).toBe(10 + secondRows.length);

    // With views the screen gets the page that was asked for; only the text is shorter.
    const withViews = await (await connect(everything, 'profile=compact')).callTool({
      name: 'supplier_search',
      arguments: { query: tag },
    });
    const shownText = (withViews.content as Array<{ text: string }>)[0]!.text;
    expect((withViews.structuredContent as { items: unknown[] }).items).toHaveLength(20);
    expect(idsIn(shownText).length).toBeLessThan(20);
    expect(shownText).toContain('화면에 표시됩니다');
    expect(shownText).toMatch(/page=2, pageSize=\d+/);
  });

  it('lets every paged list be sent in smaller pages', async () => {
    const client = await connect(everything);
    const paged = (await tools()).filter((tool) => {
      const properties = (tool.inputSchema.properties ?? {}) as Record<string, unknown>;
      return tool.annotations?.readOnlyHint === true && 'page' in properties && 'pageSize' in properties;
    });
    expect(paged.length).toBeGreaterThan(20);
    for (const tool of paged) {
      const result = await client.callTool({ name: tool.name, arguments: {} });
      expect(result.isError, tool.name).toBeFalsy();
      // A smaller page is sized by the rows the page holds, so the result has to say how many.
      const data = result.structuredContent as Record<string, unknown>;
      const holders = [data, data.page as Record<string, unknown> | undefined];
      const rows = holders
        .flatMap((holder) => [holder?.items, holder?.entries, holder?.rows])
        .find(Array.isArray);
      expect(rows, tool.name).toBeDefined();
      // ...and how many the whole list has: only then is there a next page to send the model to.
      const total = holders.map((holder) => holder?.total).find((value) => typeof value === 'number');
      expect(total, tool.name).toBeDefined();
    }
  });

  it('pages the AVL of one supplier like any other list', async () => {
    const writer = await connect(everything);
    const tag = `AVL쪽${Date.now()}`;
    const made = await writer.callTool({
      name: 'supplier_create',
      arguments: {
        name: `${tag} 전자`,
        bizRegNo: bizRegNo((Date.now() % 800_000_000) + 900),
        allowSimilar: true,
      },
    });
    expect(made.isError, JSON.stringify(made.content)).toBeFalsy();
    const supplierId = (made.structuredContent as { supplier: { id: string } }).supplier.id;
    const codes: string[] = [];
    for (let i = 0; i < 23; i++) {
      const item = await writer.callTool({
        name: 'item_create',
        arguments: { name: `${tag} 부품 ${i}`, itemType: 'component', uom: 'EA', allowSimilar: true },
      });
      expect(item.isError, JSON.stringify(item.content)).toBeFalsy();
      const code = (item.structuredContent as { item: { code: string } }).item.code;
      codes.push(code);
      const entry = await writer.callTool({ name: 'avl_upsert', arguments: { supplierId, itemCode: code } });
      expect(entry.isError, JSON.stringify(entry.content)).toBeFalsy();
    }

    type Avl = {
      entries: Array<{ item: { code: string } }>;
      page: number;
      pageSize: number;
      total: number;
      summary: { usable: number; sharePct: number };
    };
    const whole = await writer.callTool({ name: 'avl_list', arguments: { supplierId, pageSize: 100 } });
    const all = (whole.structuredContent as Avl).entries.map((entry) => entry.item.code);
    expect([...all].sort()).toEqual([...codes].sort());
    // The page that was asked for, and beside it what holds for the whole list.
    const second = await writer.callTool({
      name: 'avl_list',
      arguments: { supplierId, page: 2, pageSize: 10 },
    });
    const page = second.structuredContent as Avl;
    expect(page).toMatchObject({ page: 2, pageSize: 10, total: 23, summary: { usable: 0, sharePct: 0 } });
    expect(page.entries.map((entry) => entry.item.code)).toEqual(all.slice(10, 20));
    expect((second.content as Array<{ text: string }>)[0]!.text).toContain('AVL 23');
    const past = await writer.callTool({ name: 'avl_list', arguments: { supplierId, page: 9 } });
    expect((past.structuredContent as Avl).entries).toHaveLength(0);
    expect((past.content as Array<{ text: string }>)[0]!.text).toContain('23');

    // A compact connection reads on by the line each page ends with, and comes to the end.
    // The supplier's AVL used to come whole whatever the page: the line led to the same rows.
    const client = await connect(everything, 'profile=compact&ui=off');
    const seen: string[] = [];
    let args: Record<string, unknown> | undefined = { supplierId };
    let pages = 0;
    while (args && pages < 30) {
      const result = await client.callTool({ name: 'avl_list', arguments: args });
      const text = (result.content as Array<{ text: string }>)[0]!.text;
      expect(estimateTokens(text)).toBeLessThanOrEqual(COMPACT_LIST_TOKENS);
      seen.push(...[...text.matchAll(/→ (\S+) ·/g)].map((match) => match[1]!));
      pages++;
      const next = /page=(\d+), pageSize=(\d+)/.exec(text);
      args = next ? { supplierId, page: Number(next[1]), pageSize: Number(next[2]) } : undefined;
    }
    expect(seen).toEqual(all);
    expect(pages).toBeGreaterThan(1);
    expect(pages).toBeLessThan(12);
  });

  it('changes only what an update names', async () => {
    const client = await connect(everything);
    const reference = await client.callTool({ name: 'masterdata_reference', arguments: {} });
    const { categories } = reference.structuredContent as { categories: Array<{ id: string }> };
    const created = await client.callTool({
      name: 'supplier_create',
      arguments: {
        name: `보존 테스트 케이블 ${Date.now()}`,
        bizRegNo: bizRegNo((Date.now() % 800_000_000) + 500),
        country: 'CN',
        currency: 'USD',
        categoryIds: categories.slice(0, 1).map((c) => c.id),
        allowSimilar: true,
      },
    });
    expect(created.isError, JSON.stringify(created.content)).toBeFalsy();
    const id = (created.structuredContent as { supplier: { id: string } }).supplier.id;
    const updated = await client.callTool({
      name: 'supplier_update',
      arguments: { id, phone: '+86-769-5550-0100' },
    });
    expect(updated.isError, JSON.stringify(updated.content)).toBeFalsy();
    const after = (
      (await client.callTool({ name: 'supplier_get', arguments: { id } })).structuredContent as {
        supplier: { country: string; currency: string; phone: string; categories: unknown[] };
      }
    ).supplier;
    // Left out means unchanged: these used to fall back to KR, KRW and no category.
    expect(after).toMatchObject({ country: 'CN', currency: 'USD', phone: '+86-769-5550-0100' });
    expect(after.categories).toHaveLength(categories.length ? 1 : 0);
    // An update of the categories replaces the set by id, so the text names the ids it has now.
    if (categories.length) {
      const got = await client.callTool({ name: 'supplier_get', arguments: { id } });
      expect((got.content as Array<{ text: string }>)[0]!.text).toContain(`categoryId=${categories[0]!.id}`);
    }
  });

  it('offers no tool that changes data on a read-only connection', async () => {
    const client = await connect(everything, 'readonly=1');
    const listed = (await client.listTools()).tools;
    expect(listed.length).toBeGreaterThan(40);
    expect(listed.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);
    const names = listed.map((tool) => tool.name);
    expect(names).toContain('supplier_search');
    expect(names).not.toContain('supplier_create');
    expect(names).not.toContain('form_open');
    // Not hidden: gone. A view cannot change data over this connection either. The answer has to
    // be that there is no such tool: a call refused for what it asked would prove nothing.
    const name = `읽기전용 ${Date.now()}(주)`;
    const reason = await client
      .callTool({
        name: 'supplier_create',
        arguments: { name, bizRegNo: bizRegNo((Date.now() % 800_000_000) + 1300) },
      })
      .then(
        (result) => (result.isError ? (result.content as Array<{ text: string }>)[0]!.text : 'done'),
        (err: Error) => err.message,
      );
    // The words a view reads to tell the user why (apps/mcp-ui/src/shared/bridge.tsx).
    expect(reason).toMatch(/\bTool supplier_create not found\b/);
    expect(await db.select().from(suppliers).where(eq(suppliers.name, name))).toHaveLength(0);
  });

  it('shows a read-only connection nothing it could press', async () => {
    const writer = await connect(everything);
    const made = await writer.callTool({
      name: 'supplier_create',
      arguments: {
        name: `조회전용 화면 ${Date.now()}`,
        bizRegNo: bizRegNo((Date.now() % 800_000_000) + 1700),
        allowSimilar: true,
      },
    });
    expect(made.isError, JSON.stringify(made.content)).toBeFalsy();
    const id = (made.structuredContent as { supplier: { id: string } }).supplier.id;
    const full = await writer.callTool({ name: 'supplier_get', arguments: { id } });
    expect(full.structuredContent).toMatchObject({ canEdit: true, canApprove: true });
    expect(full._meta).not.toHaveProperty('readOnly');

    const client = await connect(everything, 'readonly=1');
    const got = await client.callTool({ name: 'supplier_get', arguments: { id } });
    // The suppliers view shows its status buttons by these, and their tool is not there.
    expect(got.structuredContent).toMatchObject({ canEdit: false, canApprove: false, supplier: { id } });
    expect(got._meta).toMatchObject({ readOnly: true });

    /** Where a result says that something may be done. */
    const acting = (value: unknown, path = ''): string[] => {
      if (Array.isArray(value)) return value.flatMap((item, i) => acting(item, `${path}[${i}]`));
      if (typeof value !== 'object' || value === null) return [];
      return Object.entries(value).flatMap(([key, member]) => {
        const here = `${path}.${key}`;
        if (key === 'can' && typeof member === 'object' && member !== null) {
          return Object.entries(member)
            .filter(([flag, allowed]) => allowed === true && flag !== 'spend')
            .map(([flag]) => `${here}.${flag}`);
        }
        if (member === true && /^can[A-Z]/.test(key) && key !== 'canSeeSuppliers') return [here];
        return acting(member, here);
      });
    };
    // Every result a view opens without being asked for one record.
    let checked = 0;
    let flagged = 0;
    for (const tool of (await client.listTools()).tools) {
      if (((tool.inputSchema.required ?? []) as string[]).length) continue;
      const readOnly = await client.callTool({ name: tool.name, arguments: {} });
      // Some need one of several arguments, which a schema cannot call required.
      if (readOnly.isError) continue;
      checked++;
      expect(acting(readOnly.structuredContent), tool.name).toEqual([]);
      expect(acting((readOnly._meta as { viewOnly?: unknown }).viewOnly), tool.name).toEqual([]);
      flagged += acting((await writer.callTool({ name: tool.name, arguments: {} })).structuredContent).length;
    }
    expect(checked).toBeGreaterThan(30);
    // The same results do carry such flags on a connection that can act on them.
    expect(flagged).toBeGreaterThan(0);

    // A delegation drafted for the user cannot be registered here, and the text says so.
    const draft = { delegate: '프로필', startsOn: '2031-03-02', endsOn: '2031-03-06', reason: '휴가' };
    const drafted = await client.callTool({ name: 'approval_delegation_list', arguments: { draft } });
    const draftedText = (drafted.content as Array<{ text: string }>)[0]!.text;
    expect(draftedText).toContain('조회 전용이라 위임을 등록할 수 없습니다');
    expect(draftedText).not.toContain('[위임 등록]');
    expect(drafted.structuredContent).toMatchObject({ draft: null, mine: { canDelegate: false } });
    const filled = await writer.callTool({ name: 'approval_delegation_list', arguments: { draft } });
    expect((filled.content as Array<{ text: string }>)[0]!.text).toContain('[위임 등록]');
    expect(filled.structuredContent).toMatchObject({
      draft: { reason: '휴가' },
      mine: { canDelegate: true },
    });
  });

  it('changes nothing on a read-only connection, a first look at a supplier included', async () => {
    const writer = await connect(everything);
    const made = await writer.callTool({
      name: 'supplier_create',
      arguments: {
        name: `첫 조회 ${Date.now()}`,
        bizRegNo: bizRegNo((Date.now() % 800_000_000) + 2100),
        allowSimilar: true,
      },
    });
    expect(made.isError, JSON.stringify(made.content)).toBeFalsy();
    const supplier = (made.structuredContent as { supplier: { id: string; code: string } }).supplier;
    const scores = () =>
      db.select().from(supplierRiskScores).where(eq(supplierRiskScores.supplierId, supplier.id));
    expect(await scores()).toHaveLength(0);

    const readOnly = await connect(everything, 'readonly=1');
    const looked = await readOnly.callTool({ name: 'risk_get', arguments: { supplier: supplier.code } });
    expect(looked.isError, JSON.stringify(looked.content)).toBeFalsy();
    expect((looked.content as Array<{ text: string }>)[0]!.text).toContain(supplier.code);
    // Scored for the answer, and not kept.
    expect(await scores()).toHaveLength(0);
    // Elsewhere the first look keeps the score, so that the nightly run follows the supplier.
    const kept = await writer.callTool({ name: 'risk_get', arguments: { supplier: supplier.code } });
    expect(kept.isError, JSON.stringify(kept.content)).toBeFalsy();
    expect((kept.content as Array<{ text: string }>)[0]!.text).toBe(
      (looked.content as Array<{ text: string }>)[0]!.text,
    );
    expect(await scores()).toHaveLength(1);
  });

  it('keeps an error short on a compact connection, and its code where the log reads it', async () => {
    const textOf = (result: { content?: unknown }) => (result.content as Array<{ text: string }>)[0]!.text;
    const wrong = { status: Array.from({ length: 12 }, (_, i) => `bogus${i}`) };
    const standard = await (await connect(everything)).callTool({ name: 'avl_list', arguments: wrong });
    expect(standard.isError).toBe(true);
    expect(textOf(standard).match(/status\.\d+:/g)).toHaveLength(12);

    // A small window is told where to start and how much more there is.
    const compact = await (await connect(everything, 'profile=compact')).callTool({
      name: 'avl_list',
      arguments: wrong,
    });
    expect(textOf(compact).match(/status\.\d+:/g)).toHaveLength(5);
    expect(textOf(compact)).toContain('외 7건');
    expect(compact.structuredContent).toEqual({ error: { code: 'VALIDATION', message: textOf(compact) } });
    expect(compact._meta).toEqual({ locale: 'ko' });

    // A pasted table that is wrong in every row: hundreds of messages on other connections.
    const client = await connect(everything, 'profile=compact&ui=off');
    const rows = Array.from({ length: 400 }, () => 5);
    const table = await client.callTool({ name: 'import_stage', arguments: { kind: 'items', rows } });
    expect(table.isError).toBe(true);
    expect(textOf(table)).toContain('외 395건');
    expect(estimateTokens(textOf(table))).toBeLessThan(200);

    // Text only: the code is not said twice, and still is where the traffic log reads it.
    expect(table).not.toHaveProperty('structuredContent');
    expect(table._meta).toEqual({ locale: 'ko', code: 'VALIDATION' });
    expect(
      outcomeOf(200, 'application/json', JSON.stringify({ jsonrpc: '2.0', id: 1, result: table })),
    ).toMatchObject({ status: 'tool_error', errorCode: 'VALIDATION' });

    // A message that repeats a name from the call is recorded whatever that name holds.
    const nul = await client.callTool({
      name: 'item_create',
      arguments: {
        name: 'x',
        itemType: 'component',
        uom: 'EA',
        attributes: { 'k\u0000x': { nested: true } },
      },
    });
    expect(nul.isError).toBe(true);
    await vi.waitFor(async () => {
      const recorded = await db
        .select()
        .from(mcpToolCalls)
        .where(and(eq(mcpToolCalls.userId, everything), eq(mcpToolCalls.errorCode, 'VALIDATION')));
      expect(recorded.some((call) => call.errorMessage?.includes('attributes.kx'))).toBe(true);
    });
  });

  it('tells the model which connection it is on, and what its text can stand in for', async () => {
    const client = await connect(everything, 'profile=compact&toolsets=orders,quality&readonly=1');
    const who = await client.callTool({ name: 'srm_whoami', arguments: {} });
    const text = (who.content as Array<{ text: string }>)[0]!.text;
    expect(text).toContain('compact');
    expect(text).toContain('orders, quality');
    expect(text).toContain('조회 전용');
    expect(who.structuredContent).toMatchObject({
      connection: { profile: 'compact', toolsets: ['core', 'orders', 'quality'], readOnly: true, ui: true },
    });
    const plain = await (await connect(everything)).callTool({ name: 'srm_whoami', arguments: {} });
    expect(plain.structuredContent).not.toHaveProperty('connection');

    // Reference codes in the text itself: Goose and text-only hosts pass nothing else to the model.
    const reference = await client.callTool({ name: 'masterdata_reference', arguments: {} });
    const listedText = (reference.content as Array<{ text: string }>)[0]!.text;
    const { categories, uoms } = reference.structuredContent as {
      categories: Array<{ id: string; code: string }>;
      uoms: Array<{ code: string }>;
    };
    expect(uoms.length).toBeGreaterThan(0);
    expect(listedText).toContain(`${uoms[0]!.code}(`);
    if (categories.length) {
      expect(listedText).toContain(`${categories[0]!.code} `);
      expect(listedText).toContain(`id=${categories[0]!.id}`);
      const one = await client.callTool({
        name: 'masterdata_reference',
        arguments: { query: categories[0]!.code.toLowerCase() },
      });
      const matched = (one.structuredContent as { categories: Array<{ code: string }> }).categories;
      expect(matched.length).toBeGreaterThan(0);
      expect(matched.length).toBeLessThanOrEqual(categories.length);
      expect(matched.every((c) => c.code.toLowerCase().includes(categories[0]!.code.toLowerCase()))).toBe(
        true,
      );
    }
  });

  it('names in the text the ids the next call needs', async () => {
    // Goose and text-only hosts hand the model nothing but the text of a result.
    const client = await connect(everything);
    const created = await client.callTool({
      name: 'supplier_create',
      arguments: { name: `프로필 정밀(주) ${Date.now()}`, bizRegNo: '3148160250', allowSimilar: true },
    });
    expect(created.isError).toBeFalsy();
    const supplier = (created.structuredContent as { supplier: { id: string; code: string } }).supplier;
    expect((created.content as Array<{ text: string }>)[0]!.text).toContain(`id=${supplier.id}`);
    const got = await client.callTool({ name: 'supplier_get', arguments: { id: supplier.id } });
    const gotText = (got.content as Array<{ text: string }>)[0]!.text;
    expect(gotText).toContain(`id=${supplier.id}`);
    expect(gotText).toContain('314-81-60250');

    const clauses = await client.callTool({ name: 'contract_clause_list', arguments: {} });
    const items = (clauses.structuredContent as { page: { items: Array<{ id: string }> } }).page.items;
    expect(items.length).toBeGreaterThan(0);
    // `contract_clause_save` updates by clauseId and by nothing else.
    expect((clauses.content as Array<{ text: string }>)[0]!.text).toContain(`clauseId=${items[0]!.id}`);

    // An inspection plan of one supplier names it by code: that is what the quality tools take.
    const item = await client.callTool({
      name: 'item_create',
      arguments: {
        name: `검사 기준 부품 ${Date.now()}`,
        itemType: 'component',
        uom: 'EA',
        allowSimilar: true,
      },
    });
    const itemCode = (item.structuredContent as { item: { code: string } }).item.code;
    const plan = await client.callTool({
      name: 'inspection_plan_save',
      arguments: { item: itemCode, supplier: supplier.code, mode: 'fixed', sampleSize: 5, acceptNo: 0 },
    });
    expect(plan.isError, JSON.stringify(plan.content)).toBeFalsy();
    const plans = await client.callTool({ name: 'inspection_plan_list', arguments: { q: itemCode } });
    expect((plans.content as Array<{ text: string }>)[0]!.text).toContain(`(${supplier.code}) 전용`);
  });

  it('answers in the account language on a compact connection too', async () => {
    const [user] = await db
      .insert(users)
      .values({
        email: `profile.en.${Date.now()}@test.example`,
        name: 'Profile test',
        userType: 'internal',
        locale: 'en',
      } as never)
      .returning();
    const [role] = await db.select().from(roles).where(eq(roles.code, 'buyer'));
    await db.insert(userRoles).values({ userId: user!.id, roleId: role!.id });
    const client = await connect(user!.id, 'profile=compact&toolsets=orders');
    const instructions = client.getInstructions()!;
    expect(instructions).not.toMatch(/[가-힣]/);
    expect(instructions).toContain('po_*');
    const formOpen = (await tools('profile=compact', user!.id)).find((tool) => tool.name === 'form_open')!;
    expect(formOpen.description).not.toMatch(/[가-힣]/);
    // The standard description is composed when it is read, tool titles and all.
    const fullForm = (await tools('', user!.id)).find((tool) => tool.name === 'form_open')!;
    expect(fullForm.description).not.toMatch(/[가-힣]/);

    // A refused argument is explained in the account's language, as a tool error with its code.
    const refused = await client.callTool({ name: 'po_list', arguments: { pageSize: 5000 } });
    expect(refused.isError).toBe(true);
    expect((refused.content as Array<{ text: string }>)[0]!.text).toMatch(/^Invalid input - pageSize: /);
    expect((refused.content as Array<{ text: string }>)[0]!.text).not.toMatch(/[가-힣]/);
    expect(refused.structuredContent).toMatchObject({ error: { code: 'VALIDATION' } });
    // On a text-only compact connection the error comes once, as text.
    const textOnly = await connect(user!.id, 'profile=compact&ui=off');
    const again = await textOnly.callTool({ name: 'po_list', arguments: { pageSize: 5000 } });
    expect(again.isError).toBe(true);
    expect(again).not.toHaveProperty('structuredContent');
    // The text is the message alone; the code is beside it, where it costs the model nothing.
    expect((again.content as Array<{ text: string }>)[0]!.text).toMatch(/^Invalid input - pageSize: /);
    expect(again._meta).toEqual({ locale: 'en', code: 'VALIDATION' });
  });
});
