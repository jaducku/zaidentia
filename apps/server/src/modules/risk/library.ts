import { type DbOrTx, type EsgQuestion, esgQuestionnaires } from '@zaidentia/db';
import { msg } from '@zaidentia/shared/i18n';
import { count } from 'drizzle-orm';
import { tr } from '../../i18n/content.js';

const yn = (
  key: string,
  section: EsgQuestion['section'],
  text: string,
  points: number,
  evidence: EsgQuestion['evidence'] = 'none',
  help: string | null = null,
): EsgQuestion => ({
  key,
  section,
  text,
  help,
  type: 'yes_no',
  points,
  yesIsGood: true,
  required: true,
  evidence,
});

/**
 * Standard supplier ESG self-assessment, modelled on the common items of the RBA code, K-ESG
 * guidelines and the CDP/EcoVadis supplier questions. Customers copy and adjust it. The texts
 * are the Korean source; `seedEsgLibrary` writes them in the installation's language.
 */
export const STANDARD_ESG_QUESTIONS: EsgQuestion[] = [
  // Environment
  yn('E1', 'environment', msg('환경경영 방침을 문서로 갖추고 있습니까?'), 5, 'on_yes'),
  yn('E2', 'environment', msg('ISO 14001 등 환경경영시스템 인증을 보유하고 있습니까?'), 10, 'on_yes'),
  {
    key: 'E3',
    section: 'environment',
    text: msg('온실가스(Scope 1·2) 배출량을 측정·관리하고 있습니까?'),
    type: 'choice',
    options: [
      { value: 'verified', label: msg('측정하고 제3자 검증을 받음'), points: 10 },
      { value: 'measured', label: msg('자체 측정함'), points: 6 },
      { value: 'planned', label: msg('측정 계획이 있음'), points: 2 },
      { value: 'none', label: msg('측정하지 않음'), points: 0 },
    ],
    points: 10,
    yesIsGood: true,
    required: true,
    evidence: 'none',
  },
  {
    key: 'E4',
    section: 'environment',
    text: msg('전년도 온실가스 배출량 (tCO2eq, Scope 1+2)'),
    help: msg('측정하지 않으면 비워 두세요.'),
    type: 'number',
    points: 0,
    yesIsGood: true,
    required: false,
    evidence: 'none',
  },
  yn('E5', 'environment', msg('온실가스·에너지 감축 목표를 정하고 이행하고 있습니까?'), 5),
  yn('E6', 'environment', msg('폐기물·유해화학물질을 법규에 맞게 관리하고 기록하고 있습니까?'), 5),
  yn(
    'E7',
    'environment',
    msg('납품 제품의 RoHS·REACH 등 유해물질 규제 준수를 확인하고 있습니까?'),
    5,
    'optional',
  ),
  // Social
  yn('S1', 'social', msg('강제노동·아동노동 금지 방침이 있고 채용 시 연령을 확인합니까?'), 8),
  yn('S2', 'social', msg('근로시간이 법정 한도(주 52시간)를 넘지 않도록 관리하고 있습니까?'), 6),
  yn('S3', 'social', msg('최저임금 이상 지급하고 임금명세서를 교부하고 있습니까?'), 5),
  yn('S4', 'social', msg('차별·괴롭힘 금지 방침과 고충처리 절차가 있습니까?'), 5),
  yn('S5', 'social', msg('ISO 45001 등 안전보건경영시스템 인증을 보유하고 있습니까?'), 6, 'on_yes'),
  {
    key: 'S6',
    section: 'social',
    text: msg('최근 3년간 중대재해(사망 또는 중상해)가 발생한 적이 있습니까?'),
    type: 'yes_no',
    points: 8,
    yesIsGood: false,
    required: true,
    evidence: 'none',
    help: msg('있다면 의견란에 개선 조치를 적어 주세요.'),
  },
  yn('S7', 'social', msg('협력사(2차 협력사)에도 인권·안전 기준을 요구하고 있습니까?'), 4),
  // Governance
  yn('G1', 'governance', msg('윤리강령 또는 행동규범이 있고 임직원 교육을 하고 있습니까?'), 5, 'optional'),
  yn('G2', 'governance', msg('부패·뇌물 금지 방침과 제보(내부신고) 채널이 있습니까?'), 5),
  {
    key: 'G3',
    section: 'governance',
    text: msg('최근 3년간 환경·노동·공정거래 법규 위반으로 제재를 받은 적이 있습니까?'),
    type: 'yes_no',
    points: 5,
    yesIsGood: false,
    required: true,
    evidence: 'none',
    help: msg('있다면 의견란에 내용과 조치를 적어 주세요.'),
  },
  yn('G4', 'governance', msg('정보보안 방침이 있고 고객 정보·도면을 접근 통제하고 있습니까?'), 3),
  {
    key: 'G5',
    section: 'governance',
    text: msg('기타 ESG 활동이나 개선 계획이 있으면 적어 주세요.'),
    type: 'text',
    points: 0,
    yesIsGood: true,
    required: false,
    evidence: 'optional',
  },
];

function translateQuestion(q: EsgQuestion): EsgQuestion {
  return {
    ...q,
    text: tr(q.text),
    ...(q.help ? { help: tr(q.help) } : {}),
    ...(q.options ? { options: q.options.map((o) => ({ ...o, label: tr(o.label) })) } : {}),
  };
}

export async function seedEsgLibrary(db: DbOrTx) {
  const [row] = await db.select({ n: count() }).from(esgQuestionnaires);
  if ((row?.n ?? 0) > 0) return;
  await db
    .insert(esgQuestionnaires)
    .values({
      code: 'STD-ESG',
      version: 1,
      name: tr('협력사 ESG 자가진단 (표준)'),
      description: tr(
        '환경·사회·지배구조 19문항(배점 100점)과 분쟁광물(3TG·코발트·운모) 제련소 신고로 구성된 표준 설문입니다. 복사해 회사 기준에 맞게 고쳐 쓰세요.',
      ),
      questions: STANDARD_ESG_QUESTIONS.map(translateQuestion),
      includeMinerals: true,
    })
    .onConflictDoNothing();
}
