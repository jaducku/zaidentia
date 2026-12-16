import type { Catalog } from '@zaidentia/shared/i18n';

/** Domain services: purchase orders, contracts, evaluations, CARs, approvals, analytics. */
export const en: Catalog = {
  '출하 통지': 'Shipping notice',
  '포장 명세서': 'Packing list',
  '{0}는 아직 낙찰 확정 전입니다.': '{0} has not been awarded yet.',
  '{0}에서 이 협력사에 낙찰된 라인이 없습니다.': 'No lines of {0} were awarded to this supplier.',
  '{0}는 협력사 {1}곳에 나눠 낙찰되었습니다. supplier를 지정하세요: {2}':
    '{0} was split between {1} suppliers. Specify supplier: {2}',
  '{0}의 낙찰 수량은 이미 모두 발주했습니다.': 'The awarded quantities of {0} have all been ordered already.',
  '{0}는 이미 {1}로 발주했습니다.': 'A purchase order was already created from {0}: {1}.',
  '낙찰 협력사의 입찰을 찾을 수 없습니다.': "The awarded supplier's bid was not found.",
  '입찰에 라인 {0}의 단가가 없습니다.': 'The bid has no unit price for line {0}.',
  '{0}은(는) 승인된 협력사가 아닙니다 ({1}).': '{0} is not an approved supplier ({1}).',
  '발주 작성 {0}: {1}, {2}개 라인 ({3})': 'PO created {0}: {1}, {2} lines ({3})',
  '{0} 발주는 직접 고칠 수 없습니다. 변경 요청(po_change_request)을 쓰세요.':
    'A {0} purchase order cannot be edited directly. Use a change request (po_change_request).',
  '발주 라인': 'PO line',
  '발주에는 라인이 하나 이상 있어야 합니다.': 'A purchase order needs at least one line.',
  '발주 수정 {0}': 'PO updated {0}',
  '발주 라인이 없습니다.': 'The purchase order has no lines.',
  '{0}은(는) 승인된 협력사가 아닙니다.': '{0} is not an approved supplier.',
  '{0}에 활성 포털 계정이 없어 발주를 확인받을 수 없습니다. 먼저 협력사 포털 사용자를 등록하세요.':
    '{0} has no active portal account, so the purchase order cannot be confirmed. Register a supplier portal user first.',
  '낙찰 결재로 갈음': 'Covered by the award approval',
  '{0} {1} 발주': '{0} {1} purchase order',
  '발주 결재 상신 {0} ({1} {2})': 'PO submitted for approval {0} ({1} {2})',
  '결재 승인': 'Approved',
  '[발주 반려] {0}': '[PO rejected] {0}',
  '[발주 회수] {0}': '[PO withdrawn] {0}',
  '{0} 결재가 반려되어 작성중으로 돌아왔습니다.': 'The approval of {0} was rejected; it is back in draft.',
  '{0} 결재가 회수되어 작성중으로 돌아왔습니다.': 'The approval of {0} was withdrawn; it is back in draft.',
  '발주 결재 반려 {0}': 'PO approval rejected {0}',
  '발주 결재 회수 {0}': 'PO approval withdrawn {0}',
  '[발주] {0} {1}': '[Purchase order] {0} {1}',
  '{0}에서 발주를 보냈습니다.\n\n{1} · {2}개 라인 · {3} {4}\n{5}{6}\n\n{7}까지 협력사 포털에서 납기를 확인(확약)해 주세요. 조건이 맞지 않으면 날짜·수량·단가 변경을 제안할 수 있습니다.\n{8}':
    '{0} has sent you a purchase order.\n\n{1} · {2} lines · {3} {4}\n{5}{6}\n\nPlease confirm (commit to) the delivery dates in the supplier portal by {7}. If the terms do not work for you, you can propose changes to dates, quantities or unit prices.\n{8}',
  '{0}. {1} {2} {3} {4} · 납기 {5}': '{0}. {1} {2} {3} {4} · due {5}',
  '\n외 {0}개': '\n{0} more',
  '발주 발행 {0} ({1})': 'PO issued {0} ({1})',
  '결재중인 발주입니다. 결재함에서 먼저 회수하세요.':
    'This purchase order is in approval. Withdraw it from the approval inbox first.',
  '{0} 발주는 취소할 수 없습니다.': 'A {0} purchase order cannot be cancelled.',
  '입고된 라인이 있어 취소할 수 없습니다. 잔량은 완료 처리(po_close)하세요.':
    'Lines have already been received, so it cannot be cancelled. Close the remaining quantity instead (po_close).',
  '출하된 통지({0})가 있어 취소할 수 없습니다.': 'A shipped notice ({0}) exists, so it cannot be cancelled.',
  '[발주 취소] {0}': '[PO cancelled] {0}',
  '{0}에서 {1} 발주를 취소했습니다.\n사유: {2}\n{3}':
    '{0} has cancelled purchase order {1}.\nReason: {2}\n{3}',
  '발주 취소 {0}: {1}': 'PO cancelled {0}: {1}',
  '입고 처리되지 않은 출하 통지({0})가 있습니다. 먼저 입고하세요.':
    'Shipping notices not yet received exist ({0}). Receive them first.',
  '발주 완료 처리': 'PO closed',
  '[발주 완료 처리] {0}': '[PO closed] {0}',
  '{0}에서 {1}의 남은 수량을 더 받지 않고 완료 처리했습니다.\n사유: {2}\n{3}':
    '{0} has closed {1} without receiving the remaining quantity.\nReason: {2}\n{3}',
  '발주 완료 처리(잔량 마감) {0}: {1}': 'PO closed (remaining quantity cancelled) {0}: {1}',
  '{0} 발주는 변경할 수 없습니다.{1}': 'A {0} purchase order cannot be changed.{1}',
  ' 작성중에는 po_update를 쓰세요.': ' Use po_update while it is a draft.',
  '발주사가 발주를 변경해 제안이 철회되었습니다':
    'The proposal was withdrawn because the buyer changed the purchase order',
  '확인 전 발주 변경: 바로 반영': 'Changed before confirmation: applied directly',
  '[발주 변경] {0}': '[PO changed] {0}',
  '{0}에서 확인 전인 {1}를 변경했습니다 ({2}차).\n사유: {3}\n\n{4}\n\n{5}까지 변경된 발주를 확인해 주세요.\n{6}':
    '{0} has changed {1}, which you had not yet confirmed (revision {2}).\nReason: {3}\n\n{4}\n\nPlease confirm the changed purchase order by {5}.\n{6}',
  '[발주 변경 요청] {0}': '[PO change request] {0}',
  '{0}에서 {1} 변경을 요청했습니다.\n사유: {2}\n\n{3}\n\n협력사 포털에서 수락 또는 거절해 주세요.\n{4}':
    '{0} has requested a change to {1}.\nReason: {2}\n\n{3}\n\nPlease accept or reject it in the supplier portal.\n{4}',
  '발주 변경 반영 {0} ({1}): {2}': 'PO change applied {0} ({1}): {2}',
  '발주 변경 요청 {0} ({1}): {2}': 'PO change requested {0} ({1}): {2}',
  '검토할 협력사 제안이 아닙니다.': 'This is not a supplier proposal to review.',
  '거절 사유(response)를 적어 주세요.': 'Enter a reason for rejecting (response).',
  '발주가 그 사이 바뀌었습니다. 협력사에 다시 제안을 요청하세요.':
    'The purchase order has changed in the meantime. Ask the supplier to propose again.',
  '[납기 확인 제안 수락] {0}': '[Delivery date proposal accepted] {0}',
  '[납기 확인 제안 거절] {0}': '[Delivery date proposal rejected] {0}',
  '[변경 요청 수락] {0}': '[Change request accepted] {0}',
  '[변경 요청 거절] {0}': '[Change request rejected] {0}',
  '{0}에서 {1}에 대한 납기 확인 제안을(를) 수락했습니다.':
    '{0} has accepted your delivery date proposal for {1}.',
  '{0}에서 {1}에 대한 납기 확인 제안을(를) 거절했습니다.':
    '{0} has rejected your delivery date proposal for {1}.',
  '{0}에서 {1}에 대한 변경 요청을(를) 수락했습니다.': '{0} has accepted your change request for {1}.',
  '{0}에서 {1}에 대한 변경 요청을(를) 거절했습니다.': '{0} has rejected your change request for {1}.',
  '\n\n의견: {0}': '\n\nComment: {0}',
  '\n\n원래 조건으로 확인하거나 다른 조건을 다시 제안해 주세요.':
    '\n\nPlease confirm the original terms or propose different ones.',
  '협력사 납기 확인 제안 수락 {0}: {1}': 'Supplier delivery date proposal accepted {0}: {1}',
  '협력사 납기 확인 제안 거절 {0}: {1}': 'Supplier delivery date proposal rejected {0}: {1}',
  '협력사 변경 요청 수락 {0}: {1}': 'Supplier change request accepted {0}: {1}',
  '협력사 변경 요청 거절 {0}: {1}': 'Supplier change request rejected {0}: {1}',
  '{0} 발주는 입고할 수 없습니다.': 'Goods cannot be received against a {0} purchase order.',
  '입고일이 미래일 수 없습니다.': 'The receipt date cannot be in the future.',
  '{0}는 {1} 상태입니다.': '{0} is {1}.',
  '라인 {0}이(가) 두 번 있습니다.': 'Line {0} appears twice.',
  '라인 {0}은(는) 취소된 라인입니다.': 'Line {0} has been cancelled.',
  '라인 {0}은(는) {1}에 없습니다.': 'Line {0} is not on {1}.',
  '라인 {0}의 입고 수량이 0입니다.': 'The received quantity of line {0} is 0.',
  '라인 {0}: 합격 수량 {1}이(가) 남은 발주 수량 {2}보다 많습니다.':
    'Line {0}: accepted quantity {1} exceeds the open order quantity {2}.',
  '라인 {0}: 불합격 사유를 적어 주세요.': 'Line {0}: enter a reason for rejection.',
  '전량 입고로 발주 완료': 'PO completed: all quantities received',
  '[입고 불합격] {0}': '[Goods receipt: rejected] {0}',
  '[입고 완료] {0}': '[Goods receipt completed] {0}',
  '{0} 입고 결과 ({1}, {2}{3})\n{4}{5}{6}\n{7}': '{0} goods receipt result ({1}, {2}{3})\n{4}{5}{6}\n{7}',
  '{0}. {1} 합격 {2}{3}': '{0}. {1} accepted {2}{3}',
  ' · 불합격 {0} ({1})': ' · rejected {0} ({1})',
  '\n\n불합격 수량은 대체 납품이 필요합니다.': '\n\nRejected quantities need replacement delivery.',
  '\n\n모든 수량이 입고되어 발주가 완료되었습니다.':
    '\n\nAll quantities have been received and the purchase order is complete.',
  '입고 {0} {1}{2}: {3}개 라인{4}{5}{6}': 'Goods receipt {0} {1}{2}: {3} lines{4}{5}{6}',
  ', 불합격 {0}개 라인': ', {0} lines rejected',
  ', 수입검사 {0}': ', incoming inspection {0}',
  ', 발주 완료': ', PO completed',
  '입고 라인': 'Goods receipt line',
  '[발주 확인 요청] {0}': '[PO confirmation requested] {0}',
  '{0} 발주의 확인 기한({1})입니다. 협력사 포털에서 납기를 확인해 주세요.\n{2}':
    'The confirmation deadline for purchase order {0} is {1}. Please confirm the delivery dates in the supplier portal.\n{2}',
  '[발주 미확인] {0}': '[PO not confirmed] {0}',
  '{0}를 협력사가 아직 확인하지 않았습니다 (기한 {1}).':
    'The supplier has not confirmed {0} yet (deadline {1}).',
  '{0}. {1} 잔량 {2} {3} · 납기 {4}': '{0}. {1} open {2} {3} · due {4}',
  '[납기 임박] {0}': '[Delivery due soon] {0}',
  '{0}에서 {1}일 안에 납기인데 아직 출하 통지가 없는 라인입니다.\n{2}\n\n출하하면 협력사 포털에서 출하 통지(ASN)를 등록해 주세요.\n{3}':
    'These lines of {0} are due within {1} days and have no shipping notice yet.\n{2}\n\nWhen you ship, register a shipping notice (ASN) in the supplier portal.\n{3}',
  '[납기 지연] {0}': '[Delivery overdue] {0}',
  '{0}에서 납기가 지났는데 입고가 끝나지 않은 라인입니다.\n{1}\n\n납품 일정을 포털에서 변경 요청으로 알려 주세요.\n{2}':
    'These lines of {0} are past their due date and not fully received.\n{1}\n\nPlease let us know the delivery schedule with a change request in the portal.\n{2}',
  '{0} 납기 지연 라인:\n{1}': 'Overdue lines of {0}:\n{1}',
  '발주가 그 사이 변경되었습니다. 화면을 새로 고쳐 변경된 내용을 확인하세요.':
    'The purchase order has changed in the meantime. Refresh the page and check the changes.',
  '보낸 제안을 발주사가 검토하고 있습니다.': 'The buyer is reviewing your proposal.',
  '같은 라인이 두 번 있습니다.': 'The same line appears twice.',
  '라인 {0}의 납기를 적어 주세요.': 'Enter the delivery date of line {0}.',
  '[발주 확인] {0} {1}': '[PO confirmed] {0} {1}',
  '{0}이(가) {1}를 요청 조건대로 확인했습니다.{2}': '{0} has confirmed {1} as requested.{2}',
  '발주 확인 {0} (요청 조건대로)': 'PO confirmed {0} (as requested)',
  '[발주 조건 변경 제안] {0} {1}': '[PO terms proposed] {0} {1}',
  '{0}이(가) {1}를 다음 조건으로 확인하겠다고 제안했습니다.\n{2}{3}\n\nClaude 또는 ChatGPT에서 "{4} 보여줘"라고 요청해 수락하거나 거절하세요.':
    '{0} has proposed to confirm {1} with these terms.\n{2}{3}\n\nIn Claude or ChatGPT, ask "Show {4}" to accept or reject it.',
  '발주 확인 조건 제안 {0}: {1}': 'PO confirmation terms proposed {0}: {1}',
  '{0} 상태에서는 변경을 요청할 수 없습니다.': 'A change cannot be requested in the {0} status.',
  '발주가 그 사이 변경되었습니다. 화면을 새로 고치세요.':
    'The purchase order has changed in the meantime. Refresh the page.',
  '[발주 변경 요청] {0} {1}': '[PO change request] {0} {1}',
  '{0}이(가) {1} 변경을 요청했습니다.\n사유: {2}\n{3}\n\nClaude 또는 ChatGPT에서 "{4} 보여줘"라고 요청해 처리하세요.':
    '{0} has requested a change to {1}.\nReason: {2}\n{3}\n\nIn Claude or ChatGPT, ask "Show {4}" to handle it.',
  '협력사 발주 변경 요청 {0}: {1}': 'Supplier PO change request {0}: {1}',
  '응답할 변경 요청이 아닙니다.': 'This is not a change request you can respond to.',
  '거절 사유를 적어 주세요.': 'Enter a reason for rejecting.',
  '[발주 변경 수락] {0} {1}': '[PO change accepted] {0} {1}',
  '[발주 변경 거절] {0} {1}': '[PO change rejected] {0} {1}',
  '{0}이(가) {1} 변경 요청을 수락했습니다.': '{0} has accepted the change request for {1}.',
  '{0}이(가) {1} 변경 요청을 거절했습니다.': '{0} has rejected the change request for {1}.',
  '발주사 변경 요청 수락 {0} (협력사)': 'Buyer change request accepted {0} (supplier)',
  '발주사 변경 요청 거절 {0} (협력사)': 'Buyer change request rejected {0} (supplier)',
  '철회할 제안이 아닙니다.': 'This is not a proposal you can withdraw.',
  '협력사 제안 철회 {0}': 'Supplier proposal withdrawn {0}',
  '발주를 먼저 확인(납기 확약)해 주세요.':
    'Please confirm the purchase order (commit to delivery dates) first.',
  '{0} 발주입니다.': 'The purchase order is {0}.',
  '출하일은 오늘 기준 앞뒤 30일 안이어야 합니다.':
    'The ship date must be within 30 days before or after today.',
  '도착 예정일이 출하일보다 빠릅니다.': 'The estimated arrival date is earlier than the ship date.',
  '라인 {0}: 출하 수량 {1}이(가) 출하 가능 수량 {2}보다 많습니다.':
    'Line {0}: shipped quantity {1} exceeds the quantity available to ship {2}.',
  '[출하 통지] {0} {1} ({2})': '[Shipping notice] {0} {1} ({2})',
  '{0}이(가) {1}를 출하했습니다: {2}\n출하 {3}{4}{5}{6}\n{7}':
    '{0} has shipped {1}: {2}\nShipped {3}{4}{5}{6}\n{7}',
  '출하 통지 {0} ({1}): {2}개 라인': 'Shipping notice {0} ({1}): {2} lines',
  '[출하 통지 취소] {0} ({1})': '[Shipping notice cancelled] {0} ({1})',
  '협력사가 {0} 출하 통지를 취소했습니다.': 'The supplier has cancelled shipping notice {0}.',
  '출하 통지 취소 {0}': 'Shipping notice cancelled {0}',
  '포장 명세서 업로드 {0}: {1}': 'Packing list uploaded {0}: {1}',
  '{0} {1}은(는) 사용 중인 품목이 아닙니다.': '{0} {1} is not an active item.',
  '{0} {1}: 단가 마스터에 이 협력사의 유효한 {2} 단가가 없습니다. unitPrice를 지정하세요.':
    '{0} {1}: the price master has no valid {2} unit price for this supplier. Specify unitPrice.',
  '{0} (라인 {1} 분할)': '{0} (split from line {1})',
  '라인 {0} 분할': 'Split from line {0}',
  '협력사 제안이 검토를 기다리고 있습니다. 먼저 수락하거나 거절하세요.':
    'A supplier proposal is waiting for review. Accept or reject it first.',
  '발주사 변경 요청이 응답을 기다리고 있습니다.': 'A buyer change request is waiting for a response.',
  미입고: 'Not received',
  '부분 입고': 'Partially received',
  '납기 확인 제안': 'Delivery date proposal',
  '변경 요청': 'Change request',
  '협력사가 보낸 {0}을 검토해 주세요.': 'Please review the {0} the supplier sent.',
  '보낸 변경 요청에 협력사 응답을 기다리고 있습니다.':
    "Waiting for the supplier's response to your change request.",
  '납기가 지난 라인이 {0}개 있습니다.': '{0} lines are past their due date.',
  '요청일보다 늦게 확약된 라인: {0}': 'Lines committed later than requested: {0}',
  '확인 기한({0})이 지났습니다.': 'The confirmation deadline ({0}) has passed.',
  '라인 추가는 발주사만 할 수 있습니다.': 'Only the buyer can add lines.',
  '라인 {0}에 변경이 두 번 있습니다.': 'Line {0} has two changes.',
  '라인 {0}은(는) 이미 출하·입고되어 취소할 수 없습니다. 수량을 줄이세요.':
    'Line {0} has already been shipped or received and cannot be cancelled. Reduce the quantity instead.',
  '라인 {0}은(는) 이미 출하·입고되어 분할할 수 없습니다.':
    'Line {0} has already been shipped or received and cannot be split.',
  '라인 {0} 분할 수량 합계 {1}이(가) 발주 수량 {2}과 다릅니다.':
    'Line {0}: the split quantities total {1}, which differs from the order quantity {2}.',
  '라인 {0}: 수량은 입고·출하된 {1}보다 적을 수 없습니다.':
    'Line {0}: the quantity cannot be less than the {1} already received or shipped.',
  '요청 납기일은 발주사만 바꿀 수 있습니다. 확약일(promisedDate)을 제안하세요.':
    'Only the buyer can change the requested delivery date. Propose a committed date (promisedDate) instead.',
  '확약일은 협력사가 정합니다. 요청 납기일(needDate)을 바꾸세요.':
    'The supplier sets the committed date. Change the requested delivery date (needDate) instead.',
  '라인 {0}에 바꿀 내용이 없습니다.': 'Line {0} has nothing to change.',
  '모든 라인을 취소할 수는 없습니다. 발주 취소(po_cancel)를 쓰세요.':
    'You cannot cancel every line. Cancel the purchase order instead (po_cancel).',
  '추가: {0} {1} × {2} · 납기 {3}': 'Add: {0} {1} × {2} · due {3}',
  '라인 {0}{1}': 'Line {0}{1}',
  '{0}: 취소': '{0}: cancel',
  '{0}: 분할 {1}': '{0}: split {1}',
  '수량 {0} → {1}': 'Quantity {0} → {1}',
  '단가 {0} → {1}': 'Unit price {0} → {1}',
  '납기 {0} → {1}': 'Due date {0} → {1}',
  '확약 {0} (요청 {1})': 'Committed {0} (requested {1})',
  '확약 {0}': 'Committed {0}',
  '조항 코드는 바꿀 수 없습니다.': 'The clause code cannot be changed.',
  '새 조항에는 code, title, body가 필요합니다.': 'A new clause needs code, title and body.',
  '이미 있는 조항 코드입니다: {0}': 'A clause with this code already exists: {0}',
  '계약 조항 수정 {0} {1} (rev {2})': 'Contract clause updated {0} {1} (rev {2})',
  '계약 조항 등록 {0} {1} (rev {2})': 'Contract clause added {0} {1} (rev {2})',
  '사용 중지된 조항입니다: {0}': 'These clauses are inactive: {0}',
  '같은 조항이 두 번 들어 있습니다.': 'The same clause appears twice.',
  '템플릿 코드는 바꿀 수 없습니다.': 'The template code cannot be changed.',
  '새 템플릿에는 code, name, kind, clauseCodes가 필요합니다.':
    'A new template needs code, name, kind and clauseCodes.',
  '이미 있는 템플릿 코드입니다: {0}': 'A template with this code already exists: {0}',
  '계약 템플릿 수정 {0} {1} (조항 {2}개)': 'Contract template updated {0} {1} ({2} clauses)',
  '계약 템플릿 등록 {0} {1} (조항 {2}개)': 'Contract template added {0} {1} ({2} clauses)',
  '등록 심사중이거나 승인된 협력사와만 계약할 수 있습니다 (현재: {0}).':
    'Contracts can only be made with suppliers under registration review or approved (current: {0}).',
  '사용 중지된 템플릿입니다: {0}': 'This template is inactive: {0}',
  '최초 작성': 'Initial draft',
  '계약 작성 {0}: {1} ({2}, 조항 {3}개)': 'Contract created {0}: {1} ({2}, {3} clauses)',
  '결재 중인 계약은 고칠 수 없습니다. 결재를 회수한 뒤 고치세요.':
    'A contract in approval cannot be edited. Withdraw the approval first.',
  '{0} 상태의 계약은 고칠 수 없습니다.': 'A contract in the {0} status cannot be edited.',
  '계약 수정 {0}: v{1}{2}': 'Contract edited {0}: v{1}{2}',
  '계약 정보 수정 {0} (본문 변화 없음)': 'Contract details edited {0} (text unchanged)',
  '취소된 계약입니다.': 'This contract has been cancelled.',
  '[계약 의견] {0}': '[Contract comment] {0}',
  '{0} "{1}"에 구매 담당자 의견이 등록되었습니다.\n{2}\n{3}\n\n{4}':
    'The buyer added a comment to {0} "{1}".\n{2}\n{3}\n\n{4}',
  '조항: {0}\n': 'Clause: {0}\n',
  '계약 의견 {0}{1}': 'Contract comment {0}{1}',
  '{0} 상태에서는 결재를 올릴 수 없습니다.': 'Approval cannot be requested in the {0} status.',
  '값이 없는 자리표시자가 있습니다: {0}. 계약 정보나 변수(variables)를 채우거나 조항을 고치세요.':
    'Some placeholders have no value: {0}. Fill in the contract details or variables, or edit the clauses.',
  '거래할 수 없는 협력사입니다 (현재: {0}).': 'You cannot do business with this supplier (current: {0}).',
  '{0}에 활성 포털 계정이 없어 서명을 받을 수 없습니다. 먼저 협력사 포털 사용자를 등록하세요.':
    '{0} has no active portal account, so the contract cannot be signed. Register a supplier portal user first.',
  '계약 결재 상신 {0} v{1} (결재 {2})': 'Contract submitted for approval {0} v{1} (approval {2})',
  '계약 결재 대기 상태가 아닙니다.': 'The contract is not awaiting approval.',
  '결재 후 계약 본문이 바뀌었습니다. 다시 상신하세요.':
    'The contract text changed after approval. Submit it again.',
  '{0} (결재 {1})': '{0} (approval {1})',
  '[계약 서명 요청] {0}': '[Contract signature requested] {0}',
  '{0}에서 {1} "{2}" 계약서(v{3})의 서명을 요청했습니다.\n계약 기간: {4} ~ {5}\n\n협력사 포털에서 본문을 검토한 뒤 서명하거나 수정을 요청해 주세요.\n{6}':
    '{0} has requested your signature on contract {1} "{2}" (v{3}).\nContract term: {4} ~ {5}\n\nPlease review the text in the supplier portal, then sign it or request changes.\n{6}',
  '계약 결재 완료 {0} v{1}: 협력사 서명 요청 ({2})':
    'Contract approved {0} v{1}: signature requested from supplier ({2})',
  '계약 결재 반려 {0}: 작성중으로 되돌림': 'Contract approval rejected {0}: back to draft',
  '계약 결재 회수 {0}: 작성중으로 되돌림': 'Contract approval withdrawn {0}: back to draft',
  '결재 중입니다. 결재를 회수한 뒤 취소하세요.':
    'It is in approval. Withdraw the approval before cancelling.',
  '{0} 상태의 계약은 취소할 수 없습니다.{1}': 'A contract in the {0} status cannot be cancelled.{1}',
  ' 체결된 계약은 해지하세요.': ' Terminate a signed contract instead.',
  '[계약 취소] {0}': '[Contract cancelled] {0}',
  '{0} "{1}" 계약 진행이 취소되었습니다.\n사유: {2}': 'Contract {0} "{1}" has been cancelled.\nReason: {2}',
  '계약 취소 {0}': 'Contract cancelled {0}',
  '체결된 계약만 해지할 수 있습니다 (현재: {0}).': 'Only signed contracts can be terminated (current: {0}).',
  '해지일은 계약 시작일 이후여야 합니다.':
    'The termination date must be on or after the contract start date.',
  '[계약 해지 통지] {0}': '[Contract termination notice] {0}',
  '{0}은(는) {1} "{2}" 계약을 {3}자로 해지합니다.\n사유: {4}\n\n{5}':
    '{0} terminates contract {1} "{2}" effective {3}.\nReason: {4}\n\n{5}',
  '계약 해지 {0}: {1} 효력': 'Contract terminated {0}: effective {1}',
  '{0} 상태의 계약은 갱신할 수 없습니다.': 'A contract in the {0} status cannot be renewed.',
  '{0} 상태의 계약은 변경할 수 없습니다.': 'A contract in the {0} status cannot be amended.',
  '이 계약에서 이어지는 계약이 이미 진행 중입니다: {0}':
    'A follow-on contract to this one is already in progress: {0}',
  '기간이 없는 계약입니다. 갱신 시작일(startDate)을 주세요.':
    'This contract has no end date. Specify the renewal start date (startDate).',
  '{0} (갱신)': '{0} (renewal)',
  '{0} (변경)': '{0} (amendment)',
  '{0} v{1}에서 갱신 작성': 'Renewal drafted from {0} v{1}',
  '{0} v{1}에서 변경계약 작성': 'Amendment drafted from {0} v{1}',
  '갱신 계약 작성 {0} ← {1}': 'Renewal contract created {0} ← {1}',
  '변경 계약 작성 {0} ← {1}': 'Amendment contract created {0} ← {1}',
  '계약 버전': 'Contract version',
  발주사: 'Buyer',
  '{0} "{1}" 계약이 {2} 만료 후 자동 갱신되어 {3}까지 연장되었습니다.':
    'Contract {0} "{1}" expired on {2}, was renewed automatically and now runs until {3}.',
  '[계약 자동 갱신] {0}': '[Contract renewed automatically] {0}',
  '계약 자동 갱신 {0}: {1} → {2}': 'Contract renewed automatically {0}: {1} → {2}',
  '[계약 만료] {0}': '[Contract expired] {0}',
  '{0} "{1}" 계약이 {2}에 만료되었습니다.\n거래를 이어가려면 SRM에서 갱신 계약을 작성하세요.':
    'Contract {0} "{1}" expired on {2}.\nTo continue doing business, create a renewal contract in SRM.',
  '계약 만료 {0} ({1})': 'Contract expired {0} ({1})',
  '[계약 갱신 통지 기한 {0}일 전] {1}': '[Contract renewal notice deadline in {0} days] {1}',
  '[계약 만료 {0}일 전] {1}': '[Contract expires in {0} days] {1}',
  '{0} "{1}" 계약은 {2}에 끝나며, 통지가 없으면 {3}개월 자동 갱신됩니다.\n갱신을 원하지 않거나 조건을 바꾸려면 {4}까지 협력사에 서면으로 통지하세요 (SRM에서 해지 또는 변경 계약).':
    'Contract {0} "{1}" ends on {2} and renews automatically for {3} months unless notice is given.\nIf you do not want to renew or want to change the terms, notify the supplier in writing by {4} (terminate or amend the contract in SRM).',
  '{0} "{1}" 계약이 {2}에 만료됩니다 ({3}일 남음).\n거래를 이어가려면 SRM에서 갱신 계약을 작성해 결재와 서명을 받으세요.':
    'Contract {0} "{1}" expires on {2} ({3} days left).\nTo continue doing business, create a renewal contract in SRM and get it approved and signed.',
  '서명할 수 있는 상태가 아닙니다.': 'The contract cannot be signed in its current status.',
  '계약서 내용이 바뀌었습니다. 화면을 새로 고쳐 최신 본문을 확인한 뒤 서명하세요.':
    'The contract text has changed. Refresh the page, review the latest text, then sign.',
  '[계약 체결] {0}': '[Contract signed] {0}',
  '{0} "{1}" 계약서(v{2})에 협력사가 서명하여 체결되었습니다.\n서명자: {3}{4}':
    'The supplier has signed contract {0} "{1}" (v{2}); it is now in effect.\nSigned by: {3}{4}',
  '계약 서명 {0} v{1}: {2}': 'Contract signed {0} v{1}: {2}',
  '수정을 요청할 수 있는 상태가 아닙니다.': "Changes cannot be requested in the contract's current status.",
  '계약서 내용이 바뀌었습니다. 화면을 새로 고치세요.': 'The contract text has changed. Refresh the page.',
  '제{0}조 {1}': 'Article {0} {1}',
  '[계약 수정 요청] {0}': '[Contract changes requested] {0}',
  '{0} "{1}" 계약서(v{2})에 협력사가 수정을 요청했습니다.\n\n{3}\n\nSRM에서 본문을 고친 뒤 다시 결재를 올리세요.':
    'The supplier has requested changes to contract {0} "{1}" (v{2}).\n\n{3}\n\nEdit the text in SRM and submit it for approval again.',
  '계약 수정 요청 {0} v{1}: 의견 {2}건': 'Contract changes requested {0} v{1}: {2} comments',
  '필수 조항은 뺄 수 없습니다: {0}': 'Mandatory clauses cannot be removed: {0}',
  '이미 들어 있는 조항입니다: {0}': 'This clause is already included: {0}',
  '조항을 새로 쓰려면 title과 body가 필요합니다.': 'A new clause needs a title and body.',
  '조항이 하나 이상 있어야 합니다.': 'At least one clause is required.',
  '체결 (발효 예정)': 'Signed (not yet effective)',
  '계약 템플릿': 'Contract template',
  '종료일이 시작일보다 앞설 수 없습니다.': 'The end date cannot be earlier than the start date.',
  '기간이 없는 계약은 자동 갱신을 쓸 수 없습니다.':
    'A contract without an end date cannot renew automatically.',
  '자동 갱신에는 갱신 기간(renewalMonths)이 필요합니다.':
    'Automatic renewal needs a renewal period (renewalMonths).',
  '해지 시': 'until terminated',
  '어느 당사자든 상대방에게 서면으로 통지하여 본 계약을 끝낼 수 있다.':
    'Either party may terminate this Agreement by written notice to the other party.',
  '기간 만료 {0}일 전까지 어느 당사자도 서면으로 갱신 거절을 통지하지 않으면 본 계약은 같은 조건으로 {1}개월씩 연장된다.':
    'Unless either party gives written notice of non-renewal at least {0} days before expiry, this Agreement is extended on the same terms for successive periods of {1} months.',
  '기간이 끝나면 본 계약은 종료되며, 갱신하려면 새로 계약을 맺는다.':
    'This Agreement ends when its term expires; renewal requires a new agreement.',
  계약명: 'Contract title',
  '갱신 기간(개월)': 'Renewal period (months)',
  '계약 금액': 'Contract amount',
  '납품 조건': 'Delivery terms',
  '새 평가표에는 code, name, criteria, grades가 필요합니다.':
    'A new evaluation template needs code, name, criteria and grades.',
  '이미 있는 평가표 코드입니다: {0}': 'An evaluation template with this code already exists: {0}',
  '평가표 수정 {0} r{1} (항목 {2}개)': 'Evaluation template updated {0} r{1} ({2} criteria)',
  '평가표 등록 {0} r{1} (항목 {2}개)': 'Evaluation template added {0} r{1} ({2} criteria)',
  '평가자가 없는 영역: {0}': 'Areas without evaluators: {0}',
  '점수가 빠진 협력사 {0}곳 (평가자 입력 대기)': '{0} suppliers with missing scores (waiting for evaluators)',
  '점수가 빠진 협력사 {0}곳: 항목을 조정(점수 입력 또는 해당 없음)해야 결재를 올릴 수 있습니다.':
    '{0} suppliers with missing scores: adjust the criteria (enter a score or mark not applicable) before submitting for approval.',
  '사용 중지된 평가표입니다: {0}': 'This evaluation template is inactive: {0}',
  '평가 회차 작성 {0}: {1} ({2}, 협력사 {3}곳)': 'Evaluation cycle created {0}: {1} ({2}, {3} suppliers)',
  '{0} 상태에서는 바꿀 수 없습니다.': 'It cannot be changed in the {0} status.',
  '평가가 시작된 뒤에는 마감일과 평가자만 바꿀 수 있습니다.':
    'Once the evaluation has started, only the due date and evaluators can be changed.',
  '협력사 추가 {0}': 'Suppliers added {0}',
  '협력사 제외 {0}': 'Suppliers removed {0}',
  '{0} 평가자 {1}명': '{0} evaluators: {1}',
  '평가 회차 수정 {0}: {1}': 'Evaluation cycle updated {0}: {1}',
  '변경 없음': 'no changes',
  '평가 마감일이 이미 지났습니다.': 'The evaluation due date has already passed.',
  '평가자를 지정하지 않은 영역이 있습니다: {0}': 'Some areas have no evaluators: {0}',
  '평가 시작 {0}: 협력사 {1}곳, 평가자 {2}명 (마감 {3})':
    'Evaluation started {0}: {1} suppliers, {2} evaluators (due {3})',
  '평가 입력 마감 {0}: 검토 단계 (점수 누락 {1}곳)':
    'Evaluation input closed {0}: in review ({1} suppliers with missing scores)',
  '점수가 빠진 협력사가 {0}곳 있습니다. 빠진 항목을 조정(점수 입력 또는 해당 없음)한 뒤 올리세요.':
    '{0} suppliers have missing scores. Adjust the missing criteria (enter a score or mark not applicable) before submitting.',
  '{0} {1} 결과': '{0} {1} results',
  '평가 결과 결재 상신 {0} (결재 {1})': 'Evaluation results submitted for approval {0} (approval {1})',
  '평가 결과 결재 대기 상태가 아닙니다.': 'The evaluation results are not awaiting approval.',
  '[협력사 평가 결과] {0}': '[Supplier evaluation results] {0}',
  '{0}({1} ~ {2}) 평가 결과를 알려 드립니다.\n종합 {3}점, {4}등급({5}){6}\n\n협력사 포털에서 항목별 점수를 확인하세요.{7}\n{8}':
    'Here are your evaluation results for {0} ({1} ~ {2}).\nOverall {3} points, grade {4} ({5}){6}\n\nSee the score for each criterion in the supplier portal.{7}\n{8}',
  ' 이의가 있으면 {0}까지 포털에서 신청할 수 있습니다.':
    ' If you disagree, you can file an objection in the portal by {0}.',
  '[평가 결과 공개] {0}': '[Evaluation results published] {0}',
  '{0} {1} 결과가 결재({2})를 마치고 협력사에 공개되었습니다 ({3}곳).{4}':
    'The results of {0} {1} were approved ({2}) and published to the suppliers ({3}).{4}',
  '\n\n시정조치 요구(CAR) 초안 {0}건을 만들었습니다. 내용을 확인해 발행하세요:\n{1}':
    '\n\n{0} draft corrective action requests (CARs) were created. Review and issue them:\n{1}',
  '평가 결과 공개 {0}: {1}곳, CAR 초안 {2}건 ({3})':
    'Evaluation results published {0}: {1} suppliers, {2} draft CARs ({3})',
  '평가 결과 결재 반려 {0}: 검토 단계로 되돌림': 'Evaluation results approval rejected {0}: back to review',
  '평가 결과 결재 회수 {0}: 검토 단계로 되돌림': 'Evaluation results approval withdrawn {0}: back to review',
  '결재 중입니다. 결재를 먼저 회수하세요.': 'It is in approval. Withdraw the approval first.',
  '{0} 상태에서는 취소할 수 없습니다.': 'It cannot be cancelled in the {0} status.',
  '평가 회차 취소 {0}': 'Evaluation cycle cancelled {0}',
  '이 평가 회차의 평가자로 지정되지 않았습니다.': 'You are not an evaluator in this evaluation cycle.',
  '{0} 영역의 평가자가 아닙니다.': 'You are not an evaluator for the {0} area.',
  '평가중인 회차에만 점수를 입력할 수 있습니다 (현재: {0}).':
    'Scores can only be entered while the cycle is in evaluation (current: {0}).',
  '이 회차의 평가 대상이 아닌 협력사입니다: {0}': 'This supplier is not evaluated in this cycle: {0}',
  '평가 항목이 없습니다: {0}': 'No such criterion: {0}',
  '{0} {1}은(는) 자동 측정 항목입니다.': '{0} {1} is measured automatically.',
  '{0} 영역의 평가자가 아닙니다 ({1}).': 'You are not an evaluator for the {0} area ({1}).',
  '{0} {1}: 1~5점(rating)이나 해당 없음(na)을 주세요.':
    '{0} {1}: give a rating of 1–5 (rating) or not applicable (na).',
  '{0} {1}: 측정값(value{2})이나 해당 없음(na)을 주세요.':
    '{0} {1}: give a measured value (value{2}) or not applicable (na).',
  '평가 점수 입력 {0}: {1}건{2}': 'Evaluation scores entered {0}: {1}{2}',
  ', 삭제 {0}건': ', {0} deleted',
  'scorecardId나 supplier를 주세요.': 'Specify scorecardId or supplier.',
  '결재에 올린 뒤에는 의견을 바꿀 수 없습니다.': 'Comments cannot be changed after submission for approval.',
  '평가 종합 의견 작성 {0}': 'Evaluation feedback written {0}',
  '평가 종합 의견 삭제 {0}': 'Evaluation feedback deleted {0}',
  '점수 조정은 검토 단계에서만 할 수 있습니다 (공개 후에는 이의신청 처리로).':
    'Scores can only be adjusted in the review stage (after publication, through objection handling).',
  '{0}에는 조정이 없습니다.': '{0} has no adjustment.',
  '조정 점수(score, 0~100)나 해당 없음(na)을 주세요.':
    'Give an adjusted score (score, 0–100) or not applicable (na).',
  '평가 점수 조정 취소 {0} {1} {2}': 'Evaluation score adjustment removed {0} {1} {2}',
  '평가 점수 조정 {0} {1} {2}: {3} → {4}': 'Evaluation score adjusted {0} {1} {2}: {3} → {4}',
  이의신청: 'Objection',
  '이미 처리한 이의신청입니다.': 'This objection has already been handled.',
  '점수 조정은 이의를 수용할 때만 할 수 있습니다.':
    'Scores can only be adjusted when accepting an objection.',
  '공개된 평가 결과가 아닙니다.': 'These evaluation results have not been published.',
  '이의신청 수용: {0}': 'Objection accepted: {0}',
  '\n점수 변경: {0}점 {1}등급 → {2}점 {3}등급':
    '\nScore changed: {0} points, grade {1} → {2} points, grade {3}',
  '[평가 이의신청 수용] {0}': '[Evaluation objection accepted] {0}',
  '[평가 이의신청 기각] {0}': '[Evaluation objection rejected] {0}',
  '{0} 평가 결과에 대한 이의신청을 수용했습니다.\n답변: {1}{2}\n{3}':
    'Your objection to the {0} evaluation results has been accepted.\nResponse: {1}{2}\n{3}',
  '{0} 평가 결과에 대한 이의신청을 기각했습니다.\n답변: {1}{2}\n{3}':
    'Your objection to the {0} evaluation results has been rejected.\nResponse: {1}{2}\n{3}',
  '평가 이의신청 수용 {0}{1}': 'Evaluation objection accepted {0}{1}',
  '평가 이의신청 기각 {0}{1}': 'Evaluation objection rejected {0}{1}',
  '[협력사 평가 마감 지남] {0}': '[Supplier evaluation overdue] {0}',
  '[협력사 평가 마감 {0}일 전] {1}': '[Supplier evaluation due in {0} days] {1}',
  '{0} {1}의 평가 입력 마감일은 {2}입니다. 아직 입력하지 않은 항목이 있습니다.\nClaude 또는 ChatGPT에서 "내 평가표 보여줘"라고 요청해 입력하세요.':
    'The evaluation input for {0} {1} is due on {2}. Some criteria are still missing.\nIn Claude or ChatGPT, ask "Show my evaluation sheet" to enter them.',
  '{0} 입력 마감({1})이 지났습니다. 미입력 평가자: {2}\n마감을 연장하거나 입력을 마감하고 검토 단계에서 조정하세요.':
    'The input deadline of {0} ({1}) has passed. Evaluators with missing input: {2}\nExtend the deadline, or close input and adjust in the review stage.',
  '협력사 평가 결과 확인 {0}': 'Supplier viewed evaluation results {0}',
  '이의신청 기간이 지났습니다.': 'The objection period has ended.',
  '검토 중인 이의신청이 있습니다. 답변을 받은 뒤 다시 신청하세요.':
    'An objection is under review. File again after it has been answered.',
  '평가 항목을 찾을 수 없습니다.': 'The criterion was not found.',
  '[평가 이의신청] {0} {1}': '[Evaluation objection] {0} {1}',
  '{0}이(가) {1} {2} 결과에 이의를 신청했습니다{3}.\n\n{4}\n\nClaude 또는 ChatGPT에서 "{5} 평가 결과 보여줘"라고 요청해 처리하세요.':
    '{0} has filed an objection to the results of {1} {2}{3}.\n\n{4}\n\nIn Claude or ChatGPT, ask "Show {5} evaluation results" to handle it.',
  '평가 이의신청 {0}{1}': 'Evaluation objection {0}{1}',
  '평가자로 지정할 수 없는 사용자입니다: {0}': 'This user cannot be assigned as an evaluator: {0}',
  '{0}({1})에게 평가 점수 입력 권한(evaluation:write)이 없습니다.':
    '{0} ({1}) has no permission to enter evaluation scores (evaluation:write).',
  '평가할 수 없는 협력사입니다: {0} ({1})': 'This supplier cannot be evaluated: {0} ({1})',
  '평가표(templateId 또는 templateCode)를 주세요.':
    'Specify the evaluation template (templateId or templateCode).',
  '[협력사 평가 요청] {0}': '[Supplier evaluation request] {0}',
  '{0} {1}의 평가자로 지정되었습니다.\n평가 영역: {2}\n평가 기간: {3} ~ {4}\n입력 마감: {5}\n\nClaude 또는 ChatGPT에서 "내 평가표 보여줘"라고 요청해 점수를 입력하세요.':
    'You have been assigned as an evaluator for {0} {1}.\nAreas: {2}\nEvaluation period: {3} ~ {4}\nInput due: {5}\n\nIn Claude or ChatGPT, ask "Show my evaluation sheet" to enter scores.',
  '측정값 {0}{1}{2}': 'Measured {0}{1}{2}',
  '평가 {0}/5': 'Rated {0}/5',
  '평가 기간의 끝이 시작보다 앞설 수 없습니다.':
    'The end of the evaluation period cannot be before its start.',
  '입력 마감일이 평가 기간 시작보다 앞설 수 없습니다.':
    'The input due date cannot be before the start of the evaluation period.',
  '평가 결과': 'Evaluation result',
  '점수가 확정된(검토 이후) 평가 결과에서만 만들 수 있습니다.':
    'CARs can only be created from evaluation results whose scores are final (review or later).',
  '협력사(supplier)나 scorecardId가 필요합니다.': 'A supplier (supplier) or scorecardId is required.',
  '제목(title)과 문제·요구 내용(description)을 주세요.':
    'Give a title (title) and the problem or requirement (description).',
  '시정조치 요구 작성 {0}: {1}': 'CAR created {0}: {1}',
  '발행한 시정조치 요구의 내용은 바꿀 수 없습니다. 기한만 조정할 수 있습니다.':
    "An issued CAR's content cannot be changed. Only its deadlines can be adjusted.",
  '{0} 상태입니다.': 'The status is {0}.',
  '계획 회신 기한은 계획 회신 대기 중에만 바꿀 수 있습니다.':
    'The plan response deadline can only be changed while waiting for the plan.',
  '발행된 요구에는 회신 기한이 필요합니다.': 'An issued CAR needs a response deadline.',
  '완료 기한은 개선 진행 중에만 바꿀 수 있습니다.':
    'The completion deadline can only be changed while the improvement is in progress.',
  '완료 기한이 필요합니다.': 'A completion deadline is required.',
  '개선 계획 회신 기한: {0}': 'Improvement plan due: {0}',
  '개선 완료 기한: {0}': 'Improvement completion due: {0}',
  '[시정조치 기한 변경] {0}': '[CAR deadline changed] {0}',
  '시정조치 요구 수정 {0}': 'CAR edited {0}',
  '{0} 상태에서는 발행할 수 없습니다.': 'It cannot be issued in the {0} status.',
  '회신 기한이 이미 지났습니다.': 'The response deadline has already passed.',
  '{0}에 활성 포털 계정이 없어 회신을 받을 수 없습니다. 먼저 협력사 포털 사용자를 등록하세요.':
    '{0} has no active portal account, so no response can be received. Register a supplier portal user first.',
  '[시정조치 요구] {0}': '[Corrective action request] {0}',
  '{0} "{1}" ({2})\n\n{3}\n{4}\n{5}까지 협력사 포털에서 개선 계획(원인 분석, 시정·재발 방지 대책, 완료 목표일)을 제출해 주세요.\n{6}':
    '{0} "{1}" ({2})\n\n{3}\n{4}\nPlease submit an improvement plan (root cause analysis, corrective and preventive actions, target completion date) in the supplier portal by {5}.\n{6}',
  '\n지적 사항:\n{0}\n': '\nFindings:\n{0}\n',
  '시정조치 요구 발행 {0} → {1} (회신 기한 {2})': 'CAR issued {0} → {1} (response due {2})',
  '검토할 회신이 없습니다 (현재: {0}).': 'There is no response to review (current: {0}).',
  '검토할 회신이 없습니다.': 'There is no response to review.',
  '완료 기한이 이미 지났습니다. completionDueDate를 주세요.':
    'The completion deadline has already passed. Specify completionDueDate.',
  '개선 계획이 승인되었습니다. {0}까지 개선을 마치고 협력사 포털에서 완료 보고(증빙 첨부)를 제출해 주세요.':
    'Your improvement plan has been approved. Please complete the improvements and submit a completion report (with evidence) in the supplier portal by {0}.',
  '개선 계획이 반려되었습니다. 검토 의견을 반영해 {0}까지 다시 제출해 주세요.':
    'Your improvement plan has been rejected. Please address the review comments and resubmit it by {0}.',
  '개선 완료가 확인되어 시정조치 요구를 종결합니다. 협조에 감사드립니다.':
    'The improvements have been verified and the corrective action request is closed. Thank you for your cooperation.',
  '완료 보고가 반려되었습니다. 검토 의견을 반영해 {0}까지 다시 보고해 주세요.':
    'Your completion report has been rejected. Please address the review comments and report again by {0}.',
  '[시정조치 반려] {0}': '[CAR rejected] {0}',
  '[시정조치 계획 승인] {0}': '[CAR plan approved] {0}',
  '[시정조치 종결] {0}': '[CAR closed] {0}',
  '{0} "{1}"\n{2}\n\n검토 의견: {3}\n{4}': '{0} "{1}"\n{2}\n\nReview comments: {3}\n{4}',
  '시정조치 계획 승인 {0} ({1}차)': 'CAR plan approved {0} (round {1})',
  '시정조치 계획 반려 {0} ({1}차)': 'CAR plan rejected {0} (round {1})',
  '시정조치 완료 보고 승인 {0} ({1}차)': 'CAR completion report approved {0} (round {1})',
  '시정조치 완료 보고 반려 {0} ({1}차)': 'CAR completion report rejected {0} (round {1})',
  '[시정조치 요구 취소] {0}': '[Corrective action request cancelled] {0}',
  '{0} "{1}" 요구를 취소합니다.\n사유: {2}': 'The request {0} "{1}" has been cancelled.\nReason: {2}',
  '시정조치 요구 취소 {0}': 'CAR cancelled {0}',
  '[시정조치 기한 초과] {0}': '[CAR overdue] {0}',
  '[시정조치 기한 {0}일 전] {1}': '[CAR due in {0} days] {1}',
  '지금은 파일을 올릴 수 없습니다.': 'Files cannot be uploaded now.',
  '제출 전 첨부는 20개까지입니다.': 'Up to 20 attachments are allowed before submission.',
  '시정조치 증빙 업로드 {0}: {1}': 'CAR evidence uploaded {0}: {1}',
  첨부: 'Attachment',
  '완료 목표일이 이미 지났습니다.': 'The target completion date has already passed.',
  '지금은 개선 계획을 제출할 수 없습니다 ({0}).': 'An improvement plan cannot be submitted now ({0}).',
  '지금은 완료 보고을 제출할 수 없습니다 ({0}).': 'A completion report cannot be submitted now ({0}).',
  '첨부 파일을 찾을 수 없습니다.': 'The attachment was not found.',
  '[시정조치 계획 회신] {0} {1}': '[CAR plan response] {0} {1}',
  '[시정조치 완료 보고] {0} {1}': '[CAR completion report] {0} {1}',
  '\n완료 목표일: {0}': '\nTarget completion date: {0}',
  '{0} "{1}"에 {2}이(가) 개선 계획({3}차)를 제출했습니다.{4}\nClaude 또는 ChatGPT에서 "{5} 보여줘"라고 요청해 검토하세요.':
    '{2} has submitted an improvement plan (round {3}) for {0} "{1}".{4}\nIn Claude or ChatGPT, ask "Show {5}" to review it.',
  '{0} "{1}"에 {2}이(가) 완료 보고({3}차)를 제출했습니다.{4}\nClaude 또는 ChatGPT에서 "{5} 보여줘"라고 요청해 검토하세요.':
    '{2} has submitted a completion report (round {3}) for {0} "{1}".{4}\nIn Claude or ChatGPT, ask "Show {5}" to review it.',
  '시정조치 계획 제출 {0} ({1}차, 첨부 {2})': 'CAR plan submitted {0} (round {1}, {2} attachments)',
  '시정조치 완료 보고 제출 {0} ({1}차, 첨부 {2})':
    'CAR completion report submitted {0} (round {1}, {2} attachments)',
  '시정조치 요구': 'Corrective action request',
  '개선 계획': 'Improvement plan',
  '완료 보고': 'Completion report',
  '[평가 개선] {0}{1}': '[Evaluation improvement] {0}{1}',
  ' {0}등급': ' grade {0}',
  '{0}({1} ~ {2}) 결과 {3}점{4}입니다.\n': '{0} ({1} ~ {2}) result: {3} points{4}.\n',
  ', {0}등급({1})': ', grade {0} ({1})',
  '아래 약점 항목의 원인을 분석하고 시정·재발 방지 대책과 완료 목표일을 담은 개선 계획을 제출해 주세요.':
    'Analyze the root causes of the weak criteria below and submit an improvement plan with corrective and preventive actions and a target completion date.',
  '{0}: {1}점': '{0}: {1} points',
  '{0} 유효': '{0} valid',
  '{0} 기준 확인된 유효 인증서 없음': 'No valid certificate confirmed as of {0}',
  '{0} 보유 ({1}/2)': 'Holds {0} ({1}/2)',
  '보유 인증 없음 (0/2)': 'No certifications held (0/2)',
  품질보증계약: 'Quality assurance agreement',
  '{0} 체결 ({1}/2)': '{0} in effect ({1}/2)',
  '유효한 기본거래·품질보증 계약 없음 (0/2)': 'No valid master or quality assurance agreement (0/2)',
  'RFx {0}건 초대, {1}건 견적 제출': 'Invited to {0} RFx, quoted on {1}',
  '평가 기간에 초대된 RFx 없음': 'No RFx invitations in the evaluation period',
  '개찰된 RFx {0}건 {1}개 품목 (최저가 {2}개)': '{0} RFx opened, {1} items (lowest price on {2})',
  '평가 기간에 개찰된 견적 없음': 'No quotes opened in the evaluation period',
  '납기 라인 {0}개 중 {1}개 정시 입고': '{1} of {0} due lines received on time',
  '평가 기간에 납기인 발주 라인 없음': 'No PO lines due in the evaluation period',
  '입고 {0}건, 수량 {1} 중 불합격 {2}': '{0} receipts, {2} rejected of {1} received',
  '평가 기간 입고 없음': 'No goods receipts in the evaluation period',
  '수입검사 {0}로트 중 합격 {1}로트': '{1} of {0} lots accepted at incoming inspection',
  '평가 기간 수입검사 없음': 'No incoming inspections in the evaluation period',
  '{0} 자가진단 {1}점 ({2}등급)': '{0} self-assessment: {1} points (grade {2})',
  '확정된 ESG 자가진단 없음': 'No finalized ESG self-assessment',
  '평가 항목 키가 중복됩니다: {0}': 'Duplicate criterion key: {0}',
  '{0}: 5점 척도 항목에는 source를 쓰지 않습니다': '{0}: rating (1–5) criteria do not use source',
  '배점 합계가 100이어야 합니다 (현재 {0})': 'The weights must total 100 (currently {0})',
  '등급이 중복됩니다: {0}': 'Duplicate grade: {0}',
  '0점부터 시작하는 가장 낮은 등급이 필요합니다': 'A lowest grade starting at 0 points is required',
  '등급 하한 점수가 겹칩니다': 'Grade minimum scores overlap',
  'CAR 대상 등급이 등급표에 없습니다: {0}': 'A CAR grade is not in the grade table: {0}',
  'RFx 낙찰 (1억 원 미만)': 'RFx award (under KRW 100 million)',
  'RFx 낙찰 (1억 원 이상)': 'RFx award (KRW 100 million or more)',
  '역경매 낙찰 (1억 원 미만)': 'Reverse auction award (under KRW 100 million)',
  '역경매 낙찰 (1억 원 이상)': 'Reverse auction award (KRW 100 million or more)',
  '계약 체결 (1억 원 미만)': 'Contract signing (under KRW 100 million)',
  '계약 체결 (1억 원 이상·금액 없음)': 'Contract signing (KRW 100 million or more, or no amount)',
  '발주 (1억 원 미만)': 'Purchase order (under KRW 100 million)',
  '발주 (1억 원 이상)': 'Purchase order (KRW 100 million or more)',
  '결재 대상 유형을 처리할 수 없습니다: {0}': 'This approval subject type cannot be handled: {0}',
  '결재 요청 {0}: {1} ({2})': 'Approval requested {0}: {1} ({2})',
  "'{0}' 결재선이 설정되지 않았습니다. 관리자에게 문의하세요.":
    "No approval line is set up for '{0}'. Contact your administrator.",
  '금액: {0} {1}\n': 'Amount: {0} {1}\n',
  '사유: {0}\n': 'Reason: {0}\n',
  'Claude 또는 ChatGPT에서 "결재함 보여줘"라고 요청해 확인·결재하세요.':
    'In Claude or ChatGPT, ask "Show my approval inbox" to review and decide.',
  '[결재 요청] {0}': '[Approval request] {0}',
  '[결재 요청·대결] {0}': '[Approval request · delegated] {0}',
  '{0}님의 위임으로 대신 결재할 수 있는 문서입니다.\n\n{1}':
    'You can decide this document on behalf of {0}, who delegated their approvals to you.\n\n{1}',
  '이미 {0}된 문서입니다.': 'This document is already {0}.',
  '결재할 단계가 없습니다.': 'There is no step to decide.',
  '본인이 올린 결재는 결재할 수 없습니다.': 'You cannot decide an approval you submitted yourself.',
  '이미 이 문서의 다른 단계를 결재했습니다. 다음 단계는 다른 결재자가 해야 합니다.':
    'You have already decided another step of this document. The next step must be decided by another approver.',
  '{0} 단계의 결재 권한이 없습니다.': 'You have no approval authority for the {0} step.',
  '이 결재 문서를 볼 권한이 없습니다.': 'You do not have permission to view this approval document.',
  '반려 사유를 입력하세요.': 'Enter a reason for rejecting.',
  ' (최종 승인)': ' (final approval)',
  ' → 다음 단계': ' → next step',
  '결재 승인 {0} {1}{2}': 'Approval approved {0} {1}{2}',
  '결재 반려 {0} {1}{2}': 'Approval rejected {0} {1}{2}',
  '본인이 올린 결재만 회수할 수 있습니다.': 'You can only withdraw approvals you submitted yourself.',
  '결재 회수 {0}': 'Approval withdrawn {0}',
  '[대결 승인] {0}': '[Delegated approval: approved] {0}',
  '[대결 반려] {0}': '[Delegated approval: rejected] {0}',
  '\n의견: {0}': '\nComment: {0}',
  '{0} {1}\n{2}님이 위임에 따라 {3} 단계를 대신 승인했습니다.{4}':
    '{0} {1}\n{2} approved the {3} step on your behalf under your delegation.{4}',
  '{0} {1}\n{2}님이 위임에 따라 {3} 단계를 대신 반려했습니다.{4}':
    '{0} {1}\n{2} rejected the {3} step on your behalf under your delegation.{4}',
  '[결재 승인] {0}': '[Approved] {0}',
  '[결재 반려] {0}': '[Rejected] {0}',
  '{0}님이 {1}님 대신(대결) 최종 승인했습니다.{2}':
    '{0} gave final approval on behalf of {1} (delegated approval).{2}',
  '{0}님이 {1}님 대신(대결) 반려했습니다.{2}': '{0} rejected it on behalf of {1} (delegated approval).{2}',
  '{0}님이 최종 승인했습니다.{1}': '{0} gave final approval.{1}',
  '{0}님이 반려했습니다.{1}': '{0} rejected it.{1}',
  '모든 결재': 'All approvals',
  '위임할 결재자를 알 수 없습니다.': 'The approver to delegate for is unknown.',
  '다른 사람의 결재 권한은 관리자만 위임할 수 있습니다.':
    "Only administrators can delegate another person's approval authority.",
  '결재 권한이 있는 사용자만 위임할 수 있습니다.': 'Only users with approval authority can delegate.',
  '본인에게는 위임할 수 없습니다.': 'You cannot delegate to yourself.',
  '시작일은 오늘 이후여야 합니다.': 'The start date must be today or later.',
  '종료일이 시작일보다 빠릅니다.': 'The end date is earlier than the start date.',
  '위임 기간은 최대 {0}일입니다.': 'A delegation can last at most {0} days.',
  '시작일은 {0}일 이내로 정하세요.': 'The start date must be within {0} days.',
  '알 수 없는 결재 유형: {0}': 'Unknown approval type: {0}',
  결재자: 'Approver',
  '대결자는 활성 상태의 사내 사용자여야 합니다.': 'The delegate must be an active internal user.',
  '{0}님은 결재 권한이 없어 위임할 수 없습니다.': '{0} has no approval authority to delegate.',
  '{0}님은 결재 화면을 쓸 권한(RFx 조회)이 없어 대결자가 될 수 없습니다.':
    '{0} cannot be a delegate without permission to use the approval screens (RFx read).',
  '기간이 겹치는 위임이 이미 있습니다 ({0} ~ {1}). 먼저 취소하세요.':
    'A delegation overlapping this period already exists ({0} ~ {1}). Cancel it first.',
  '결재 위임 {0} → {1} ({2}, {3}){4}': 'Approval delegated {0} → {1} ({2}, {3}){4}',
  ' · 관리자 등록': ' · registered by administrator',
  '[결재 위임] {0}님의 결재를 대신 처리합니다 ({1})':
    '[Approval delegation] You will decide approvals on behalf of {0} ({1})',
  '{0}님이 {1} 동안 결재를 위임했습니다{2}.\n': '{0} has delegated their approvals to you for {1}{2}.\n',
  ' (등록: {0})': ' (registered by {0})',
  '범위: {0}\n사유: {1}\n': 'Scope: {0}\nReason: {1}\n',
  '지금 결재를 기다리는 문서: {0}건\n': 'Documents awaiting approval now: {0}\n',
  '\n기간 중에는 결재함에 대결할 문서가 함께 보입니다. 대결한 결재는 결재선에 위임자와 함께 기록되고 위임자에게 알려집니다.\n':
    '\nDuring the period, documents you can decide as a delegate also appear in your approval inbox. Delegated decisions are recorded in the approval line together with the delegator, who is notified.\n',
  'Claude 또는 ChatGPT에서 "결재함 보여줘"라고 요청하세요.':
    'In Claude or ChatGPT, ask "Show my approval inbox".',
  '[결재 위임] {0}님이 {1}님에게 결재를 위임했습니다 ({2})':
    '[Approval delegation] {0} has delegated your approvals to {1} ({2})',
  '범위: {0}\n사유: {1}\n\n위임 중에도 직접 결재할 수 있습니다. 위임을 끝내려면 결재함의 [결재 위임]에서 취소하세요.':
    'Scope: {0}\nReason: {1}\n\nYou can still decide approvals yourself during the delegation. To end it, cancel it under [Approval delegation] in the approval inbox.',
  '이 위임을 취소할 권한이 없습니다.': 'You do not have permission to cancel this delegation.',
  '이미 {0}된 위임입니다.': 'This delegation is already {0}.',
  '결재 위임 취소 {0} → {1} ({2})': 'Approval delegation cancelled {0} → {1} ({2})',
  '결재 위임 종료 {0} → {1} ({2})': 'Approval delegation ended {0} → {1} ({2})',
  '[결재 위임 취소] {0} → {1} ({2})': '[Approval delegation cancelled] {0} → {1} ({2})',
  '[결재 위임 종료] {0} → {1} ({2})': '[Approval delegation ended] {0} → {1} ({2})',
  '{0}님이 위임을 취소했습니다. 이 위임으로 처리된 결재 {1}건은 그대로 유효합니다.':
    '{0} has cancelled the delegation. The {1} approvals decided under it remain valid.',
  '{0}님이 위임을 종료했습니다. 이 위임으로 처리된 결재 {1}건은 그대로 유효합니다.':
    '{0} has ended the delegation. The {1} approvals decided under it remain valid.',
  '권한이 없습니다 (admin:users)': 'Permission denied (admin:users)',
  '기타 {0}개': '{0} others',
  '{0}는 기준 통화라 환율이 필요 없습니다.': '{0} is the base currency and needs no exchange rate.',
  '환율 {0} {1}부터 {2}원': 'Exchange rate {0} from {1}: KRW {2}',
  '환율 삭제 {0} {1} ({2}원)': 'Exchange rate deleted {0} {1} (KRW {2})',
  '품목 미지정': 'No item',
  미분류: 'Uncategorized',
  '담당 미지정': 'No buyer assigned',
  '시작일({0})이 종료일({1})보다 늦습니다.': 'The start date ({0}) is later than the end date ({1}).',
  '분석 기간은 3년 이내로 지정하세요.': 'Specify an analysis period of 3 years or less.',
  '{0} "{1}"의 개선 계획 제출 기한({2})이 {3}일 지났습니다. 즉시 제출해 주세요.\n{4}':
    'The improvement plan for {0} "{1}" was due {2} and is {3} days overdue. Please submit it immediately.\n{4}',
  '{0} "{1}"의 개선 완료 보고 기한({2})이 {3}일 지났습니다. 즉시 제출해 주세요.\n{4}':
    'The completion report for {0} "{1}" was due {2} and is {3} days overdue. Please submit it immediately.\n{4}',
  '{0} "{1}": 협력사의 개선 계획 제출이 기한({2})을 {3}일 넘겼습니다.':
    '{0} "{1}": the supplier\'s improvement plan is {3} days past its deadline ({2}).',
  '{0} "{1}": 협력사의 개선 완료 보고이 기한({2})을 {3}일 넘겼습니다.':
    '{0} "{1}": the supplier\'s completion report is {3} days past its deadline ({2}).',
  '{0} "{1}"의 개선 계획 제출 기한은 {2}입니다.\n{3}': 'The improvement plan for {0} "{1}" is due {2}.\n{3}',
  '{0} "{1}"의 개선 완료 보고 기한은 {2}입니다.\n{3}': 'The completion report for {0} "{1}" is due {2}.\n{3}',
};
