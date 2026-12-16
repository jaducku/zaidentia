import { localized, msg } from './i18n/index.js';

/**
 * Permission catalogue. Every MCP tool, portal API and console API declares the
 * permission it needs; roles are bags of permissions managed in the admin console.
 */
export const PERMISSIONS = localized({
  // master data
  'masterdata:read': '기준정보 조회',
  'masterdata:write': '기준정보 등록/수정',
  // suppliers
  'supplier:read': '협력사 조회',
  'supplier:write': '협력사 등록/수정',
  'supplier:approve': '협력사 승인/거래정지',
  // bom
  'bom:read': 'BOM 조회',
  'bom:write': 'BOM 등록/수정',
  // sourcing
  'rfx:read': 'RFx 조회',
  'rfx:write': 'RFx 작성/발송',
  'rfx:open': 'RFx 개찰',
  'rfx:award': 'RFx 낙찰',
  'auction:manage': '역경매 운영',
  'price:read': '단가 조회',
  'price:write': '단가 등록/변경',
  'contract:read': '계약 조회',
  'contract:write': '계약 작성/변경',
  'evaluation:read': '협력사 평가 조회',
  'evaluation:write': '협력사 평가 점수 입력 (지정된 평가자)',
  'evaluation:manage': '협력사 평가 운영 (평가표·회차·결과 확정)',
  'car:read': '시정조치(CAR) 조회',
  'car:write': '시정조치(CAR) 발행·검토',
  'po:read': '발주 조회',
  'po:write': '발주 등록/변경',
  'quality:read': '품질 협업 조회',
  'quality:write': '품질 협업 등록 (수입검사, 부적합 보고서, PPAP 요청)',
  'quality:manage': '품질 판정 (검사 기준, 부적합 처분·특채, PPAP 승인)',
  'risk:read': '리스크/ESG 조회',
  'risk:write': '리스크 관리 (리스크 이벤트·재무 정보 등록, ESG 설문 발송)',
  'risk:manage': 'ESG 설문지 관리, ESG 응답 확정',
  'analytics:read': '성과 분석 조회 (납기·품질)',
  'analytics:spend': '지출·절감 분석 조회',
  'approval:act': '결재 처리',
  // platform
  'admin:users': '사용자/역할 관리',
  'admin:mcp': 'MCP 클라이언트/도구 정책 관리',
  'admin:system': '시스템 설정',
  'admin:audit': '감사 로그 조회',
  'mcp:pat': 'MCP 개인 액세스 토큰(PAT) 발급',
  // supplier portal
  'portal:access': '협력사 포털 사용',
});

export type Permission = keyof typeof PERMISSIONS;

export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export function isPermission(value: string): value is Permission {
  return Object.hasOwn(PERMISSIONS, value);
}

/** System roles seeded on first install. Customers can add their own in the console.
 * `name`/`description` are message ids: show them with `tr()`. */
export const SYSTEM_ROLES: ReadonlyArray<{
  code: string;
  name: string;
  description: string;
  permissions: Permission[];
}> = [
  {
    code: 'system_admin',
    name: msg('시스템 관리자'),
    description: msg('관리 콘솔 전체 권한'),
    permissions: [
      'mcp:pat',
      'admin:users',
      'admin:mcp',
      'admin:system',
      'admin:audit',
      'masterdata:read',
      'masterdata:write',
    ],
  },
  {
    code: 'buyer',
    name: msg('구매 담당자'),
    description: msg('소싱/RFx/단가/계약 업무 수행'),
    permissions: [
      'mcp:pat',
      'masterdata:read',
      'supplier:read',
      'supplier:write',
      'bom:read',
      'rfx:read',
      'rfx:write',
      'auction:manage',
      'price:read',
      'price:write',
      'contract:read',
      'contract:write',
      'evaluation:read',
      'evaluation:write',
      'evaluation:manage',
      'car:read',
      'car:write',
      'po:read',
      'po:write',
      'quality:read',
      'risk:read',
      'risk:write',
      'analytics:read',
      'analytics:spend',
    ],
  },
  {
    code: 'purchasing_manager',
    name: msg('구매 팀장'),
    description: msg('구매 담당자 권한 + 개찰/낙찰/협력사 승인/결재'),
    permissions: [
      'mcp:pat',
      'masterdata:read',
      'masterdata:write',
      'supplier:read',
      'supplier:write',
      'supplier:approve',
      'bom:read',
      'rfx:read',
      'rfx:write',
      'rfx:open',
      'rfx:award',
      'auction:manage',
      'price:read',
      'price:write',
      'contract:read',
      'contract:write',
      'evaluation:read',
      'evaluation:write',
      'evaluation:manage',
      'car:read',
      'car:write',
      'po:read',
      'po:write',
      'quality:read',
      'risk:read',
      'risk:write',
      'risk:manage',
      'analytics:read',
      'analytics:spend',
      'approval:act',
    ],
  },
  {
    code: 'engineer',
    name: msg('개발/설계 담당자'),
    description: msg('BOM 및 품목 관리'),
    permissions: [
      'mcp:pat',
      'masterdata:read',
      'masterdata:write',
      'bom:read',
      'bom:write',
      'supplier:read',
      'quality:read',
      'car:read',
    ],
  },
  {
    code: 'quality',
    name: msg('품질 담당자'),
    description: msg('품질 협업 및 협력사 평가'),
    permissions: [
      'mcp:pat',
      'masterdata:read',
      'supplier:read',
      'bom:read',
      'quality:read',
      'quality:write',
      'quality:manage',
      'evaluation:read',
      'evaluation:write',
      'car:read',
      'car:write',
      'po:read',
      'risk:read',
      'analytics:read',
    ],
  },
  {
    code: 'executive',
    name: msg('임원'),
    description: msg('고액 결재 및 현황 조회'),
    permissions: [
      'mcp:pat',
      'masterdata:read',
      'supplier:read',
      'bom:read',
      'rfx:read',
      'price:read',
      'contract:read',
      'po:read',
      'analytics:read',
      'analytics:spend',
      'approval:act',
      'evaluation:read',
      'car:read',
      'quality:read',
      'risk:read',
    ],
  },
  {
    code: 'supplier_user',
    name: msg('협력사 사용자'),
    description: msg('협력사 포털 사용'),
    permissions: ['portal:access'],
  },
];
