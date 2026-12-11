// Dependency-free labels/types (safe to import from browser bundles without pulling zod).
export const SUPPLIER_STATUSES = ['prospect', 'pending', 'approved', 'suspended', 'blocked'] as const;
export type SupplierStatus = (typeof SUPPLIER_STATUSES)[number];

export const SUPPLIER_STATUS_LABELS: Record<SupplierStatus, string> = {
  prospect: '잠재',
  pending: '심사중',
  approved: '승인',
  suspended: '거래정지',
  blocked: '거래불가',
};

export const ITEM_TYPES = ['raw', 'component', 'semi', 'finished', 'service', 'mro'] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export const ITEM_TYPE_LABELS: Record<ItemType, string> = {
  raw: '원자재',
  component: '부품',
  semi: '반제품',
  finished: '완제품',
  service: '용역',
  mro: 'MRO',
};

export const BOM_TYPES = ['manufacturing', 'engineering'] as const;
export type BomType = (typeof BOM_TYPES)[number];
export const BOM_TYPE_LABELS: Record<BomType, string> = {
  manufacturing: '생산 BOM',
  engineering: '설계 BOM',
};

export const BOM_STATUSES = ['draft', 'released', 'obsolete'] as const;
export type BomStatus = (typeof BOM_STATUSES)[number];
export const BOM_STATUS_LABELS: Record<BomStatus, string> = {
  draft: '작성중',
  released: '확정',
  obsolete: '폐기',
};

export const PROCUREMENT_TYPES = ['buy', 'make', 'consigned'] as const;
export type ProcurementType = (typeof PROCUREMENT_TYPES)[number];
export const PROCUREMENT_LABELS: Record<ProcurementType, string> = {
  buy: '구매',
  make: '자작',
  consigned: '사급',
};

export const AVL_STATUSES = ['candidate', 'approved', 'conditional', 'suspended'] as const;
export type AvlStatus = (typeof AVL_STATUSES)[number];
export const AVL_STATUS_LABELS: Record<AvlStatus, string> = {
  candidate: '후보',
  approved: '승인',
  conditional: '조건부 승인',
  suspended: '사용중지',
};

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
export const SUPPLIER_DOC_TYPE_LABELS: Record<SupplierDocType, string> = {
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
};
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
export const DOC_STATUS_LABELS: Record<DocStatus, string> = {
  submitted: '검토 대기',
  verified: '확인 완료',
  rejected: '반려',
  superseded: '이전 버전',
};

export const APPLICATION_STATUSES = ['draft', 'submitted', 'returned', 'approved', 'rejected'] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
export const APPLICATION_STATUS_LABELS: Record<ApplicationStatus, string> = {
  draft: '작성중',
  submitted: '심사 대기',
  returned: '보완 요청',
  approved: '승인',
  rejected: '반려',
};

export const INVITATION_STATUSES = ['sent', 'registered', 'revoked', 'expired'] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];
export const INVITATION_STATUS_LABELS: Record<InvitationStatus, string> = {
  sent: '초대됨',
  registered: '가입 완료',
  revoked: '취소',
  expired: '만료',
};

/** Days before expiry at which suppliers are reminded to renew a certificate. */
export const DOC_REMINDER_DAYS = [60, 30, 7] as const;

export const IMPORT_KINDS = ['suppliers', 'items', 'bom'] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];
export const IMPORT_KIND_LABELS: Record<ImportKind, string> = {
  suppliers: '협력사',
  items: '품목',
  bom: 'BOM',
};

export const IMPORT_STATUSES = ['validated', 'committed', 'discarded'] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];
export const IMPORT_STATUS_LABELS: Record<ImportStatus, string> = {
  validated: '검증 완료',
  committed: '반영 완료',
  discarded: '취소',
};

/** What committing a row will do (or why it will not). */
export const IMPORT_ROW_ACTIONS = ['create', 'update', 'skip', 'error'] as const;
export type ImportRowAction = (typeof IMPORT_ROW_ACTIONS)[number];
export const IMPORT_ROW_ACTION_LABELS: Record<ImportRowAction, string> = {
  create: '신규',
  update: '수정',
  skip: '건너뜀',
  error: '오류',
};

/** Largest import accepted at once (rows), and largest file (bytes). */
export const IMPORT_MAX_ROWS = 2000;
export const IMPORT_MAX_FILE_BYTES = 5 * 1024 * 1024;

export const RFX_TYPES = ['rfi', 'rfq', 'rfp'] as const;
export type RfxType = (typeof RFX_TYPES)[number];
export const RFX_TYPE_LABELS: Record<RfxType, string> = {
  rfi: '정보요청(RFI)',
  rfq: '견적요청(RFQ)',
  rfp: '제안요청(RFP)',
};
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
export const RFX_STATUS_LABELS: Record<RfxStatus, string> = {
  draft: '작성중',
  published: '견적 접수중',
  closed: '마감 (개찰 대기)',
  opened: '개찰 완료',
  awarding: '낙찰 결재중',
  awarded: '낙찰 확정',
  cancelled: '취소',
};
/** What a supplier sees for the same states (sealed details stay internal). */
export const RFX_PORTAL_STATUS_LABELS: Record<RfxStatus, string> = {
  draft: '작성중',
  published: '견적 접수중',
  closed: '마감',
  opened: '검토중',
  awarding: '검토중',
  awarded: '결과 발표',
  cancelled: '취소',
};

export const RFX_SUPPLIER_STATUSES = ['invited', 'viewed', 'declined', 'quoted'] as const;
export type RfxSupplierStatus = (typeof RFX_SUPPLIER_STATUSES)[number];
export const RFX_SUPPLIER_STATUS_LABELS: Record<RfxSupplierStatus, string> = {
  invited: '초대됨',
  viewed: '확인함',
  declined: '불참',
  quoted: '견적 제출',
};

export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'withdrawn'] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];
export const APPROVAL_STATUS_LABELS: Record<ApprovalStatus, string> = {
  pending: '결재중',
  approved: '승인',
  rejected: '반려',
  withdrawn: '회수',
};
export const APPROVAL_SUBJECT_LABELS: Record<string, string> = {
  rfx_award: 'RFx 낙찰',
  auction_award: '역경매 낙찰',
  contract: '계약 체결',
};

export const COST_CATEGORIES = ['material', 'process', 'overhead', 'logistics', 'profit', 'other'] as const;
export type CostCategory = (typeof COST_CATEGORIES)[number];
export const COST_CATEGORY_LABELS: Record<CostCategory, string> = {
  material: '재료비',
  process: '가공비',
  overhead: '경비·관리비',
  logistics: '물류·포장비',
  profit: '이윤',
  other: '기타',
};

export const RFX_COST_MODES = ['none', 'optional', 'required'] as const;
export type RfxCostMode = (typeof RFX_COST_MODES)[number];
export const RFX_COST_MODE_LABELS: Record<RfxCostMode, string> = {
  none: '받지 않음',
  optional: '선택 제출',
  required: '필수 제출',
};

export const PRICE_SOURCES = ['rfx', 'auction', 'manual', 'import'] as const;
export type PriceSource = (typeof PRICE_SOURCES)[number];
export const PRICE_SOURCE_LABELS: Record<PriceSource, string> = {
  rfx: 'RFx 낙찰',
  auction: '역경매 낙찰',
  manual: '직접 등록',
  import: '일괄 등록',
};
/** Validity of a price record on a given date. */
export const PRICE_STATES = ['current', 'future', 'expired', 'superseded', 'cancelled'] as const;
export type PriceState = (typeof PRICE_STATES)[number];
export const PRICE_STATE_LABELS: Record<PriceState, string> = {
  current: '유효',
  future: '적용 예정',
  expired: '만료',
  superseded: '대체됨',
  cancelled: '취소',
};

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
export const AUCTION_STATUS_LABELS: Record<AuctionStatus, string> = {
  draft: '작성중',
  scheduled: '시작 전',
  running: '진행중',
  closed: '종료',
  awarding: '낙찰 결재중',
  awarded: '낙찰',
  cancelled: '취소',
};
export const AUCTION_VISIBILITIES = ['price', 'rank'] as const;
export type AuctionVisibility = (typeof AUCTION_VISIBILITIES)[number];
export const AUCTION_VISIBILITY_LABELS: Record<AuctionVisibility, string> = {
  price: '최저가 공개',
  rank: '순위만 공개',
};
export const AUCTION_DECREMENT_TYPES = ['percent', 'amount'] as const;
export type AuctionDecrementType = (typeof AUCTION_DECREMENT_TYPES)[number];

export const CONTRACT_KINDS = ['master', 'quality', 'nda', 'price', 'consignment', 'other'] as const;
export type ContractKind = (typeof CONTRACT_KINDS)[number];
export const CONTRACT_KIND_LABELS: Record<ContractKind, string> = {
  master: '기본거래계약',
  quality: '품질보증협약',
  nda: '비밀유지계약',
  price: '단가계약',
  consignment: '제조위탁(하도급)계약',
  other: '기타 계약',
};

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
export const CONTRACT_STATUS_LABELS: Record<ContractStatus, string> = {
  draft: '작성중',
  approving: '결재중',
  signing: '서명 대기',
  changes_requested: '수정 요청',
  active: '체결',
  expired: '만료',
  terminated: '해지',
  superseded: '변경계약으로 대체',
  cancelled: '취소',
};
/** What a supplier sees for the same states (internal drafting and approval stay internal). */
export const CONTRACT_PORTAL_STATUS_LABELS: Record<ContractStatus, string> = {
  ...CONTRACT_STATUS_LABELS,
  draft: '수정중',
  approving: '수정중',
  signing: '서명 요청',
  changes_requested: '수정 요청함',
};
export const CONTRACT_RELATION_LABELS = { new: '신규', renewal: '갱신', amendment: '변경계약' } as const;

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
export const CONTRACT_CLAUSE_CATEGORY_LABELS: Record<ContractClauseCategory, string> = {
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
};
/** Days before a contract ends at which its owner is reminded. */
export const CONTRACT_REMINDER_DAYS = [90, 30, 7] as const;
