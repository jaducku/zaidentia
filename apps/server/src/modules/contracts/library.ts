import { contractClauses, contractTemplates, type DbOrTx } from '@zaidentia/db';
import type { ContractClauseCategory, ContractKind } from '@zaidentia/shared';
import { count, inArray } from 'drizzle-orm';
import { tr } from '../../i18n/content.js';

/**
 * Starter clause library and templates, seeded once on install when the library is empty.
 * Sample wording for a Korean manufacturer; each customer's legal team reviews and adapts it
 * before use (ADR-0012). Written in the installation's language when seeded.
 */
const clauses = (): Array<{
  code: string;
  category: ContractClauseCategory;
  title: string;
  body: string;
  mandatory?: boolean;
}> => [
  {
    code: 'GEN-01',
    category: 'general',
    title: tr('목적'),
    mandatory: true,
    body: tr(
      '본 계약은 {{buyer.name}}(이하 "갑")과 {{supplier.name}}(이하 "을") 사이의 물품 공급 거래에 관한 기본 사항을 정함을 목적으로 한다.',
    ),
  },
  {
    code: 'GEN-02',
    category: 'general',
    title: tr('적용 범위'),
    body: tr(
      '① 본 계약은 갑이 을에게 발주하는 모든 개별 거래(이하 "개별계약")에 적용된다.\n② 개별계약에서 본 계약과 다르게 정한 경우에는 개별계약이 우선한다.',
    ),
  },
  {
    code: 'ORD-01',
    category: 'order',
    title: tr('개별계약의 성립'),
    body: tr(
      '① 개별계약은 갑이 품명, 규격, 수량, 단가, 납기, 납품 장소를 적은 발주서를 을에게 보내고 을이 이를 승낙함으로써 성립한다.\n② 을이 발주서를 받은 날부터 3영업일 안에 거절 의사를 표시하지 않으면 승낙한 것으로 본다.',
    ),
  },
  {
    code: 'ORD-02',
    category: 'order',
    title: tr('납품'),
    body: tr(
      '① 을은 개별계약에서 정한 납기와 장소에 물품을 납품한다. 납품 조건은 {{contract.deliveryTerms}}로 한다.\n② 을은 납기를 지킬 수 없을 것으로 예상되면 즉시 그 사유와 예정 납기를 갑에게 서면으로 알린다.',
    ),
  },
  {
    code: 'ORD-03',
    category: 'order',
    title: tr('검수'),
    body: tr(
      '① 갑은 물품을 받은 날부터 10일 안에 검사를 마치고 그 결과를 을에게 알린다.\n② 검사에 불합격한 물품은 을이 자기 비용으로 회수하고 갑이 정한 기한 안에 대체품을 납품한다.',
    ),
  },
  {
    code: 'PAY-01',
    category: 'payment',
    title: tr('대금 지급'),
    body: tr(
      '① 갑은 검수에 합격한 물품의 대금을 {{contract.paymentTerms}} 조건으로 을에게 지급한다.\n② 단가는 갑과 을이 합의하여 정한 단가로 하며, 원자재 가격 변동 등 사정이 있으면 어느 당사자든 조정을 요청할 수 있다.',
    ),
  },
  {
    code: 'PAY-02',
    category: 'payment',
    title: tr('하도급대금의 지급'),
    body: tr(
      '갑은 목적물 수령일부터 60일 안에 하도급대금을 지급한다. 이 기한을 넘겨 지급하는 경우 「하도급거래 공정화에 관한 법률」에서 정한 지연이자를 함께 지급한다.',
    ),
  },
  {
    code: 'QUA-01',
    category: 'quality',
    title: tr('품질 보증'),
    body: tr(
      '① 을은 납품하는 물품이 갑이 승인한 도면, 사양서 및 품질 기준에 맞음을 보증한다.\n② 을은 갑의 사전 승인 없이 원자재, 설비, 공법, 생산 장소 등 품질에 영향을 줄 수 있는 사항(4M)을 변경하지 않는다.',
    ),
  },
  {
    code: 'QUA-02',
    category: 'quality',
    title: tr('하자 담보'),
    body: tr(
      '을은 물품 납품일부터 {{var.warrantyPeriod}} 동안 하자를 보증하며, 이 기간에 발견된 하자는 을의 비용으로 보수하거나 교환한다.',
    ),
  },
  {
    code: 'QUA-03',
    category: 'quality',
    title: tr('시정 조치'),
    body: tr(
      '갑이 품질 문제에 대해 시정 조치를 요구하면 을은 원인 분석과 재발 방지 대책을 갑이 정한 기한 안에 서면으로 제출하고 이행한다.',
    ),
  },
  {
    code: 'QUA-04',
    category: 'quality',
    title: tr('품질 점검'),
    body: tr(
      '갑은 을에게 미리 알린 뒤 을의 생산 현장과 품질 관리 체계를 점검할 수 있으며, 을은 이에 협조한다.',
    ),
  },
  {
    code: 'QUA-05',
    category: 'quality',
    title: tr('부적합품 비용'),
    body: tr('을의 귀책으로 생긴 부적합품의 선별, 재작업, 생산 라인 정지 등에 드는 비용은 을이 부담한다.'),
  },
  {
    code: 'LIA-01',
    category: 'liability',
    title: tr('손해배상'),
    body: tr(
      '갑 또는 을이 본 계약 또는 개별계약을 위반하여 상대방에게 손해를 끼친 경우 그 손해를 배상한다. 다만 고의 또는 과실이 없음을 증명한 경우에는 그러하지 아니하다.',
    ),
  },
  {
    code: 'LIA-02',
    category: 'liability',
    title: tr('제조물 책임'),
    body: tr(
      '을이 납품한 물품의 결함으로 제3자에게 손해가 생긴 경우 을은 자기 책임과 비용으로 이를 처리하며, 갑이 먼저 배상한 경우 을에게 구상할 수 있다.',
    ),
  },
  {
    code: 'IP-01',
    category: 'ip',
    title: tr('지식재산권'),
    body: tr(
      '① 갑이 제공한 도면, 사양서 등 기술 자료에 관한 권리는 갑에게 있다.\n② 을은 납품 물품이 제3자의 지식재산권을 침해하지 않음을 보증한다.',
    ),
  },
  {
    code: 'CON-01',
    category: 'confidentiality',
    title: tr('비밀 유지'),
    mandatory: true,
    body: tr(
      '① 갑과 을은 본 계약과 관련하여 알게 된 상대방의 기술상·영업상 정보를 상대방의 서면 동의 없이 제3자에게 누설하거나 본 계약 외의 목적으로 사용하지 않는다.\n② 이 의무는 본 계약이 끝난 뒤에도 3년간 유지된다.',
    ),
  },
  {
    code: 'CON-02',
    category: 'confidentiality',
    title: tr('기술 자료 요구의 제한'),
    body: tr(
      '갑은 정당한 사유 없이 을에게 기술 자료를 요구하지 않으며, 정당한 사유로 요구하는 경우 그 목적, 권리 귀속, 대가 등을 적은 서면을 미리 을에게 준다.',
    ),
  },
  {
    code: 'NDA-01',
    category: 'general',
    title: tr('목적'),
    mandatory: true,
    body: tr(
      '본 계약은 {{buyer.name}}(이하 "갑")과 {{supplier.name}}(이하 "을")이 {{var.purpose}}을(를) 위하여 서로 제공하는 비밀 정보의 보호에 관한 사항을 정한다.',
    ),
  },
  {
    code: 'NDA-02',
    category: 'confidentiality',
    title: tr('비밀 정보'),
    body: tr(
      '비밀 정보란 한 당사자가 상대방에게 제공하는 기술, 영업, 경영에 관한 정보로서 비밀임을 표시하였거나 그 성질상 비밀로 다루어야 하는 정보를 말한다. 다만 이미 공개된 정보, 받기 전부터 알고 있던 정보, 제3자로부터 적법하게 얻은 정보는 제외한다.',
    ),
  },
  {
    code: 'NDA-03',
    category: 'confidentiality',
    title: tr('반환 및 파기'),
    body: tr(
      '계약이 끝나거나 제공한 당사자가 요청하면, 받은 당사자는 비밀 정보와 그 사본을 지체 없이 반환하거나 파기하고 그 사실을 서면으로 확인해 준다.',
    ),
  },
  {
    code: 'CMP-01',
    category: 'compliance',
    title: tr('법규 준수 및 윤리'),
    body: tr(
      '갑과 을은 거래와 관련된 법령을 지키며, 을은 갑의 임직원에게 금품, 향응 등 부당한 이익을 제공하지 않는다.',
    ),
  },
  {
    code: 'CMP-02',
    category: 'compliance',
    title: tr('공급망 ESG'),
    body: tr(
      '을은 노동·인권, 안전보건, 환경 관련 법령을 지키며, 갑이 요청하면 관련 자료를 제출하고 갑의 공급망 실사에 협조한다.',
    ),
  },
  {
    code: 'TRM-01',
    category: 'term',
    title: tr('계약 기간'),
    mandatory: true,
    body: tr(
      '① 본 계약의 기간은 {{contract.startDate}}부터 {{contract.endDate}}까지로 한다.\n② {{contract.renewalText}}',
    ),
  },
  {
    code: 'TRM-02',
    category: 'term',
    title: tr('계약 해지'),
    body: tr(
      '① 갑 또는 을은 상대방이 다음 각 호의 어느 하나에 해당하면 서면 통지로 본 계약을 해지할 수 있다.\n1. 본 계약 또는 개별계약을 위반하고 시정을 요구받은 날부터 14일 안에 시정하지 않은 경우\n2. 어음·수표의 부도, 파산이나 회생 절차 개시 신청 등으로 계약 이행이 어렵다고 인정되는 경우\n② 해지는 이미 성립한 개별계약의 이행에 영향을 미치지 않는다.',
    ),
  },
  {
    code: 'DSP-01',
    category: 'dispute',
    title: tr('분쟁 해결'),
    mandatory: true,
    body: tr(
      '본 계약과 관련한 분쟁은 서로 협의하여 해결하며, 협의가 이루어지지 않으면 {{var.court}}을 제1심 관할 법원으로 한다.',
    ),
  },
  {
    code: 'GEN-99',
    category: 'general',
    title: tr('기타'),
    body: tr(
      '본 계약에 정하지 않은 사항은 관련 법령과 상관례에 따른다. 갑과 을은 본 계약의 성립을 증명하기 위해 전자적 방식으로 서명하고 각자 보관한다.',
    ),
  },
];

const templates = (): Array<{
  code: string;
  name: string;
  kind: ContractKind;
  description: string;
  clauses: string[];
  defaultTermMonths: number | null;
  defaultAutoRenew: boolean;
  variables: Record<string, string>;
}> => [
  {
    code: 'STD-MASTER',
    name: tr('물품 기본거래계약서'),
    kind: 'master',
    description: tr('표준 예시 — 사용 전 법무 검토가 필요합니다. 1년, 자동 갱신.'),
    clauses: [
      'GEN-01',
      'GEN-02',
      'ORD-01',
      'ORD-02',
      'ORD-03',
      'PAY-01',
      'QUA-01',
      'QUA-02',
      'LIA-01',
      'LIA-02',
      'IP-01',
      'CON-01',
      'CON-02',
      'CMP-01',
      'CMP-02',
      'TRM-01',
      'TRM-02',
      'DSP-01',
      'GEN-99',
    ],
    defaultTermMonths: 12,
    defaultAutoRenew: true,
    variables: { warrantyPeriod: tr('1년'), court: tr('갑의 본점 소재지를 관할하는 지방법원') },
  },
  {
    code: 'STD-QUALITY',
    name: tr('품질보증협약서'),
    kind: 'quality',
    description: tr('표준 예시 — 사용 전 법무 검토가 필요합니다. 2년, 자동 갱신.'),
    clauses: [
      'GEN-01',
      'QUA-01',
      'QUA-02',
      'QUA-03',
      'QUA-04',
      'QUA-05',
      'CON-01',
      'TRM-01',
      'DSP-01',
      'GEN-99',
    ],
    defaultTermMonths: 24,
    defaultAutoRenew: true,
    variables: { warrantyPeriod: tr('1년'), court: tr('갑의 본점 소재지를 관할하는 지방법원') },
  },
  {
    code: 'STD-NDA',
    name: tr('비밀유지계약서'),
    kind: 'nda',
    description: tr('표준 예시 — 사용 전 법무 검토가 필요합니다. 3년, 갱신 없음.'),
    clauses: ['NDA-01', 'NDA-02', 'CON-01', 'NDA-03', 'TRM-01', 'LIA-01', 'DSP-01', 'GEN-99'],
    defaultTermMonths: 36,
    defaultAutoRenew: false,
    variables: { court: tr('갑의 본점 소재지를 관할하는 지방법원') },
  },
];

/** Seeds the starter library once: only when there are no clauses and no templates at all. */
export async function seedContractLibrary(db: DbOrTx) {
  const CLAUSES = clauses();
  const TEMPLATES = templates();
  const [[c], [t]] = await Promise.all([
    db.select({ n: count() }).from(contractClauses),
    db.select({ n: count() }).from(contractTemplates),
  ]);
  if ((c?.n ?? 0) > 0 || (t?.n ?? 0) > 0) return;
  await db
    .insert(contractClauses)
    .values(CLAUSES.map((x) => ({ ...x, mandatory: x.mandatory ?? false })))
    .onConflictDoNothing();
  const rows = await db
    .select({ id: contractClauses.id, code: contractClauses.code })
    .from(contractClauses)
    .where(
      inArray(
        contractClauses.code,
        CLAUSES.map((x) => x.code),
      ),
    );
  const idOf = new Map(rows.map((r) => [r.code, r.id]));
  await db
    .insert(contractTemplates)
    .values(
      TEMPLATES.map(({ clauses, ...tpl }) => ({
        ...tpl,
        clauseIds: clauses.map((code) => idOf.get(code)!),
      })),
    )
    .onConflictDoNothing();
}
