import type { Catalog } from '@zaidentia/shared/i18n';

/** English for the seeded contract clause library, evaluation sheets and ESG questionnaire. */
export const en: Catalog = {
  // ---- contract clauses
  목적: 'Purpose',
  '본 계약은 {{buyer.name}}(이하 "갑")과 {{supplier.name}}(이하 "을") 사이의 물품 공급 거래에 관한 기본 사항을 정함을 목적으로 한다.':
    'This Agreement sets forth the general terms and conditions governing the supply of goods by {{supplier.name}} ("Supplier") to {{buyer.name}} ("Buyer").',
  '적용 범위': 'Scope',
  '① 본 계약은 갑이 을에게 발주하는 모든 개별 거래(이하 "개별계약")에 적용된다.\n② 개별계약에서 본 계약과 다르게 정한 경우에는 개별계약이 우선한다.':
    '(1) This Agreement applies to every individual transaction ordered by Buyer from Supplier (each, an "Individual Contract").\n(2) Where an Individual Contract provides otherwise than this Agreement, the Individual Contract shall prevail.',
  '개별계약의 성립': 'Formation of Individual Contracts',
  '① 개별계약은 갑이 품명, 규격, 수량, 단가, 납기, 납품 장소를 적은 발주서를 을에게 보내고 을이 이를 승낙함으로써 성립한다.\n② 을이 발주서를 받은 날부터 3영업일 안에 거절 의사를 표시하지 않으면 승낙한 것으로 본다.':
    '(1) An Individual Contract is formed when Buyer issues to Supplier a purchase order stating the item, specifications, quantity, unit price, delivery date and delivery location, and Supplier accepts it.\n(2) Supplier shall be deemed to have accepted a purchase order unless it gives notice of rejection within three (3) business days after receipt.',
  납품: 'Delivery',
  '① 을은 개별계약에서 정한 납기와 장소에 물품을 납품한다. 납품 조건은 {{contract.deliveryTerms}}로 한다.\n② 을은 납기를 지킬 수 없을 것으로 예상되면 즉시 그 사유와 예정 납기를 갑에게 서면으로 알린다.':
    '(1) Supplier shall deliver the goods on the date and at the location specified in the Individual Contract. Delivery terms shall be {{contract.deliveryTerms}}.\n(2) If Supplier anticipates that it cannot meet a delivery date, it shall promptly notify Buyer in writing of the reason and the expected delivery date.',
  검수: 'Inspection and Acceptance',
  '① 갑은 물품을 받은 날부터 10일 안에 검사를 마치고 그 결과를 을에게 알린다.\n② 검사에 불합격한 물품은 을이 자기 비용으로 회수하고 갑이 정한 기한 안에 대체품을 납품한다.':
    '(1) Buyer shall complete its inspection within ten (10) days after receipt of the goods and notify Supplier of the results.\n(2) Supplier shall, at its own expense, retrieve any goods that fail inspection and deliver replacements within the period specified by Buyer.',
  '대금 지급': 'Payment',
  '① 갑은 검수에 합격한 물품의 대금을 {{contract.paymentTerms}} 조건으로 을에게 지급한다.\n② 단가는 갑과 을이 합의하여 정한 단가로 하며, 원자재 가격 변동 등 사정이 있으면 어느 당사자든 조정을 요청할 수 있다.':
    '(1) Buyer shall pay Supplier for goods that pass inspection on {{contract.paymentTerms}} terms.\n(2) Unit prices shall be as mutually agreed by the parties. Either party may request a price adjustment in the event of changed circumstances, such as fluctuations in raw material prices.',
  '하도급대금의 지급': 'Payment of Subcontract Price',
  '갑은 목적물 수령일부터 60일 안에 하도급대금을 지급한다. 이 기한을 넘겨 지급하는 경우 「하도급거래 공정화에 관한 법률」에서 정한 지연이자를 함께 지급한다.':
    'Buyer shall pay the subcontract price within sixty (60) days after receipt of the goods. Any payment made after this period shall bear late-payment interest at the rate prescribed by the Fair Transactions in Subcontracting Act.',
  '품질 보증': 'Quality Assurance',
  '① 을은 납품하는 물품이 갑이 승인한 도면, 사양서 및 품질 기준에 맞음을 보증한다.\n② 을은 갑의 사전 승인 없이 원자재, 설비, 공법, 생산 장소 등 품질에 영향을 줄 수 있는 사항(4M)을 변경하지 않는다.':
    '(1) Supplier warrants that the goods delivered conform to the drawings, specifications and quality standards approved by Buyer.\n(2) Supplier shall not change any matter that may affect quality (4M), including materials, equipment, processes or production site, without the prior approval of Buyer.',
  '하자 담보': 'Warranty',
  '을은 물품 납품일부터 {{var.warrantyPeriod}} 동안 하자를 보증하며, 이 기간에 발견된 하자는 을의 비용으로 보수하거나 교환한다.':
    'Supplier warrants the goods against defects for {{var.warrantyPeriod}} from the date of delivery and shall, at its own expense, repair or replace any goods found defective during this period.',
  '시정 조치': 'Corrective Action',
  '갑이 품질 문제에 대해 시정 조치를 요구하면 을은 원인 분석과 재발 방지 대책을 갑이 정한 기한 안에 서면으로 제출하고 이행한다.':
    'When Buyer requests corrective action for a quality issue, Supplier shall submit in writing a root cause analysis and preventive measures within the period specified by Buyer, and shall implement them.',
  '품질 점검': 'Quality Audits',
  '갑은 을에게 미리 알린 뒤 을의 생산 현장과 품질 관리 체계를 점검할 수 있으며, 을은 이에 협조한다.':
    "Upon prior notice to Supplier, Buyer may audit Supplier's production sites and quality management system, and Supplier shall cooperate with such audits.",
  '부적합품 비용': 'Cost of Nonconforming Goods',
  '을의 귀책으로 생긴 부적합품의 선별, 재작업, 생산 라인 정지 등에 드는 비용은 을이 부담한다.':
    'Supplier shall bear all costs of sorting, rework, production line stoppages and the like arising from nonconforming goods attributable to Supplier.',
  손해배상: 'Indemnification',
  '갑 또는 을이 본 계약 또는 개별계약을 위반하여 상대방에게 손해를 끼친 경우 그 손해를 배상한다. 다만 고의 또는 과실이 없음을 증명한 경우에는 그러하지 아니하다.':
    'A party that breaches this Agreement or any Individual Contract shall compensate the other party for the resulting damages, unless it proves that the breach occurred without its willful misconduct or negligence.',
  '제조물 책임': 'Product Liability',
  '을이 납품한 물품의 결함으로 제3자에게 손해가 생긴 경우 을은 자기 책임과 비용으로 이를 처리하며, 갑이 먼저 배상한 경우 을에게 구상할 수 있다.':
    'If a defect in goods delivered by Supplier causes damage to a third party, Supplier shall resolve the matter at its own responsibility and expense. If Buyer has compensated the third party first, Buyer may seek reimbursement from Supplier.',
  지식재산권: 'Intellectual Property',
  '① 갑이 제공한 도면, 사양서 등 기술 자료에 관한 권리는 갑에게 있다.\n② 을은 납품 물품이 제3자의 지식재산권을 침해하지 않음을 보증한다.':
    '(1) All rights in drawings, specifications and other technical data provided by Buyer remain with Buyer.\n(2) Supplier warrants that the goods delivered do not infringe the intellectual property rights of any third party.',
  '비밀 유지': 'Confidentiality',
  '① 갑과 을은 본 계약과 관련하여 알게 된 상대방의 기술상·영업상 정보를 상대방의 서면 동의 없이 제3자에게 누설하거나 본 계약 외의 목적으로 사용하지 않는다.\n② 이 의무는 본 계약이 끝난 뒤에도 3년간 유지된다.':
    "(1) Neither party shall disclose to any third party, or use for any purpose other than this Agreement, the other party's technical or business information obtained in connection with this Agreement without the other party's prior written consent.\n(2) This obligation shall survive for three (3) years after the termination or expiration of this Agreement.",
  '기술 자료 요구의 제한': 'Limits on Requests for Technical Data',
  '갑은 정당한 사유 없이 을에게 기술 자료를 요구하지 않으며, 정당한 사유로 요구하는 경우 그 목적, 권리 귀속, 대가 등을 적은 서면을 미리 을에게 준다.':
    'Buyer shall not request technical data from Supplier without legitimate reason. Where it does so for a legitimate reason, Buyer shall first provide Supplier with a written statement of the purpose, ownership of rights, compensation and other relevant terms.',
  '본 계약은 {{buyer.name}}(이하 "갑")과 {{supplier.name}}(이하 "을")이 {{var.purpose}}을(를) 위하여 서로 제공하는 비밀 정보의 보호에 관한 사항을 정한다.':
    'This Agreement sets forth the terms for protecting confidential information exchanged between {{buyer.name}} ("Buyer") and {{supplier.name}} ("Supplier") for the purpose of {{var.purpose}}.',
  '비밀 정보': 'Confidential Information',
  '비밀 정보란 한 당사자가 상대방에게 제공하는 기술, 영업, 경영에 관한 정보로서 비밀임을 표시하였거나 그 성질상 비밀로 다루어야 하는 정보를 말한다. 다만 이미 공개된 정보, 받기 전부터 알고 있던 정보, 제3자로부터 적법하게 얻은 정보는 제외한다.':
    '"Confidential Information" means technical, business or management information that one party provides to the other and that is marked as confidential or by its nature should be treated as confidential. Confidential Information excludes information that is publicly available, was known to the receiving party before disclosure, or was lawfully obtained from a third party.',
  '반환 및 파기': 'Return and Destruction',
  '계약이 끝나거나 제공한 당사자가 요청하면, 받은 당사자는 비밀 정보와 그 사본을 지체 없이 반환하거나 파기하고 그 사실을 서면으로 확인해 준다.':
    'Upon termination of this Agreement or at the request of the disclosing party, the receiving party shall promptly return or destroy all Confidential Information and copies thereof and confirm having done so in writing.',
  '법규 준수 및 윤리': 'Compliance and Business Ethics',
  '갑과 을은 거래와 관련된 법령을 지키며, 을은 갑의 임직원에게 금품, 향응 등 부당한 이익을 제공하지 않는다.':
    "Each party shall comply with all laws applicable to the transactions hereunder, and Supplier shall not offer Buyer's officers or employees any money, gifts, entertainment or other improper benefit.",
  '공급망 ESG': 'Supply Chain ESG',
  '을은 노동·인권, 안전보건, 환경 관련 법령을 지키며, 갑이 요청하면 관련 자료를 제출하고 갑의 공급망 실사에 협조한다.':
    "Supplier shall comply with all laws relating to labor and human rights, health and safety, and the environment, and shall, upon Buyer's request, submit related documentation and cooperate with Buyer's supply chain due diligence.",
  '계약 기간': 'Term',
  '① 본 계약의 기간은 {{contract.startDate}}부터 {{contract.endDate}}까지로 한다.\n② {{contract.renewalText}}':
    '(1) The term of this Agreement shall be from {{contract.startDate}} to {{contract.endDate}}.\n(2) {{contract.renewalText}}',
  '계약 해지': 'Termination',
  '① 갑 또는 을은 상대방이 다음 각 호의 어느 하나에 해당하면 서면 통지로 본 계약을 해지할 수 있다.\n1. 본 계약 또는 개별계약을 위반하고 시정을 요구받은 날부터 14일 안에 시정하지 않은 경우\n2. 어음·수표의 부도, 파산이나 회생 절차 개시 신청 등으로 계약 이행이 어렵다고 인정되는 경우\n② 해지는 이미 성립한 개별계약의 이행에 영향을 미치지 않는다.':
    '(1) Either party may terminate this Agreement by written notice if the other party:\n1. breaches this Agreement or any Individual Contract and fails to cure the breach within fourteen (14) days after receiving a demand to do so; or\n2. is reasonably deemed unable to perform this Agreement due to dishonor of notes or checks, a petition for bankruptcy or rehabilitation proceedings, or similar events.\n(2) Termination shall not affect the performance of Individual Contracts already formed.',
  '분쟁 해결': 'Dispute Resolution',
  '본 계약과 관련한 분쟁은 서로 협의하여 해결하며, 협의가 이루어지지 않으면 {{var.court}}을 제1심 관할 법원으로 한다.':
    'The parties shall seek to resolve any dispute arising in connection with this Agreement through good-faith consultation. If no resolution is reached, {{var.court}} shall have jurisdiction as the court of first instance.',
  기타: 'Miscellaneous',
  '본 계약에 정하지 않은 사항은 관련 법령과 상관례에 따른다. 갑과 을은 본 계약의 성립을 증명하기 위해 전자적 방식으로 서명하고 각자 보관한다.':
    'Matters not provided for in this Agreement shall be governed by applicable law and commercial custom. In witness of this Agreement, the parties have signed it electronically and each shall retain a copy.',
  // ---- contract templates
  '물품 기본거래계약서': 'Master Supply Agreement',
  '표준 예시 — 사용 전 법무 검토가 필요합니다. 1년, 자동 갱신.':
    'Standard example — requires legal review before use. 1-year term, auto-renewal.',
  '1년': '1 year',
  '갑의 본점 소재지를 관할하는 지방법원': "the competent court for the location of Buyer's principal office",
  품질보증협약서: 'Quality Assurance Agreement',
  '표준 예시 — 사용 전 법무 검토가 필요합니다. 2년, 자동 갱신.':
    'Standard example — requires legal review before use. 2-year term, auto-renewal.',
  비밀유지계약서: 'Non-Disclosure Agreement',
  '표준 예시 — 사용 전 법무 검토가 필요합니다. 3년, 갱신 없음.':
    'Standard example — requires legal review before use. 3-year term, no renewal.',

  // ---- evaluation sheets
  '납입 불량률 (PPM)': 'Incoming Defect Rate (PPM)',
  '평가 기간 입고 수량 대비 불량 수량 × 1,000,000. 수입검사·라인 불량 합산.':
    'Defective quantity ÷ quantity received in the evaluation period × 1,000,000. Includes incoming inspection and line rejects.',
  '납기 준수율 (OTD)': 'On-Time Delivery (OTD)',
  '납기일(±1일) 안에 전량 입고된 발주 라인 비율.':
    'Share of PO lines received in full within the due date (±1 day).',
  우수: 'Excellent',
  '우수 협력사: 신규 소싱 우선 초대, 물량 우선 배정':
    'Preferred supplier: first invitation to new sourcing events and priority volume allocation',
  양호: 'Good',
  '현행 거래 유지': 'Maintain current business',
  보통: 'Fair',
  '현행 거래 유지, 약점 항목 개선 권고':
    'Maintain current business; improvement recommended on weak criteria',
  미흡: 'Needs Improvement',
  '시정조치 요구(CAR) 발행, 개선 완료까지 신규 품목 소싱 제한':
    'Issue a corrective action request (CAR); no new business awarded until improvements are complete',
  부진: 'Poor',
  '시정조치 요구(CAR) 발행, 물량 축소·거래 중단 검토':
    'Issue a corrective action request (CAR); review volume reduction or phase-out',
  '정기 종합평가 (QCDD+ESG)': 'Periodic Supplier Scorecard (QCDD+ESG)',
  '반기·연간 정기평가용. 품질 35, 가격 20, 납기 25, 기술·협력 10, ESG 10. 인증·계약·견적 항목은 SRM 데이터로 자동 측정합니다.':
    'For semi-annual and annual reviews. Quality 35, Cost 20, Delivery 25, Technology & Collaboration 10, ESG 10. Certification, contract and quotation criteria are measured automatically from SRM data.',
  '품질 인증 보유': 'Quality Certification',
  'ISO 9001 또는 IATF 16949 인증서가 확인 완료 상태이고 평가 기간 말일에 유효하면 만점.':
    'Full score if an ISO 9001 or IATF 16949 certificate has been verified and is valid on the last day of the evaluation period.',
  '품질 시스템·공정 관리': 'Quality System & Process Control',
  '공정 관리, 검사 체계, 변경점 관리, 4M 신고 이행.':
    'Process control, inspection system, change management and 4M change notification.',
  '클레임·시정조치 대응': 'Complaint & Corrective Action Response',
  '품질 문제 발생 시 원인 분석과 재발 방지의 속도와 충실도.':
    'Speed and thoroughness of root cause analysis and recurrence prevention when quality issues occur.',
  '견적 가격 경쟁력': 'Quote Price Competitiveness',
  '개찰된 견적에서 품목별 최저 단가 ÷ 자사 단가의 평균 (100 = 모두 최저가).':
    "Average of lowest unit price ÷ supplier's unit price per item across opened quotes (100 = lowest price on every item).",
  '원가 절감·VE 협조': 'Cost Reduction & VE Collaboration',
  '원가 절감 제안, VE/VA 활동, 원가 자료 제공의 적극성.':
    'Proactiveness in cost reduction proposals, VE/VA activities and sharing cost data.',
  '긴급 대응·유연성': 'Responsiveness & Flexibility',
  '긴급 발주, 수량 변경, 납기 당김 요청에 대한 대응.':
    'Response to expedited orders, quantity changes and pull-in requests.',
  '견적 참여율': 'Quote Participation Rate',
  '평가 기간에 공고된 RFx 초대 대비 견적 제출 비율.':
    'Share of RFx invitations published in the evaluation period that received a quote.',
  '기술·개발 협력': 'Technology & Development Collaboration',
  '신규 개발 참여, 도면 검토 의견, 시작품 대응.':
    'Participation in new product development, drawing review feedback and prototype support.',
  '환경·안전 인증': 'Environmental & Safety Certification',
  'ISO 14001과 ISO 45001 보유율 (둘 다 100, 하나 50).':
    'ISO 14001 and ISO 45001 coverage (both 100, one 50).',
  계약·준법: 'Contracts & Compliance',
  '평가 기간 말일 기준 기본거래계약과 품질보증계약 체결 여부.':
    'Whether a master supply agreement and a quality assurance agreement are in force on the last day of the evaluation period.',
  '분기 QCD 약식평가': 'Quarterly QCD Review',
  '분기 운영 점검용. 불량률·납기준수율과 담당자 종합 의견만 봅니다.':
    "For quarterly operational check-ins. Covers only defect rate, on-time delivery and the buyer's overall assessment.",
  '종합 협력도': 'Overall Collaboration',
  '커뮤니케이션, 자료 제출, 요청 대응의 종합 평가.':
    'Overall assessment of communication, document submission and responsiveness to requests.',

  // ---- ESG questionnaire
  '환경경영 방침을 문서로 갖추고 있습니까?': 'Do you have a documented environmental policy?',
  'ISO 14001 등 환경경영시스템 인증을 보유하고 있습니까?':
    'Is your environmental management system certified (e.g. ISO 14001)?',
  '온실가스(Scope 1·2) 배출량을 측정·관리하고 있습니까?':
    'Do you measure and manage your greenhouse gas (Scope 1 and 2) emissions?',
  '측정하고 제3자 검증을 받음': 'Measured and third-party verified',
  '자체 측정함': 'Measured internally',
  '측정 계획이 있음': 'Planning to measure',
  '측정하지 않음': 'Not measured',
  '전년도 온실가스 배출량 (tCO2eq, Scope 1+2)': "Prior year's greenhouse gas emissions (tCO2e, Scope 1+2)",
  '측정하지 않으면 비워 두세요.': 'Leave blank if not measured.',
  '온실가스·에너지 감축 목표를 정하고 이행하고 있습니까?':
    'Have you set and are you pursuing greenhouse gas and energy reduction targets?',
  '폐기물·유해화학물질을 법규에 맞게 관리하고 기록하고 있습니까?':
    'Do you manage and keep records of waste and hazardous chemicals in compliance with regulations?',
  '납품 제품의 RoHS·REACH 등 유해물질 규제 준수를 확인하고 있습니까?':
    'Do you verify that delivered products comply with restricted substance regulations such as RoHS and REACH?',
  '강제노동·아동노동 금지 방침이 있고 채용 시 연령을 확인합니까?':
    'Do you have a policy prohibiting forced and child labor, and do you verify age at hiring?',
  '근로시간이 법정 한도(주 52시간)를 넘지 않도록 관리하고 있습니까?':
    'Do you manage working hours so they do not exceed legal limits (including overtime)?',
  '최저임금 이상 지급하고 임금명세서를 교부하고 있습니까?':
    'Do you pay at least the legal minimum wage and provide workers with pay statements?',
  '차별·괴롭힘 금지 방침과 고충처리 절차가 있습니까?':
    'Do you have a non-discrimination and anti-harassment policy and a grievance procedure?',
  'ISO 45001 등 안전보건경영시스템 인증을 보유하고 있습니까?':
    'Is your occupational health and safety management system certified (e.g. ISO 45001)?',
  '최근 3년간 중대재해(사망 또는 중상해)가 발생한 적이 있습니까?':
    'Have you had any serious workplace accidents (fatalities or serious injuries) in the past three years?',
  '있다면 의견란에 개선 조치를 적어 주세요.':
    'If yes, describe the corrective actions taken in the comments.',
  '협력사(2차 협력사)에도 인권·안전 기준을 요구하고 있습니까?':
    'Do you require your own suppliers (sub-tier suppliers) to meet human rights and safety standards?',
  '윤리강령 또는 행동규범이 있고 임직원 교육을 하고 있습니까?':
    'Do you have a code of ethics or code of conduct, and do you train employees on it?',
  '부패·뇌물 금지 방침과 제보(내부신고) 채널이 있습니까?':
    'Do you have an anti-corruption and anti-bribery policy and a whistleblower channel?',
  '최근 3년간 환경·노동·공정거래 법규 위반으로 제재를 받은 적이 있습니까?':
    'Have you been sanctioned for violations of environmental, labor or fair trade laws in the past three years?',
  '있다면 의견란에 내용과 조치를 적어 주세요.':
    'If yes, describe the violation and the actions taken in the comments.',
  '정보보안 방침이 있고 고객 정보·도면을 접근 통제하고 있습니까?':
    'Do you have an information security policy and access controls for customer data and drawings?',
  '기타 ESG 활동이나 개선 계획이 있으면 적어 주세요.':
    'Describe any other ESG initiatives or improvement plans.',
  '협력사 ESG 자가진단 (표준)': 'Supplier ESG Self-Assessment (Standard)',
  '환경·사회·지배구조 19문항(배점 100점)과 분쟁광물(3TG·코발트·운모) 제련소 신고로 구성된 표준 설문입니다. 복사해 회사 기준에 맞게 고쳐 쓰세요.':
    'Standard questionnaire with 19 environmental, social and governance questions (100 points) and a smelter declaration for conflict minerals (3TG, cobalt, mica). Copy it and adapt it to your company standards.',
};
