import { auditEvents, bomHeaders, bomLines, importBatches, items, suppliers } from '@zaidentia/db';
import { normalizeBizRegNo } from '@zaidentia/shared';
import { and, eq } from 'drizzle-orm';
import ExcelJS from 'exceljs';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { buildApp } from '../src/http/app.js';
import { createLogger } from '../src/logger.js';
import type { Actor } from '../src/modules/actor.js';
import { matchHeaders } from '../src/modules/imports/columns.js';
import { parseNumber } from '../src/modules/imports/import.service.js';
import { detectFormat, parseCsv, readSheet, zipUncompressedSize } from '../src/modules/imports/sheet.js';
import { type AppContext, createContext } from '../src/platform/context.js';
import { signPathLink } from '../src/platform/signed-link.js';
import { createServices, type Services, serviceOptionsFrom } from '../src/services.js';
import { bizRegNo, describeDb, makeActor, TEST_DB_URL, testDb } from './helpers.js';

const REDIS_URL = process.env.TEST_REDIS_URL ?? process.env.REDIS_URL;
const describeHttp = REDIS_URL ? describeDb : describeDb.skip;

async function xlsx(rows: Array<Array<string | number>>, sheet = '데이터') {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheet);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('import parsing', () => {
  it('parses CSV with quotes, CRLF and Korean headers', () => {
    expect(parseCsv('a,b\r\n"x, y","say ""hi"""\n1,\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['1', ''],
    ]);
  });

  it('maps headers by Korean name, alias or key and reports the rest', () => {
    const m = matchHeaders('items', ['품목명*', '유형', 'uom', '도 번', '색상', '원본행']);
    expect(Object.fromEntries(m.mapping)).toEqual({
      '품목명*': 'name',
      유형: 'itemType',
      uom: 'uom',
      '도 번': 'drawingNo',
    });
    expect(m.unknown).toEqual(['색상']);
    expect(matchHeaders('bom', ['모품목코드']).missingRequired).toEqual(['구성품코드', '소요량']);
  });

  it('reads numbers people type and rejects the rest', () => {
    expect(parseNumber('1,000')).toBe(1000);
    expect(parseNumber(' 2.5 ')).toBe(2.5);
    expect(parseNumber(undefined)).toBeUndefined();
    expect(parseNumber('abc')).toBeNaN();
  });

  it('detects formats and refuses legacy xls', async () => {
    const book = await xlsx([['품목명'], ['볼트']]);
    expect(detectFormat(book, 'a.bin')).toBe('xlsx');
    expect(zipUncompressedSize(book)).toBeGreaterThan(book.length);
    expect(detectFormat(Buffer.from('품목명\n볼트\n'), 'a.csv')).toBe('csv');
    expect(() => detectFormat(Buffer.from('d0cf11e0a1b11ae1000000', 'hex'), 'a.xls')).toThrow(/xlsx로/);
    const sheet = await readSheet(
      await xlsx([['제목만 있는 행'], [], ['품목명', '수량'], ['볼트', 3]]),
      'a.xlsx',
    );
    expect(sheet.headers).toEqual(['제목만 있는 행']);
    const cp949 = Buffer.from([0xc7, 0xb0, 0xb8, 0xf1, 0xb8, 0xed, 0x0a, 0xba, 0xbc, 0xc6, 0xae, 0x0a]); // 품목명\n볼트
    expect((await readSheet(cp949, 'a.csv')).headers).toEqual(['품목명']);
  });
});

describeDb('bulk import', () => {
  let svc: Services;
  let engineer: Actor;
  let buyer: Actor;
  let db: Awaited<ReturnType<typeof testDb>>['db'];
  const run = Date.now() % 1e6;
  const code = (s: string) => `T${run}-${s}`;

  beforeAll(async () => {
    ({ db } = await testDb());
    svc = createServices(db);
    engineer = await makeActor(db, {
      permissions: ['masterdata:read', 'masterdata:write', 'bom:read', 'bom:write'],
    });
    buyer = await makeActor(db, { permissions: ['masterdata:read', 'supplier:read', 'supplier:write'] });
  });

  it('validates items, refuses an all-or-nothing commit with errors, then imports the valid rows', async () => {
    const staged = await svc.imports.stageRows(
      {
        kind: 'items',
        rows: [
          { 품목코드: code('FG'), 품목명: '제어기 완제품', 품목유형: '완제품', 단위: 'EA' },
          { 품목코드: code('SA'), 품목명: '하우징 ASSY', 품목유형: 'semi' },
          { 품목코드: code('BOLT'), 품목명: '볼트', 규격: 'M8x25', 품목유형: '부품', 품목군코드: 'CP-FST' },
          { 품목코드: code('PLATE'), 품목명: '강판', 품목유형: '원자재', 단위: 'kg' },
          { 품목코드: code('BOLT'), 품목명: '중복', 품목유형: '부품' },
          { 품목명: '이상한 품목', 품목유형: '우주선' },
          { 품목명: '단위 없음', 품목유형: '부품', 단위: 'XYZ', 색상: '빨강' },
        ],
      },
      engineer,
    );
    const { batch, report } = staged;
    expect(batch.summary).toEqual({ create: 4, update: 0, skip: 0, error: 3 });
    expect(batch.columns.unknown).toEqual(['색상']);
    const byRow = new Map(report.rows.map((r) => [r.rowNo, r]));
    expect(byRow.get(5)!.issues[0]!.message).toMatch(/3행과 품목코드가 중복/);
    expect(byRow.get(6)!.issues[0]!.message).toMatch(/알 수 없는 품목유형/);
    expect(byRow.get(7)!.issues[0]!.message).toMatch(/등록되지 않은 단위/);

    const refused = await svc.imports.commit({ batchId: batch.id, mode: 'all' }, engineer);
    expect(refused.committed).toBe(false);
    expect(
      await db
        .select()
        .from(items)
        .where(eq(items.code, code('FG'))),
    ).toHaveLength(0);

    const done = await svc.imports.commit({ batchId: batch.id, mode: 'valid_only' }, engineer);
    expect(done.committed).toBe(true);
    expect(done.batch.status).toBe('committed');
    expect(done.batch.result).toMatchObject({ created: 4, updated: 0, failed: 0 });
    const [plate] = await db
      .select()
      .from(items)
      .where(eq(items.code, code('PLATE')));
    expect(plate!.uom).toBe('KG'); // unit matched case-insensitively
    const audits = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.entityType, 'import_batch'), eq(auditEvents.entityId, batch.id)));
    expect(audits.map((a) => a.action).sort()).toEqual(['import.commit', 'import.stage']);

    await expect(svc.imports.commit({ batchId: batch.id, mode: 'all' }, engineer)).rejects.toThrow(
      /반영 완료/,
    );
  });

  it('updates existing items by code, skips unchanged ones and keeps type and unit fixed', async () => {
    const { batch, report } = await svc.imports.stageRows(
      {
        kind: 'items',
        rows: [
          { code: code('BOLT'), name: '볼트', spec: 'M8x30', itemType: 'component' },
          { code: code('FG'), name: '제어기 완제품' },
          { code: code('SA'), itemType: '부품' },
          { code: code('PLATE'), uom: 'EA' },
        ],
      },
      engineer,
    );
    expect(report.rows.map((r) => r.action)).toEqual(['update', 'skip', 'error', 'error']);
    expect(report.rows[0]!.issues[0]!.message).toBe('수정: 규격');
    const done = await svc.imports.commit({ batchId: batch.id, mode: 'valid_only' }, engineer);
    expect(done.batch.result).toMatchObject({ created: 0, updated: 1, skipped: 1 });
    const [bolt] = await db
      .select()
      .from(items)
      .where(eq(items.code, code('BOLT')));
    expect(bolt!.spec).toBe('M8x30');
  });

  it('imports BOMs whole, catches cycles in the file and replaces draft lines', async () => {
    const rows: Array<Record<string, string>> = [
      { 모품목코드: code('FG'), 구성품코드: code('SA'), 소요량: '1', 조달구분: '자작' },
      { 모품목코드: code('FG'), 구성품코드: code('BOLT'), 소요량: '4', 손실률: '2' },
      { 모품목코드: code('SA'), 구성품코드: code('PLATE'), 소요량: '0.35', 단위: 'KG' },
      { 모품목코드: code('SA'), 구성품코드: code('FG'), 소요량: '1' }, // cycle FG → SA → FG
      { 모품목코드: code('PLATE'), 구성품코드: code('BOLT'), 소요량: '1' }, // raw material cannot have a BOM
      { 모품목코드: code('FG'), 리비전: 'B', 구성품코드: 'NOPE', 소요량: '1' },
      { 모품목코드: code('FG'), 리비전: 'B', 구성품코드: code('BOLT'), 소요량: '-1' },
    ];
    const first = await svc.imports.stageRows({ kind: 'bom', rows }, engineer);
    const actions = first.report.rows.map((r) => r.action);
    expect(actions).toEqual(['error', 'error', 'error', 'error', 'error', 'error', 'error']);
    expect(first.report.rows[0]!.issues.map((i) => i.message).join()).toMatch(/순환 구조/);
    expect(first.report.rows[4]!.issues[0]!.message).toMatch(/원자재 품목.*BOM을 만들 수 없습니다/);
    expect(first.report.rows[6]!.issues.map((i) => i.message).join()).toMatch(/소요량은 0보다 큰/);
    expect(first.batch.committable).toBe(false);
    await svc.imports.discard(first.batch.id, engineer);

    const fixed = await svc.imports.stageRows({ kind: 'bom', rows: rows.slice(0, 3) }, engineer);
    expect(fixed.batch.summary).toEqual({ create: 3, update: 0, skip: 0, error: 0 });
    const done = await svc.imports.commit({ batchId: fixed.batch.id, mode: 'all' }, engineer);
    expect(done.batch.result).toMatchObject({ created: 2 });
    const fg = await svc.bom.get({ itemCode: code('FG'), bomType: 'manufacturing' });
    expect(fg.header.status).toBe('draft');
    expect(fg.lines.map((l) => [l.lineNo, l.component.code, l.qty, l.procurement])).toEqual([
      [10, code('SA'), 1, 'make'],
      [20, code('BOLT'), 4, 'buy'],
    ]);

    // Re-uploading a corrected sheet replaces the draft's lines.
    const again = await svc.imports.stageRows(
      {
        kind: 'bom',
        rows: [
          { parentCode: code('FG'), componentCode: code('SA'), qty: 1, procurement: 'make', lineNo: 10 },
          { parentCode: code('FG'), componentCode: code('BOLT'), qty: 6, lineNo: 30 },
        ],
      },
      engineer,
    );
    expect(again.report.rows.map((r) => r.action)).toEqual(['update', 'update']);
    await svc.imports.commit({ batchId: again.batch.id, mode: 'all' }, engineer);
    const after = await svc.bom.get({ itemCode: code('FG'), bomType: 'manufacturing' });
    expect(after.lines.map((l) => [l.lineNo, l.qty])).toEqual([
      [10, 1],
      [30, 6],
    ]);

    // A released revision cannot be overwritten by import.
    await svc.bom.release(after.header.id, '양산 확정', engineer);
    const locked = await svc.imports.stageRows(
      { kind: 'bom', rows: [{ parentCode: code('FG'), componentCode: code('BOLT'), qty: 8 }] },
      engineer,
    );
    expect(locked.report.rows[0]!.issues[0]!.message).toMatch(/이미 확정되었습니다/);
    const lines = await db.select().from(bomLines).where(eq(bomLines.bomId, after.header.id));
    expect(lines).toHaveLength(2);
    const headers = await db.select().from(bomHeaders).where(eq(bomHeaders.id, after.header.id));
    expect(headers[0]!.status).toBe('released');
  });

  it('imports suppliers from an xlsx file, skipping registered numbers', async () => {
    const brnNew = bizRegNo(run * 13 + 1);
    const brnDup = bizRegNo(run * 13 + 2);
    await svc.suppliers.create(
      { name: `기존상사-${run}`, bizRegNo: brnDup, contacts: [], categoryIds: [] } as never,
      buyer,
    );
    const file = await xlsx([
      ['협력사명*', '사업자등록번호*', '대표자', '품목군코드', '담당자명', '담당자이메일', '홈페이지'],
      [
        `한빛정밀-${run}`,
        brnNew,
        '김대표',
        'CP-FST, CP-MCH',
        '이영업',
        `sales${run}@hanbit.example`,
        'https://hanbit.example',
      ],
      [`기존상사-${run}`, brnDup, '', '', '', '', ''],
      [`오류상사-${run}`, '123-45-67890', '', 'NOPE', '', 'not-an-email', 'ftp://x'],
      [`중복-${run}`, brnNew, '', '', '', '', ''],
    ]);
    await expect(
      svc.imports.stageFile(
        { kind: 'suppliers', fileName: 'x.xlsx', contentBase64: file.toString('base64') },
        engineer,
      ),
    ).rejects.toThrow(/supplier:write/);
    const { batch, report } = await svc.imports.stageFile(
      { kind: 'suppliers', fileName: '협력사.xlsx', contentBase64: file.toString('base64') },
      buyer,
    );
    expect(batch.source).toBe('file');
    expect(report.rows.map((r) => [r.rowNo, r.action])).toEqual([
      [2, 'create'],
      [3, 'skip'],
      [4, 'error'],
      [5, 'error'],
    ]);
    const bad = report.rows[2]!.issues.map((i) => i.message).join(' | ');
    expect(bad).toMatch(/유효하지 않은 사업자등록번호/);
    expect(bad).toMatch(/등록되지 않은 품목군 코드입니다: NOPE/);
    expect(bad).toMatch(/담당자 연락처가 있으면 담당자명/);
    expect(bad).toMatch(/홈페이지 형식/);
    expect(report.rows[3]!.issues[0]!.message).toMatch(/2행과 사업자등록번호가 중복/);

    const done = await svc.imports.commit({ batchId: batch.id, mode: 'valid_only' }, buyer);
    expect(done.batch.result).toMatchObject({ created: 1, skipped: 1 });
    const [created] = await db
      .select()
      .from(suppliers)
      .where(eq(suppliers.bizRegNo, normalizeBizRegNo(brnNew)));
    expect(created!.status).toBe('prospect');
    const detail = await svc.suppliers.get(created!.id);
    expect(detail.contacts[0]).toMatchObject({ name: '이영업', isPrimary: true });
    expect(detail.categories.map((c) => c.code).sort()).toEqual(['CP-FST', 'CP-MCH']);

    // The template reads back with every column recognised.
    const template = await svc.imports.template('suppliers');
    const sheet = await readSheet(template.data, template.fileName);
    expect(matchHeaders('suppliers', sheet.headers).unknown).toEqual([]);
    // The validation report re-uploads cleanly: its added columns are ignored.
    const reportFile = await svc.imports.reportFile(batch.id);
    const back = await readSheet(reportFile.data, reportFile.fileName);
    expect(back.headers.slice(-3)).toEqual(['원본행', '검증결과', '메시지']);
    expect(matchHeaders('suppliers', back.headers).unknown).toEqual([]);
    expect(back.rows[2]!.cells.at(-2)).toBe('오류');
  });

  it('re-validates on commit and refuses stale batches', async () => {
    const brn = bizRegNo(run * 13 + 5);
    const a = await svc.imports.stageRows(
      { kind: 'suppliers', rows: [{ name: `경합-${run}`, bizRegNo: brn }] },
      buyer,
    );
    const b = await svc.imports.stageRows(
      { kind: 'suppliers', rows: [{ name: `경합-${run}`, bizRegNo: brn }] },
      buyer,
    );
    await svc.imports.commit({ batchId: a.batch.id, mode: 'all' }, buyer);
    // The second batch was valid when staged; on commit the number already exists.
    const res = await svc.imports.commit({ batchId: b.batch.id, mode: 'all' }, buyer);
    expect(res.batch.result).toMatchObject({ created: 0, skipped: 1 });

    const c = await svc.imports.stageRows(
      { kind: 'suppliers', rows: [{ name: `만료-${run}`, bizRegNo: bizRegNo(run * 13 + 6) }] },
      buyer,
    );
    await db
      .update(importBatches)
      .set({ createdAt: new Date(Date.now() - 25 * 3600 * 1000) })
      .where(eq(importBatches.id, c.batch.id));
    await expect(svc.imports.commit({ batchId: c.batch.id, mode: 'all' }, buyer)).rejects.toThrow(/24시간/);
  });
});

describeHttp('import downloads', () => {
  let ctx: AppContext;
  let app: FastifyInstance;
  let svc: Services;

  beforeAll(async () => {
    await testDb();
    const config = loadConfig({
      NODE_ENV: 'test',
      SRM_ROLE: 'all',
      LOG_LEVEL: 'silent',
      PUBLIC_URL: 'http://localhost:3000',
      DATABASE_URL: TEST_DB_URL!,
      REDIS_URL: REDIS_URL!,
      APP_SECRET: 'test-secret-test-secret-test-secret-123',
      OIDC_ISSUER: 'http://localhost:8080/realms/test',
      RUN_MIGRATIONS_ON_START: 'false',
    });
    ctx = createContext(config, createLogger('silent', false));
    app = await buildApp(ctx, { version: 'test' });
    svc = createServices(ctx.db, serviceOptionsFrom(ctx));
  });
  afterAll(async () => {
    await app?.close();
    await ctx?.close();
  });

  it('serves templates only through signed links', async () => {
    const url = new URL(signPathLink(svc.options.fileLinkKey, '', '/imports/template/items'), 'http://x');
    const ok = await app.inject({ method: 'GET', url: url.pathname + url.search });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['content-type']).toContain('spreadsheetml');
    expect(ok.headers['content-disposition']).toContain('attachment');
    const sheet = await readSheet(ok.rawPayload, 'template.xlsx');
    expect(sheet.headers).toContain('품목명*');

    const forged = await app.inject({
      method: 'GET',
      url: `/imports/template/bom${url.search}`,
    });
    expect(forged.statusCode).toBe(403);
    const unsigned = await app.inject({
      method: 'GET',
      url: '/imports/00000000-0000-0000-0000-000000000000/report',
    });
    expect(unsigned.statusCode).toBe(403);
  });
});
