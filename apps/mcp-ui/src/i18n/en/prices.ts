import type { Catalog } from '@zaidentia/shared/i18n';

/** English for the prices view. */
export const en: Catalog = {
  유효·예정: 'Current and upcoming',
  '전체 이력': 'Full history',
  '단가 마스터': 'Price master',
  '{0} 기준 · RFx 낙찰 단가는 결재가 끝나면 자동 반영됩니다. “브래킷 단가 이력 보여줘”처럼 물어보세요.':
    'As of {0} · RFx award prices are added automatically once approved. Ask, e.g. “Show the price history of the bracket”.',
  품목코드·품목명·협력사명: 'Item code, item name or supplier',
  검색어: 'Search term',
  '30일 내 만료': 'Expiring in 30 days',
  '조건에 맞는 단가가 없습니다.': 'No prices match the filters.',
  '적용 수량': 'Quantity break',
  '{0} 이상': '{0}+',
  '{0}일 남음': '{0} days left',
  '사용자가 {0} / {1} 단가({2} {3})를 취소했습니다. 사유: {4}':
    'The user cancelled the {0} / {1} price ({2} {3}). Reason: {4}',
  '사용자가 {0} / {1} 단가({2} {3})를 {4}까지로 종료했습니다. 사유: {5}':
    'The user ended the {0} / {1} price ({2} {3}) as of {4}. Reason: {5}',
  '이 협력사 단가 이력': "This supplier's price history",
  '이 품목 협력사별 단가': 'Prices for this item by supplier',
  종료·취소: 'End or cancel',
  'action\u0004종료': 'End',
  '단가 종료': 'End price',
  '마지막 적용일을 정합니다. 시작일({0})보다 이른 날을 고르면 단가가 취소됩니다.':
    'Set the last effective date. Choosing a date before the start date ({0}) cancels the price.',
  '사유 (감사 로그에 기록)': 'Reason (recorded in the audit log)',
  ' · {0} 이상': ' · {0}+',
  '이 품목에는 적정 원가가 등록되지 않았습니다. 대화에서 “재료비·가공비로 적정 원가 등록해줘”라고 요청하세요.':
    'No should-cost is recorded for this item. Ask in the conversation, e.g. “Record a should-cost from material and processing costs”.',
  '적정 원가 · {0}': 'Should-cost · {0}',
  '단위당 {0} {1}': '{0} {1} per unit',
  '현재 단가': 'Current price',
  '산정 근거': 'Basis',
};
