import {
  BOM_TYPE_LABELS,
  BOM_TYPES,
  type ImportKind,
  ITEM_TYPE_LABELS,
  ITEM_TYPES,
  PROCUREMENT_LABELS,
  PROCUREMENT_TYPES,
} from '@zaidentia/shared';

export interface ColumnSpec {
  /** Stable key (also accepted as a header, for rows handed over by the model). */
  key: string;
  /** Korean header used in the template. */
  header: string;
  aliases?: string[];
  required?: boolean;
  description: string;
  example?: string;
  /** Allowed values, shown as a drop-down in the template. */
  choices?: string[];
}

const itemTypeChoices = ITEM_TYPES.map((t) => ITEM_TYPE_LABELS[t]);
const bomTypeChoices = BOM_TYPES.map((t) => BOM_TYPE_LABELS[t]);
const procurementChoices = PROCUREMENT_TYPES.map((t) => PROCUREMENT_LABELS[t]);

export const IMPORT_COLUMNS: Record<ImportKind, ColumnSpec[]> = {
  suppliers: [
    {
      key: 'name',
      header: '협력사명',
      aliases: ['상호', '회사명', '법인명', '업체명'],
      required: true,
      description: '법인명(상호)',
      example: '한빛정밀(주)',
    },
    {
      key: 'bizRegNo',
      header: '사업자등록번호',
      aliases: ['사업자번호', '사업자'],
      required: true,
      description: '10자리, 하이픈 허용. 이미 등록된 번호는 건너뜁니다.',
      example: '124-81-00998',
    },
    { key: 'ceoName', header: '대표자', aliases: ['대표자명', '대표'], description: '대표자 성명' },
    { key: 'address', header: '주소', aliases: ['사업장주소'], description: '사업장 주소' },
    { key: 'phone', header: '대표전화', aliases: ['전화', '전화번호'], description: '대표 전화번호' },
    { key: 'email', header: '대표이메일', aliases: ['이메일', '메일'], description: '대표 이메일' },
    { key: 'website', header: '홈페이지', aliases: ['웹사이트', 'url'], description: 'https://로 시작' },
    {
      key: 'categoryCodes',
      header: '품목군코드',
      aliases: ['품목군', '공급품목군'],
      description: '공급 가능 품목군 코드. 여러 개는 쉼표로 구분 (참고: 품목군 시트)',
      example: 'MECH, ELEC',
    },
    { key: 'contactName', header: '담당자명', aliases: ['담당자'], description: '영업 담당자 성명' },
    { key: 'contactEmail', header: '담당자이메일', description: '담당자 이메일' },
    { key: 'contactPhone', header: '담당자전화', aliases: ['담당자연락처'], description: '담당자 전화번호' },
    { key: 'contactTitle', header: '담당자직책', aliases: ['직책'], description: '예: 영업팀장' },
    { key: 'country', header: '국가', description: 'ISO 국가코드 2자리. 생략하면 KR', example: 'KR' },
    { key: 'currency', header: '통화', description: '거래 통화 3자리. 생략하면 KRW', example: 'KRW' },
    { key: 'memo', header: '메모', aliases: ['비고'], description: '내부 메모' },
  ],
  items: [
    {
      key: 'code',
      header: '품목코드',
      aliases: ['코드', '품번'],
      description: '생략하면 자동 채번. 이미 있는 코드는 해당 품목을 수정합니다 (빈 칸은 기존 값 유지).',
      example: 'CP-BOLT-M8',
    },
    {
      key: 'name',
      header: '품목명',
      aliases: ['품명'],
      required: true,
      description: '품목 이름',
      example: '육각볼트',
    },
    { key: 'spec', header: '규격', aliases: ['사양'], description: '규격/사양', example: 'M8x25 SUS304' },
    {
      key: 'itemType',
      header: '품목유형',
      aliases: ['유형', '구분'],
      required: true,
      description: `${itemTypeChoices.join(', ')} 중 하나`,
      example: '부품',
      choices: itemTypeChoices,
    },
    { key: 'categoryCode', header: '품목군코드', aliases: ['품목군'], description: '참고: 품목군 시트' },
    { key: 'uom', header: '단위', description: '참고: 단위 시트. 생략하면 EA', example: 'EA' },
    { key: 'drawingNo', header: '도면번호', aliases: ['도번'], description: '도면 번호' },
    { key: 'makerName', header: '제조사', aliases: ['메이커'], description: '제조사명' },
    {
      key: 'makerPartNo',
      header: '제조사품번',
      aliases: ['메이커품번', 'mpn'],
      description: '제조사 부품번호',
    },
  ],
  bom: [
    {
      key: 'parentCode',
      header: '모품목코드',
      aliases: ['모품번', '상위품목코드', '모품목'],
      required: true,
      description: '완제품·반제품·부품 코드. 같은 모품목·리비전의 행이 하나의 BOM이 됩니다.',
      example: 'ZC-100',
    },
    {
      key: 'revision',
      header: '리비전',
      aliases: ['rev', '개정'],
      description: '생략하면 A. 확정된 리비전에는 올릴 수 없고, 작성중이면 구성을 교체합니다.',
      example: 'A',
    },
    {
      key: 'bomType',
      header: 'BOM유형',
      description: `${bomTypeChoices.join(', ')}. 생략하면 생산 BOM`,
      choices: bomTypeChoices,
    },
    { key: 'baseQty', header: '기준수량', description: '모품목 기준수량. 생략하면 1' },
    { key: 'lineNo', header: '라인번호', aliases: ['순번'], description: '생략하면 10 단위 자동 부여' },
    {
      key: 'componentCode',
      header: '구성품코드',
      aliases: ['자품목코드', '자품번', '구성품', '자품목'],
      required: true,
      description: '등록된 품목코드 (먼저 품목을 등록하세요)',
      example: 'CP-BOLT-M8',
    },
    {
      key: 'qty',
      header: '소요량',
      aliases: ['수량', '소요수량'],
      required: true,
      description: '기준수량당 소요량',
      example: '4',
    },
    { key: 'uom', header: '단위', description: '생략하면 구성품의 기본 단위' },
    { key: 'scrapPct', header: '손실률', aliases: ['손실률(%)', 'loss'], description: '0~100 (%)' },
    {
      key: 'procurement',
      header: '조달구분',
      aliases: ['조달'],
      description: `${procurementChoices.join(', ')}. 생략하면 구매`,
      choices: procurementChoices,
    },
    {
      key: 'position',
      header: '위치',
      aliases: ['참조번호', '위치/참조번호'],
      description: '조립 위치/참조번호',
    },
    { key: 'remark', header: '비고', aliases: ['메모'], description: '' },
  ],
};

/** Columns the validation report appends; ignored when a corrected report is uploaded again. */
const REPORT_HEADERS = new Set(['원본행', '검증결과', '메시지']);

/** Header text as people write it: no spaces, no `*` marks, case-insensitive. */
export function normalizeHeader(h: string): string {
  return h.replace(/\*/g, '').replace(/\s+/g, '').toLowerCase();
}

/** Maps sheet headers (or model keys) to column keys; unknown headers are reported. */
export function matchHeaders(kind: ImportKind, headers: string[]) {
  const lookup = new Map<string, string>();
  for (const c of IMPORT_COLUMNS[kind]) {
    for (const name of [c.key, c.header, ...(c.aliases ?? [])]) lookup.set(normalizeHeader(name), c.key);
  }
  const mapping = new Map<string, string>();
  const unknown: string[] = [];
  const seen = new Set<string>();
  for (const h of headers) {
    const norm = normalizeHeader(h);
    if (REPORT_HEADERS.has(norm)) continue; // columns added by our own validation report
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
