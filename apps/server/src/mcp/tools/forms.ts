import { localized, msg, t, tr, translateJsonSchema } from '@zaidentia/shared/i18n';
import { z } from 'zod';
import { DomainError } from '../../platform/errors.js';
import { defineTool, type ToolDefinition } from '../types.js';

/**
 * Write tools that get a generic input form (the `forms` view). Tools whose
 * own view already edits in place (scores, answers, comments) are not listed.
 * Order is the order the model sees in `form_open`'s description.
 */
export const FORM_TOOLS = [
  'supplier_create',
  'supplier_update',
  'onboarding_invite',
  'item_create',
  'item_update',
  'bom_create',
  'bom_edit_lines',
  'bom_revise',
  'avl_upsert',
  'rfx_create',
  'rfx_update',
  'price_set',
  'should_cost_set',
  'auction_create',
  'auction_update',
  'contract_clause_save',
  'contract_template_save',
  'contract_create',
  'contract_update',
  'contract_derive',
  'evaluation_template_save',
  'evaluation_cycle_create',
  'evaluation_cycle_update',
  'evaluation_feedback',
  'car_update',
  'po_create',
  'po_update',
  'po_change_request',
  'inspection_plan_save',
  'ncr_create',
  'ncr_update',
  'ppap_create',
  'ppap_update',
  'risk_event_create',
  'risk_event_update',
  'risk_financial_set',
  'esg_questionnaire_save',
  'esg_campaign_create',
  'esg_campaign_update',
] as const;
export type FormTool = (typeof FORM_TOOLS)[number];

/** Short Korean field labels. Schema descriptions become the help text under each field. */
export const FIELD_LABELS: Record<string, string> = localized({
  acceptNo: '합격 판정 개수(Ac)',
  active: '사용',
  addLines: '추가할 라인',
  addSupplierCodes: '추가할 협력사(코드)',
  addSupplierIds: '추가할 협력사',
  addSuppliers: '추가할 협력사',
  address: '주소',
  affectedQty: '대상 수량',
  allApproved: '승인된 협력사 전체',
  allowSimilar: '비슷해도 진행',
  amount: '금액',
  aql: 'AQL(%)',
  area: '평가 영역',
  at: '기준값',
  attributes: '추가 속성',
  auctionId: '역경매',
  autoRenew: '자동 갱신',
  bands: '점수 구간',
  baseQty: '기준 수량',
  baselineTotal: '절감 기준 합계',
  basis: '산정 근거',
  bizRegNo: '사업자등록번호',
  body: '조항 본문',
  bomId: 'BOM ID',
  bomType: 'BOM 유형',
  campaignId: 'ESG 캠페인',
  carGrades: 'CAR 대상 등급',
  carId: '시정조치(CAR)',
  category: '구분',
  categoryCode: '품목군',
  categoryId: '품목군',
  categoryIds: '품목군',
  ceilingTotal: '입찰 상한 합계',
  ceoName: '대표자',
  changeReason: '변경 사유',
  changes: '변경 내용',
  characteristics: '검사 특성',
  claimAmount: '청구 금액',
  claimCurrency: '청구 통화',
  claimNote: '청구 내역',
  clauseCodes: '조항',
  clauseEdits: '조항 수정',
  clauseId: '조항 ID',
  code: '코드',
  companyName: '회사명',
  completionDueDate: '개선 완료 기한',
  componentCodes: '구성품 코드',
  consequence: '조치',
  contactName: '담당자',
  contacts: '담당자',
  contractId: '계약',
  costBreakdown: '원가 내역 제출',
  country: '국가',
  creditRating: '신용등급',
  criteria: '평가 항목',
  criterionKey: '평가 항목 키',
  critical: '치명 특성',
  currency: '통화',
  currentAssets: '유동자산',
  currentLiabilities: '유동부채',
  cycleId: '평가 회차',
  decrementType: '인하폭 단위',
  decrementValue: '최소 인하폭',
  defaultAutoRenew: '기본 자동 갱신',
  defaultTermMonths: '기본 기간(개월)',
  defectQty: '불량 수량',
  defectType: '불량 유형',
  deliveryTerms: '인도 조건',
  description: '설명',
  detail: '내용',
  drawingNo: '도면 번호',
  drawingRevision: '도면 리비전',
  dueAt: '마감 일시',
  dueDate: '마감일',
  durationMinutes: '진행 시간(분)',
  ecoNo: 'ECO 번호',
  edits: '라인 변경',
  elements: '제출 요소',
  elseScore: '기타 점수',
  email: '이메일',
  endDate: '종료일',
  evaluators: '평가자',
  eventId: '리스크 이벤트',
  evidence: '증빙',
  extensionMinutes: '연장 시간(분)',
  feedback: '종합 의견',
  findings: '지적 사항',
  fiscalYear: '회계연도',
  fromAuctionId: '역경매에서',
  fromBom: 'BOM에서 가져오기',
  fromBomId: '기준 BOM ID',
  fromRfxId: 'RFQ에서',
  grade: '등급',
  grades: '등급 구간',
  help: '도움말',
  higherIsBetter: '높을수록 좋음',
  id: '대상',
  impact: '영향',
  includeMinerals: '분쟁광물 신고 포함',
  inviteAvl: 'AVL 협력사 자동 초대',
  isPrimary: '주 담당자',
  item: '품목',
  itemCode: '품목 코드',
  itemId: '품목',
  itemType: '품목 유형',
  key: '키',
  kind: '계약 유형',
  label: '라벨',
  leadTimeDays: '리드타임(일)',
  level: 'PPAP 수준',
  lineNo: '라인 번호',
  lines: '라인',
  lotNo: '로트 번호',
  lsl: '하한 규격',
  makerName: '제조사',
  makerPartNo: '제조사 품번',
  mandatory: '필수 조항',
  maxExtensions: '최대 연장 횟수',
  memo: '메모',
  message: '안내 문구',
  method: '평가 방식',
  min: '최소 점수',
  minQty: '최소 수량',
  mitigation: '대응 계획',
  mode: '검사 방식',
  moq: 'MOQ',
  name: '이름',
  ncrId: '부적합 보고서',
  needBy: '납기 희망일',
  needDate: '납기일',
  netIncome: '당기순이익',
  nominal: '기준값',
  note: '메모',
  noticeDays: '통지 기한(일)',
  objectionDays: '이의신청 기간(일)',
  occurredOn: '발생일',
  operatingProfit: '영업이익',
  options: '보기',
  paymentTerms: '지급 조건',
  periodEnd: '기간 끝',
  periodStart: '기간 시작',
  phone: '전화',
  poId: '발주',
  points: '배점',
  position: '위치',
  ppapId: 'PPAP',
  priority: '우선순위',
  procurement: '조달 구분',
  qty: '수량',
  questionnaire: '설문지',
  questions: '문항',
  ratedBy: '신용평가사',
  reason: '사유',
  relation: '계약 구분',
  remark: '비고',
  removeLines: '삭제할 라인',
  removeSupplierIds: '제외할 협력사',
  removeSuppliers: '제외할 협력사',
  requestNote: '요구사항',
  required: '필수',
  responseDueDate: '회신 기한',
  revenue: '매출액',
  revision: '리비전',
  rfxId: 'RFx',
  rfxType: '유형',
  sampleSize: '샘플 수',
  scorecardId: '평가표 ID',
  score: '점수',
  scrapPct: '손실률(%)',
  sealed: '밀봉 견적',
  section: '섹션',
  setEvaluators: '평가자 교체',
  severity: '심각도',
  sharePct: '배분 비율(%)',
  shipTo: '납품 장소',
  source: '출처',
  spec: '규격',
  startDate: '시작일',
  startsAt: '시작 일시',
  status: '상태',
  supplier: '협력사',
  supplierCode: '협력사 코드',
  supplierCodes: '협력사(코드)',
  supplierId: '협력사',
  supplierIds: '협력사',
  supplierPartNo: '협력사 품번',
  suppliers: '대상 협력사',
  targetPrice: '목표 단가',
  templateCode: '템플릿 코드',
  templateId: '템플릿',
  text: '문항',
  title: '제목',
  totalAssets: '자산총계',
  totalLiabilities: '부채총계',
  type: '유형',
  unit: '단위',
  unitCost: '단가',
  unitPrice: '단가',
  uom: '단위',
  updateLines: '수정할 라인',
  users: '평가자(이메일)',
  usl: '상한 규격',
  validDays: '유효 기간(일)',
  validFrom: '적용 시작일',
  validTo: '적용 종료일',
  value: '값',
  variables: '변수',
  visibility: '공개 범위',
  website: '웹사이트',
  weight: '배점',
  yesIsGood: '예가 좋은 답',
});

/** Labels for a field inside a specific parent group or row (`parent.field`). */
const NESTED_LABELS: Record<string, string> = localized({
  'contacts.title': '직책',
  'contacts.name': '이름',
  'contacts.email': '이메일',
  'questions.text': '문항 내용',
  'criteria.name': '항목명',
});

/** Per-tool label overrides where the generic label reads wrong. */
const TOOL_LABELS: Partial<Record<FormTool, Record<string, string>>> = {
  supplier_create: localized({ name: '협력사명', email: '대표 이메일' }),
  supplier_update: localized({ id: '협력사', name: '협력사명', email: '대표 이메일' }),
  onboarding_invite: localized({ email: '담당자 이메일', supplierId: '기존 협력사' }),
  item_create: localized({ name: '품목명', code: '품목 코드' }),
  item_update: localized({ id: '품목', name: '품목명' }),
  bom_create: localized({ itemId: '모품목', itemCode: '모품목 코드' }),
  contract_clause_save: localized({ title: '조항 제목', category: '조항 분류' }),
  contract_template_save: localized({ name: '템플릿 이름' }),
  evaluation_template_save: localized({ name: '평가표 이름' }),
  evaluation_cycle_create: localized({
    name: '회차 이름',
    templateId: '평가표',
    templateCode: '평가표 코드',
  }),
  evaluation_cycle_update: localized({ name: '회차 이름' }),
  esg_questionnaire_save: localized({ name: '설문지 이름' }),
  esg_campaign_create: localized({ name: '캠페인 이름' }),
  esg_campaign_update: localized({ name: '캠페인 이름' }),
  risk_event_create: localized({ category: '리스크 분류' }),
  should_cost_set: localized({ category: '원가 요소' }),
};

/**
 * Lookup sources for reference fields. The view calls `tool` with `{[query]: text}`,
 * takes the first array of records in the result and stores `value` (id or code).
 */
export interface PickerSpec {
  tool: string;
  query?: string;
  value: 'id' | 'code';
}
const SUPPLIER_ID: PickerSpec = { tool: 'supplier_search', query: 'query', value: 'id' };
const SUPPLIER_CODE: PickerSpec = { tool: 'supplier_search', query: 'query', value: 'code' };
const ITEM_ID: PickerSpec = { tool: 'item_search', query: 'query', value: 'id' };
const ITEM_CODE: PickerSpec = { tool: 'item_search', query: 'query', value: 'code' };
const CATEGORY_ID: PickerSpec = { tool: 'masterdata_reference', value: 'id' };

export const FIELD_PICKERS: Record<string, PickerSpec> = {
  supplierId: SUPPLIER_ID,
  supplierIds: SUPPLIER_ID,
  addSupplierIds: SUPPLIER_ID,
  removeSupplierIds: SUPPLIER_ID,
  supplierCode: SUPPLIER_CODE,
  supplierCodes: SUPPLIER_CODE,
  addSupplierCodes: SUPPLIER_CODE,
  supplier: SUPPLIER_CODE,
  suppliers: SUPPLIER_CODE,
  addSuppliers: SUPPLIER_CODE,
  removeSuppliers: SUPPLIER_CODE,
  itemId: ITEM_ID,
  itemCode: ITEM_CODE,
  item: ITEM_CODE,
  componentCodes: ITEM_CODE,
  categoryId: CATEGORY_ID,
  categoryIds: CATEGORY_ID,
  categoryCode: { tool: 'masterdata_reference', value: 'code' },
  rfxId: { tool: 'rfx_list', query: 'query', value: 'id' },
  fromRfxId: { tool: 'rfx_list', query: 'query', value: 'id' },
  poId: { tool: 'po_list', query: 'q', value: 'id' },
  contractId: { tool: 'contract_list', query: 'query', value: 'id' },
  auctionId: { tool: 'auction_list', query: 'query', value: 'id' },
  fromAuctionId: { tool: 'auction_list', query: 'query', value: 'id' },
  cycleId: { tool: 'evaluation_cycle_list', value: 'id' },
  ncrId: { tool: 'ncr_list', value: 'id' },
  ppapId: { tool: 'ppap_list', value: 'id' },
  carId: { tool: 'car_list', value: 'id' },
  eventId: { tool: 'risk_event_list', value: 'id' },
  campaignId: { tool: 'esg_campaign_list', value: 'id' },
  clauseId: { tool: 'contract_clause_list', query: 'query', value: 'id' },
  clauseCodes: { tool: 'contract_clause_list', query: 'query', value: 'code' },
  questionnaire: { tool: 'esg_questionnaire_list', value: 'code' },
};

/** Fields whose picker depends on the tool (templates live in two modules; `id` is the edited record). */
const TOOL_PICKERS: Partial<Record<FormTool, Record<string, PickerSpec>>> = {
  supplier_update: { id: SUPPLIER_ID },
  item_update: { id: ITEM_ID },
  contract_create: {
    templateId: { tool: 'contract_template_list', query: 'query', value: 'id' },
    templateCode: { tool: 'contract_template_list', query: 'query', value: 'code' },
  },
  contract_template_save: { templateId: { tool: 'contract_template_list', query: 'query', value: 'id' } },
  evaluation_template_save: { templateId: { tool: 'evaluation_template_list', value: 'id' } },
  evaluation_cycle_create: {
    templateId: { tool: 'evaluation_template_list', value: 'id' },
    templateCode: { tool: 'evaluation_template_list', value: 'code' },
  },
};

/**
 * For update forms: once the record field is chosen, the view calls `tool` with
 * `{[arg]: value}` and prefills the scalar fields whose names match the result.
 */
export interface FormLoader {
  field: string;
  tool: string;
  arg: string;
}
export const FORM_LOADERS: Partial<Record<FormTool, FormLoader>> = {
  supplier_update: { field: 'id', tool: 'supplier_get', arg: 'id' },
  rfx_update: { field: 'rfxId', tool: 'rfx_get', arg: 'rfxId' },
  auction_update: { field: 'auctionId', tool: 'auction_get', arg: 'auctionId' },
  contract_update: { field: 'contractId', tool: 'contract_get', arg: 'contractId' },
  evaluation_cycle_update: { field: 'cycleId', tool: 'evaluation_cycle_get', arg: 'cycleId' },
  car_update: { field: 'carId', tool: 'car_get', arg: 'carId' },
  po_update: { field: 'poId', tool: 'po_get', arg: 'poId' },
  ncr_update: { field: 'ncrId', tool: 'ncr_get', arg: 'ncrId' },
  ppap_update: { field: 'ppapId', tool: 'ppap_get', arg: 'ppapId' },
  esg_campaign_update: { field: 'campaignId', tool: 'esg_campaign_get', arg: 'campaignId' },
};

/** JSON Schema of a tool's input, as the form renders it. */
export function formSchema(def: ToolDefinition): Record<string, unknown> {
  return translateJsonSchema(
    z.toJSONSchema(def.input, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>,
  );
}

function collectFields(schema: unknown, out: Set<string>) {
  if (!schema || typeof schema !== 'object') return;
  const s = schema as { properties?: Record<string, unknown>; items?: unknown; anyOf?: unknown[] };
  for (const [k, v] of Object.entries(s.properties ?? {})) {
    out.add(k);
    collectFields(v, out);
  }
  collectFields(s.items, out);
  for (const x of s.anyOf ?? []) collectFields(x, out);
}

/**
 * Labels and pickers for exactly the fields the tool's schema uses. Per-tool
 * label overrides (`topLabels`) apply to top-level fields only, so a nested
 * contact `name` keeps its generic label.
 */
export function formMeta(tool: FormTool, schema: Record<string, unknown>) {
  const fields = new Set<string>();
  collectFields(schema, fields);
  const top = Object.keys((schema.properties ?? {}) as Record<string, unknown>);
  const labels: Record<string, string> = {};
  const topLabels: Record<string, string> = {};
  const pickers: Record<string, PickerSpec> = {};
  for (const f of fields) {
    const label = FIELD_LABELS[f];
    if (label) labels[f] = label;
    const picker = TOOL_PICKERS[tool]?.[f] ?? FIELD_PICKERS[f];
    if (picker) pickers[f] = picker;
  }
  for (const [path, label] of Object.entries(NESTED_LABELS)) {
    if (fields.has(path.split('.')[0]!)) labels[path] = label;
  }
  for (const f of top) {
    const label = TOOL_LABELS[tool]?.[f];
    if (label) topLabels[f] = label;
  }
  return { labels, topLabels, pickers };
}

/**
 * `form_open`: opens an empty (or prefilled) input screen for a write tool, so
 * users can register or edit records by hand in hosts that render MCP Apps.
 * The form submits by calling the target tool itself, under the same permission.
 */
export function formTools(catalog: ReadonlyArray<ToolDefinition>) {
  const byName = new Map(catalog.map((def) => [def.name, def]));
  const missing = FORM_TOOLS.filter((name) => !byName.has(name));
  if (missing.length) throw new Error(`form tools missing from catalog: ${missing.join(', ')}`);
  // Titles in the current locale: the description is read when tools are listed.
  const listing = () => FORM_TOOLS.map((name) => `${name}(${tr(byName.get(name)!.title)})`).join(', ');

  return [
    defineTool({
      name: 'form_open',
      title: '입력 화면 열기',
      // A getter: the listing embeds tool titles, so the whole text is translated when read.
      get description() {
        return t`등록·수정 업무의 입력 화면(폼)을 엽니다. 사용자가 "협력사 등록 화면", "발주 입력 폼"처럼 직접 입력할 화면을 원할 때 호출하세요. 수정 화면은 먼저 조회 도구로 현재 값을 확인해 prefill로 넘기면 채워진 상태로 열립니다. 사용자가 화면에서 저장하면 해당 도구가 실행됩니다. 대상: ${listing()}`;
      },
      // The tool names are in the `tool` enum already; a small context cannot afford them twice.
      compactDescription: msg(
        '등록·수정 업무의 입력 화면(폼)을 엽니다. 사용자가 직접 입력할 화면을 원하거나 넣을 값이 많을 때 호출하세요. tool에 대상 도구 이름을 넣습니다. 사용자가 화면에서 저장하면 그 도구가 실행됩니다.',
      ),
      permission: 'masterdata:read',
      input: z.object({
        tool: z.enum(FORM_TOOLS).describe('입력 화면을 열 도구 이름'),
        prefill: z
          .record(z.string(), z.unknown())
          .optional()
          .describe('미리 채울 값 (대상 도구의 입력 필드 이름 기준)'),
      }),
      annotations: { readOnlyHint: true, openWorldHint: false },
      ui: { view: 'forms' },
      handler: async ({ tool, prefill }, { principal, isAvailable }) => {
        const target = byName.get(tool)!;
        const allowed = isAvailable ? isAvailable(tool) : principal.permissions.has(target.permission);
        const title = tr(target.title);
        if (!allowed) throw new DomainError('FORBIDDEN', t`'${title}' 권한이 없거나 관리자가 끈 업무입니다.`);
        const schema = formSchema(target);
        const { labels, topLabels, pickers } = formMeta(tool, schema);
        const loader = FORM_LOADERS[tool];
        return {
          text: t`'${title}' 입력 화면을 열었습니다. 사용자가 화면에서 값을 입력하고 저장합니다.`,
          data: {
            kind: 'tool_form',
            tool,
            title,
            prefill: prefill ?? {},
          },
          viewOnly: {
            description: tr(target.description),
            schema,
            labels: { ...labels },
            topLabels,
            pickers,
            ...(loader ? { loader } : {}),
          },
        };
      },
    }),
  ];
}
