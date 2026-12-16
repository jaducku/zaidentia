import { localized, t } from '@zaidentia/shared/i18n';
import { analyticsTools } from './tools/analytics.js';
import { approvalTools } from './tools/approvals.js';
import { auctionTools } from './tools/auctions.js';
import { avlTools, bomTools } from './tools/bom.js';
import { contractTools } from './tools/contracts.js';
import { carTools, evaluationTools } from './tools/evaluation.js';
import { formTools } from './tools/forms.js';
import { importTools } from './tools/imports.js';
import { itemTools, supplierTools } from './tools/masterdata.js';
import { notificationTools } from './tools/notifications.js';
import { onboardingTools } from './tools/onboarding.js';
import { orderTools } from './tools/orders.js';
import { priceTools } from './tools/prices.js';
import { qualityTools } from './tools/quality.js';
import { rfxTools } from './tools/rfx.js';
import { esgTools, riskTools } from './tools/risk.js';
import { systemTools } from './tools/system.js';
import type { ToolDefinition } from './types.js';

/** Business tools; `form_open` is derived from them. */
const BUSINESS_TOOLS: ReadonlyArray<ToolDefinition> = [
  ...systemTools,
  ...supplierTools,
  ...itemTools,
  ...bomTools,
  ...avlTools,
  ...onboardingTools,
  ...importTools,
  ...rfxTools,
  ...approvalTools,
  ...priceTools,
  ...auctionTools,
  ...contractTools,
  ...evaluationTools,
  ...carTools,
  ...orderTools,
  ...qualityTools,
  ...riskTools,
  ...esgTools,
  ...analyticsTools,
  ...notificationTools,
] as unknown as ReadonlyArray<ToolDefinition>;

/** Every MCP tool the product offers. The admin console lists and toggles these. */
export const TOOL_CATALOG: ReadonlyArray<ToolDefinition> = [
  ...BUSINESS_TOOLS,
  ...(formTools(BUSINESS_TOOLS) as unknown as ReadonlyArray<ToolDefinition>),
];

/** Group labels, read in the current locale. */
export const TOOL_GROUPS: Record<string, string> = localized({
  srm: '공통',
  supplier: '협력사',
  item: '품목',
  masterdata: '기준정보',
  bom: 'BOM',
  avl: 'AVL(승인 협력사)',
  onboarding: '협력사 등록/심사',
  import: '엑셀 일괄 등록',
  rfx: 'RFx(견적 요청)',
  approval: '결재',
  price: '단가',
  should: '적정 원가',
  auction: '역경매',
  contract: '계약',
  evaluation: '협력사 평가',
  car: '시정조치(CAR)',
  po: '발주',
  asn: '출하 통지(ASN)',
  inspection: '수입검사',
  ncr: '부적합(NCR)',
  ppap: '초도품 승인(PPAP)',
  risk: '공급 리스크',
  esg: 'ESG·분쟁광물',
  analytics: '구매 분석',
  agenda: '할 일·알림',
  notification: '할 일·알림',
  fx: '환율',
  form: '입력 화면',
});

export function toolGroup(name: string): string {
  return TOOL_GROUPS[name.split('_')[0] ?? ''] ?? t`기타`;
}
