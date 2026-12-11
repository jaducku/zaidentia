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
