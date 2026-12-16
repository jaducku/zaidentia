// Dependency-free labels/types (safe to import from browser bundles without pulling zod).
import { localized, msg } from './i18n/index.js';

export const SUPPLIER_STATUSES = ['prospect', 'pending', 'approved', 'suspended', 'blocked'] as const;
export type SupplierStatus = (typeof SUPPLIER_STATUSES)[number];

export const SUPPLIER_STATUS_LABELS: Record<SupplierStatus, string> = localized({
  prospect: '잠재',
  pending: '심사중',
  approved: '승인',
  suspended: '거래정지',
  blocked: '거래불가',
});

export const ITEM_TYPES = ['raw', 'component', 'semi', 'finished', 'service', 'mro'] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export const ITEM_TYPE_LABELS: Record<ItemType, string> = localized({
  raw: '원자재',
  component: '부품',
  semi: '반제품',
  finished: '완제품',
  service: '용역',
  mro: 'MRO',
});

export const BOM_TYPES = ['manufacturing', 'engineering'] as const;
export type BomType = (typeof BOM_TYPES)[number];
export const BOM_TYPE_LABELS: Record<BomType, string> = localized({
  manufacturing: '생산 BOM',
  engineering: '설계 BOM',
});

export const BOM_STATUSES = ['draft', 'released', 'obsolete'] as const;
export type BomStatus = (typeof BOM_STATUSES)[number];
export const BOM_STATUS_LABELS: Record<BomStatus, string> = localized({
  draft: '작성중',
  released: '확정',
  obsolete: '폐기',
});

export const PROCUREMENT_TYPES = ['buy', 'make', 'consigned'] as const;
export type ProcurementType = (typeof PROCUREMENT_TYPES)[number];
export const PROCUREMENT_LABELS: Record<ProcurementType, string> = localized({
  buy: '구매',
  make: '자작',
  consigned: '사급',
});

export const AVL_STATUSES = ['candidate', 'approved', 'conditional', 'suspended'] as const;
export type AvlStatus = (typeof AVL_STATUSES)[number];
export const AVL_STATUS_LABELS: Record<AvlStatus, string> = localized({
  candidate: '후보',
  approved: '승인',
  conditional: '조건부 승인',
  suspended: '사용중지',
});

export const SUPPLIER_DOC_TYPES = [
  'business_license',
  'bank_account',
  'corporate_registry',
  'financial_statement',
  'iso9001',
  'iso14001',
  'iatf16949',
  'iso45001',
  'other_cert',
  'other',
] as const;
export type SupplierDocType = (typeof SUPPLIER_DOC_TYPES)[number];
export const SUPPLIER_DOC_TYPE_LABELS: Record<SupplierDocType, string> = localized({
  business_license: '사업자등록증',
  bank_account: '통장 사본',
  corporate_registry: '법인 등기부등본',
  financial_statement: '재무제표',
  iso9001: 'ISO 9001 (품질)',
  iso14001: 'ISO 14001 (환경)',
  iatf16949: 'IATF 16949 (자동차 품질)',
  iso45001: 'ISO 45001 (안전보건)',
  other_cert: '기타 인증서',
  other: '기타',
});
/** Documents an onboarding application cannot be submitted (or approved) without. */
export const REQUIRED_ONBOARDING_DOCS: readonly SupplierDocType[] = ['business_license', 'bank_account'];
/** Certificates are only meaningful with a validity end date. */
export const EXPIRING_DOC_TYPES: readonly SupplierDocType[] = [
  'iso9001',
  'iso14001',
  'iatf16949',
  'iso45001',
  'other_cert',
];

export const DOC_STATUSES = ['submitted', 'verified', 'rejected', 'superseded'] as const;
export type DocStatus = (typeof DOC_STATUSES)[number];
export const DOC_STATUS_LABELS: Record<DocStatus, string> = localized({
  submitted: '검토 대기',
  verified: '확인 완료',
  rejected: '반려',
  superseded: '이전 버전',
});

export const APPLICATION_STATUSES = ['draft', 'submitted', 'returned', 'approved', 'rejected'] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = localized({
  draft: '작성중',
  submitted: '심사 대기',
  returned: '보완 요청',
  approved: '승인',
  rejected: '반려',
});

export const INVITATION_STATUSES = ['sent', 'registered', 'revoked', 'expired'] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];
export const INVITATION_STATUS_LABELS: Record<InvitationStatus, string> = localized({
  sent: '초대됨',
  registered: '가입 완료',
  revoked: '취소',
  expired: '만료',
});

/** Days before expiry at which suppliers are reminded to renew a certificate. */
export const DOC_REMINDER_DAYS = [60, 30, 7] as const;

export const IMPORT_KINDS = ['suppliers', 'items', 'bom'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];
export const IMPORT_KIND_LABELS: Record<ImportKind, string> = localized({
  suppliers: '협력사',
  items: '품목',
  bom: 'BOM',
});

export const IMPORT_STATUSES = ['validated', 'committed', 'discarded'] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];
export const IMPORT_STATUS_LABELS: Record<ImportStatus, string> = localized({
  validated: '검증 완료',
  committed: '반영 완료',
  discarded: '취소',
});

/** What committing a row will do (or why it will not). */
export const IMPORT_ROW_ACTIONS = ['create', 'update', 'skip', 'error'] as const;
export type ImportRowAction = (typeof IMPORT_ROW_ACTIONS)[number];
export const IMPORT_ROW_ACTION_LABELS: Record<ImportRowAction, string> = localized({
  create: '신규',
  update: '수정',
  skip: '건너뜀',
  error: '오류',
});

/** Largest import accepted at once (rows), and largest file (bytes). */
export const IMPORT_MAX_ROWS = 2000;
export const IMPORT_MAX_FILE_BYTES = 5 * 1024 * 1024;

export const RFX_TYPES = ['rfi', 'rfq', 'rfp'] as const;
export type RfxType = (typeof RFX_TYPES)[number];
export const RFX_TYPE_LABELS: Record<RfxType, string> = localized({
  rfi: '정보요청(RFI)',
  rfq: '견적요청(RFQ)',
  rfp: '제안요청(RFP)',
});
export const RFX_CODE_PREFIX: Record<RfxType, string> = { rfi: 'RFI', rfq: 'RFQ', rfp: 'RFP' };

export const RFX_STATUSES = [
  'draft',
  'published',
  'closed',
  'opened',
  'awarding',
  'awarded',
  'cancelled',
] as const;
export type RfxStatus = (typeof RFX_STATUSES)[number];
export const RFX_STATUS_LABELS: Record<RfxStatus, string> = localized({
  draft: '작성중',
  published: '견적 접수중',
  closed: '마감 (개찰 대기)',
  opened: '개찰 완료',
  awarding: '낙찰 결재중',
  awarded: '낙찰 확정',
  cancelled: '취소',
});
/** What a supplier sees for the same states (sealed details stay internal). */
export const RFX_PORTAL_STATUS_LABELS: Record<RfxStatus, string> = localized({
  draft: '작성중',
  published: '견적 접수중',
  closed: '마감',
  opened: '검토중',
  awarding: '검토중',
  awarded: '결과 발표',
  cancelled: '취소',
});

export const RFX_SUPPLIER_STATUSES = ['invited', 'viewed', 'declined', 'quoted'] as const;
export type RfxSupplierStatus = (typeof RFX_SUPPLIER_STATUSES)[number];
export const RFX_SUPPLIER_STATUS_LABELS: Record<RfxSupplierStatus, string> = localized({
  invited: '초대됨',
  viewed: '확인함',
  declined: '불참',
  quoted: '견적 제출',
});

export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'withdrawn'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
export const APPROVAL_STATUS_LABELS: Record<ApprovalStatus, string> = localized({
  pending: '결재중',
  approved: '승인',
  rejected: '반려',
  withdrawn: '회수',
});
export const APPROVAL_SUBJECT_LABELS: Record<string, string> = localized({
  rfx_award: 'RFx 낙찰',
  auction_award: '역경매 낙찰',
  contract: '계약 체결',
  evaluation: '협력사 평가 결과 확정',
  purchase_order: '발주',
});

export const COST_CATEGORIES = ['material', 'process', 'overhead', 'logistics', 'profit', 'other'] as const;
export type CostCategory = (typeof COST_CATEGORIES)[number];
export const COST_CATEGORY_LABELS: Record<CostCategory, string> = localized({
  material: '재료비',
  process: '가공비',
  overhead: '경비·관리비',
  logistics: '물류·포장비',
  profit: '이윤',
  other: '기타',
});

export const RFX_COST_MODES = ['none', 'optional', 'required'] as const;
export type RfxCostMode = (typeof RFX_COST_MODES)[number];
export const RFX_COST_MODE_LABELS: Record<RfxCostMode, string> = localized({
  none: '받지 않음',
  optional: '선택 제출',
  required: '필수 제출',
});

export const PRICE_SOURCES = ['rfx', 'auction', 'manual', 'import'] as const;
export type PriceSource = (typeof PRICE_SOURCES)[number];
export const PRICE_SOURCE_LABELS: Record<PriceSource, string> = localized({
  rfx: 'RFx 낙찰',
  auction: '역경매 낙찰',
  manual: '직접 등록',
  import: '일괄 등록',
});
/** Validity of a price record on a given date. */
export const PRICE_STATES = ['current', 'future', 'expired', 'superseded', 'cancelled'] as const;
export type PriceState = (typeof PRICE_STATES)[number];
export const PRICE_STATE_LABELS: Record<PriceState, string> = localized({
  current: '유효',
  future: '적용 예정',
  expired: '만료',
  superseded: '대체됨',
  cancelled: '취소',
});

export const AUCTION_STATUSES = [
  'draft',
  'scheduled',
  'running',
  'closed',
  'awarding',
  'awarded',
  'cancelled',
] as const;
export type AuctionStatus = (typeof AUCTION_STATUSES)[number];
export const AUCTION_STATUS_LABELS: Record<AuctionStatus, string> = localized({
  draft: '작성중',
  scheduled: '시작 전',
  running: '진행중',
  closed: '종료',
  awarding: '낙찰 결재중',
  awarded: '낙찰',
  cancelled: '취소',
});
export const AUCTION_VISIBILITIES = ['price', 'rank'] as const;
export type AuctionVisibility = (typeof AUCTION_VISIBILITIES)[number];
export const AUCTION_VISIBILITY_LABELS: Record<AuctionVisibility, string> = localized({
  price: '최저가 공개',
  rank: '순위만 공개',
});
export const AUCTION_DECREMENT_TYPES = ['percent', 'amount'] as const;
export type AuctionDecrementType = (typeof AUCTION_DECREMENT_TYPES)[number];

export const CONTRACT_KINDS = ['master', 'quality', 'nda', 'price', 'consignment', 'other'] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number];
export const CONTRACT_KIND_LABELS: Record<ContractKind, string> = localized({
  master: '기본거래계약',
  quality: '품질보증협약',
  nda: '비밀유지계약',
  price: '단가계약',
  consignment: '제조위탁(하도급)계약',
  other: '기타 계약',
});

export const CONTRACT_STATUSES = [
  'draft',
  'approving',
  'signing',
  'changes_requested',
  'active',
  'expired',
  'terminated',
  'superseded',
  'cancelled',
] as const;
export type ContractStatus = (typeof CONTRACT_STATUSES)[number];
export const CONTRACT_STATUS_LABELS: Record<ContractStatus, string> = localized({
  draft: '작성중',
  approving: '결재중',
  signing: '서명 대기',
  changes_requested: '수정 요청',
  active: '체결',
  expired: '만료',
  terminated: '해지',
  superseded: '변경계약으로 대체',
  cancelled: '취소',
});
/** What a supplier sees for the same states (internal drafting and approval stay internal). */
export const CONTRACT_PORTAL_STATUS_LABELS: Record<ContractStatus, string> = localized({
  draft: '수정중',
  approving: '수정중',
  signing: '서명 요청',
  changes_requested: '수정 요청함',
  active: '체결',
  expired: '만료',
  terminated: '해지',
  superseded: '변경계약으로 대체',
  cancelled: '취소',
});
export const CONTRACT_RELATION_LABELS: Record<'new' | 'renewal' | 'amendment', string> = localized({
  new: '신규',
  renewal: '갱신',
  amendment: '변경계약',
});

export const CONTRACT_CLAUSE_CATEGORIES = [
  'general',
  'term',
  'order',
  'payment',
  'quality',
  'liability',
  'ip',
  'confidentiality',
  'compliance',
  'dispute',
  'other',
] as const;
export type ContractClauseCategory = (typeof CONTRACT_CLAUSE_CATEGORIES)[number];
export const CONTRACT_CLAUSE_CATEGORY_LABELS: Record<ContractClauseCategory, string> = localized({
  general: '총칙',
  term: '기간·해지',
  order: '발주·납품·검수',
  payment: '대금·지급',
  quality: '품질·보증',
  liability: '책임·배상',
  ip: '지식재산',
  confidentiality: '비밀유지',
  compliance: '법규·윤리',
  dispute: '분쟁해결',
  other: '기타',
});
/** Days before a contract ends at which its owner is reminded. */
export const CONTRACT_REMINDER_DAYS = [90, 30, 7] as const;

// ---------------------------------------------------------------- supplier evaluation (ADR-0013)

export const EVALUATION_AREAS = ['quality', 'cost', 'delivery', 'development', 'esg'] as const;
export type EvaluationArea = (typeof EVALUATION_AREAS)[number];
export const EVALUATION_AREA_LABELS: Record<EvaluationArea, string> = localized({
  quality: '품질',
  cost: '가격',
  delivery: '납기',
  development: '기술·협력',
  esg: 'ESG',
});

export const EVALUATION_METRIC_SOURCES = [
  'manual',
  'quality_cert',
  'esg_cert',
  'contract_coverage',
  'rfx_response_rate',
  'rfx_price_index',
  'po_otd',
  'receipt_ppm',
  'inspection_lar',
  'esg_score',
] as const;
export type EvaluationMetricSource = (typeof EVALUATION_METRIC_SOURCES)[number];
export const EVALUATION_METRIC_LABELS: Record<EvaluationMetricSource, string> = localized({
  manual: '평가자 입력',
  quality_cert: '품질 인증 보유 (ISO 9001/IATF 16949, 확인 완료·유효)',
  esg_cert: '환경·안전 인증 보유율 (ISO 14001, ISO 45001)',
  contract_coverage: '기본거래·품질보증 계약 체결률',
  rfx_response_rate: '견적 참여율 (초대 대비 제출)',
  rfx_price_index: '견적 가격 경쟁력 (최저가 ÷ 자사 단가)',
  po_otd: '납기 준수율 (발주 라인 납기일+1일 안에 전량 입고)',
  receipt_ppm: '입고 불량률 PPM (불합격 수량 ÷ 입고 수량)',
  inspection_lar: '수입검사 로트 합격률 (합격 로트 ÷ 판정 로트)',
  esg_score: 'ESG 자가진단 점수 (확정된 최근 응답, 0~100)',
});

export const EVALUATION_CYCLE_STATUSES = [
  'draft',
  'scoring',
  'review',
  'approving',
  'published',
  'cancelled',
] as const;
export type EvaluationCycleStatus = (typeof EVALUATION_CYCLE_STATUSES)[number];
export const EVALUATION_CYCLE_STATUS_LABELS: Record<EvaluationCycleStatus, string> = localized({
  draft: '준비중',
  scoring: '평가중',
  review: '검토중',
  approving: '결재중',
  published: '결과 공개',
  cancelled: '취소',
});

export const EVALUATION_RATING_LABELS: Record<number, string> = localized({
  5: '매우 우수',
  4: '우수',
  3: '보통',
  2: '미흡',
  1: '매우 미흡',
});

export const OBJECTION_STATUS_LABELS: Record<'open' | 'accepted' | 'rejected', string> = localized({
  open: '검토중',
  accepted: '수용',
  rejected: '기각',
});

/** Days before the evaluators' due date when they are reminded (and again once overdue). */
export const EVALUATION_REMINDER_DAYS = 3;

// ---------------------------------------------------------------- corrective actions

export const CAR_SOURCES = ['evaluation', 'quality', 'delivery', 'audit', 'other'] as const;
export type CarSource = (typeof CAR_SOURCES)[number];
export const CAR_SOURCE_LABELS: Record<CarSource, string> = localized({
  evaluation: '협력사 평가',
  quality: '품질 문제',
  delivery: '납기 문제',
  audit: '공정·시스템 감사',
  other: '기타',
});

export const CAR_SEVERITIES = ['minor', 'major', 'critical'] as const;
export type CarSeverity = (typeof CAR_SEVERITIES)[number];
export const CAR_SEVERITY_LABELS: Record<CarSeverity, string> = localized({
  minor: '경미',
  major: '중대',
  critical: '치명',
});

export const CAR_STATUSES = [
  'draft',
  'issued',
  'plan_submitted',
  'in_progress',
  'completion_submitted',
  'closed',
  'cancelled',
] as const;
export type CarStatus = (typeof CAR_STATUSES)[number];
export const CAR_STATUS_LABELS: Record<CarStatus, string> = localized({
  draft: '작성중',
  issued: '계획 회신 대기',
  plan_submitted: '계획 검토중',
  in_progress: '개선 진행중',
  completion_submitted: '완료 검토중',
  closed: '종결',
  cancelled: '취소',
});
/** What the supplier sees. */
export const CAR_PORTAL_STATUS_LABELS: Record<CarStatus, string> = localized({
  draft: '-',
  issued: '개선 계획 제출 필요',
  plan_submitted: '계획 검토중',
  in_progress: '개선 이행 중 (완료 보고 필요)',
  completion_submitted: '완료 확인중',
  closed: '종결',
  cancelled: '취소됨',
});

/** Reminder thresholds (days before the due date) for the plan and for completion. */
export const CAR_PLAN_REMINDER_DAYS = 3;
export const CAR_COMPLETION_REMINDER_DAYS = 7;

// ---------------------------------------------------------------- purchase orders (ADR-0014)

export const PO_STATUSES = ['draft', 'approving', 'issued', 'confirmed', 'closed', 'cancelled'] as const;
export type PoStatus = (typeof PO_STATUSES)[number];
export const PO_STATUS_LABELS: Record<PoStatus, string> = localized({
  draft: '작성중',
  approving: '결재중',
  issued: '협력사 확인 대기',
  confirmed: '납품 진행',
  closed: '완료',
  cancelled: '취소',
});
export const PO_PORTAL_STATUS_LABELS: Record<PoStatus, string> = localized({
  draft: '-',
  approving: '-',
  issued: '확인 필요',
  confirmed: '납품 진행',
  closed: '완료',
  cancelled: '취소됨',
});
export const PO_SOURCE_LABELS: Record<'manual' | 'rfx' | 'auction', string> = localized({
  manual: '직접 발주',
  rfx: 'RFx 낙찰',
  auction: '역경매 낙찰',
});
export const PO_CHANGE_STATUS_LABELS: Record<'open' | 'accepted' | 'rejected' | 'withdrawn', string> =
  localized({
    open: '검토 대기',
    accepted: '수락',
    rejected: '거절',
    withdrawn: '철회',
  });
export const ASN_STATUS_LABELS: Record<'shipped' | 'received' | 'cancelled', string> = localized({
  shipped: '출하',
  received: '입고 완료',
  cancelled: '취소',
});
/** Days the supplier has to confirm a new order. */
export const PO_ACK_DAYS = 3;
/** Remind the supplier this many days before a line's due date when nothing is shipped yet. */
export const PO_DELIVERY_REMINDER_DAYS = 3;
/** A line counts as on time if fully received by its due date plus this many days. */
export const PO_OTD_GRACE_DAYS = 1;

// ================================================================ quality (ADR-0015)

export const INSPECTION_MODES = ['aql', 'fixed', 'full', 'skip'] as const;
export type InspectionMode = (typeof INSPECTION_MODES)[number];
export const INSPECTION_MODE_LABELS: Record<InspectionMode, string> = localized({
  aql: 'AQL 샘플링 (KS Q ISO 2859-1, 보통검사 일반수준 II)',
  fixed: '고정 샘플',
  full: '전수 검사',
  skip: '무검사 (검사 생략)',
});
/** AQL values offered for sampling plans (percent nonconforming). */
export const INSPECTION_AQLS = [0.065, 0.1, 0.15, 0.25, 0.4, 0.65, 1.0, 1.5, 2.5, 4.0, 6.5] as const;

export const INSPECTION_LOT_STATUSES = ['pending', 'accepted', 'rejected'] as const;
export type InspectionLotStatus = (typeof INSPECTION_LOT_STATUSES)[number];
export const INSPECTION_LOT_STATUS_LABELS: Record<InspectionLotStatus, string> = localized({
  pending: '검사 대기',
  accepted: '합격',
  rejected: '불합격',
});

export const NCR_SOURCES = ['incoming', 'process', 'customer', 'other'] as const;
export type NcrSource = (typeof NCR_SOURCES)[number];
export const NCR_SOURCE_LABELS: Record<NcrSource, string> = localized({
  incoming: '수입검사',
  process: '공정 불량',
  customer: '고객 불만',
  other: '기타',
});
export const NCR_STATUSES = ['open', 'issued', 'closed', 'cancelled'] as const;
export type NcrStatus = (typeof NCR_STATUSES)[number];
export const NCR_STATUS_LABELS: Record<NcrStatus, string> = localized({
  open: '처리중',
  issued: '협력사 통보',
  closed: '종결',
  cancelled: '취소',
});
export const NCR_DEFECT_TYPES = [
  'dimension',
  'appearance',
  'function',
  'material',
  'packaging',
  'labeling',
  'documentation',
  'other',
] as const;
export type NcrDefectType = (typeof NCR_DEFECT_TYPES)[number];
export const NCR_DEFECT_TYPE_LABELS: Record<NcrDefectType, string> = localized({
  dimension: '치수',
  appearance: '외관',
  function: '기능·성능',
  material: '재질',
  packaging: '포장',
  labeling: '표시·라벨',
  documentation: '서류·성적서',
  other: '기타',
});
export const NCR_DISPOSITIONS = ['return', 'sort', 'rework', 'use_as_is', 'scrap'] as const;
export type NcrDisposition = (typeof NCR_DISPOSITIONS)[number];
export const NCR_DISPOSITION_LABELS: Record<NcrDisposition, string> = localized({
  return: '반품 (로트 전량)',
  sort: '선별 (불량만 반품)',
  rework: '수리·재작업 후 사용',
  use_as_is: '특채 (그대로 사용)',
  scrap: '폐기',
});

export const PPAP_LEVELS = [1, 2, 3, 4, 5] as const;
export const PPAP_LEVEL_LABELS: Record<number, string> = localized({
  1: '1수준 — PSW만 제출',
  2: '2수준 — PSW + 샘플 + 일부 자료',
  3: '3수준 — PSW + 샘플 + 전체 자료 (기본)',
  4: '4수준 — PSW + 발주사 지정 자료',
  5: '5수준 — PSW + 협력사 현장 심사',
});
export const PPAP_REASONS = [
  'new_part',
  'engineering_change',
  'tooling',
  'supplier_change',
  'process_change',
  'other',
] as const;
export type PpapReason = (typeof PPAP_REASONS)[number];
export const PPAP_REASON_LABELS: Record<PpapReason, string> = localized({
  new_part: '신규 부품',
  engineering_change: '설계 변경',
  tooling: '금형·설비 신규/이전',
  supplier_change: '협력사·재료 변경',
  process_change: '공정·작업장 변경',
  other: '기타',
});
/** The 18 PPAP elements (AIAG PPAP 4th edition). `name` is a message id: show it with `tr(name)`. */
export const PPAP_ELEMENTS: Record<number, { name: string; physical?: boolean }> = {
  1: { name: msg('설계 기록 (도면·사양)') },
  2: { name: msg('설계 변경 문서') },
  3: { name: msg('고객 엔지니어링 승인') },
  4: { name: msg('설계 FMEA') },
  5: { name: msg('공정 흐름도') },
  6: { name: msg('공정 FMEA') },
  7: { name: msg('관리계획서') },
  8: { name: msg('측정시스템 분석 (MSA)') },
  9: { name: msg('치수 측정 결과') },
  10: { name: msg('재료·성능 시험 결과') },
  11: { name: msg('초기 공정 능력 (Ppk/Cpk)') },
  12: { name: msg('공인 시험소 문서') },
  13: { name: msg('외관 승인 보고서 (AAR)') },
  14: { name: msg('샘플 제품'), physical: true },
  15: { name: msg('마스터 샘플'), physical: true },
  16: { name: msg('검사 보조구 (체킹 픽스처)'), physical: true },
  17: { name: msg('고객 특별 요구사항 적합 기록') },
  18: { name: msg('부품 제출 보증서 (PSW)') },
};
/** Elements submitted by default at each level (the buyer can change the list). */
export const PPAP_LEVEL_ELEMENTS: Record<number, number[]> = {
  1: [18],
  2: [1, 2, 9, 10, 14, 18],
  3: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 17, 18],
  4: [1, 2, 9, 10, 11, 18],
  5: [18],
};
export const PPAP_STATUSES = ['draft', 'requested', 'submitted', 'interim', 'approved', 'cancelled'] as const;
export type PpapStatus = (typeof PPAP_STATUSES)[number];
export const PPAP_STATUS_LABELS: Record<PpapStatus, string> = localized({
  draft: '작성중',
  requested: '제출 대기',
  submitted: '검토중',
  interim: '임시 승인',
  approved: '승인',
  cancelled: '취소',
});
export const PPAP_PORTAL_STATUS_LABELS: Record<PpapStatus, string> = localized({
  draft: '-',
  requested: '제출 필요',
  submitted: '검토중',
  interim: '임시 승인',
  approved: '승인',
  cancelled: '취소됨',
});
export const PPAP_ELEMENT_STATUS_LABELS: Record<'pending' | 'submitted' | 'accepted' | 'rejected', string> =
  localized({
    pending: '미제출',
    submitted: '제출',
    accepted: '적합',
    rejected: '보완 필요',
  });
/** Default days the supplier has for a PPAP submission. */
export const PPAP_DEFAULT_DAYS = 21;
/** Remind the supplier this many days before the PPAP due date. */
export const PPAP_REMINDER_DAYS = 5;
/** Remind the owner this many days before an interim approval expires. */
export const PPAP_INTERIM_REMINDER_DAYS = 14;

// ================================================================ risk & ESG (ADR-0016)

export const RISK_LEVELS = ['low', 'medium', 'high', 'critical'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];
export const RISK_LEVEL_LABELS: Record<RiskLevel, string> = localized({
  low: '낮음',
  medium: '보통',
  high: '높음',
  critical: '심각',
});
/** Lowest risk score (0–100, higher is riskier) of each level. */
export const RISK_LEVEL_MIN: Record<RiskLevel, number> = { low: 0, medium: 25, high: 50, critical: 75 };

export const RISK_DIMENSIONS = ['financial', 'supply', 'performance', 'compliance', 'events'] as const;
export type RiskDimension = (typeof RISK_DIMENSIONS)[number];
export const RISK_DIMENSION_LABELS: Record<RiskDimension, string> = localized({
  financial: '재무',
  supply: '공급 집중',
  performance: '품질·납기',
  compliance: '컴플라이언스·ESG',
  events: '리스크 이벤트',
});
/** Weights of the overall score; dimensions without data drop out. */
export const RISK_DIMENSION_WEIGHTS: Record<RiskDimension, number> = {
  financial: 25,
  supply: 20,
  performance: 25,
  compliance: 15,
  events: 15,
};

export const RISK_EVENT_CATEGORIES = [
  'financial',
  'quality',
  'delivery',
  'disaster',
  'geopolitical',
  'compliance',
  'labor',
  'cyber',
  'other',
] as const;
export type RiskEventCategory = (typeof RISK_EVENT_CATEGORIES)[number];
export const RISK_EVENT_CATEGORY_LABELS: Record<RiskEventCategory, string> = localized({
  financial: '재무 (부도·회생·자금난)',
  quality: '품질 사고',
  delivery: '공급 차질',
  disaster: '재해 (화재·홍수·지진)',
  geopolitical: '지정학·통상 (제재·관세)',
  compliance: '법규 위반·소송',
  labor: '노사·인권',
  cyber: '사이버 보안',
  other: '기타',
});
export const RISK_EVENT_STATUSES = ['open', 'monitoring', 'closed'] as const;
export type RiskEventStatus = (typeof RISK_EVENT_STATUSES)[number];
export const RISK_EVENT_STATUS_LABELS: Record<RiskEventStatus, string> = localized({
  open: '대응중',
  monitoring: '모니터링',
  closed: '종결',
});
export const RISK_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export type RiskSeverity = (typeof RISK_SEVERITIES)[number];
export const RISK_SEVERITY_LABELS: Record<RiskSeverity, string> = localized({
  low: '경미',
  medium: '보통',
  high: '중대',
  critical: '치명',
});

export const CREDIT_RATINGS = ['AAA', 'AA', 'A', 'BBB', 'BB', 'B', 'CCC', 'CC', 'C', 'D'] as const;
export type CreditRating = (typeof CREDIT_RATINGS)[number];

export const ESG_SECTIONS = ['environment', 'social', 'governance'] as const;
export type EsgSection = (typeof ESG_SECTIONS)[number];
export const ESG_SECTION_LABELS: Record<EsgSection, string> = localized({
  environment: '환경 (E)',
  social: '사회 (S) — 노동·인권·안전',
  governance: '지배구조·윤리 (G)',
});
export const ESG_QUESTION_TYPES = ['yes_no', 'choice', 'number', 'text'] as const;
export type EsgQuestionType = (typeof ESG_QUESTION_TYPES)[number];
export const ESG_EVIDENCE_RULES = ['none', 'optional', 'on_yes', 'required'] as const;
export type EsgEvidenceRule = (typeof ESG_EVIDENCE_RULES)[number];

export const ESG_CAMPAIGN_STATUSES = ['draft', 'open', 'closed', 'cancelled'] as const;
export type EsgCampaignStatus = (typeof ESG_CAMPAIGN_STATUSES)[number];
export const ESG_CAMPAIGN_STATUS_LABELS: Record<EsgCampaignStatus, string> = localized({
  draft: '작성중',
  open: '진행중',
  closed: '마감',
  cancelled: '취소',
});
export const ESG_RESPONSE_STATUSES = [
  'requested',
  'draft',
  'submitted',
  'returned',
  'accepted',
  'expired',
] as const;
export type EsgResponseStatus = (typeof ESG_RESPONSE_STATUSES)[number];
export const ESG_RESPONSE_STATUS_LABELS: Record<EsgResponseStatus, string> = localized({
  requested: '미응답',
  draft: '작성중',
  submitted: '검토 대기',
  returned: '보완 요청',
  accepted: '확정',
  expired: '기한 마감',
});
export const ESG_PORTAL_STATUS_LABELS: Record<EsgResponseStatus, string> = localized({
  requested: '응답 필요',
  draft: '작성중',
  submitted: '제출함 (검토중)',
  returned: '보완 필요',
  accepted: '확정',
  expired: '마감',
});
/** ESG rating from the self-assessment score. `label` is a message id: show it with `tr(label)`. */
export const ESG_RATINGS: Array<{ rating: string; min: number; label: string }> = [
  { rating: 'A', min: 80, label: msg('우수') },
  { rating: 'B', min: 60, label: msg('양호') },
  { rating: 'C', min: 40, label: msg('미흡') },
  { rating: 'D', min: 0, label: msg('취약') },
];
export const ESG_DEFAULT_DAYS = 30;
export const ESG_REMINDER_DAYS = 7;

/** Conflict minerals (3TG) and the extended minerals of the EMRT. */
export const MINERALS = ['tin', 'tantalum', 'tungsten', 'gold', 'cobalt', 'mica'] as const;
export type Mineral = (typeof MINERALS)[number];
export const MINERAL_LABELS: Record<Mineral, string> = localized({
  tin: '주석 (Sn)',
  tantalum: '탄탈럼 (Ta)',
  tungsten: '텅스텐 (W)',
  gold: '금 (Au)',
  cobalt: '코발트 (Co)',
  mica: '운모 (Mica)',
});
export const SMELTER_STATUSES = ['conformant', 'active', 'non_conformant', 'unknown'] as const;
export type SmelterStatus = (typeof SMELTER_STATUSES)[number];
export const SMELTER_STATUS_LABELS: Record<SmelterStatus, string> = localized({
  conformant: 'RMAP 적합',
  active: 'RMAP 심사중',
  non_conformant: '미참여·부적합',
  unknown: '확인 불가',
});

// ================================================================ analytics (ADR-0017)

/** Currency every analytic amount is converted to (exchange rates are KRW per 1 unit). */
export const BASE_CURRENCY = 'KRW';

/** Dimensions of the spend cube. `category` is the top-level category, `subcategory` the item's own. */
export const SPEND_DIMENSIONS = [
  'supplier',
  'category',
  'subcategory',
  'item',
  'month',
  'buyer',
  'source',
] as const;
export type SpendDimension = (typeof SPEND_DIMENSIONS)[number];
export const SPEND_DIMENSION_LABELS: Record<SpendDimension, string> = localized({
  supplier: '협력사',
  category: '대분류',
  subcategory: '품목 분류',
  item: '품목',
  month: '월',
  buyer: '구매 담당',
  source: '발주 근거',
});
/** ordered: purchase orders issued in the period; received: goods accepted in the period. */
export const SPEND_BASES = ['ordered', 'received'] as const;
export type SpendBasis = (typeof SPEND_BASES)[number];
export const SPEND_BASIS_LABELS: Record<SpendBasis, string> = localized({
  ordered: '발주 기준',
  received: '입고 기준',
});

/** Dimensions of the delivery and quality reports. */
export const PERFORMANCE_DIMENSIONS = ['supplier', 'category', 'item', 'month'] as const;
export type PerformanceDimension = (typeof PERFORMANCE_DIMENSIONS)[number];

/** hard: below the price paid before; soft: below a target, the first quotes or a reference total. */
export const SAVINGS_TYPES = ['hard', 'soft'] as const;
export type SavingsType = (typeof SAVINGS_TYPES)[number];
export const SAVINGS_TYPE_LABELS: Record<SavingsType, string> = localized({
  hard: '원가 절감',
  soft: '원가 회피',
});
export const SAVINGS_BASELINES = [
  'last_po',
  'price_master',
  'target',
  'first_quotes',
  'auction_baseline',
  'auction_ceiling',
] as const;
export type SavingsBaseline = (typeof SAVINGS_BASELINES)[number];
export const SAVINGS_BASELINE_LABELS: Record<SavingsBaseline, string> = localized({
  last_po: '직전 구매 단가',
  price_master: '기존 계약 단가',
  target: '목표가',
  first_quotes: '1차 견적 평균',
  auction_baseline: '역경매 기준가',
  auction_ceiling: '역경매 시작가',
});

/** Default KPI targets shown against the actuals. */
export const KPI_TARGETS = {
  /** On-time delivery, % of due lines. */
  otd: 95,
  /** Rejected parts per million received. */
  ppm: 500,
  /** Lot acceptance rate, % of judged lots. */
  lar: 98,
  /** Spend on contract prices (RFx, auction or price master), %. */
  contracted: 80,
} as const;

// ---------------------------------------------------------------- notifications (ADR-0018)

/** What a notification is about; e-mail preferences are kept per topic. */
export const NOTIFICATION_TOPICS = [
  'approval',
  'sourcing',
  'contract',
  'order',
  'quality',
  'performance',
  'onboarding',
  'risk',
  'general',
] as const;
export type NotificationTopic = (typeof NOTIFICATION_TOPICS)[number];
export const NOTIFICATION_TOPIC_LABELS: Record<NotificationTopic, string> = localized({
  approval: '결재',
  sourcing: 'RFx·역경매',
  contract: '계약',
  order: '발주·납품',
  quality: '품질 (부적합·PPAP)',
  performance: '평가·시정조치',
  onboarding: '협력사 등록·서류',
  risk: '리스크·ESG',
  general: '기타',
});
/** Topics a supplier portal user can receive. */
export const SUPPLIER_NOTIFICATION_TOPICS: readonly NotificationTopic[] = [
  'sourcing',
  'contract',
  'order',
  'quality',
  'performance',
  'onboarding',
  'risk',
  'general',
];

export const EMAIL_MODES = ['immediate', 'digest', 'off'] as const;
export type EmailMode = (typeof EMAIL_MODES)[number];
export const EMAIL_MODE_LABELS: Record<EmailMode, string> = localized({
  immediate: '즉시',
  digest: '하루 한 번 요약 (오전 8시)',
  off: '받지 않음 (알림함에만)',
});

/** Local hour (Asia/Seoul) after which the daily digest goes out. */
export const DIGEST_HOUR = 8;
/** Read notifications older than this are purged. */
export const NOTIFICATION_RETENTION_DAYS = 180;

/** Who has to move for an agenda item. */
export const AGENDA_WAITING_ON = ['me', 'supplier', 'buyer', 'approver'] as const;
export type AgendaWaitingOn = (typeof AGENDA_WAITING_ON)[number];
export const AGENDA_WAITING_ON_LABELS: Record<AgendaWaitingOn, string> = localized({
  me: '내 처리',
  supplier: '협력사 회신 대기',
  buyer: '발주사 처리 대기',
  approver: '결재 대기',
});
export const AGENDA_STATES = ['overdue', 'today', 'soon', 'later', 'none'] as const;
export type AgendaState = (typeof AGENDA_STATES)[number];
export const AGENDA_STATE_LABELS: Record<AgendaState, string> = localized({
  overdue: '기한 지남',
  today: '오늘',
  soon: '7일 이내',
  later: '이후',
  none: '기한 없음',
});

// ---------------------------------------------------------------------------- approval delegation

export const DELEGATION_STATUSES = ['scheduled', 'active', 'ended', 'revoked'] as const;
export type DelegationStatus = (typeof DELEGATION_STATUSES)[number];
export const DELEGATION_STATUS_LABELS: Record<DelegationStatus, string> = localized({
  scheduled: '예정',
  active: '위임 중',
  ended: '종료',
  revoked: '취소',
});
/** Longest delegation period in days (inclusive). */
export const DELEGATION_MAX_DAYS = 90;
