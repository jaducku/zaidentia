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
