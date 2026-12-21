import type { Catalog } from '@zaidentia/shared/i18n';

/** English for the MCP tools (risk, quality, RFx, orders, onboarding, imports, prices, notifications) and the to-do, notification and onboarding services. */
export const en: Catalog = {
  ' (이전 {0})': ' (previously {0})',
  '{0} {1} — {2} {3}점{4}{5}{6}': '{0} {1} — {2} {3} points{4}{5}{6}',
  ' · 이벤트 {0}건': ' · events: {0}',
  '데이터 없음': 'No data',
  '  계산 {0}': '  Calculated {0}',
  '영향: {0}': 'Impact: {0}',
  '대응: {0}': 'Response: {0}',
  '출처: {0}': 'Source: {0}',
  '경과:\n{0}': 'Progress:\n{0}',
  '[종결]은 사용자가 화면에서 누릅니다.': 'The user clicks [Close] in the view.',
  '{0}년 매출 {1} · 영업이익 {2} (백만원) · 부채비율 {3} · 유동비율 {4} · 영업이익률 {5}{6}':
    'FY{0} revenue {1} · operating profit {2} (KRW millions) · debt ratio {3} · current ratio {4} · operating margin {5}{6}',
  ' · 신용등급 {0}{1}': ' · credit rating {0}{1}',
  '{0} {1} · {2} · {3} v{4} · 대상 {5} / 제출 {6} / 확정 {7}{8}{9}{10}{11} · campaignId={12}':
    '{0} {1} · {2} · {3} v{4} · targeted {5} / submitted {6} / accepted {7}{8}{9}{10}{11} · campaignId={12}',
  ' / 보완 {0}': ' / returned {0}',
  ' / 미응답 마감 {0}': ' / closed without response {0}',
  '공급 리스크 현황': 'Supply risk overview',
  '협력사 리스크 등급 분포, 리스크가 높은 협력사, 최근 등급 상승, 진행중인 리스크 이벤트, 단일 공급원 품목, ESG 자가진단 진행 상황을 한눈에 보여줍니다.':
    'Shows at a glance the supplier risk level distribution, high-risk suppliers, recent level increases, open risk events, single-source items and ESG self-assessment progress.',
  '평가 협력사 {0}곳 — 심각 {1} · 높음 {2} · 보통 {3} · 낮음 {4}':
    'Suppliers scored: {0} — critical {1} · high {2} · medium {3} · low {4}',
  '리스크 상위:\n{0}': 'Top risks:\n{0}',
  '최근 30일 등급 상승:\n{0}': 'Level increases in the last 30 days:\n{0}',
  '진행중 리스크 이벤트: {0}': 'Open risk events: {0}',
  '단일 공급원 품목 {0}개 (공급원 리스크 높음 이상 {1}개)':
    'Single-source items: {0} (supplier risk high or above: {1})',
  '진행중 ESG 자가진단: {0}': 'ESG self-assessments in progress: {0}',
  '{0} 제출 {1}/{2}{3}': '{0} submitted {1}/{2}{3}',
  ' (검토 대기 {0})': ' ({0} awaiting review)',
  '진행중 ESG 자가진단 없음': 'No ESG self-assessments in progress',
  'ESG 확정 협력사 {0}곳 평균 {1}점': 'ESG-accepted suppliers: {0}, average {1} points',
  '협력사 리스크 목록': 'Supplier risk list',
  '협력사를 리스크 점수(0~100, 높을수록 위험) 순으로 보여줍니다. levels로 등급 필터, dimension(financial 재무, supply 공급 집중, performance 품질·납기, compliance 컴플라이언스·ESG, events 리스크 이벤트)을 주면 그 영역 점수 순.':
    "Lists suppliers by risk score (0–100, higher is riskier). Filter by level with levels; give dimension (financial, supply = supply concentration, performance = quality and delivery, compliance = compliance and ESG, events = risk events) to sort by that dimension's score.",
  '협력사 {0}곳:\n{1}': 'Suppliers: {0}\n{1}',
  '해당하는 협력사가 없습니다. 리스크 점수는 승인·거래정지 협력사에 대해 6시간마다 계산됩니다.':
    'No matching suppliers. Risk scores are calculated every 6 hours for approved and suspended suppliers.',
  '협력사 리스크 보기': 'Supplier risk detail',
  '협력사 한 곳의 리스크 점수와 영역별 근거, 리스크 이벤트, 재무 정보, 단일 공급원 품목, ESG 자가진단 결과, 분쟁광물 신고를 보여줍니다.':
    "Shows one supplier's risk score with the basis for each dimension, risk events, financials, single-source items, ESG self-assessment results and conflict minerals declaration.",
  '진행중 이벤트:\n{0}': 'Open events:\n{0}',
  '재무:\n{0}': 'Financials:\n{0}',
  '단일 공급원 품목: {0}': 'Single-source items: {0}',
  ' {0}점 {1}': ' {0} points {1}',
  '리스크 다시 계산': 'Recalculate risk',
  '협력사 리스크 점수를 지금 다시 계산합니다 (평소 6시간마다 자동). supplier를 생략하면 전체를 계산합니다.':
    'Recalculates supplier risk scores now (normally automatic every 6 hours). Omit supplier to recalculate all.',
  '다시 계산했습니다:\n{0}': 'Recalculated:\n{0}',
  '협력사 {0}곳을 다시 계산했습니다 (등급 변동 {1}곳).': 'Recalculated {0} suppliers ({1} level changes).',
  '단일 공급원 품목': 'Single-source items',
  'AVL에 승인(조건부 포함)된 공급원이 하나뿐인 사용중 품목을 공급원의 리스크 점수 순으로 보여줍니다. riskyOnly=true면 공급원이 리스크 높음·심각인 품목만.':
    "Lists active items with only one approved (including conditionally approved) source on the AVL, ordered by the source's risk score. riskyOnly=true returns only items whose source is high or critical risk.",
  '단일 공급원 품목 {0}개:\n{1}\n대체 공급원 발굴은 RFx(rfx_create)나 AVL 등록(avl_upsert)으로 진행하세요.':
    'Single-source items: {0}\n{1}\nTo develop alternative sources, use an RFx (rfx_create) or an AVL entry (avl_upsert).',
  ' · 리스크 {0} {1}': ' · risk {0} {1}',
  '단일 공급원 품목이 없습니다.': 'No single-source items.',
  '리스크 이벤트 목록': 'Risk events',
  '협력사 리스크 이벤트(재해, 부도·회생, 제재, 품질 사고 등)를 보여줍니다. open=true면 대응중·모니터링만.':
    'Lists supplier risk events (disasters, bankruptcy/restructuring, sanctions, quality incidents, etc.). open=true returns only those being handled or monitored.',
  '리스크 이벤트 {0}건:\n{1}': 'Risk events: {0}\n{1}',
  '해당하는 리스크 이벤트가 없습니다.': 'No matching risk events.',
  '리스크 이벤트 등록': 'Record risk event',
  '협력사에 생긴 리스크 이벤트를 기록하고 리스크 점수를 바로 다시 계산합니다. 뉴스·협력사 통보·내부 확인 내용을 사용자가 알려주면 등록하세요. 등급이 높음 이상으로 오르면 리스크 관리자에게 메일이 갑니다.':
    'Records a risk event at a supplier and immediately recalculates its risk score. Use it when the user reports news, a supplier notice or an internal finding. If the level rises to high or above, risk managers are e-mailed.',
  '등록했습니다: {0}{1}': 'Recorded: {0}{1}',
  '\n{0} 리스크: {1} {2}점': '\n{0} risk: {1} {2} points',
  '리스크 이벤트 갱신': 'Update risk event',
  '리스크 이벤트의 심각도·상태(open 대응중, monitoring 모니터링)·영향·대응 계획을 고치거나 경과 메모(note)를 남깁니다. 종결은 화면에서 합니다.':
    "Changes a risk event's severity, status (open = being handled, monitoring), impact and response plan, or adds a progress note (note). Closing is done in the view.",
  '갱신했습니다: ': 'Updated: ',
  '리스크 이벤트 종결': 'Close risk event',
  '리스크 이벤트를 종결하고 리스크 점수를 다시 계산합니다. 화면에서 실행합니다.':
    'Closes a risk event and recalculates the risk score. Run from the view.',
  '협력사 재무 정보': 'Supplier financials',
  '협력사 재무 정보를 보여줍니다. 협력사를 생략하면 전체 협력사의 최근 회계연도 재무 목록(검색 q, 등록 여부 coverage, 페이지)을, 협력사를 주면 그 협력사의 연도별 재무와 부채비율·유동비율·영업이익률·신용등급을 보여줍니다.':
    "Shows supplier financials. Without a supplier it lists every supplier's latest fiscal year (search q, coverage, page); given a supplier it shows that supplier's financials by year with debt ratio, current ratio, operating margin and credit rating.",
  '재무 정보 없음': 'no financials',
  '협력사 재무 {0}곳 ({1}쪽):': 'Supplier financials, {0} suppliers (page {1}):',
  '조건에 맞는 협력사가 없습니다.': 'No suppliers match.',
  '{0} 재무:\n{1}': '{0} financials:\n{1}',
  '{0}의 재무 정보가 없습니다. 감사보고서·DART 수치를 알려주시면 등록합니다 (risk_financial_set).':
    'No financial data for {0}. Provide figures from audit reports or DART and they will be recorded (risk_financial_set).',
  '재무 정보 등록': 'Record financials',
  '협력사의 회계연도 재무제표 요약을 등록하거나 고칩니다 (금액 단위: 백만원). 매출·영업이익·자산·부채·유동자산·유동부채와 신용등급을 넣으면 재무 리스크가 계산됩니다. 사용자가 준 감사보고서·DART 자료의 수치만 쓰고 추정하지 마세요.':
    "Records or corrects a supplier's financial statement summary for a fiscal year (amounts in KRW millions). Entering revenue, operating profit, assets, liabilities, current assets, current liabilities and credit rating calculates the financial risk. Use only figures from audit reports or DART data the user provides; do not estimate.",
  '저장했습니다: {0} {1}{2}': 'Saved: {0} {1}{2}',
  '\n재무 리스크 {0}점 · 종합 {1} {2}점': '\nFinancial risk {0} points · overall {1} {2} points',
  'ESG 설문지 목록': 'ESG questionnaires',
  'ESG 자가진단 설문지(최신 버전)를 보여줍니다. 기본으로 표준 설문 STD-ESG가 있습니다.':
    'Lists ESG self-assessment questionnaires (latest versions). The standard questionnaire STD-ESG is available by default.',
  'ESG 설문지:\n{0}': 'ESG questionnaires:\n{0}',
  '  {0} v{1} {2} — {3}문항 {4}점{5}{6} · 발송 {7}회':
    '  {0} v{1} {2} — {3} questions, {4} points{5}{6} · sent {7} times',
  ' · 분쟁광물 포함': ' · includes conflict minerals',
  '등록된 ESG 설문지가 없습니다.': 'No ESG questionnaires.',
  'ESG 설문지 보기': 'ESG questionnaire detail',
  'ESG 설문지의 문항, 배점, 증빙 요구를 보여줍니다. version을 생략하면 최신 버전.':
    "Shows an ESG questionnaire's questions, points and evidence requirements. Omit version for the latest.",
  '{0} v{1} {2} ({3}문항, {4}점{5})\n{6}': '{0} v{1} {2} ({3} questions, {4} points{5})\n{6}',
  ', 분쟁광물 신고 포함': ', includes conflict minerals declaration',
  ' {0}점': ' {0} points',
  ' · 증빙 {0}': ' · evidence {0}',
  'ESG 설문지 저장': 'Save ESG questionnaire',
  'ESG 설문지를 만들거나 고칩니다. 이미 발송에 쓰인 버전은 보존되고 새 버전이 만들어집니다. 문항: key, section(environment|social|governance), text, type(yes_no|choice|number|text), points(배점), yesIsGood, options(choice 보기와 점수), evidence(none|optional|on_yes|required). 점수는 받은 점수 합 ÷ 배점 합 × 100입니다.':
    'Creates or edits an ESG questionnaire. Versions already used in a campaign are kept and a new version is created. Questions: key, section (environment|social|governance), text, type (yes_no|choice|number|text), points, yesIsGood, options (choices and their scores for choice), evidence (none|optional|on_yes|required). The score is points earned ÷ total points × 100.',
  'ESG 설문지 {0} {1}: {2} ({3}문항, {4}점)': 'ESG questionnaire {0} {1}: {2} ({3} questions, {4} points)',
  'ESG 자가진단 캠페인': 'ESG self-assessment campaigns',
  'ESG 자가진단 캠페인(협력사에 설문을 보낸 회차)과 응답 진행률을 보여줍니다.':
    'Lists ESG self-assessment campaigns (rounds in which the questionnaire was sent to suppliers) and their response progress.',
  'ESG 캠페인 {0}개:\n{1}': 'ESG campaigns: {0}\n{1}',
  'ESG 자가진단 캠페인이 없습니다. esg_campaign_create로 만드세요.':
    'No ESG self-assessment campaigns. Create one with esg_campaign_create.',
  'ESG 캠페인 보기': 'ESG campaign detail',
  '캠페인의 협력사별 응답 상태·점수·등급과 분쟁광물 신고 요약을 보여줍니다.':
    "Shows each supplier's response status, score and rating in a campaign, and a conflict minerals declaration summary.",
  '[마감]': '[Close]',
  '[취소]': '[Cancel]',
  '[응답 검토]': '[Review responses]',
  ' · 포털 계정 없음': ' · no portal account',
  '\n{0}은(는) 사용자가 화면에서 누릅니다.': '\nThe user clicks {0} in the view.',
  'ESG 캠페인 작성': 'Create ESG campaign',
  'ESG 자가진단 캠페인을 작성합니다 (작성중 상태, 아직 발송 안 함). questionnaire는 설문지 코드(기본 STD-ESG), suppliers 또는 allApproved=true로 대상 지정. 발송은 사용자가 화면에서 합니다.':
    'Creates an ESG self-assessment campaign (draft, not sent yet). questionnaire is the questionnaire code (default STD-ESG); set targets with suppliers or allApproved=true. The user sends it from the view.',
  '작성했습니다: {0}{1}\n[발송]은 사용자가 화면에서 누릅니다.':
    'Created: {0}{1}\nThe user clicks [Send] in the view.',
  '\n포털 계정이 없는 협력사(응답 불가): {0}': '\nSuppliers without a portal account (cannot respond): {0}',
  'ESG 캠페인 수정': 'Update ESG campaign',
  '작성중·진행중 캠페인의 이름, 기한, 안내문, 대상 협력사를 고칩니다. 진행중 캠페인에 협력사를 추가하면 그 협력사에 요청 메일이 바로 나갑니다. 응답을 시작한 협력사는 뺄 수 없습니다.':
    'Changes the name, due date, instructions and target suppliers of a draft or running campaign. Suppliers added to a running campaign are e-mailed the request at once. Suppliers that have started responding cannot be removed.',
  '수정했습니다: {0}': 'Updated: {0}',
  'ESG 캠페인 발송': 'Send ESG campaign',
  '대상 협력사에 ESG 자가진단 요청 메일을 보내고 포털 응답을 엽니다. 화면에서 실행합니다.':
    'E-mails the ESG self-assessment request to the target suppliers and opens responses in the portal. Run from the view.',
  '발송했습니다: {0}': 'Sent: {0}',
  'ESG 캠페인 마감': 'Close ESG campaign',
  '캠페인을 마감합니다. 미제출 응답은 기한 마감 처리되어 컴플라이언스 리스크에 반영됩니다. 화면에서 실행합니다.':
    'Closes the campaign. Unsubmitted responses are closed as past due and count toward compliance risk. Run from the view.',
  '마감했습니다: {0}': 'Closed: {0}',
  'ESG 캠페인 취소': 'Cancel ESG campaign',
  '캠페인을 취소합니다. 진행중이면 협력사에 취소 메일이 갑니다. 화면에서 실행합니다.':
    'Cancels the campaign. If it is running, suppliers are e-mailed the cancellation. Run from the view.',
  '취소했습니다: {0}': 'Cancelled: {0}',
  'ESG 응답 보기': 'ESG response detail',
  '협력사의 ESG 자가진단 응답(문항별 답·점수·증빙), 분쟁광물 제련소 신고를 보여줍니다.':
    "Shows a supplier's ESG self-assessment response (answers, scores and evidence per question) and conflict minerals smelter declaration.",
  ' · {0}점 {1}등급': ' · {0} points, rating {1}',
  ' · 작성중 {0}점': ' · draft {0} points',
  '(미응답)': '(no answer)',
  예: 'Yes',
  아니오: 'No',
  '분쟁광물: {0} · 제련소 {1}곳 ({2})': 'Conflict minerals: {0} · smelters: {1} ({2})',
  '사용 안 함': 'Not used',
  '[확정]/[보완 요청]은 사용자가 화면에서 누릅니다.':
    'The user clicks [Accept]/[Request revision] in the view.',
  'ESG 응답 확정·보완 요청': 'Accept ESG response / request revision',
  '제출된 ESG 응답을 확정하거나 보완을 요청합니다. 확정하면 리스크 점수에 반영됩니다. 화면에서 실행합니다.':
    'Accepts a submitted ESG response or requests a revision. Accepted responses count toward the risk score. Run from the view.',
  ' ({0}점 {1})': ' ({0} points {1})',
  'ESG 증빙 열기': 'Open ESG evidence',
  '협력사가 올린 ESG 증빙 파일의 다운로드 링크(5분 유효)를 만듭니다.':
    'Creates a download link (valid for 5 minutes) for an ESG evidence file uploaded by a supplier.',
  '분쟁광물 보고서': 'Conflict minerals report',
  '협력사가 신고한 분쟁광물(주석·탄탈럼·텅스텐·금, 코발트·운모) 사용 여부와 제련소 RMAP 상태를 모아 보여줍니다. issuesOnly=true면 미참여·부적합·확인 불가 제련소나 신고 누락이 있는 것만. 고객 CMRT/EMRT 회신 준비에 씁니다.':
    "Aggregates suppliers' declared use of conflict minerals (tin, tantalum, tungsten, gold; cobalt, mica) and the RMAP status of their smelters. issuesOnly=true returns only non-participating, non-conformant or unverifiable smelters and missing declarations. Use it to prepare customer CMRT/EMRT replies.",
  '분쟁광물 신고 대상 협력사 {0}곳 · 신고 {1}곳 · 문제 {2}곳 · 제련소 {3}곳 ({4})':
    'Suppliers subject to conflict minerals declaration: {0} · declared {1} · with issues {2} · smelters {3} ({4})',
  '  제련소 {0}{1} {2} — {3} · {4}': '  Smelter {0}{1} {2} — {3} · {4}',
  '샘플 {0}개 Ac {1}': 'sample {0}, Ac {1}',
  '{0} {1}{2} — {3}{4} · 항목 {5}개 · 개정 {6}{7}':
    '{0} {1}{2} — {3}{4} · {5} characteristics · revision {6}{7}',
  ' ({0} 전용)': ' ({0} only)',
  ' (공통)': ' (all suppliers)',
  ' · 치명': ' · critical',
  '{0} {1} · {2} {3} {4} {5} {6}{7} · {8}-{9} 입고 {10}{11} · 샘플 {12} Ac {13}{14}{15} · lotId={16}':
    '{0} {1} · {2} {3} {4} {5} {6}{7} · {8}-{9} received {10}{11} · sample {12} Ac {13}{14}{15} · lotId={16}',
  ' ({0}일 대기)': ' (waiting {0} days)',
  ' · 불량 {0}': ' · defects {0}',
  ' (치명)': ' (critical)',
  ': {0}개 중 불량 {1}': ': {1} defects of {0} inspected',
  '[검사 결과 입력]은 사용자가 화면에서 합니다.': 'The user enters [Inspection results] in the view.',
  ' · 처분 {0}': ' · disposition {0}',
  ' · 처분 전': ' · not yet dispositioned',
  ' · 협력사 이의': ' · disputed by supplier',
  ' · 협력사 확인': ' · acknowledged by supplier',
  '대상 {0} / 불량 {1}': 'Affected {0} / defective {1}',
  '처분: {0}{1} — {2}': 'Disposition: {0}{1} — {2}',
  ' (불합격 처리 {0})': ' (rejected {0})',
  '비용 청구: {0} {1}': 'Cost claim: {0} {1}',
  '협력사 의견: {0}': 'Supplier comment: {0}',
  '첨부: {0}': 'Attachments: {0}',
  '[처분]': '[Disposition]',
  '[협력사 통보]': '[Notify supplier]',
  '[종결]': '[Close]',
  '{0} {1}{2} · {3} {4} {5} · {6} · {7} · 요소 {8}/{9} 승인{10}{11}{12} · ppapId={13}':
    '{0} {1}{2} · {3} {4} {5} · {6} · {7} · elements {8}/{9} approved{10}{11}{12} · ppapId={13}',
  ' ({0}일 초과)': ' ({0} days overdue)',
  ' · 임시 승인 ~{0}': ' · interim approval until {0}',
  ' · 파일 {0}': ' · files {0}',
  '[협력사에 요청]': '[Request from supplier]',
  '[판정]': '[Decide]',
  '수입검사 기준 목록': 'Incoming inspection plans',
  '품목별 수입검사 기준(샘플링 방식, AQL, 검사 항목)을 보여줍니다.':
    'Lists incoming inspection plans per item (sampling method, AQL, characteristics).',
  '수입검사 기준 {0}개:\n{1}': 'Incoming inspection plans: {0}\n{1}',
  '등록된 수입검사 기준이 없습니다. 기준이 없는 품목은 입고 즉시 합격으로 처리됩니다.':
    'No incoming inspection plans. Items without a plan are accepted on receipt.',
  '수입검사 기준 보기': 'Incoming inspection plan detail',
  '품목(과 협력사)에 적용되는 수입검사 기준을 보여줍니다. 협력사 전용 기준이 공통 기준보다 우선합니다.':
    'Shows the incoming inspection plan that applies to an item (and supplier). A supplier-specific plan takes precedence over the common plan.',
  '{0}에 적용 기준: {1}': 'Plan applied to {0}: {1}',
  '적용 기준: {0}': 'Applied plan: {0}',
  '{0} {1}에는 수입검사 기준이 없습니다 (입고 즉시 합격).':
    '{0} {1} has no incoming inspection plan (accepted on receipt).',
  '수입검사 기준 저장': 'Save incoming inspection plan',
  '품목의 수입검사 기준을 만들거나 개정합니다. mode: aql(ISO 2859-1 일반 검사 수준 II, 보통 1회 샘플링 — aql 지정), fixed(sampleSize, acceptNo), full(전수), skip(무검사). supplier를 주면 그 협력사 전용 기준. characteristics: 검사 항목(name, kind measure|attribute, lsl/usl/unit, critical). 치명 항목에 불량이 하나라도 있으면 불합격입니다.':
    "Creates or revises an item's incoming inspection plan. mode: aql (ISO 2859-1 general inspection level II, normal single sampling — give aql), fixed (sampleSize, acceptNo), full (100% inspection), skip (no inspection). Give supplier for a supplier-specific plan. characteristics: inspection characteristics (name, kind measure|attribute, lsl/usl/unit, critical). A single defect on a critical characteristic rejects the lot.",
  '저장했습니다: {0}': 'Saved: {0}',
  '샘플링 계산': 'Calculate sampling',
  '로트 크기와 AQL로 ISO 2859-1(일반 검사 수준 II, 보통 1회) 샘플 크기와 합격·불합격 판정 개수를 계산합니다.':
    'Calculates the ISO 2859-1 (general inspection level II, normal single sampling) sample size and accept/reject numbers from the lot size and AQL.',
  '로트 {0}, {1}': 'Lot {0}, {1}',
  '수입검사 로트': 'Incoming inspection lots',
  '입고 시 자동으로 만들어진 수입검사 로트 전체 목록입니다. 모든 조건은 선택이며, 조건 없이 부르면 전체 협력사의 로트를 보여줍니다 — 협력사를 묻지 말고 먼저 전체를 보여주세요. statuses=["pending"]면 검사 대기만 (오래된 순). q로 로트번호·LOT·협력사·품목 검색, supplier·item·from·to로 좁힙니다. 로트 한 건의 세부 현황은 inspection_get. 검사 기준이 있는 품목만 로트가 생깁니다.':
    'Lists all incoming inspection lots created automatically on receipt. Every filter is optional: called without one it returns lots of all suppliers, so show the full list first instead of asking for a supplier. statuses=["pending"] returns only lots awaiting inspection (oldest first). q searches lot number, LOT, supplier and item; supplier, item, from and to narrow the list. For one lot in detail use inspection_get. Lots are created only for items with an inspection plan.',
  '검사 로트 {0}개:\n{1}': 'Inspection lots: {0}\n{1}',
  '해당하는 검사 로트가 없습니다.': 'No matching inspection lots.',
  '검사 로트 보기': 'Inspection lot detail',
  '검사 로트 한 건의 세부 현황(샘플링 계획, 검사 항목, 항목별 결과, 판정, 부적합)을 보여줍니다. lotId에 id 또는 로트번호(IL-2026-00001)를 줍니다.':
    'Shows one inspection lot in detail (sampling plan, characteristics, results per characteristic, decision, nonconformance). lotId takes the id or the lot number (IL-2026-00001).',
  '검사 결과 입력': 'Enter inspection results',
  '검사 항목별 검사 수량·불량 수·측정값을 기록하고 로트를 판정합니다. 불합격이면 부적합 보고서가 자동으로 열립니다. 화면에서 실행합니다.':
    'Records the quantity inspected, defects and measurements per characteristic and decides the lot. A rejected lot opens a nonconformance report automatically. Run from the view.',
  '합격 판정했습니다: ': 'Accepted the lot: ',
  '불합격 판정했습니다: ': 'Rejected the lot: ',
  '부적합 보고서 목록': 'Nonconformance reports',
  '부적합 보고서(NCR)를 보여줍니다. open=true면 처리중·협력사 통보 상태만. source로 수입검사/공정/고객 클레임 구분.':
    'Lists nonconformance reports (NCR). open=true returns only those in progress or notified to the supplier. source distinguishes incoming inspection, process and customer complaint.',
  '부적합 보고서 {0}건:\n{1}': 'Nonconformance reports: {0}\n{1}',
  '해당하는 부적합 보고서가 없습니다.': 'No matching nonconformance reports.',
  '부적합 보고서 보기': 'Nonconformance report detail',
  '부적합 내용, 검사 결과, 처분, 협력사 확인, 연결된 8D 시정조치를 보여줍니다.':
    'Shows the nonconformance, inspection results, disposition, supplier acknowledgement and the linked 8D corrective action.',
  '부적합 보고서 작성': 'Create nonconformance report',
  '공정 불량·고객 클레임 등 수입검사 밖에서 발견한 부적합을 기록합니다 (수입검사 불합격은 자동 생성). 협력사 통보는 사용자가 화면에서 합니다.':
    'Records a nonconformance found outside incoming inspection, such as a process defect or customer complaint (incoming inspection rejections are created automatically). The user notifies the supplier from the view.',
  '부적합 보고서를 만들었습니다: ': 'Created the nonconformance report: ',
  '부적합 보고서 수정': 'Update nonconformance report',
  '부적합 내용, 불량 수량, 비용 청구(claimAmount)를 고칩니다.':
    'Changes the nonconformance description, defective quantity and cost claim (claimAmount).',
  '부적합 처분': 'Disposition nonconformance',
  '부적합품 처분을 정합니다: return(반품), sort(선별 — rejectedQty), rework(수리), use_as_is(특채), scrap(폐기). 수입검사 로트는 반품·폐기·선별 불량 수량이 발주의 불합격 수량으로 옮겨집니다. 화면에서 실행합니다.':
    "Sets the disposition of nonconforming parts: return, sort (rejectedQty), rework, use_as_is (concession), scrap. For incoming inspection lots, returned, scrapped and sorted-out defective quantities move to the PO's rejected quantity. Run from the view.",
  '처분했습니다: ': 'Dispositioned: ',
  '부적합 보고서를 협력사 포털로 보냅니다. request8d면 8D 시정조치 요구도 함께 발행합니다. 화면에서 실행합니다.':
    'Sends the nonconformance report to the supplier portal. With request8d, also issues an 8D corrective action request. Run from the view.',
  '협력사에 통보했습니다: ': 'Notified the supplier: ',
  '부적합 종결': 'Close nonconformance',
  '처분과 8D 시정조치가 끝난 부적합 보고서를 종결합니다. 화면에서 실행합니다.':
    'Closes a nonconformance report whose disposition and 8D corrective action are complete. Run from the view.',
  '부적합 취소': 'Cancel nonconformance',
  '잘못 만든 부적합 보고서를 취소합니다 (수입검사 불합격 보고서는 취소할 수 없음). 화면에서 실행합니다.':
    'Cancels a nonconformance report created by mistake (reports from incoming inspection rejections cannot be cancelled). Run from the view.',
  '부적합 사진·자료 첨부': 'Attach photos/data to nonconformance',
  '불량 사진이나 측정 자료(PDF, PNG, JPG, XLSX)를 첨부합니다. 화면에서 실행합니다.':
    'Attaches defect photos or measurement data (PDF, PNG, JPG, XLSX). Run from the view.',
  '{0}을(를) 첨부했습니다: ': 'Attached {0}: ',
  '부적합 첨부 열기': 'Open nonconformance attachment',
  '부적합 보고서 첨부 파일의 다운로드 링크(5분 유효)를 만듭니다.':
    'Creates a download link (valid for 5 minutes) for a nonconformance report attachment.',
  'PPAP 목록': 'PPAP list',
  '초도품 승인(PPAP) 요청을 보여줍니다. open=true면 진행 중만 (제출됨 → 요청됨 → 작성중 → 임시 승인 순).':
    'Lists PPAP (production part approval) requests. open=true returns only those in progress (submitted → requested → draft → interim approval).',
  'PPAP {0}건:\n{1}': 'PPAP: {0}\n{1}',
  '해당하는 PPAP가 없습니다.': 'No matching PPAPs.',
  'PPAP 보기': 'PPAP detail',
  'PPAP의 요소별 제출 자료와 판정, 차수별 검토 이력, 품목 AVL 상태를 보여줍니다.':
    "Shows a PPAP's submitted documents and decisions per element, review history by round and the item's AVL status.",
  'PPAP 작성': 'Create PPAP',
  'PPAP 요청 초안을 만듭니다. level 1~5 (기본 3: 18개 요소 중 14개, 실물 제외), elements로 요소 직접 지정 가능 (18 부품 제출 보증서는 항상 포함). 협력사 요청은 사용자가 화면에서 보냅니다.':
    'Creates a draft PPAP request. level 1–5 (default 3: 14 of the 18 elements, excluding the sample parts); elements can be specified directly (element 18, Part Submission Warrant, is always included). The user sends the request to the supplier from the view.',
  'PPAP 초안을 만들었습니다: ': 'Created the PPAP draft: ',
  'PPAP 수정': 'Update PPAP',
  'PPAP의 수준·요소(요청 전), 기한·도면 개정·요구사항을 고칩니다.':
    "Changes a PPAP's level and elements (before it is requested), due date, drawing revision and requirements.",
  'PPAP 요청 발송': 'Send PPAP request',
  'PPAP 요청을 협력사 포털로 보냅니다 (기한 기본 21일). 화면에서 실행합니다.':
    'Sends the PPAP request to the supplier portal (due in 21 days by default). Run from the view.',
  '협력사에 요청했습니다: ': 'Requested from the supplier: ',
  'PPAP 판정': 'Decide PPAP',
  '제출된 PPAP를 요소별로 판정합니다: approved(전 요소 승인 → AVL 승인), interim(임시 승인, interimUntil까지 AVL 조건부), rejected(보완 요청 → 다음 차수). 화면에서 실행합니다.':
    'Decides a submitted PPAP per element: approved (all elements approved → AVL approved), interim (interim approval; AVL conditional until interimUntil), rejected (revision requested → next round). Run from the view.',
  승인했습니다: 'Approved',
  '임시 승인했습니다': 'Granted interim approval',
  '보완을 요청했습니다': 'Requested a revision',
  'PPAP 취소': 'Cancel PPAP',
  'PPAP 요청을 취소합니다. 화면에서 실행합니다.': 'Cancels the PPAP request. Run from the view.',
  'PPAP 자료 열기': 'Open PPAP document',
  '협력사가 제출한 PPAP 자료의 다운로드 링크(5분 유효)를 만듭니다.':
    'Creates a download link (valid for 5 minutes) for a PPAP document submitted by the supplier.',
  '{0}{1} [{2}] {3} — {4}{5}, 마감 {6} · rfxId={7}': '{0}{1} [{2}] {3} — {4}{5}, due {6} · rfxId={7}',
  ' (목표 {0})': ' (target {0})',
  '협력사 {0}곳: {1}': 'Suppliers ({0}): {1}',
  '발송은 사용자가 화면에서 [발송]을 눌러야 합니다.': 'To send it, the user must click [Send] in the view.',
  '밀봉 견적: 개찰 전에는 가격을 볼 수 없습니다.': 'Sealed bids: prices are hidden until bid opening.',
  '지금 개찰할 수 있습니다 (화면의 [개찰], rfx:open 권한).':
    'Bids can be opened now ([Open bids] in the view, rfx:open permission).',
  '답변하지 않은 협력사 질문 {0}건이 있습니다.': 'There are {0} unanswered supplier questions.',
  '원가 내역: {0}': 'Cost breakdown: {0}',
  '/{0}일': '/{0} days',
  '/일회성 {0}': '/one-time {0}',
  ' (목표대비 {0}{1}%)': ' (vs target {0}{1}%)',
  ' (적정원가대비 {0}{1}%)': ' (vs should-cost {0}{1}%)',
  ' [원가내역]': ' [cost breakdown]',
  '현재 단가 {0}({1})': 'Current price {0} ({1})',
  '적정 원가 {0}': 'Should-cost {0}',
  '응찰 없음': 'No bids',
  '{0} 견적 비교 ({1}차 개찰분, {2}). 총소유비용(TCO)=단가×max(수량,MOQ)+일회성 비용 기준 순위:':
    '{0} quote comparison (opened rounds {1}, {2}). Ranked by total cost of ownership (TCO) = unit price × max(qty, MOQ) + one-time costs:',
  '협력사별 합계: {0}': 'Totals by supplier: {0}',
  '{0}[supplierId={1}] {2} ({3}/{4}라인)': '{0}[supplierId={1}] {2} ({3}/{4} lines)',
  '라인별 최저 조합: {0}{1}': 'Lowest per-line combination: {0}{1}',
  ' · 단일 협력사 최저: {0} {1}': ' · lowest single supplier: {0} {1}',
  '낙찰은 사용자가 비교 화면에서 선택해 결재를 올려야 합니다.':
    'The user must choose the award in the comparison view and submit it for approval.',
  '품목을 하나 이상 지정하세요': 'Specify at least one item',
  'RFx 목록': 'RFx list',
  '견적 요청(RFI/RFQ/RFP) 목록을 조회합니다. 번호·제목·품목으로 검색하고 상태로 거를 수 있습니다.':
    'Lists requests (RFI/RFQ/RFP). Search by number, title or item and filter by status.',
  'RFx {0}건{1}:\n': 'RFx: {0}{1}:\n',
  '  {0} [{1}] {2} — {3}, 마감 {4}, 응답 {5}/{6} · rfxId={7}':
    '  {0} [{1}] {2} — {3}, due {4}, responses {5}/{6} · rfxId={7}',
  'RFx 상세': 'RFx detail',
  'RFx의 라인, 초대 협력사와 응답 현황, 질의응답, 차수, 낙찰·결재 상태를 보여줍니다. 밀봉 견적은 개찰 전에는 금액이 보이지 않습니다.':
    "Shows an RFx's lines, invited suppliers and their responses, Q&A, rounds, and award and approval status. Sealed bid amounts are hidden until bid opening.",
  'RFx 협력사 추천': 'Suggest RFx suppliers',
  '품목의 AVL(승인 협력사 목록)을 바탕으로 초대할 협력사를 추천합니다. usable=사용 가능한 AVL 등록, eligible=이 유형의 RFx에 초대할 수 있는 거래 상태(RFQ/RFP는 승인된 협력사만).':
    "Suggests suppliers to invite based on the items' AVL (approved vendor list). usable = AVL entry is usable, eligible = trading status allows invitation to this RFx type (RFQ/RFP: approved suppliers only).",
  '추천 협력사 {0}곳:\n{1}': 'Suggested suppliers: {0}\n{1}',
  '  {0} {1} — 품목 {2}/{3}{4}{5} · supplierId={6}': '  {0} {1} — items {2}/{3}{4}{5} · supplierId={6}',
  ' (AVL 사용불가)': ' (AVL not usable)',
  ' (초대 불가 상태)': ' (status does not allow invitation)',
  '이 품목들의 AVL에 등록된 협력사가 없습니다. 협력사를 직접 지정하세요.':
    'No suppliers are on the AVL for these items. Specify suppliers directly.',
  'RFx 작성': 'Create RFx',
  'RFI/RFQ/RFP를 작성중 상태로 만듭니다(아직 협력사에게 보내지 않음). 라인은 품목·수량으로 주거나 fromBom으로 BOM의 구매 자재 소요량에서 만들 수 있습니다. inviteAvl=true면 AVL 협력사를 자동 초대합니다. 마감 일시는 사용자의 시간대를 포함한 ISO 8601로 주세요. costBreakdown(none/optional/required)으로 협력사에게 원가 내역(재료비·가공비·경비·물류·이윤) 제출을 요청할 수 있습니다. 발송은 사용자가 화면에서 확인 후 합니다.':
    "Creates an RFI/RFQ/RFP as a draft (not yet sent to suppliers). Give lines as items and quantities, or build them from a BOM's purchased material requirements with fromBom. inviteAvl=true invites AVL suppliers automatically. Give the due date and time as ISO 8601 including the user's time zone. costBreakdown (none/optional/required) asks suppliers to submit a cost breakdown (material, processing, overhead, logistics, profit). The user sends it after checking it in the view.",
  'RFx 수정 (작성중)': 'Update RFx (draft)',
  '작성중인 RFx의 제목·내용·마감·조건·라인(전체 교체)·초대 협력사를 고칩니다.':
    "Changes a draft RFx's title, description, due date, terms, lines (replaced as a whole) and invited suppliers.",
  'RFx 발송': 'Send RFx',
  '작성중인 RFx를 초대 협력사에게 발송합니다(메일·포털). 화면에서 사용자가 확인 후 실행합니다.':
    'Sends a draft RFx to the invited suppliers (e-mail and portal). The user runs it from the view after checking.',
  '발송했습니다: ': 'Sent: ',
  'RFx 질문 답변·공지': 'Answer RFx question / announce',
  '협력사 질문에 답하거나(questionId) 초대 협력사 전체에 공지합니다. public=true면 모든 초대 협력사에게 공개되며 질문한 회사는 밝혀지지 않습니다. 협력사에게 메일이 나가므로 보내기 전에 사용자에게 문구를 확인받으세요.':
    'Answers a supplier question (questionId) or makes an announcement to all invited suppliers. public=true shows it to all invited suppliers without revealing which company asked. Suppliers are e-mailed, so confirm the wording with the user before sending.',
  '등록했습니다: ': 'Posted: ',
  'RFx 마감 변경': 'Change RFx due date',
  '현재 차수의 견적 마감을 바꿉니다(개찰 전까지). 초대 협력사에게 변경 메일이 나갑니다.':
    'Changes the bid due date of the current round (until bid opening). Invited suppliers are e-mailed the change.',
  '마감을 변경했습니다: ': 'Changed the due date: ',
  '마감된(또는 모든 협력사가 응답한) 차수의 밀봉 견적을 엽니다. 개찰 권한자가 화면에서 실행합니다.':
    'Opens the sealed bids of a round that has closed (or to which all suppliers have responded). A user with bid-opening permission runs it from the view.',
  '개찰했습니다: ': 'Opened the bids: ',
  'RFx 견적 비교': 'Compare RFx quotes',
  '개찰된 견적을 라인×협력사로 비교합니다: 단가, 금액, 리드타임, MOQ, 일회성 비용, 총소유비용(TCO) 순위, 목표가 대비, 직전 차수 대비, 현재 유효 단가, 적정 원가 대비, 라인별 최저 조합과 단일 협력사 최저안. 원가 내역이 있는 라인은 rfx_cost로 항목별 분석을 볼 수 있습니다.':
    'Compares opened quotes by line × supplier: unit price, amount, lead time, MOQ, one-time costs, total cost of ownership (TCO) ranking, vs target price, vs previous round, current valid price, vs should-cost, the lowest per-line combination and the lowest single-supplier option. For lines with a cost breakdown, rfx_cost shows the analysis by cost category.',
  'RFx 재견적 (다음 차수)': 'Re-quote RFx (next round)',
  '개찰 후 일부 협력사에게 다음 차수 견적을 요청합니다(가격 협상). 화면에서 실행합니다.':
    'After bid opening, asks some suppliers for a next-round quote (price negotiation). Run from the view.',
  '재견적을 요청했습니다: ': 'Requested a re-quote: ',
  'RFx 낙찰 상신': 'Submit RFx award',
  '라인별 낙찰 협력사(수량 분할 가능)를 정해 결재를 올립니다. 비교 화면에서 사용자가 실행합니다.':
    'Sets the awarded supplier per line (quantities can be split) and submits it for approval. The user runs it from the comparison view.',
  'RFx 취소': 'Cancel RFx',
  'RFx를 취소합니다. 발송된 RFx면 협력사에게 취소 메일이 나갑니다. 화면에서 실행합니다.':
    'Cancels the RFx. If it was sent, suppliers are e-mailed the cancellation. Run from the view.',
  '  {0}. {1} {2} {3} {4} × {5} = {6} · 납기 {7}{8} · {9}{10}{11}{12}':
    '  {0}. {1} {2} {3} {4} × {5} = {6} · due {7}{8} · {9}{10}{11}{12}',
  ' (확약 {0})': ' (promised {0})',
  ' · 운송중 {0}': ' · in transit {0}',
  ' · {0}차 변경': ' · change {0}',
  '열린 {0} {1}: {2}{3} · changeId={4}': 'Open {0} {1}: {2}{3} · changeId={4}',
  ' (사유: {0})': ' (reason: {0})',
  '출하 통지: {0}': 'Advance shipping notices: {0}',
  '입고: {0}': 'Goods receipts: {0}',
  '{0}: 합격 {1}{2}': '{0}: accepted {1}{2}',
  '/불합격 {0}': '/rejected {0}',
  '주의: {0}': 'Note: {0}',
  '[발행]': '[Issue]',
  '[제안 수락/거절]': '[Accept/reject proposal]',
  '[입고]': '[Receive]',
  '[잔량 마감]': '[Close remaining]',
  '{0} ({1}) {2} — {3} · 출하 {4}{5}{6}{7} · {8} · asnId={9}':
    '{0} ({1}) {2} — {3} · shipped {4}{5}{6}{7} · {8} · asnId={9}',
  ' · 도착 예정 {0}': ' · ETA {0}',
  '발주 목록': 'Purchase orders',
  '발주(PO)를 보여줍니다. awaitingAck=true면 협력사 확인·제안 대기, overdue=true면 납기 지연 라인이 있는 발주만. q로 발주번호·협력사·품목 검색.':
    'Lists purchase orders (POs). awaitingAck=true returns only POs awaiting supplier acknowledgement or proposal; overdue=true only POs with overdue lines. Search PO number, supplier or item with q.',
  '발주 {0}건:\n{1}': 'Purchase orders: {0}\n{1}',
  '  {0} {1} — {2} · {3} {4} · 라인 {5} · 입고 {6}%{7}{8}{9} · poId={10}':
    '  {0} {1} — {2} · {3} {4} · lines {5} · received {6}%{7}{8}{9} · poId={10}',
  ' · 다음 납기 {0}': ' · next due {0}',
  ' · 지연 {0}라인': ' · {0} lines overdue',
  '협력사 제안 대기': 'Supplier proposal pending',
  '변경 요청 응답 대기': 'Awaiting response to change request',
  '조건에 맞는 발주가 없습니다.': 'No matching purchase orders.',
  '발주 보기': 'Purchase order detail',
  '발주의 라인별 납기·확약일·입고 현황, 변경 이력, 출하 통지, 입고 기록을 보여줍니다.':
    "Shows a PO's due dates, promised dates and receipt status per line, change history, advance shipping notices and goods receipts.",
  '납기 일정': 'Delivery schedule',
  '진행 중인 발주의 미입고 라인을 납기순으로 보여줍니다 ("이번 주 입고 예정", "납기 지난 것"). from/to로 기간, overdueOnly로 지연만.':
    'Lists open lines of active POs by due date ("due this week", "past due"). Use from/to for a period, overdueOnly for overdue lines only.',
  '미입고 라인 {0}개 (지연 {1}개):\n{2}': 'Open lines: {0} (overdue: {1}):\n{2}',
  '  {0} {1}-{2} {3} · {4} {5} 잔량 {6} {7}{8}{9}{10}':
    '  {0} {1}-{2} {3} · {4} {5} remaining {6} {7}{8}{9}{10}',
  ' (운송중 {0})': ' (in transit {0})',
  ' · 미확인': ' · unacknowledged',
  '[발송]': '[Send]',
  '  (취소된 라인 {0}개)': '  ({0} cancelled lines)',
  ' 중 {0}건': ', showing {0}',
  '종결했습니다: ': 'Closed: ',
  ' ({0}차)': ' (round {0})',
  ' · 사용 안 함': ' · inactive',
  ' · 평균 {0}점': ' · average {0} points',
  '해당하는 미입고 라인이 없습니다.': 'No matching open lines.',
  '발주 작성': 'Create purchase order',
  '발주 초안을 만듭니다. (1) 낙찰된 RFx에서: fromRfxId (+ 협력사가 여럿이면 supplier), 남은 낙찰 수량을 낙찰 단가로. (2) 낙찰된 역경매에서: fromAuctionId. (3) 직접: supplier + lines(item, qty, needDate, unitPrice 생략 시 단가 마스터). 발행은 사용자가 화면에서 합니다.':
    'Creates a draft PO. (1) From an awarded RFx: fromRfxId (+ supplier if there are several), the remaining awarded quantity at the awarded price. (2) From an awarded reverse auction: fromAuctionId. (3) Directly: supplier + lines (item, qty, needDate; unitPrice defaults to the price master). The user issues it from the view.',
  '발주 초안을 만들었습니다: ': 'Created the draft PO: ',
  '발주 수정': 'Update purchase order',
  '작성중인 발주의 조건과 라인을 고칩니다 (addLines, updateLines, removeLines). 발행 후에는 po_change_request를 씁니다.':
    "Changes a draft PO's terms and lines (addLines, updateLines, removeLines). After issue, use po_change_request.",
  '발주 발행': 'Issue purchase order',
  '작성중인 발주를 발행합니다. 낙찰 조건 그대로인 발주는 바로 협력사에 보내고, 나머지는 결재를 올립니다. 화면에서 실행합니다.':
    'Issues a draft PO. A PO matching the award terms is sent straight to the supplier; others are submitted for approval. Run from the view.',
  '협력사에 발행했습니다: ': 'Issued to the supplier: ',
  '발주 취소': 'Cancel purchase order',
  '출하·입고 전인 발주를 취소하고 협력사에 알립니다. 화면에서 실행합니다.':
    'Cancels a PO before shipment or receipt and notifies the supplier. Run from the view.',
  '발주 잔량 마감': 'Close PO remaining quantity',
  '남은 수량을 더 받지 않고 발주를 완료 처리합니다. 화면에서 실행합니다.':
    'Completes the PO without receiving the remaining quantity. Run from the view.',
  '완료 처리했습니다: ': 'Completed: ',
  '발주 변경 요청': 'PO change request',
  '발행한 발주를 바꿉니다: update(lineNo, qty/unitPrice/needDate), split(lineNo, parts[{qty, date}]로 분할 납품), cancel(lineNo), add(item, qty, needDate). 협력사 확인 전이면 바로 반영되고, 확인 후에는 협력사 수락이 필요합니다. 협력사에 메일이 갑니다.':
    'Changes an issued PO: update (lineNo, qty/unitPrice/needDate), split (lineNo, split delivery by parts[{qty, date}]), cancel (lineNo), add (item, qty, needDate). Before supplier acknowledgement the change applies at once; after it, the supplier must accept. The supplier is e-mailed.',
  '변경을 반영하고 협력사에 다시 확인을 요청했습니다: ':
    'Applied the change and asked the supplier to acknowledge again: ',
  '협력사에 변경을 요청했습니다: ': 'Requested the change from the supplier: ',
  '협력사 제안 수락/거절': 'Accept/reject supplier proposal',
  '협력사의 납기 확인 조건 제안이나 변경 요청을 수락하거나 거절합니다. 화면에서 실행합니다.':
    "Accepts or rejects a supplier's proposed acknowledgement terms or change request. Run from the view.",
  '수락했습니다: ': 'Accepted: ',
  '거절했습니다: ': 'Rejected: ',
  '입고 처리': 'Goods receipt',
  '출하 통지(asnId) 또는 발주 라인 기준으로 입고 수량(합격/불합격)을 기록합니다. 화면에서 실행합니다.':
    'Records received quantities (accepted/rejected) against an advance shipping notice (asnId) or PO lines. Run from the view.',
  '입고했습니다: ': 'Received: ',
  '출하 통지 목록': 'Advance shipping notices',
  '협력사가 등록한 출하 통지(ASN)를 보여줍니다. statuses=["shipped"]면 입고 대기(운송중)만.':
    'Lists advance shipping notices (ASN) registered by suppliers. statuses=["shipped"] returns only those awaiting receipt (in transit).',
  '출하 통지 {0}건:\n{1}': 'Advance shipping notices: {0}\n{1}',
  '출하 통지가 없습니다.': 'No advance shipping notices.',
  '출하 통지 보기': 'Advance shipping notice detail',
  '출하 통지의 라인·LOT·운송 정보와 포장 명세서를 보여줍니다.':
    "Shows an advance shipping notice's lines, lots, shipping details and packing list.",
  '포장 명세서 열기': 'Open packing list',
  '출하 통지에 첨부된 포장 명세서의 다운로드 링크(5분 유효)를 만듭니다.':
    'Creates a download link (valid for 5 minutes) for the packing list attached to an advance shipping notice.',
  '{0} {1} ({2}) · 신청 {3} · 협력사 {4} · applicationId={5}':
    '{0} {1} ({2}) · application {3} · supplier {4} · applicationId={5}',
  '대표자 {0} · 품목군 {1} · 계좌 {2} {3}': 'CEO {0} · categories {1} · account {2} {3}',
  '서류: {0}': 'Documents: {0}',
  '미완료: {0}': 'Incomplete: {0}',
  '체크리스트 모두 충족': 'All checklist items met',
  '최근 심사 의견: {0}': 'Latest review comment: {0}',
  '협력사 등록 초대': 'Invite supplier to register',
  '신규 협력사 담당자에게 협력사 포털 자가 등록 초대를 보냅니다. 초대받은 담당자가 회사 정보·계정을 만들고 등록 신청서와 서류(사업자등록증, 통장 사본 등)를 제출하면 심사 대기열에 올라옵니다. 이미 잠재 협력사로 등록해 둔 회사면 supplierId를 지정하세요.':
    "Sends a new supplier's contact an invitation to self-register in the supplier portal. Once the contact creates the company profile and account and submits the registration application and documents (business registration certificate, bank account copy, etc.), it appears in the review queue. If the company is already registered as a prospective supplier, specify supplierId.",
  '{0}로 초대 메일을 발송합니다.': 'An invitation e-mail will be sent to {0}.',
  '메일 서버가 설정되지 않아 메일은 발송되지 않습니다. 아래 링크를 담당자에게 직접 전달하세요.':
    'No mail server is configured, so no e-mail is sent. Give the link below to the contact directly.',
  '초대 생성: {0} {1} <{2}> (만료 {3})\n{4}\n등록 링크: {5}':
    'Invitation created: {0} {1} <{2}> (expires {3})\n{4}\nRegistration link: {5}',
  '협력사 초대 현황': 'Supplier invitations',
  '보낸 협력사 등록 초대 목록과 상태(초대됨/가입 완료/만료/취소)를 조회합니다.':
    'Lists the supplier registration invitations sent and their status (invited/registered/expired/revoked).',
  '초대 {0}건:': 'Invitations: {0}',
  '- {0} {1} <{2}> · {3} · 만료 {4} id={5}': '- {0} {1} <{2}> · {3} · expires {4} id={5}',
  '초대 내역이 없습니다.': 'No invitations.',
  '협력사 초대 재발송': 'Resend supplier invitation',
  '아직 가입하지 않은 초대의 링크를 새로 발급해 다시 보냅니다 (이전 링크는 무효).':
    'Issues and resends a new link for an invitation not yet registered (the previous link stops working).',
  '초대 링크를 새로 발급했습니다 (만료 {0}).\n등록 링크: {1}':
    'Issued a new invitation link (expires {0}).\nRegistration link: {1}',
  '협력사 초대 취소': 'Revoke supplier invitation',
  '아직 가입하지 않은 초대를 취소합니다 (화면 전용).':
    'Revokes an invitation not yet registered (view only).',
  '초대를 취소했습니다: {0}': 'Revoked the invitation: {0}',
  '협력사 등록 심사 목록': 'Supplier registration review queue',
  '협력사 등록 신청서 목록을 조회합니다. 기본은 심사 대기(submitted)이며, 작성중/보완 요청/승인/반려 상태도 조회할 수 있습니다.':
    'Lists supplier registration applications. Default is awaiting review (submitted); draft, revision requested, approved and rejected can also be listed.',
  '등록 신청 {0}건:': 'Registration applications: {0}',
  ' · 제출 {0}': ' · submitted {0}',
  ' · {0}차 제출': ' · submission {0}',
  '{0} 상태의 신청서가 없습니다.': 'No applications with status {0}.',
  '협력사 등록 신청서 상세': 'Supplier registration application detail',
  '등록 신청서의 회사 정보, 담당자, 공급 품목군, 대금 계좌(마스킹), 제출 서류와 심사 체크리스트를 보여줍니다. 서류 확인·승인·보완 요청·반려는 화면에서 합니다.':
    "Shows a registration application's company information, contacts, supply categories, payment account (masked), submitted documents and review checklist. Document verification, approval, revision requests and rejection are done in the view.",
  '협력사 등록 심사 결정': 'Decide supplier registration',
  '등록 신청을 승인/보완 요청/반려합니다 (화면 전용). 승인·반려는 협력사 승인 권한이 필요합니다.':
    'Approves, requests revision of or rejects a registration application (view only). Approval and rejection require the supplier approval permission.',
  '등록 신청 {0} {1}: {2} (협력사 {3})': 'Registration application {0} {1}: {2} (supplier {3})',
  '대금 계좌번호 확인': 'Reveal payment account number',
  '심사자가 통장 사본과 대조하기 위해 계좌번호 전체를 화면에 표시합니다 (화면 전용, 감사 기록).':
    'Shows the full account number in the view so the reviewer can compare it with the bank account copy (view only, audited).',
  '계좌번호를 화면에 표시했습니다.': 'Displayed the account number in the view.',
  '협력사 서류 조회': 'Supplier documents',
  '협력사 제출 서류(사업자등록증, 통장 사본, ISO/IATF 인증서 등)를 조회합니다. expiringWithinDays로 만료 임박·만료 서류를, status=["submitted"]로 확인 대기 서류를 찾을 수 있습니다.':
    'Lists documents submitted by suppliers (business registration certificate, bank account copy, ISO/IATF certificates, etc.). Use expiringWithinDays for documents expiring soon or expired, and status=["submitted"] for documents awaiting verification.',
  '서류 {0}건:': 'Documents: {0}',
  ' · 만료 {0}{1}': ' · expires {0}{1}',
  ' (만료됨)': ' (expired)',
  ' ({0}일 남음)': ' ({0} days left)',
  '조건에 맞는 서류가 없습니다.': 'No matching documents.',
  '협력사 서류 확인/반려': 'Verify/reject supplier document',
  '제출된 서류를 확인 완료 또는 반려 처리합니다 (화면 전용).':
    'Marks a submitted document as verified or rejected (view only).',
  '협력사 서류 파일 열기': 'Open supplier document file',
  '서류 파일을 여는 5분짜리 링크를 발급합니다.': 'Issues a link that opens the document file for 5 minutes.',
  '{0} {1} 파일({2}) 링크 (5분간 유효): {3}': '{0} {1} file ({2}) link (valid for 5 minutes): {3}',
  '신규 {0} · 수정 {1} · 건너뜀 {2} · 오류 {3}': 'New {0} · update {1} · skipped {2} · errors {3}',
  '  {0}행 [{1}] {2}': '  Row {0} [{1}] {2}',
  '사용자가 화면에서 결과를 확인하고 [반영]을 눌러야 등록됩니다. 대신 반영할 수 없습니다.':
    'Nothing is registered until the user checks the results in the view and clicks [Apply]. You cannot apply it on their behalf.',
  '반영할 수 있는 행이 없습니다. 오류를 고쳐 다시 올리도록 안내하세요.':
    'No rows can be applied. Ask the user to fix the errors and upload again.',
  '{0}{1} {2} {3}행 ({4}): {5} · batchId={6}': '{0}{1} {2} {3} rows ({4}): {5} · batchId={6}',
  '필수 열 없음: {0}': 'Missing required columns: {0}',
  '인식하지 못한 열(무시): {0}': 'Unrecognised columns (ignored): {0}',
  '  … 외 {0}행': '  … {0} more rows',
  '반영 결과: 신규 {0}, 수정 {1}, 실패 {2}, 건너뜀 {3}':
    'Apply result: new {0}, updated {1}, failed {2}, skipped {3}',
  '일괄 등록 양식': 'Bulk import template',
  '협력사·품목·BOM 엑셀 일괄 등록 양식의 열 정의와 양식 파일 다운로드 링크(10분 유효)를 제공합니다. 사용자가 표를 대화에 붙여넣었다면 이 열 정의에 맞춰 import_stage로 넘기세요.':
    'Provides the column definitions of the Excel bulk import templates for suppliers, items and BOMs, and a template download link (valid for 10 minutes). If the user pasted a table into the conversation, pass it to import_stage according to these column definitions.',
  '{0} 일괄 등록 양식 (최대 {1}행). 열: {2}': '{0} bulk import template (up to {1} rows). Columns: {2}',
  '양식 다운로드(10분 유효): {0}': 'Download template (valid for 10 minutes): {0}',
  '일괄 등록 검증 (행 데이터)': 'Validate bulk import (row data)',
  '대화에 붙여넣은 표 등 행 데이터를 일괄 등록 배치로 만들고 검증합니다(드라이런, 아직 등록되지 않음). 키는 import_template의 열 이름이나 key를 쓰세요. 검증 결과 화면에서 사용자가 확인 후 반영합니다. 엑셀 파일은 이 도구 대신 화면의 파일 올리기를 안내하세요. 품목을 먼저, BOM은 그다음에 올립니다.':
    "Creates a bulk import batch from row data, such as a table pasted into the conversation, and validates it (dry run, nothing is registered yet). Use the template's column names or keys from import_template as keys. The user applies it after checking the validation results in the view. For Excel files, point the user to the file upload in the view instead of this tool. Upload items first, then BOMs.",
  '검증 완료 ': 'Validated ',
  '일괄 등록 파일 검증': 'Validate bulk import file',
  '화면에서 고른 xlsx/csv 파일을 검증합니다 (화면 전용).':
    'Validates an xlsx/csv file chosen in the view (view only).',
  '일괄 등록 배치 조회': 'Bulk import batch detail',
  '일괄 등록 배치의 검증 결과(행별 신규/수정/건너뜀/오류)와 반영 결과를 보여줍니다.':
    "Shows a bulk import batch's validation results (new/update/skipped/error per row) and apply result.",
  '일괄 등록 이력': 'Bulk import history',
  '최근 일괄 등록 배치 목록입니다. 대상과 상태로 거를 수 있습니다.':
    'Lists recent bulk import batches. Filter by target and status.',
  '- {0} {1} {2}행 {3} ({4}) {5} batchId={6}': '- {0} {1} {2} rows {3} ({4}) {5} batchId={6}',
  '일괄 등록 {0}건\n{1}': 'Bulk imports: {0}\n{1}',
  '일괄 등록 반영': 'Apply bulk import',
  '검증된 배치를 실제로 등록합니다 (화면 전용, 사용자 확인 필요).':
    'Registers a validated batch (view only, requires user confirmation).',
  '반영 완료 ': 'Applied ',
  '반영하지 않음 ': 'Not applied ',
  '일괄 등록 취소': 'Discard bulk import',
  '검증만 하고 반영하지 않을 배치를 취소합니다 (화면 전용).':
    'Discards a batch that was validated but will not be applied (view only).',
  '취소함 ': 'Discarded ',
  '검증 결과 파일': 'Validation result file',
  '행별 검증 결과를 덧붙인 엑셀 파일 링크(10분 유효)를 발급합니다. 고쳐서 다시 올릴 때 씁니다 (화면 전용).':
    'Issues a link (valid for 10 minutes) to an Excel file with the validation result added to each row, for fixing and re-uploading (view only).',
  '{0} 검증 결과 파일 링크 (10분 유효): {1}': '{0} validation result file link (valid for 10 minutes): {1}',
  ', {0}일 후 만료': ', expires in {0} days',
  '{0} {1} 적정 원가 {2} {3} ({4}){5}': '{0} {1} should-cost {2} {3} ({4}){5}',
  '\n근거: {0}': '\nBasis: {0}',
  '단가 마스터(품목×협력사×통화×수량 구간, 유효기간)를 조회합니다. 기본은 오늘 유효한 단가와 적용 예정 단가이며 states로 만료·대체 이력까지 볼 수 있습니다. expiringWithinDays로 곧 만료되는 단가를 찾습니다.':
    'Looks up the price master (item × supplier × currency × quantity break, validity period). By default returns prices valid today and upcoming prices; states also shows expired and superseded history. Use expiringWithinDays to find prices expiring soon.',
  '단가 {0}건 ({1} 기준) 중 {2}건:\n{3}': 'Prices: {0} (as of {1}), showing {2}:\n{3}',
  '단가 {0}건 ({1} 기준):\n{2}': 'Prices: {0} (as of {1}):\n{2}',
  '조건에 맞는 단가가 없습니다 ({0} 기준).': 'No matching prices (as of {0}).',
  '단가 등록': 'Set price',
  '단가를 직접 등록합니다(RFx 낙찰 단가는 자동 반영되므로 계약 단가 변경, 연간 단가 협상 결과 등에 사용). 같은 품목·협력사·통화·수량 구간의 기존 단가는 새 시작일 전날로 종료되고, 그 이후 시작하는 단가는 대체됩니다. 사유가 감사 로그에 남으므로 등록 전에 사용자에게 금액·기간·사유를 확인받으세요.':
    'Registers a price directly (RFx award prices are applied automatically, so use it for contract price changes, annual price negotiation results, etc.). An existing price for the same item, supplier, currency and quantity break ends the day before the new start date, and prices starting later are superseded. The reason is kept in the audit log, so confirm the amount, period and reason with the user before registering.',
  '등록했습니다:\n{0}': 'Registered:\n{0}',
  '단가 종료': 'End price',
  '단가의 마지막 적용일을 정합니다. 시작 전 단가에 시작일보다 이른 날을 주면 취소됩니다. 화면에서 실행합니다.':
    "Sets a price's last valid day. Giving a price that has not started a date earlier than its start date cancels it. Run from the view.",
  '변경했습니다:\n{0}': 'Changed:\n{0}',
  '적정 원가 등록': 'Set should-cost',
  '품목의 적정 원가(내부 기준 원가)를 원가 항목별로 등록합니다: material(재료비), process(가공비), overhead(경비·관리비), logistics(물류·포장비), profit(이윤), other. RFx 비교표와 원가 분석에서 협력사 견적과 비교하는 기준이 됩니다. 새로 등록하면 최신 값이 기준이 되고 이전 값은 이력으로 남습니다.':
    "Registers an item's should-cost (internal reference cost) by cost category: material, process (processing), overhead (overhead and administration), logistics (logistics and packaging), profit, other. It is the baseline for comparing supplier quotes in the RFx comparison and cost analysis. Each new entry becomes the baseline and earlier values are kept as history.",
  '등록했습니다: {0}': 'Registered: {0}',
  '적정 원가 조회': 'Look up should-cost',
  '품목의 최신 적정 원가와 항목별 내역을 보여줍니다.':
    "Shows an item's latest should-cost and its breakdown by category.",
  '이 품목에는 등록된 적정 원가가 없습니다. should_cost_set으로 등록할 수 있습니다.':
    'No should-cost is registered for this item. Register one with should_cost_set.',
  'RFx 원가 분석': 'RFx cost analysis',
  '개찰된 RFx 라인의 협력사별 원가 내역(재료비·가공비 등)을 적정 원가와 항목별로 비교합니다. 협상 포인트(적정 원가보다 크게 높은 항목)를 찾는 데 씁니다. lineId는 rfx_compare 결과에 있습니다.':
    "Compares each supplier's cost breakdown (material, processing, etc.) on an opened RFx line with the should-cost by category. Use it to find negotiation points (categories well above should-cost). lineId is in the rfx_compare result.",
  '  {0} {1}: 원가 내역 미제출': '  {0} {1}: no cost breakdown submitted',
  ' (적정 원가 대비 {0}{1}%)': ' (vs should-cost {0}{1}%)',
  '적정 원가 {0} ({1})': 'Should-cost {0} ({1})',
  '적정 원가 미등록': 'No should-cost registered',
  '{0} {1} {2} {3} 원가 분석 ({4}). {5}': '{0} {1} {2} {3} cost analysis ({4}). {5}',
  '내 할 일': 'My to-dos',
  '내가 처리할 일(결재, 개찰·낙찰, 협력사 제안 검토, 부적합 처분, PPAP·시정조치 검토, 평가 입력 등)과 협력사 회신을 기다리는 일(발주 확인, 납기, 견적 마감 등)을 기한 순으로 보여줍니다. "오늘 할 일", "급한 일", "밀린 일"을 물으면 먼저 호출하세요.':
    'Shows, by due date, the work I must handle (approvals, bid opening and award, supplier proposal reviews, nonconformance dispositions, PPAP and corrective action reviews, evaluation input, etc.) and work waiting on supplier replies (PO acknowledgement, deliveries, quote deadlines, etc.). Call this first when asked about "today\'s to-dos", "urgent work" or "overdue work".',
  '할 일 {0}건 (내 처리 {1}) · 기한 지남 {2}, 오늘 {3}, 7일 이내 {4} · 읽지 않은 알림 {5}건':
    'To-dos: {0} (mine {1}) · overdue {2}, today {3}, within 7 days {4} · unread notifications {5}',
  '처리할 일이 없습니다.': 'Nothing to do.',
  '…외 {0}건': '…and {0} more',
  '내 알림': 'My notifications',
  '나에게 온 알림(결재 요청, 협력사 회신, 마감·납기 리마인더 등)을 최근 순으로 보여줍니다. 메일로 받은 내용도 모두 여기에 있습니다.':
    'Shows notifications sent to me (approval requests, supplier replies, deadline and delivery reminders, etc.), newest first. Everything received by e-mail is also here.',
  '읽지 않은 알림 {0}건': 'Unread notifications: {0}',
  '알림이 없습니다.': 'No notifications.',
  '알림 읽음 처리': 'Mark notifications read',
  '알림을 읽음으로 표시합니다. all=true면 내 알림을 모두 읽음 처리합니다.':
    'Marks notifications as read. all=true marks all my notifications read.',
  '{0}건 읽음 처리 · 남은 알림 {1}건': 'Marked {0} read · {1} notifications remaining',
  '알림 메일 설정': 'Notification e-mail settings',
  '주제(결재, RFx·역경매, 계약, 발주·납품, 품질 등)별 알림 메일 수신 방식을 보여줍니다.':
    'Shows the notification e-mail delivery mode for each topic (approvals, RFx and reverse auctions, contracts, orders and deliveries, quality, etc.).',
  '알림 메일 설정 변경': 'Change notification e-mail settings',
  '주제별 알림 메일 수신 방식을 바꿉니다: immediate 즉시, digest 하루 한 번 요약(오전 8시), off 받지 않음. 어떤 경우에도 알림함에는 남습니다.':
    'Changes the notification e-mail delivery mode per topic: immediate, digest (one summary a day at 8 a.m.), off. Notifications always stay in the inbox.',
  '알림 메일 설정을 저장했습니다.\n{0}': 'Saved the notification e-mail settings.\n{0}',
  '로그인한 사용자만 할 일을 볼 수 있습니다.': 'Only signed-in users can see to-dos.',
  '결재 문서 {0} 보여줘': 'Show approval document {0}',
  대결: 'Delegated approval',
  '{0} {1} ({2} 대신)': '{0} {1} (on behalf of {2})',
  '결재 진행중': 'Approval in progress',
  '{0} RFx 보여줘': 'Show RFx {0}',
  '견적 마감 ({0}차)': 'Quote deadline (round {0})',
  '견적 마감': 'Quote deadline',
  개찰: 'Bid opening',
  '평가·낙찰 결정': 'Evaluate and decide award',
  '낙찰 결재 대기': 'Award approval pending',
  '{0} 역경매 보여줘': 'Show reverse auction {0}',
  '역경매 시작': 'Start reverse auction',
  '역경매 진행중': 'Reverse auction running',
  '낙찰 처리': 'Process award',
  '계약 {0} 보여줘': 'Show contract {0}',
  '협력사 수정 요청 검토': 'Review supplier change request',
  '협력사 서명 대기': 'Awaiting supplier signature',
  '계약 만료 (갱신 검토)': 'Contract expiring (review renewal)',
  '발주 {0} 보여줘': 'Show purchase order {0}',
  '발주 결재 대기': 'PO approval pending',
  '협력사 발주 확인 대기': 'Awaiting supplier PO acknowledgement',
  '협력사 제안 검토': 'Review supplier proposal',
  '납기 지연 {0}라인': '{0} lines overdue',
  '납품 예정 {0}라인': '{0} lines due for delivery',
  '수입검사 대기 {0}로트': '{0} lots awaiting incoming inspection',
  '가장 오래된 입고 {0}': 'Oldest receipt {0}',
  '수입검사 대기 로트 보여줘': 'Show lots awaiting incoming inspection',
  '부적합 {0} 보여줘': 'Show nonconformance {0}',
  'PPAP {0} 보여줘': 'Show PPAP {0}',
  'PPAP 제출 대기': 'Awaiting PPAP submission',
  '잠정 승인 만료': 'Interim approval expiring',
  '시정조치 {0} 보여줘': 'Show corrective action {0}',
  '시정조치 발행': 'Issue corrective action',
  '개선 계획 회신 대기': 'Awaiting improvement plan',
  '완료 보고 대기': 'Awaiting completion report',
  '개선 계획 검토': 'Review improvement plan',
  '완료 보고 검토': 'Review completion report',
  '협력사 평가 {0} 보여줘': 'Show supplier evaluation {0}',
  '평가 점수 입력': 'Enter evaluation scores',
  '평가 결과 확정': 'Finalize evaluation results',
  '이의신청 검토 {0}건': 'Review {0} objections',
  'ESG 응답 검토 {0}건': 'Review {0} ESG responses',
  'ESG 캠페인 {0} 보여줘': 'Show ESG campaign {0}',
  '협력사 등록 심사': 'Review supplier registration',
  '협력사 등록 신청 {0} 보여줘': 'Show supplier registration application {0}',
  '협력사 서류 확인 {0}건': 'Verify {0} supplier documents',
  '제출된 서류': 'Submitted documents',
  '확인 대기 중인 협력사 서류 보여줘': 'Show supplier documents awaiting verification',
  '견적 제출 ({0}차)': 'Submit quote (round {0})',
  '역경매 시작 예정': 'Reverse auction starting soon',
  '역경매 참가 동의': 'Agree to join reverse auction',
  '계약 검토·서명': 'Review and sign contract',
  '수정 요청 검토중': 'Change request under review',
  '발주 확인': 'Acknowledge purchase order',
  '발주 변경 요청 확인': 'Confirm PO change request',
  '제안 검토중': 'Proposal under review',
  '부적합 통보 확인': 'Acknowledge nonconformance notice',
  'PPAP 제출': 'Submit PPAP',
  'PPAP 판정 대기': 'Awaiting PPAP decision',
  '개선 계획 제출': 'Submit improvement plan',
  '완료 보고 제출': 'Submit completion report',
  '발주사 검토중': 'Under buyer review',
  'ESG 자가진단 보완 제출': 'Resubmit ESG self-assessment',
  'ESG 자가진단 제출': 'Submit ESG self-assessment',
  '서류 만료 (갱신 제출)': 'Document expired (submit renewal)',
  '서류 갱신': 'Renew document',
  '평가 결과 확인': 'Check evaluation results',
  '등록 신청서 보완 제출': 'Resubmit registration application',
  '등록 신청서 제출': 'Submit registration application',
  '로그인한 사용자만 알림을 볼 수 있습니다.': 'Only signed-in users can see notifications.',
  "'{0}' 알림은 설정할 수 없습니다.": "'{0}' notifications cannot be configured.",
  '알림 메일 설정: {0}': 'Notification e-mail settings: {0}',
  '[SRM 알림 요약] {0} · {1}건': '[SRM notification digest] {0} · {1}',
  '{0}님, 지난 하루 동안의 SRM 알림 {1}건입니다.':
    '{0}, here are your {1} SRM notifications from the past day.',
  '자세한 내용은 협력사 포털의 알림함에서 확인하세요.':
    'See the notification inbox in the supplier portal for details.',
  'Claude 또는 ChatGPT에서 "내 알림 보여줘"라고 요청해 확인하세요.':
    'Ask Claude or ChatGPT to "show my notifications" to see them.',
  '수신 방식은 알림 설정에서 바꿀 수 있습니다.':
    'You can change how you receive these in the notification settings.',
  메일: 'E-mail',
  '실패했거나 발송되지 않은 메일만 다시 보낼 수 있습니다.': 'Only failed or unsent e-mails can be resent.',
  '메일 재발송: {0} · {1}': 'E-mail resent: {0} · {1}',
  '잠재 협력사만 등록 초대할 수 있습니다 (현재 {0})':
    'Only prospective suppliers can be invited to register (current status: {0})',
  '사업자등록번호가 지정한 협력사와 다릅니다':
    'The business registration number differs from the specified supplier',
  '이미 등록된 사업자등록번호입니다: {0} ({1}, {2}). 잠재 협력사라면 supplierId를 지정해 초대하세요.':
    'This business registration number is already registered: {0} ({1}, {2}). If it is a prospective supplier, specify supplierId to invite it.',
  '이미 시스템에 등록된 이메일입니다: {0}': 'This e-mail address is already registered in the system: {0}',
  '[협력사 등록 초대] {0}': '[Supplier registration invitation] {0}',
  '{0}님, 안녕하세요.': 'Hello {0},',
  '{0}님이 {1}을(를) 협력사 등록에 초대했습니다.': '{0} has invited {1} to register as a supplier.',
  '아래 링크에서 회사 정보와 계정을 등록한 뒤, 협력사 포털에서 등록 신청서와 서류를 제출해 주세요.':
    'Register your company information and account using the link below, then submit the registration application and documents in the supplier portal.',
  '링크 유효기간: {0}까지': 'Link valid until: {0}',
  '협력사 등록 초대: {0} <{1}>': 'Supplier registration invitation: {0} <{1}>',
  초대: 'Invitation',
  '{0} 상태의 초대는 다시 보낼 수 없습니다': 'An invitation with status {0} cannot be resent',
  '[협력사 등록 초대] {0} (재발송)': '[Supplier registration invitation] {0} (resent)',
  '{0}님, 협력사 등록 링크를 다시 보내 드립니다.\n\n{1}\n\n링크 유효기간: {2}까지\n이전에 받은 링크는 더 이상 사용할 수 없습니다.':
    '{0}, here is your supplier registration link again.\n\n{1}\n\nLink valid until: {2}\nThe link you received earlier no longer works.',
  '협력사 등록 초대 재발송: {0}': 'Supplier registration invitation resent: {0}',
  '{0} 상태의 초대는 취소할 수 없습니다': 'An invitation with status {0} cannot be revoked',
  '협력사 등록 초대 취소: {0}': 'Supplier registration invitation revoked: {0}',
  '유효하지 않거나 만료된 초대 링크입니다. 구매 담당자에게 재발송을 요청하세요.':
    'This invitation link is invalid or has expired. Ask your purchasing contact to resend it.',
  '이 초대로는 더 이상 등록할 수 없습니다. 구매 담당자에게 문의하세요.':
    'This invitation can no longer be used to register. Contact your purchasing contact.',
  '사업자등록번호가 초대 정보와 다릅니다': 'The business registration number differs from the invitation',
  '이미 포털 계정이 있는 협력사입니다. 기존 계정 관리자에게 문의하세요.':
    'This supplier already has a portal account. Contact the existing account administrator.',
  '이미 등록된 사업자등록번호입니다. 구매 담당자에게 문의하세요.':
    'This business registration number is already registered. Contact your purchasing contact.',
  '[협력사 가입] {0}': '[Supplier registered] {0}',
  '{0}({1})이(가) 협력사 포털에 가입했습니다. 등록 신청서가 제출되면 심사할 수 있습니다.':
    '{0} ({1}) has registered in the supplier portal. You can review it once the registration application is submitted.',
  '협력사 자가 등록: {0} ({1})': 'Supplier self-registration: {0} ({1})',
  '이미 가입된 이메일입니다': 'This e-mail address is already registered',
  '이미 등록된 사업자등록번호입니다': 'This business registration number is already registered',
  '등록 신청서': 'Registration application',
  '{0} 상태에서는 신청서를 수정할 수 없습니다': 'The application cannot be edited in status {0}',
  '등록 신청서 수정 ({0})': 'Registration application updated ({0})',
  '{0} 상태에서는 제출할 수 없습니다': 'Cannot submit in status {0}',
  '제출 전에 완료해야 합니다: {0}': 'Complete these before submitting: {0}',
  '[등록 신청 재제출] {0}': '[Registration application resubmitted] {0}',
  '[등록 신청 제출] {0}': '[Registration application submitted] {0}',
  '{0}이(가) 협력사 등록 신청서({1})를 제출했습니다. Claude/ChatGPT에서 "협력사 등록 심사 목록 보여줘"로 확인하세요.':
    '{0} has submitted a supplier registration application ({1}). Ask Claude/ChatGPT to "show the supplier registration review queue" to see it.',
  '등록 신청서 제출 ({0})': 'Registration application submitted ({0})',
  '{0} 상태의 신청서는 심사할 수 없습니다': 'An application with status {0} cannot be reviewed',
  '승인 전에 완료해야 합니다: {0}': 'Complete these before approval: {0}',
  '협력사가 심사중 상태가 아닙니다 (현재 {0})': 'The supplier is not under review (current status: {0})',
  '승인되었습니다. 이제 견적 요청 등 거래에 참여할 수 있습니다.':
    'has been approved. You can now take part in transactions such as requests for quotation.',
  '보완 요청되었습니다. 포털에서 내용을 보완한 뒤 다시 제출해 주세요.':
    'requires revision. Please revise it in the portal and submit it again.',
  '반려되었습니다.': 'has been rejected.',
  '[협력사 등록 {0}] {1}': '[Supplier registration {0}] {1}',
  '{0}의 협력사 등록 신청({1})이 {2}\n\n사유: {3}':
    'The supplier registration application ({1}) of {0} {2}\n\nReason: {3}',
  '등록 신청 {0}: {1} ({2})': 'Registration application {0}: {1} ({2})',
  '계좌번호 조회 ({0})': 'Account number viewed ({0})',
  '회사 기본정보 (대표자, 주소)': 'Company basics (CEO, address)',
  '담당자 1명 이상': 'At least one contact',
  '공급 품목군 선택': 'Supply categories selected',
  '대금 지급 계좌': 'Payment bank account',
  '{0} 제출': '{0} submitted',
  '필수 서류 확인 완료': 'Required documents verified',
  서류: 'Document',
  '자기 회사의 서류만 올릴 수 있습니다': "You can only upload your own company's documents",
  '{0}는 유효기간 만료일이 필요합니다': '{0} requires an expiry date',
  '이미 만료된 서류입니다. 갱신된 서류를 올려 주세요':
    'This document has already expired. Please upload a renewed document',
  '거래불가 협력사는 서류를 올릴 수 없습니다': 'Blocked suppliers cannot upload documents',
  '갱신할 서류': 'Document to renew',
  '같은 종류의 서류만 갱신할 수 있습니다': 'Only a document of the same type can be renewed',
  '서류 등록: {0} {1}{2}': 'Document registered: {0} {1}{2}',
  ' (갱신)': ' (renewal)',
  '반려 사유를 입력하세요': 'Enter a reason for rejection',
  '이전 버전 서류는 심사할 수 없습니다': 'Superseded documents cannot be reviewed',
  '[서류 반려] {0}': '[Document rejected] {0}',
  '{0}에서 제출한 {1}이(가) 반려되었습니다.\n\n사유: {2}\n\n협력사 포털에서 서류를 다시 올려 주세요.':
    'The {1} submitted by {0} has been rejected.\n\nReason: {2}\n\nPlease upload the document again in the supplier portal.',
  '서류 {0}: {1} {2}': 'Document {0}: {1} {2}',
  '{0}에 만료되었습니다': 'expired on {0}',
  '{0}에 만료됩니다 ({1}일 남음)': 'expires on {0} ({1} days left)',
  '[서류 만료] {0}': '[Document expired] {0}',
  '[서류 만료 예정] {0}': '[Document expiring] {0}',
  "{0}의 {1}{2}이(가) {3}.\n협력사 포털의 '서류' 메뉴에서 갱신된 서류를 올려 주세요.":
    "The {1}{2} of {0} {3}.\nPlease upload a renewed document from the 'Documents' menu of the supplier portal.",
  'todo\u0004견적 제출': 'Submit quote',
  'BOM 목록': 'BOM list',
  'BOM(모품목별 리비전) 목록입니다. 기본은 확정본과 작성중인 리비전이며 statuses=["obsolete"]로 폐기된 리비전도 봅니다. q로 모품목 코드·이름을 찾고 bomType으로 제조/설계 BOM을 구분합니다. 한 BOM의 구성은 bom_get(bomId).':
    'Lists BOMs (revisions per parent item). By default released and draft revisions; statuses=["obsolete"] shows obsolete ones. q searches the parent item code/name and bomType separates manufacturing and engineering BOMs. For one BOM\'s structure use bom_get(bomId).',
  'BOM {0}개:\n{1}': 'BOMs: {0}\n{1}',
  '  {0} {1} · {2} 리비전 {3} ({4}) · 라인 {5} · bomId={6}':
    '  {0} {1} · {2} revision {3} ({4}) · {5} lines · bomId={6}',
  '조건에 맞는 BOM이 없습니다.': 'No matching BOMs.',
  '품목 보기': 'Item detail',
  '품목 한 건의 세부 정보(유형, 단위, 규격, 품목군, 도면번호, 제조사 정보)를 보여줍니다.':
    'Shows one item in detail (type, unit, spec, category, drawing number, manufacturer).',
  '단가 보기': 'Price detail',
  '단가 한 건의 세부 정보(품목, 협력사, 금액, 수량 구간, 유효기간, 출처, 등록자)를 보여줍니다.':
    'Shows one price record in detail (item, supplier, amount, quantity break, validity, source, created by).',
};
