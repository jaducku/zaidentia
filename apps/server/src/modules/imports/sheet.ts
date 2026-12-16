import { IMPORT_MAX_ROWS, IMPORT_ROW_ACTION_LABELS } from '@zaidentia/shared';
import { LOCALES, msg, t, tr } from '@zaidentia/shared/i18n';
import ExcelJS from 'exceljs';
import { DomainError } from '../../platform/errors.js';
import { type ColumnSpec, REPORT_HEADERS } from './columns.js';

/** A sheet as read: headers, then data rows with their 1-based sheet row numbers. */
export interface SheetData {
  headers: string[];
  rows: Array<{ rowNo: number; cells: string[] }>;
}

const DATA_SHEET = msg('데이터');
/** Total uncompressed size we are willing to inflate (zip bomb guard). */
const MAX_UNZIPPED = 100 * 1024 * 1024;

const invalid = (message: string) => new DomainError('VALIDATION', message);

export function detectFormat(data: Buffer, fileName: string): 'xlsx' | 'csv' {
  if (data.length >= 4 && data[0] === 0x50 && data[1] === 0x4b && data[2] === 0x03 && data[3] === 0x04) {
    return 'xlsx';
  }
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'))) {
    throw invalid(t`구형 엑셀(.xls) 파일입니다. Excel에서 .xlsx로 다시 저장해 올려 주세요.`);
  }
  if (/\.(csv|tsv|txt)$/i.test(fileName) || !data.subarray(0, 4096).includes(0)) return 'csv';
  throw invalid(t`xlsx 또는 csv 파일만 올릴 수 있습니다.`);
}

export async function readSheet(data: Buffer, fileName: string): Promise<SheetData> {
  return detectFormat(data, fileName) === 'xlsx' ? readXlsx(data) : readCsv(data);
}

/** Sums the uncompressed sizes in the zip's central directory before handing it to the parser. */
export function zipUncompressedSize(data: Buffer): number {
  const min = Math.max(0, data.length - 65_557);
  let eocd = -1;
  for (let i = data.length - 22; i >= min; i--) {
    if (data.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw invalid(t`손상된 xlsx 파일입니다.`);
  const entries = data.readUInt16LE(eocd + 10);
  let p = data.readUInt32LE(eocd + 16);
  let total = 0;
  for (let n = 0; n < entries; n++) {
    if (p + 46 > data.length || data.readUInt32LE(p) !== 0x02014b50)
      throw invalid(t`손상된 xlsx 파일입니다.`);
    total += data.readUInt32LE(p + 24);
    p += 46 + data.readUInt16LE(p + 28) + data.readUInt16LE(p + 30) + data.readUInt16LE(p + 32);
  }
  return total;
}

async function readXlsx(data: Buffer): Promise<SheetData> {
  if (zipUncompressedSize(data) > MAX_UNZIPPED) throw invalid(t`파일 내용이 너무 큽니다.`);
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(data as unknown as ArrayBuffer);
  } catch {
    throw invalid(t`xlsx 파일을 읽을 수 없습니다. 파일이 손상되었거나 암호가 걸려 있는지 확인하세요.`);
  }
  const ws =
    LOCALES.map((l) => wb.getWorksheet(tr(DATA_SHEET, l))).find((w) => w) ??
    wb.worksheets.find((w) => w.state === 'visible') ??
    wb.worksheets[0];
  if (!ws) throw invalid(t`시트가 없는 파일입니다.`);
  if (ws.actualRowCount > IMPORT_MAX_ROWS + 20) {
    throw invalid(t`한 번에 ${IMPORT_MAX_ROWS}행까지 올릴 수 있습니다. 파일을 나눠서 올려 주세요.`);
  }
  const all: Array<{ rowNo: number; cells: string[] }> = [];
  ws.eachRow({ includeEmpty: false }, (row, rowNo) => {
    const cells: string[] = [];
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      cells[col - 1] = cellText(cell.value);
    });
    all.push({ rowNo, cells: Array.from(cells, (c) => c ?? '') });
  });
  return splitHeader(all);
}

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('richText' in v)
      return v.richText
        .map((rt) => rt.text)
        .join('')
        .trim();
    if ('result' in v) return cellText((v.result ?? null) as ExcelJS.CellValue);
    if ('text' in v && typeof v.text === 'string') return v.text.trim();
    if ('error' in v) return '';
  }
  return String(v).trim();
}

function readCsv(data: Buffer): SheetData {
  let text = new TextDecoder('utf-8').decode(data);
  if (text.includes('�')) {
    // Excel on Korean Windows saves CSV as CP949 (EUC-KR superset).
    text = new TextDecoder('euc-kr').decode(data);
  }
  text = text.replace(/^﻿/, '');
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const delimiter = [',', '\t', ';'].reduce((best, d) =>
    firstLine.split(d).length > firstLine.split(best).length ? d : best,
  );
  const records = parseCsv(text, delimiter);
  if (records.length > IMPORT_MAX_ROWS + 20) {
    throw invalid(t`한 번에 ${IMPORT_MAX_ROWS}행까지 올릴 수 있습니다. 파일을 나눠서 올려 주세요.`);
  }
  return splitHeader(
    records
      .map((cells, i) => ({ rowNo: i + 1, cells: cells.map((c) => c.trim()) }))
      .filter((r) => r.cells.some((c) => c !== '')),
  );
}

/** RFC 4180 CSV (quoted fields, doubled quotes, CRLF/LF). */
export function parseCsv(text: string, delimiter = ','): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      out.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field !== '' || row.length) {
    row.push(field);
    out.push(row);
  }
  return out;
}

/** The first non-empty row is the header row. */
function splitHeader(all: Array<{ rowNo: number; cells: string[] }>): SheetData {
  const [header, ...rows] = all;
  if (!header) throw invalid(t`비어 있는 파일입니다.`);
  return { headers: header.cells, rows: rows.filter((r) => r.cells.some((c) => c !== '')) };
}

/** Range data validation exists at runtime but is missing from exceljs' type definitions. */
type RangeValidations = { dataValidations: { add(range: string, v: ExcelJS.DataValidation): void } };

const HEADER_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF8' } };
const REQUIRED_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFE9C7' } };

/** Builds the import template: data sheet with headers, a guide and reference sheets. */
export async function buildTemplate(
  title: string,
  columns: ColumnSpec[],
  references: Array<{ name: string; headers: string[]; rows: string[][] }>,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Zaidentia SRM';
  const ws = wb.addWorksheet(tr(DATA_SHEET), { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = columns.map((c) => ({
    header: c.required ? `${c.header}*` : c.header,
    key: c.key,
    width: Math.max(12, c.header.length * 2 + 6),
    style: { numFmt: '@' },
  }));
  const head = ws.getRow(1);
  head.font = { bold: true };
  columns.forEach((c, i) => {
    head.getCell(i + 1).fill = c.required ? REQUIRED_FILL : HEADER_FILL;
    if (c.description) head.getCell(i + 1).note = c.description;
    if (c.choices) {
      const letter = ws.getColumn(i + 1).letter;
      (ws as unknown as RangeValidations).dataValidations.add(`${letter}2:${letter}${IMPORT_MAX_ROWS + 1}`, {
        type: 'list',
        allowBlank: true,
        formulae: [`"${c.choices.join(',')}"`],
        showErrorMessage: true,
        errorTitle: c.header,
        error: t`${c.choices.join(', ')} 중에서 고르세요.`,
      });
    }
  });

  const guide = wb.addWorksheet(t`안내`);
  guide.columns = [
    { header: t`열`, width: 16 },
    { header: t`필수`, width: 6 },
    { header: t`설명`, width: 70 },
    { header: t`예시`, width: 20 },
  ];
  guide.getRow(1).font = { bold: true };
  for (const c of columns) guide.addRow([c.header, c.required ? '●' : '', c.description, c.example ?? '']);
  guide.addRow([]);
  guide.addRow([t`${title} 일괄 등록: '${tr(DATA_SHEET)}' 시트 2행부터 입력하세요. * 표시 열은 필수입니다.`]);
  guide.addRow([t`올린 뒤 검증 결과를 확인하고 반영 버튼을 눌러야 실제로 등록됩니다.`]);

  for (const ref of references) {
    const rs = wb.addWorksheet(ref.name);
    rs.columns = ref.headers.map((h) => ({ header: h, width: 24 }));
    rs.getRow(1).font = { bold: true };
    for (const r of ref.rows) rs.addRow(r);
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** The rows as uploaded, with the validation outcome appended (for fixing and re-uploading). */
export async function buildReportWorkbook(
  columns: ColumnSpec[],
  rows: Array<{ rowNo: number; values: Record<string, string>; result: string; messages: string }>,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(tr(DATA_SHEET), { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [
    ...columns.map((c) => ({
      header: c.required ? `${c.header}*` : c.header,
      key: c.key,
      width: Math.max(12, c.header.length * 2 + 6),
      style: { numFmt: '@' },
    })),
    { header: tr(REPORT_HEADERS[0]), key: '__row', width: 8 },
    { header: tr(REPORT_HEADERS[1]), key: '__result', width: 10 },
    { header: tr(REPORT_HEADERS[2]), key: '__messages', width: 60 },
  ];
  ws.getRow(1).font = { bold: true };
  for (const r of rows) {
    const added = ws.addRow({ ...r.values, __row: r.rowNo, __result: r.result, __messages: r.messages });
    if (r.result === IMPORT_ROW_ACTION_LABELS.error) {
      added.getCell('__result').font = { color: { argb: 'FFC0392B' }, bold: true };
    }
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}
