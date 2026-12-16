import type { Catalog } from '@zaidentia/shared/i18n';

/** English for the AVL view. */
export const en: Catalog = {
  'action\u0004승인': 'Approve',
  'action\u0004조건부 승인': 'Approve conditionally',
  '조건부로 변경': 'Make conditional',
  'action\u0004사용중지': 'Suspend',
  '후보로 복원': 'Restore to candidate',
  '품목 {0}': 'Item {0}',
  '품목군 {0}': 'Category {0}',
  '협력사 {0}': 'Supplier {0}',
  '호스트 연결 실패: {0}': 'Could not connect to the host: {0}',
  'AVL 저장: {0} → {1} ({2})': 'AVL saved: {0} → {1} ({2})',
  'AVL 전체 보기': 'View full AVL',
  '{0}: {1}(으)로 변경했습니다.': '{0}: changed to {1}.',
  '사용자가 AVL을 변경했습니다: {0} → {1}, {2} → {3}. 사유: {4}':
    'The user changed the AVL: {0} → {1}, {2} → {3}. Reason: {4}',
  '사용 가능 {0}곳': 'Usable: {0}',
  '배분 합계 {0}%': 'Total share {0}%',
  '사용 가능 = AVL 승인/조건부 + 협력사 승인 + 유효기간 내':
    'Usable = AVL approved/conditional + supplier approved + within validity period',
  ' (품목군 {0} 전체에 적용)': ' (applies to the whole category {0})',
  '{0} 확정': 'Confirm: {0}',
  '등록된 AVL이 없습니다. 대화로 “○○ 협력사를 이 품목 AVL에 추가해줘”라고 요청하세요.':
    'No AVL entries yet. Ask in the chat, e.g. “Add supplier ○○ to this item’s AVL”.',
  협력사: 'Supplier',
  대상: 'Target',
  'AVL 상태': 'AVL status',
  우선순위: 'Priority',
  배분: 'Share',
  리드타임: 'Lead time',
  '협력사 품번': 'Supplier part no.',
  유효기간: 'Validity',
  '{0} · 협력사 {1}': '{0} · Supplier {1}',
  '사용 가능': 'Usable',
  '품목군 AVL에서 상속': 'Inherited from the category AVL',
  품목군: 'Category',
  '{0}일': '{0} days',
  '협력사 승인 후 AVL 승인 가능': 'AVL approval possible after supplier approval',
};
