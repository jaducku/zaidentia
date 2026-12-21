import type { Catalog } from '@zaidentia/shared/i18n';

/** English for the auctions view. */
export const en: Catalog = {
  낙찰자: 'Winner',
  '“RFQ-2026-00005로 역경매 만들어줘”처럼 대화로 작성하고, 공지·낙찰은 이 화면에서 합니다.':
    'Create auctions in the conversation (e.g. “Create a reverse auction from RFQ-2026-00005”); publish and award them here.',
  '역경매가 없습니다.': 'No reverse auctions.',
  일정: 'Schedule',
  입찰: 'Bids',
  '최저 합계': 'Lowest total',
  ' · {0}에서 전환': ' · converted from {0}',
  공지: 'Publish',
  연장: 'Extend',
  시작까지: 'Starts in',
  종료까지: 'Ends in',
  '종료 {0} · 연장 {1}/{2}회': 'Ends {0} · extended {1}/{2}',
  '시작 {0}': 'Starts {0}',
  새로고침: 'Refresh',
  '{0} 공지': 'Publish {0}',
  '초대 협력사 {0}곳에 메일과 포털로 알립니다. {1}에 시작해 {2}에 종료됩니다(연장 가능).':
    'The {0} invited suppliers are notified by e-mail and in the portal. The auction starts {1} and ends {2} (extensions possible).',
  '공지했습니다.': 'Published.',
  '사용자가 {0} 역경매를 협력사 {1}곳에 공지했습니다.':
    'The user published reverse auction {0} to {1} suppliers.',
  '공지 확정': 'Confirm publish',
  '연장할 시간(분)': 'Extension (minutes)',
  '{0} 종료 연장 (협력사에게 메일이 나갑니다)': 'Extend {0} (suppliers are notified by e-mail)',
  '{0}분 연장': 'Extend by {0} min',
  '연장했습니다.': 'Extended.',
  '사용자가 {0} 역경매 종료를 {1}분 연장했습니다. 사유: {2}':
    'The user extended reverse auction {0} by {1} minutes. Reason: {2}',
  '역경매 취소': 'Cancel auction',
  '사용자가 {0} 역경매를 취소했습니다. 사유: {1}': 'The user cancelled reverse auction {0}. Reason: {1}',
  '시작가(합계 상한)': 'Opening price (total ceiling)',
  '기준 금액': 'Baseline',
  '현재 최저': 'Current lowest',
  '절감 (기준 대비)': 'Savings (vs. baseline)',
  '최소 인하폭': 'Minimum decrement',
  '자동 연장': 'Auto-extension',
  '마감 {0}분 안 입찰 시 (최대 {1}회)': 'On bids within {0} min of the end (up to {1}×)',
  '기준 대비': 'vs. baseline',
  '마지막 입찰': 'Last bid',
  'action\u0004낙찰': 'Award',
  '· 규칙 미동의': '· rules not accepted',
  '{0} 낙찰': 'Award to {0}',
  ' — 1위가 아닙니다. 사유를 구체적으로 적어 주세요.':
    ' — not the lowest bidder. Please give a specific reason.',
  '상신 사유 (2자 이상)': 'Reason for submission (at least 2 characters)',
  '낙찰 결재를 올렸습니다.': 'Award submitted for approval.',
  '사용자가 {0} 역경매 낙찰({1}, {2} {3}) 결재를 올렸습니다.':
    'The user submitted the award of reverse auction {0} ({1}, {2} {3}) for approval.',
  '1위 단가': 'Best unit price',
  '입찰 내역 (최근 {0}건)': 'Bids (latest {0})',
  시각: 'Time',
  'RFx {0} 보여줘': 'Show RFx {0}',
  'RFx 보기': 'View RFx',
};
