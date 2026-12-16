import {
  BOM_TYPE_LABELS,
  BOM_TYPES,
  type ImportKind,
  ITEM_TYPE_LABELS,
  ITEM_TYPES,
  PROCUREMENT_LABELS,
  PROCUREMENT_TYPES,
} from '@zaidentia/shared';
import { LOCALES, msg, t, tr } from '@zaidentia/shared/i18n';

export interface ColumnSpec {
  /** Stable key (also accepted as a header, for rows handed over by the model). */
  key: string;
  /** Header in the current language (used in the template). */
  readonly header: string;
  /** Header in every language: a template downloaded in any of them imports. */
  readonly headers: string[];
  aliases?: string[];
  required?: boolean;
  readonly description: string;
  readonly example: string | undefined;
  /** Allowed values, shown as a drop-down in the template. */
  readonly choices: string[] | undefined;
}

interface ColumnDef {
  key: string;
  /** Korean header (message id). */
  header: string;
  /** Other Korean spellings people use (matched, never shown). */
  aliases?: string[];
  required?: boolean;
  /** Message id, or a function for text built from labels. */
  description: string | (() => string);
  example?: string | (() => string);
  choices?: () => string[];
}

/** A column whose texts are read in the current language. */
function column(def: ColumnDef): ColumnSpec {
  const text = (v: string | (() => string)) => (typeof v === 'function' ? v() : tr(v));
  return {
    key: def.key,
    ...(def.aliases ? { aliases: def.aliases } : {}),
    ...(def.required ? { required: true } : {}),
    get header() {
      return tr(def.header);
    },
    get headers() {
      return [...new Set(LOCALES.map((l) => tr(def.header, l)))];
    },
    get description() {
      return text(def.description);
    },
    get example() {
      return def.example === undefined ? undefined : text(def.example);
    },
    get choices() {
      return def.choices?.();
    },
  };
}

const itemTypeChoices = () => ITEM_TYPES.map((it) => ITEM_TYPE_LABELS[it]);
const bomTypeChoices = () => BOM_TYPES.map((bt) => BOM_TYPE_LABELS[bt]);
const procurementChoices = () => PROCUREMENT_TYPES.map((pt) => PROCUREMENT_LABELS[pt]);

export const IMPORT_COLUMNS: Record<ImportKind, ColumnSpec[]> = {
  suppliers: [
    column({
      key: 'name',
      header: msg('협력사명'),
      aliases: ['상호', '회사명', '법인명', '업체명'], // i18n-ignore: header spellings matched on import
      required: true,
      description: msg('법인명(상호)'),
      example: msg('한빛정밀(주)'),
    }),
    column({
      key: 'bizRegNo',
      header: msg('사업자등록번호'),
      aliases: ['사업자번호', '사업자'], // i18n-ignore: header spellings matched on import
      required: true,
      description: msg('10자리, 하이픈 허용. 이미 등록된 번호는 건너뜁니다.'),
      example: '124-81-00998',
    }),
    column({
      key: 'ceoName',
      header: msg('대표자'),
      aliases: ['대표자명', '대표'], // i18n-ignore: header spellings matched on import
      description: msg('대표자 성명'),
    }),
    column({
      key: 'address',
      header: msg('주소'),
      aliases: ['사업장주소'], // i18n-ignore: header spellings matched on import
      description: msg('사업장 주소'),
    }),
    column({
      key: 'phone',
      header: msg('대표전화'),
      aliases: ['전화', '전화번호'], // i18n-ignore: header spellings matched on import
      description: msg('대표 전화번호'),
    }),
    column({
      key: 'email',
      header: msg('대표이메일'),
      aliases: ['이메일', '메일'], // i18n-ignore: header spellings matched on import
      description: msg('대표 이메일'),
    }),
    column({
      key: 'website',
      header: msg('홈페이지'),
      aliases: ['웹사이트', 'url'], // i18n-ignore: header spellings matched on import
      description: msg('https://로 시작'),
    }),
    column({
      key: 'categoryCodes',
      header: msg('품목군코드'),
      aliases: ['품목군', '공급품목군'], // i18n-ignore: header spellings matched on import
      description: msg('공급 가능 품목군 코드. 여러 개는 쉼표로 구분 (참고: 품목군 시트)'),
      example: 'MECH, ELEC',
    }),
    column({
      key: 'contactName',
      header: msg('담당자명'),
      aliases: ['담당자'], // i18n-ignore: header spellings matched on import
      description: msg('영업 담당자 성명'),
    }),
    column({ key: 'contactEmail', header: msg('담당자이메일'), description: msg('담당자 이메일') }),
    column({
      key: 'contactPhone',
      header: msg('담당자전화'),
      aliases: ['담당자연락처'], // i18n-ignore: header spellings matched on import
      description: msg('담당자 전화번호'),
    }),
    column({
      key: 'contactTitle',
      header: msg('담당자직책'),
      aliases: ['직책'], // i18n-ignore: header spellings matched on import
      description: msg('예: 영업팀장'),
    }),
    column({
      key: 'country',
      header: msg('국가'),
      description: msg('ISO 국가코드 2자리. 생략하면 KR'),
      example: 'KR',
    }),
    column({
      key: 'currency',
      header: msg('통화'),
      description: msg('거래 통화 3자리. 생략하면 KRW'),
      example: 'KRW',
    }),
    column({
      key: 'memo',
      header: msg('메모'),
      aliases: ['비고'], // i18n-ignore: header spellings matched on import
      description: msg('내부 메모'),
    }),
  ],
  items: [
    column({
      key: 'code',
      header: msg('품목코드'),
      aliases: ['코드', '품번'], // i18n-ignore: header spellings matched on import
      description: msg('생략하면 자동 채번. 이미 있는 코드는 해당 품목을 수정합니다 (빈 칸은 기존 값 유지).'),
      example: 'CP-BOLT-M8',
    }),
    column({
      key: 'name',
      header: msg('품목명'),
      aliases: ['품명'], // i18n-ignore: header spellings matched on import
      required: true,
      description: msg('품목 이름'),
      example: msg('육각볼트'),
    }),
    column({
      key: 'spec',
      header: msg('규격'),
      aliases: ['사양'], // i18n-ignore: header spellings matched on import
      description: msg('규격/사양'),
      example: 'M8x25 SUS304',
    }),
    column({
      key: 'itemType',
      header: msg('품목유형'),
      aliases: ['유형', '구분'], // i18n-ignore: header spellings matched on import
      required: true,
      description: () => t`${itemTypeChoices().join(', ')} 중 하나`,
      example: () => ITEM_TYPE_LABELS.component,
      choices: itemTypeChoices,
    }),
    column({
      key: 'categoryCode',
      header: msg('품목군코드'),
      aliases: ['품목군'], // i18n-ignore: header spellings matched on import
      description: msg('참고: 품목군 시트'),
    }),
    column({
      key: 'uom',
      header: msg('단위'),
      description: msg('참고: 단위 시트. 생략하면 EA'),
      example: 'EA',
    }),
    column({
      key: 'drawingNo',
      header: msg('도면번호'),
      aliases: ['도번'], // i18n-ignore: header spellings matched on import
      description: msg('도면 번호'),
    }),
    column({
      key: 'makerName',
      header: msg('제조사'),
      aliases: ['메이커'], // i18n-ignore: header spellings matched on import
      description: msg('제조사명'),
    }),
    column({
      key: 'makerPartNo',
      header: msg('제조사품번'),
      aliases: ['메이커품번', 'mpn'], // i18n-ignore: header spellings matched on import
      description: msg('제조사 부품번호'),
    }),
  ],
  bom: [
    column({
      key: 'parentCode',
      header: msg('모품목코드'),
      aliases: ['모품번', '상위품목코드', '모품목'], // i18n-ignore: header spellings matched on import
      required: true,
      description: msg('완제품·반제품·부품 코드. 같은 모품목·리비전의 행이 하나의 BOM이 됩니다.'),
      example: 'ZC-100',
    }),
    column({
      key: 'revision',
      header: msg('리비전'),
      aliases: ['rev', '개정'], // i18n-ignore: header spellings matched on import
      description: msg('생략하면 A. 확정된 리비전에는 올릴 수 없고, 작성중이면 구성을 교체합니다.'),
      example: 'A',
    }),
    column({
      key: 'bomType',
      header: msg('BOM유형'),
      description: () => t`${bomTypeChoices().join(', ')}. 생략하면 생산 BOM`,
      choices: bomTypeChoices,
    }),
    column({ key: 'baseQty', header: msg('기준수량'), description: msg('모품목 기준수량. 생략하면 1') }),
    column({
      key: 'lineNo',
      header: msg('라인번호'),
      aliases: ['순번'], // i18n-ignore: header spellings matched on import
      description: msg('생략하면 10 단위 자동 부여'),
    }),
    column({
      key: 'componentCode',
      header: msg('구성품코드'),
      aliases: ['자품목코드', '자품번', '구성품', '자품목'], // i18n-ignore: header spellings matched on import
      required: true,
      description: msg('등록된 품목코드 (먼저 품목을 등록하세요)'),
      example: 'CP-BOLT-M8',
    }),
    column({
      key: 'qty',
      header: msg('소요량'),
      aliases: ['수량', '소요수량'], // i18n-ignore: header spellings matched on import
      required: true,
      description: msg('기준수량당 소요량'),
      example: '4',
    }),
    column({ key: 'uom', header: msg('단위'), description: msg('생략하면 구성품의 기본 단위') }),
    column({
      key: 'scrapPct',
      header: msg('손실률'),
      aliases: ['손실률(%)', 'loss'], // i18n-ignore: header spellings matched on import
      description: '0~100 (%)',
    }),
    column({
      key: 'procurement',
      header: msg('조달구분'),
      aliases: ['조달'], // i18n-ignore: header spellings matched on import
      description: () => t`${procurementChoices().join(', ')}. 생략하면 구매`,
      choices: procurementChoices,
    }),
    column({
      key: 'position',
      header: msg('위치'),
      aliases: ['참조번호', '위치/참조번호'], // i18n-ignore: header spellings matched on import
      description: msg('조립 위치/참조번호'),
    }),
    column({
      key: 'remark',
      header: msg('비고'),
      aliases: ['메모'], // i18n-ignore: header spellings matched on import
      description: '',
    }),
  ],
};

/** Columns the validation report appends; ignored when a corrected report is uploaded again. */
export const REPORT_HEADERS = [msg('원본행'), msg('검증결과'), msg('메시지')] as const;
const reportHeaders = () =>
  new Set(REPORT_HEADERS.flatMap((h) => LOCALES.map((l) => normalizeHeader(tr(h, l)))));

/** Header text as people write it: no spaces, no `*` marks, case-insensitive. */
export function normalizeHeader(h: string): string {
  return h.replace(/\*/g, '').replace(/\s+/g, '').toLowerCase();
}

/** Maps sheet headers (or model keys) to column keys; unknown headers are reported. */
export function matchHeaders(kind: ImportKind, headers: string[]) {
  const lookup = new Map<string, string>();
  for (const c of IMPORT_COLUMNS[kind]) {
    for (const name of [c.key, ...c.headers, ...(c.aliases ?? [])]) lookup.set(normalizeHeader(name), c.key);
  }
  const mapping = new Map<string, string>();
  const unknown: string[] = [];
  const seen = new Set<string>();
  const report = reportHeaders();
  for (const h of headers) {
    const norm = normalizeHeader(h);
    if (report.has(norm)) continue; // columns added by our own validation report
    // "손실률(%)" and "손실률 (%)" both resolve; parenthesised notes are ignored as a fallback.
    const key = lookup.get(norm) ?? lookup.get(norm.replace(/\(.*\)$/, ''));
    if (!key || seen.has(key)) {
      if (h.trim()) unknown.push(h);
      continue;
    }
    seen.add(key);
    mapping.set(h, key);
  }
  const missingRequired = IMPORT_COLUMNS[kind]
    .filter((c) => c.required && !seen.has(c.key))
    .map((c) => c.header);
  return { mapping, unknown, missingRequired };
}
