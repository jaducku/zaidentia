import type { Catalog } from '@zaidentia/shared/i18n';

/** English for the demo ESG, evaluation, corrective action and sourcing history (programs, sourcing). */
export const en: Catalog = {
  // ---- ESG answers and campaigns
  '성수기 일부 라인에서 연장근로 한도 초과 사례가 있어 교대조를 증원하고 있습니다.':
    'Some lines exceeded the overtime limit during peak season; we are adding shift crews.',
  '2건의 협착 사고(중상해)가 있었으며 설비 인터록을 보강하고 전 라인 안전 진단을 마쳤습니다.':
    'We had two pinch-point accidents (serious injuries). We have reinforced equipment interlocks and completed a safety assessment of all lines.',
  '폐수 배출 기준 초과로 과태료 처분을 받았고 처리 설비를 증설했습니다.':
    'We were fined for exceeding wastewater discharge limits and have expanded our treatment facility.',
  '{0}년까지 Scope 1·2 배출량 30% 감축(기준 {1}년), 재생에너지 사용 비율 40% 목표로 추진 중입니다.':
    'We are working toward a 30% reduction in Scope 1 and 2 emissions by {0} (vs. {1} baseline) and a 40% renewable energy share.',
  '제품에 3TG·코발트·운모를 사용하지 않습니다.': 'Our products contain no 3TG, cobalt or mica.',
  '2차 협력사 확인 중 (양극재 공급사 미회신)':
    'Under review with sub-tier supplier (cathode supplier has not responded)',
  '코발트 제련소는 양극재 공급사에 CMRT 회신을 요청해 둔 상태입니다.':
    'We have requested a CMRT from our cathode material supplier for the cobalt smelters.',
  'S2 근로시간 관리 항목의 개선 계획과 일정이 빠져 있습니다. 교대조 운영 계획을 의견란에 적어 다시 제출해 주세요.':
    'The improvement plan and timeline for S2 (working hours) are missing. Please describe your shift plan in the comments and resubmit.',
  'E4 온실가스 배출량이 전년 대비 크게 달라졌습니다. 산정 범위(사업장)와 근거 자료를 첨부해 주세요.':
    'E4 GHG emissions changed significantly from last year. Please attach the calculation boundary (sites covered) and supporting data.',
  '취약 항목은 하반기 현장 점검에서 확인 예정입니다.':
    'Weak areas will be verified during the second-half on-site audit.',
  '{0}년 협력사 ESG 자가진단': '{0} Supplier ESG Self-Assessment',
  '공급망 실사 대응을 위한 연간 ESG 자가진단입니다. 인증서 등 증빙을 첨부해 주시고, 분쟁광물(3TG)·코발트 제련소 목록은 최신 CMRT/EMRT 기준으로 작성해 주세요.':
    'This is our annual ESG self-assessment for supply chain due diligence. Please attach certificates and other evidence, and complete the conflict minerals (3TG) and cobalt smelter lists based on the latest CMRT/EMRT.',
  '연간 ESG 자가진단입니다. 증빙과 분쟁광물 제련소 목록을 함께 제출해 주세요.':
    'This is our annual ESG self-assessment. Please submit your evidence together with the conflict minerals smelter list.',

  // ---- evaluation feedback and cycles
  '어댑터 절연·리플 불량이 반복되어 로트 불합격률이 기준을 크게 넘었고 납기 준수율도 최하위입니다. 출하검사 전수화와 근본 원인 대책을 시정조치 요구서로 요청합니다. 다음 평가에서도 E등급이면 물량 축소를 검토합니다.':
    'Recurring adapter insulation and ripple defects pushed your lot rejection rate well above target, and your on-time delivery is the lowest in the panel. Through a corrective action request we are asking for 100% outgoing inspection and root cause countermeasures. If you score E again in the next review, we will consider reducing your volume.',
  '사출 외관(웰드라인·색차) 불량과 납기 지연이 이어지고 있습니다. 금형 온도 관리와 건조 조건 표준화, 2교대 전환 계획을 제출해 주세요.':
    'Cosmetic molding defects (weld lines, color mismatch) and late deliveries continue. Please submit a plan for mold temperature control, standardized drying conditions and moving to two shifts.',
  '품질은 안정적이나 할당(allocation) 이슈로 납기 준수율이 낮습니다. 12주 확정 구간 운영과 주간 공급 계획 공유를 요청합니다.':
    'Quality is stable, but on-time delivery is low due to allocation issues. We request a 12-week frozen window and weekly supply plan updates.',
  'CNC 가공 치수 산포와 아노다이징 색차 불량이 늘었습니다. 공정능력(Cpk) 개선 계획과 금형·지그 점검 결과를 제출해 주세요.':
    'CNC dimensional variation and anodizing color defects have increased. Please submit a process capability (Cpk) improvement plan and the results of your tooling and fixture inspection.',
  '셀 용량 편차와 납기 지연이 있습니다. 분쟁광물(코발트) 제련소 확인도 조속히 마무리해 주세요.':
    'We are seeing cell capacity variation and late deliveries. Please also complete the cobalt smelter verification as soon as possible.',
  '패널 휘점·무라 불량률 개선이 필요합니다. 출하 전 에이징 조건 강화 결과를 공유해 주세요.':
    'The bright dot and mura defect rate needs to improve. Please share the results of the tightened pre-shipment aging conditions.',
  'HDD 납기 변동이 큽니다. 안전재고(허브) 운영 방안을 협의하고자 합니다.':
    'HDD delivery performance is highly variable. We would like to discuss a safety stock (hub inventory) arrangement.',
  '카메라 모듈 수율과 환경 인증 갱신 일정을 확인해 주세요.':
    'Please confirm your camera module yield and the renewal schedule for your environmental certification.',
  '{0} 결과 확정': 'Finalize results: {0}',
  '등급 분포와 시정조치 대상 확인했습니다.':
    'Reviewed the grade distribution and the suppliers flagged for corrective action.',
  '{0}년 상반기': 'H1 {0}',
  '{0}년 하반기': 'H2 {0}',
  '{0} 정기평가': '{0} Supplier Scorecard Review',
  '납기 지연으로 집계된 발주 중 3건은 귀사 요청으로 입고일을 2주 늦춘 건입니다. 변경 합의 메일을 첨부하오니 제외 후 재산정을 요청드립니다.':
    'Three of the POs counted as late were ones where your team asked us to push receipt out by two weeks. We have attached the emails confirming the agreed change and ask that you exclude them and recalculate.',
  '납기 변경 합의 3건을 확인해 제외하고 재산정했습니다. 변경 합의는 앞으로 포털의 발주 변경 요청으로 남겨 주세요.':
    'We confirmed the three agreed date changes, excluded them and recalculated. Going forward, please record agreed changes as PO change requests in the portal.',
  '{0}년 {1}~{2}월 중점 관리 협력사 실적평가': 'Watch-List Supplier Performance Review, Months {1}–{2} {0}',
  '불량률에 반영된 C 커버 로트 1건은 도면 리비전 변경(R0.3 → R0.5) 전 재고였습니다. 설계 변경 통보 이전 생산분이므로 PPM 산정에서 제외를 요청드립니다.':
    'One C-cover lot counted in the defect rate was inventory built before the drawing revision change (R0.3 → R0.5). Since it was produced before the engineering change notice, we request that it be excluded from the PPM calculation.',
  '기구·전원 협력사 수시평가 (신모델 양산 전 점검)':
    'Mechanical & Power Supplier Ad Hoc Review (Pre-Production Check for New Models)',

  // ---- corrective actions
  '창고·운송 중 재고 전량 Hi-pot/리플 전수 재검사, 의심 로트(트랜스 2개 로트) 출하 보류':
    '100% Hi-pot/ripple re-test of all inventory in warehouses and in transit; shipments of suspect lots (two transformer lots) on hold',
  '트랜스포머 절연 테이프 공급처 변경 후 두께 편차 발생. 변경점(4M) 신고 없이 투입되었고 출하검사가 샘플링(AQL 1.0)이라 유출됨':
    'Thickness variation after a change of transformer insulation tape supplier. The material was introduced without a 4M change notification, and the defects escaped because outgoing inspection was sample-based (AQL 1.0).',
  '절연 테이프를 승인 공급처로 원복, 변경 로트 전량 폐기. 출하 Hi-pot 검사를 전수로 전환하고 리플 측정 항목 추가':
    'Reverted insulation tape to the approved source and scrapped all affected lots. Switched outgoing Hi-pot testing to 100% and added a ripple measurement.',
  '2차 협력사 4M 변경 신고 절차 재교육, 트랜스 입고검사에 절연 두께 측정 추가':
    'Retrained sub-tier suppliers on the 4M change notification process; added insulation thickness measurement to transformer incoming inspection.',
  '품질보증부 Liu Yang 부장': 'Liu Yang, Quality Assurance Manager',
  '절연 테이프 원복 후 6개 로트(42,000대) 출하 Hi-pot 전수 불량 0건. 4M 변경 신고서 양식과 교육 기록 첨부':
    'Zero failures in 100% outgoing Hi-pot testing across six lots (42,000 units) since reverting the insulation tape. 4M change notification form and training records attached.',
  '보유 재고 3개 로트 전수 외관 선별, 한도견본 재배포':
    '100% cosmetic sort of three lots in stock; boundary samples reissued',
  '금형 온도 조절기 고장으로 고정측 온도가 설정 대비 12℃ 낮았고, 원료 건조 시간이 표준(4시간)에 못 미침':
    'A failed mold temperature controller left the stationary half 12°C below setpoint, and resin drying time fell short of the 4-hour standard.',
  '온도 조절기 교체와 금형 온도 인터록 설치, 건조기 타이머 잠금':
    'Replaced the temperature controller, installed a mold temperature interlock and locked the dryer timer.',
  '초·중·종물 외관 검사에 색차계 측정 추가, 금형 예방 보전 주기 단축':
    'Added colorimeter measurement to first-, middle- and last-piece cosmetic inspection; shortened the mold preventive maintenance interval.',
  '조치 후 4개 로트 연속 색차 ΔE 0.6 이하, 웰드라인 불량 0건. 측정 데이터와 인터록 설치 사진 첨부':
    'Four consecutive lots since the fix with color difference ΔE ≤ 0.6 and zero weld-line defects. Measurement data and photos of the interlock installation attached.',
  '동일 주차 생산 패널 재에이징(4시간) 후 재검사, 휘점 2개 이상 선별':
    'Re-aged (4 hours) and re-inspected panels built in the same week; sorted out panels with two or more bright dots',
  '셀 공정 이물(파티클) 관리 한도 초과. 클린룸 FFU 필터 교체 주기 초과가 원인':
    'Particle contamination in the cell process exceeded control limits, caused by overdue cleanroom FFU filter replacement.',
  'FFU 필터 전면 교체, 파티클 모니터링 경보 한도 하향':
    'Replaced all FFU filters and lowered the particle monitoring alarm threshold.',
  '출하 에이징 2시간 → 4시간 상향 (3개월 한시), 휘점 검사 자동화 도입':
    'Extended outgoing aging from 2 to 4 hours (for three months); introduced automated bright dot inspection.',
  '필터 교체 후 휘점 불량률 0.9% → 0.2%':
    'Bright dot defect rate down from 0.9% to 0.2% after filter replacement',
  '가공 완료 재고 전수 치수 검사(힌지 보스 위치), 불량 312개 선별':
    '100% dimensional inspection of machined inventory (hinge boss position); 312 defective parts sorted out',
  'CNC 5호기 스핀들 열변위 보정 미적용, 지그 클램프 마모':
    'Thermal displacement compensation not applied to the spindle of CNC machine #5; worn fixture clamps',
  '열변위 보정 적용, 지그 클램프 교체, 초물 3차원 측정 의무화':
    'Applied thermal displacement compensation, replaced fixture clamps and made CMM measurement of first articles mandatory.',
  '지그 수명 관리대장 운영, Cpk 월간 보고': 'Fixture life tracking log; monthly Cpk reporting.',
  '힌지 보스 위치 Cpk 0.92 → 1.58로 개선. 3개월 치수 불량 0건 유지':
    'Hinge boss position Cpk improved from 0.92 to 1.58. Zero dimensional defects for three months.',
  '확정 발주분 우선 배정, 주간 공급 계획 공유':
    'Priority allocation to firm orders; weekly supply plan updates',
  '웨이퍼 할당 부족과 패키징 리드타임 증가': 'Wafer allocation shortfall and longer packaging lead times',
  '12주 확정 구간 물량에 대한 버퍼 재고 운영':
    'Buffer inventory for volumes within the 12-week frozen window',
  '분기별 수요 예측 합의 회의': 'Quarterly demand forecast alignment meetings',
  '확정 구간 납기 준수율 96% 회복': 'On-time delivery within the frozen window back to 96%',
  '재고 전수 선별과 의심 로트 출하 보류': '100% sort of inventory; shipments of suspect lots on hold',
  '작업 표준 미준수와 공정 검사 누락 (5Why 분석 첨부)':
    'Work instructions not followed and in-process inspection skipped (5 Whys analysis attached)',
  '작업 표준 개정과 작업자 재교육, 공정 검사 항목 추가':
    'Revised work instructions, retrained operators and added in-process inspection items',
  '월간 내부 심사 항목에 반영': 'Added to the monthly internal audit checklist',
  품질팀장: 'Quality Manager',
  '조치 후 3개월간 동일 불량 재발 없음. 교육 기록과 검사 데이터 첨부':
    'No recurrence of the defect in the three months since the fix. Training records and inspection data attached.',
  '작업자 부주의': 'Operator error',
  '근본 원인이 "작업자 부주의"로만 되어 있습니다. 왜 유출되었는지(검출 실패 원인)까지 5Why로 분석해 주세요.':
    'The root cause only says "Operator error". Please use 5 Whys to analyze why the defect escaped (why detection failed) as well.',
  '원인 분석과 대책이 타당합니다. 완료 후 효과 데이터(3개 로트 이상)를 제출해 주세요.':
    'The root cause analysis and countermeasures are sound. Once complete, please submit effectiveness data (at least three lots).',
  '효과 확인했습니다. 종결합니다.': 'Effectiveness verified. Closing.',
  '동일 불량 재발 건입니다. 8D 보고서로 회신 바랍니다.':
    'This is a repeat of the same defect. Please respond with an 8D report.',
  '8D 완료, 후속 3개 로트 합격 확인': '8D complete; next three lots confirmed accepted',
  '정기 공정심사 지적사항 개선 (셀 입고검사·추적성)':
    'Process Audit Findings Remediation (Cell Incoming Inspection & Traceability)',
  '정기 공정심사에서 확인된 부적합입니다. ① 셀 입고검사 기록에 로트 추적 정보 누락 ② 에이징 공정 온도 기록계 교정 기한 경과 ③ 코발트 제련소 실사 자료 미비. 항목별 개선 계획을 제출해 주세요.':
    'Nonconformities found in the periodic process audit: (1) lot traceability data missing from cell incoming inspection records; (2) aging process temperature recorder past its calibration due date; (3) incomplete cobalt smelter due diligence documentation. Please submit an improvement plan for each finding.',
  '셀 입고검사 로트 추적 정보 누락': 'Lot traceability data missing from cell incoming inspection records',
  '에이징 온도 기록계 교정 기한 경과': 'Aging temperature recorder past calibration due date',
  '코발트 제련소 실사 자료 미비': 'Incomplete cobalt smelter due diligence documentation',
  '엔터프라이즈 HDD 납기 지연 재발 방지': 'Prevent Recurring Late Deliveries of Enterprise HDDs',
  '최근 3개월 확약 납기 대비 평균 6일 지연이 반복되어 서버 조립 라인 계획 변경이 2회 발생했습니다. 허브 재고 운영 등 재발 방지 대책을 제출해 주세요.':
    'Over the last three months, deliveries have repeatedly arrived an average of six days after the committed date, forcing two changes to the server assembly line schedule. Please submit countermeasures, such as hub inventory, to prevent recurrence.',
  '확약 납기 대비 평균 6일 지연 (최근 3개월)': 'Average of 6 days late vs. committed date (last 3 months)',
  'GPU 할당 부족에 따른 납기 미준수 개선': 'Improve On-Time Delivery Missed Due to GPU Allocation Shortfall',
  '최근 9개월 납기 준수율이 70% 수준으로 떨어져 16형 고사양 모델 생산이 3회 중단되었습니다. 확정 구간(12주) 물량 보장 방안과 주간 공급 계획 공유 체계를 제출해 주세요.':
    'On-time delivery has fallen to about 70% over the last nine months, halting production of the high-end 16-inch model three times. Please submit a plan to guarantee volumes within the 12-week frozen window and a process for sharing weekly supply plans.',
  '납기 준수율 70% 수준 (목표 95%)': 'On-time delivery around 70% (target 95%)',
  '확약 납기 변경 통보가 출하 직전에 이루어짐':
    'Changes to committed dates communicated just before shipment',

  // ---- sourcing: cost breakdown
  '원재료·구매 부품': 'Raw materials & purchased parts',
  '가공·조립 공수': 'Machining & assembly labor',
  '제조 간접비·감가상각': 'Manufacturing overhead & depreciation',
  일반관리비·이윤: 'SG&A & profit',

  // ---- sourcing: RFx events
  '{0}년 하반기 배터리 팩 54Wh 물량 배정': 'H2 {0} 54Wh Battery Pack Volume Allocation',
  '4셀 54Wh 배터리 팩 하반기 물량에 대한 견적 요청입니다. 2원화 유지, 물량 배분은 견적 결과에 따릅니다.':
    'Request for quotation for second-half volumes of the 4-cell 54Wh battery pack. We will keep two sources; volume split will follow the quote results.',
  '셀 단가 인하분 반영': 'Reflects lower cell pricing',
  '국내 생산, 리드타임 4주': 'Domestic production, 4-week lead time',
  '카메라·스피커 모듈 연간 단가 견적': 'Camera & Speaker Module Annual Pricing',
  'FHD IR 카메라 모듈과 스피커 모듈의 차년도 연간 물량 견적입니다.':
    "Quotation for next year's annual volumes of the FHD IR camera module and speaker module.",
  '카메라 모듈은 외주 조달': 'Camera module outsourced',
  '최저가 대비 2% 이상 개선된 최종 견적을 요청드립니다.':
    'Please submit a best and final offer at least 2% below the lowest price.',
  '{0}년 USB-C 어댑터 65W/100W 연간 물량': '{0} USB-C Adapter 65W/100W Annual Volume',
  'GaN 어댑터 2종의 연간 물량 견적입니다. DoE Level VI, 안전 인증(KC/UL/CE) 유지 조건.':
    'Quotation for annual volumes of two GaN adapters. DoE Level VI and safety certifications (KC/UL/CE) must be maintained.',
  '태국 공장 생산분 포함': 'Includes production from Thailand plant',
  '어댑터 생산 라인 미보유': 'No adapter production line',
  '65W는 목표가 대비 여유가 있습니다. 최종 견적을 제출해 주세요.':
    'The 65W pricing is still above target. Please submit your best and final offer.',
  'AC 플러그 타입별 물량 비중을 알 수 있을까요?': 'Could you share the volume mix by AC plug type?',
  'KR 35%, US 40%, EU 20%, 기타 5% 수준이며 분기별 포캐스트로 확정합니다.':
    'Roughly KR 35%, US 40%, EU 20% and other 5%; it will be confirmed in the quarterly forecast.',
  '노트북 14형 기구 커버 (A/C/D) 원가절감 견적': '14" Notebook Covers (A/C/D) Cost Reduction RFQ',
  'ZB-7450 A/C/D 커버의 VE 제안 포함 견적입니다. 원가 구성 제출 필수.':
    'Quotation for ZB-7450 A/C/D covers, including VE proposals. Cost breakdown required.',
  'CNC 사이클타임 단축 VE 반영': 'Includes VE from reduced CNC cycle time',
  '신규 금형·지그 필요': 'New tooling and fixtures required',
  '대형 외장 부품 생산 설비 없음': 'No equipment for large exterior parts',
  '14/16형 FHD+ 패널 하반기 물량 배정': '14"/16" FHD+ Panel H2 Volume Allocation',
  'IPS FHD+ 패널 2종의 하반기 물량 견적입니다. 불량 화소 기준은 ISO 9241-307 Class I.':
    'Quotation for second-half volumes of two IPS FHD+ panels. Pixel defect criteria: ISO 9241-307 Class I.',
  '16형은 8.6세대 라인 전환으로 단가 인하 가능': 'Lower 16" pricing possible after moving to Gen 8.6 line',
  '물량 배분은 라인별 최저가 기준입니다. 최종 견적을 제출해 주세요.':
    'Volume will be allocated to the lowest price per line. Please submit your best and final offer.',
  '열모듈·서버 팬 연간 단가 견적': 'Thermal Module & Server Fan Annual Pricing',
  '노트북 열모듈 2종과 서버 핫스왑 팬의 연간 단가 견적입니다.':
    'Annual pricing quotation for two notebook thermal modules and a hot-swap server fan.',
  '팬은 자사 생산, 열모듈은 외주': 'Fans made in-house; thermal modules outsourced',
  '키보드·터치패드 차년도 단가 견적': "Keyboard & Touchpad Next Year's Pricing",
  '백라이트 키보드 3종과 글래스 터치패드의 차년도 단가 견적입니다.':
    "Quotation for next year's pricing on three backlit keyboards and the glass touchpad.",
  '태국 공장 생산분 관세 절감 반영': 'Reflects tariff savings on production from Thailand plant',
  '키보드 생산 품목 아님': 'Keyboards are not in our product range',
  'ODM 턴키 조달 기준': 'Based on ODM turnkey sourcing',
  '서버 L10 통합·검사 용역 (ZR-760/660) 재계약':
    'Server L10 Integration & Test Services (ZR-760/660) Renewal',
  '서버 시스템 조립, 펌웨어 적재, 24시간 번인, 구성 검증을 포함한 L10 용역 제안 요청입니다. 멕시코·말레이시아 등 중국 외 생산 옵션을 함께 제안해 주세요.':
    'Request for proposal for L10 services covering server system assembly, firmware loading, 24-hour burn-in and configuration verification. Please also propose production options outside China, such as Mexico or Malaysia.',
  '번인 24h 포함, 불량 재작업 포함 단가': 'Unit price includes 24h burn-in and defect rework',
  '쿤산 기준. 과달라하라 공장은 2027년 2분기부터 +6%': 'Based on Kunshan. Guadalajara plant +6% from Q2 2027',
  '충칭 서버 라인 신설': 'New server line in Chongqing',
  '페낭 생산, 관세 영향 없음': 'Produced in Penang, no tariff impact',
  '번인 공정 자동화율과 재작업 비용 포함 여부를 명확히 한 최종 제안을 요청드립니다.':
    'Please submit a final proposal that clearly states the burn-in automation rate and whether rework costs are included.',
  '번인 테스트 시 전력 비용은 단가에 포함해야 합니까?':
    'Should power costs during burn-in testing be included in the unit price?',
  '네, 전력·설비 상각을 모두 포함한 단가로 제출해 주세요. 원가 구성에 별도 항목으로 표시 바랍니다.':
    'Yes, please quote a unit price that includes both power and equipment depreciation, and show them as separate items in the cost breakdown.',
  '노트북 힌지 2원화 소싱 (14/16형)': 'Notebook Hinge Second Sourcing (14"/16")',
  '단독 공급원인 힌지의 2원화를 위한 견적입니다. MIM 공법, 토크 사양 및 30,000회 내구 시험 성적 제출 필수.':
    'Quotation to qualify a second source for the single-sourced hinges. MIM process; torque specifications and 30,000-cycle durability test results required.',
  '현 양산 단가 대비 인하': 'Below current production price',
  'MIM 금형 신규 제작 6주': 'New MIM tooling, 6 weeks',
  '토크 사양의 측정 조건(개폐 각도, 온도)을 알려 주십시오.':
    'Could you tell us the measurement conditions (opening angle, temperature) for the torque specification?',
  '상온 23±2℃, 개폐각 90°에서 측정하며 상세 조건은 도면 주기 5항을 참조하세요.':
    'Measured at room temperature (23±2°C) at a 90° opening angle. See drawing note 5 for detailed conditions.',
  'LCD 베젤 14형 국내 2원화 견적': '14" LCD Bezel Domestic Second Source RFQ',
  'LCD 베젤(B 커버)의 국내 2원화 견적입니다. 색차 ΔE 1.0 이내, 웰드라인 한도견본 기준.':
    'Quotation to qualify a domestic second source for the LCD bezel (B cover). Color difference within ΔE 1.0; weld lines per boundary samples.',
  '국내 생산, 납기 3주. 금형 이관 가능': 'Domestic production, 3-week lead time. Tooling transfer possible',
  '{0}년 1분기 DDR5 메모리 물량 배정': 'Q1 {0} DDR5 Memory Volume Allocation',
  'SO-DIMM 16GB, RDIMM 32/64GB의 1분기 물량 배정 견적입니다. 분기 고정 단가로 제출해 주세요.':
    'Quotation for Q1 volume allocation of 16GB SO-DIMM and 32/64GB RDIMM. Please quote fixed quarterly pricing.',
  '인도 생산 PBA·완제품 조립 역량 조사 (RFI)': 'India PBA & Final Assembly Capability Survey (RFI)',
  '인도 내 PBA/완제품 조립 역량, PLI 인센티브 적용 여부, 현지 부품 조달 비중에 대한 정보 요청입니다.':
    'Request for information on PBA and final assembly capabilities in India, PLI incentive eligibility and local parts sourcing content.',
  '참고 물량': 'Indicative volume',
  '첸나이 공장 2027년 1분기 가동 예정': 'Chennai plant scheduled to start operations in Q1 2027',
  'Wi-Fi 7 모듈 2원화 견적': 'Wi-Fi 7 Module Second Source RFQ',
  'Wi-Fi 7 + BT 5.4 M.2 2230 모듈 2원화 검토용 견적입니다. (작성 중)':
    'Quotation to evaluate a second source for the Wi-Fi 7 + BT 5.4 M.2 2230 module. (Draft)',
  '엔터프라이즈 HDD 12TB 스팟 물량': 'Enterprise HDD 12TB Spot Buy',
  '프로젝트성 추가 물량 3,000대 견적.': 'Quotation for 3,000 additional units for a customer project.',
  'HDD 미취급': 'We do not carry HDDs',
  '고객 프로젝트 보류로 추가 물량 취소':
    'Additional volume canceled because the customer project was put on hold',
  'DAP 당사 지정 창고': 'DAP buyer-designated warehouse',
  '금형·지그 일시불 (1회)': 'Tooling and fixtures, one-time charge',
  '{0} 낙찰': 'Awarded under {0}',

  // ---- sourcing: auctions
  '{0}년 메인 PCB 연간 물량 역경매': '{0} Main PCB Annual Volume Reverse Auction',
  '노트북 10층 HDI, 서버 16층 PCB 연간 물량. 총액 기준 순위 공개, 마감 3분 전 입찰 시 자동 연장.':
    'Annual volumes of 10-layer HDI notebook PCBs and 16-layer server PCBs. Rank is shown on total value; bids in the last 3 minutes extend the auction automatically.',
  '{0}년 포장재 연간 물량 역경매': '{0} Packaging Materials Annual Volume Reverse Auction',
  '펄프몰드 완충재·박스 3종 연간 물량. 재생 소재 100%, FSC 인증 조건.':
    'Annual volumes of molded pulp cushioning and three box types. 100% recycled material; FSC certification required.',
};
