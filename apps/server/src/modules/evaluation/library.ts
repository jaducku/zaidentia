import {
  type DbOrTx,
  type EvaluationCriterion,
  type EvaluationGradeBand,
  evaluationTemplates,
} from '@zaidentia/db';
import { count } from 'drizzle-orm';
import { validateSheet } from './scoring.js';

const rating = (
  key: string,
  area: EvaluationCriterion['area'],
  name: string,
  weight: number,
  description: string,
): EvaluationCriterion => ({
  key,
  area,
  name,
  description,
  weight,
  method: 'rating',
  source: null,
  unit: null,
  higherIsBetter: true,
  bands: [],
  elseScore: 0,
});

const metric = (
  key: string,
  area: EvaluationCriterion['area'],
  name: string,
  weight: number,
  source: NonNullable<EvaluationCriterion['source']>,
  unit: string,
  higherIsBetter: boolean,
  bands: Array<[number, number]>,
  elseScore: number,
  description: string,
): EvaluationCriterion => ({
  key,
  area,
  name,
  description,
  weight,
  method: 'metric',
  source,
  unit,
  higherIsBetter,
  bands: bands.map(([at, score]) => ({ at, score })),
  elseScore,
});

const PPM = (weight: number) =>
  metric(
    'Q1',
    'quality',
    '납입 불량률 (PPM)',
    weight,
    'manual',
    'PPM',
    false,
    [
      [50, 100],
      [200, 80],
      [500, 60],
      [1000, 40],
    ],
    20,
    '평가 기간 입고 수량 대비 불량 수량 × 1,000,000. 수입검사·라인 불량 합산.',
  );

const OTD = (weight: number) =>
  metric(
    'D1',
    'delivery',
    '납기 준수율 (OTD)',
    weight,
    'manual',
    '%',
    true,
    [
      [98, 100],
      [95, 80],
      [90, 60],
      [85, 40],
    ],
    20,
    '납기일(±1일) 안에 전량 입고된 발주 라인 비율.',
  );

const GRADES: EvaluationGradeBand[] = [
  { grade: 'A', min: 90, label: '우수', consequence: '우수 협력사: 신규 소싱 우선 초대, 물량 우선 배정' },
  { grade: 'B', min: 80, label: '양호', consequence: '현행 거래 유지' },
  { grade: 'C', min: 70, label: '보통', consequence: '현행 거래 유지, 약점 항목 개선 권고' },
  {
    grade: 'D',
    min: 60,
    label: '미흡',
    consequence: '시정조치 요구(CAR) 발행, 개선 완료까지 신규 품목 소싱 제한',
  },
  {
    grade: 'E',
    min: 0,
    label: '부진',
    consequence: '시정조치 요구(CAR) 발행, 물량 축소·거래 중단 검토',
  },
];

/** Sample sheets, seeded once on an empty install. Weights and bands are examples to adjust. */
export const SAMPLE_EVALUATION_TEMPLATES: Array<{
  code: string;
  name: string;
  description: string;
  criteria: EvaluationCriterion[];
  grades: EvaluationGradeBand[];
  carGrades: string[];
}> = [
  {
    code: 'STD-ANNUAL',
    name: '정기 종합평가 (QCDD+ESG)',
    description:
      '반기·연간 정기평가용. 품질 35, 가격 20, 납기 25, 기술·협력 10, ESG 10. 인증·계약·견적 항목은 SRM 데이터로 자동 측정합니다.',
    criteria: [
      PPM(15),
      metric(
        'Q2',
        'quality',
        '품질 인증 보유',
        5,
        'quality_cert',
        '%',
        true,
        [[100, 100]],
        0,
        'ISO 9001 또는 IATF 16949 인증서가 확인 완료 상태이고 평가 기간 말일에 유효하면 만점.',
      ),
      rating(
        'Q3',
        'quality',
        '품질 시스템·공정 관리',
        10,
        '공정 관리, 검사 체계, 변경점 관리, 4M 신고 이행.',
      ),
      rating(
        'Q4',
        'quality',
        '클레임·시정조치 대응',
        5,
        '품질 문제 발생 시 원인 분석과 재발 방지의 속도와 충실도.',
      ),
      metric(
        'C1',
        'cost',
        '견적 가격 경쟁력',
        10,
        'rfx_price_index',
        '%',
        true,
        [
          [100, 100],
          [97, 80],
          [93, 60],
          [88, 40],
        ],
        20,
        '개찰된 견적에서 품목별 최저 단가 ÷ 자사 단가의 평균 (100 = 모두 최저가).',
      ),
      rating('C2', 'cost', '원가 절감·VE 협조', 10, '원가 절감 제안, VE/VA 활동, 원가 자료 제공의 적극성.'),
      OTD(15),
      rating('D2', 'delivery', '긴급 대응·유연성', 10, '긴급 발주, 수량 변경, 납기 당김 요청에 대한 대응.'),
      metric(
        'T1',
        'development',
        '견적 참여율',
        5,
        'rfx_response_rate',
        '%',
        true,
        [
          [90, 100],
          [75, 80],
          [50, 60],
        ],
        30,
        '평가 기간에 공고된 RFx 초대 대비 견적 제출 비율.',
      ),
      rating('T2', 'development', '기술·개발 협력', 5, '신규 개발 참여, 도면 검토 의견, 시작품 대응.'),
      metric(
        'E1',
        'esg',
        '환경·안전 인증',
        5,
        'esg_cert',
        '%',
        true,
        [
          [100, 100],
          [50, 60],
        ],
        0,
        'ISO 14001과 ISO 45001 보유율 (둘 다 100, 하나 50).',
      ),
      metric(
        'E2',
        'esg',
        '계약·준법',
        5,
        'contract_coverage',
        '%',
        true,
        [
          [100, 100],
          [50, 60],
        ],
        0,
        '평가 기간 말일 기준 기본거래계약과 품질보증계약 체결 여부.',
      ),
    ],
    grades: GRADES,
    carGrades: ['D', 'E'],
  },
  {
    code: 'STD-QUARTER',
    name: '분기 QCD 약식평가',
    description: '분기 운영 점검용. 불량률·납기준수율과 담당자 종합 의견만 봅니다.',
    criteria: [
      PPM(40),
      OTD(40),
      rating('X1', 'development', '종합 협력도', 20, '커뮤니케이션, 자료 제출, 요청 대응의 종합 평가.'),
    ],
    grades: GRADES,
    carGrades: ['E'],
  },
];

export async function seedEvaluationLibrary(db: DbOrTx) {
  const [row] = await db.select({ n: count() }).from(evaluationTemplates);
  if ((row?.n ?? 0) > 0) return;
  for (const t of SAMPLE_EVALUATION_TEMPLATES) {
    validateSheet(t.criteria, t.grades, t.carGrades);
    await db.insert(evaluationTemplates).values(t).onConflictDoNothing();
  }
}
