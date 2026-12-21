import {
  itemCreateInput,
  itemGetInput,
  itemSearchInput,
  itemUpdateInput,
  SUPPLIER_STATUS_LABELS,
  supplierCreateInput,
  supplierSearchInput,
  supplierStatusSchema,
  supplierUpdateInput,
} from '@zaidentia/shared';
import { t, tr } from '@zaidentia/shared/i18n';
import { z } from 'zod';
import { requirePermission } from '../../modules/actor.js';
import { defineTool } from '../types.js';

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;

export const supplierTools = [
  defineTool({
    name: 'supplier_search',
    title: '협력사 검색',
    description:
      '협력사를 이름/코드/사업자등록번호로 검색합니다. 오타나 약칭도 유사도 검색으로 찾습니다. 결과는 협력사 화면(표)으로 표시됩니다.',
    permission: 'supplier:read',
    input: supplierSearchInput,
    annotations: READ,
    ui: { view: 'suppliers' },
    handler: async (args, { services }) => {
      const page = await services.suppliers.search(args);
      const lines = page.items
        .slice(0, 10)
        .map((s) => `- ${s.name} (${s.code}, ${s.bizRegNo}, ${s.statusLabel}) id=${s.id}`);
      return {
        text: t`협력사 ${page.total}건 중 ${page.items.length}건을 표시합니다.\n${lines.join('\n')}`,
        data: { kind: 'supplier_list', query: args, ...page },
      };
    },
  }),

  defineTool({
    name: 'supplier_get',
    title: '협력사 상세',
    description: '협력사 상세 정보(담당자, 공급 품목군, 상태)를 조회하고 상세 화면을 표시합니다.',
    permission: 'supplier:read',
    input: z.object({ id: z.uuid().describe('협력사 ID') }),
    annotations: READ,
    ui: { view: 'suppliers' },
    handler: async ({ id }, { services, principal }) => {
      const supplier = await services.suppliers.get(id);
      return {
        text: t`${supplier.name} (${supplier.code}) · 상태 ${supplier.statusLabel} · 담당자 ${supplier.contacts.length}명`,
        data: {
          kind: 'supplier_detail',
          supplier,
          canApprove: principal.permissions.has('supplier:approve'),
          canEdit: principal.permissions.has('supplier:write'),
        },
      };
    },
  }),

  defineTool({
    name: 'supplier_check_duplicates',
    title: '협력사 중복 확인',
    description:
      '신규 등록 전에 유사한 이름이나 같은 사업자등록번호의 협력사가 있는지 확인합니다. supplier_create 전에 반드시 호출하세요.',
    permission: 'supplier:read',
    input: z.object({
      name: z.string().trim().min(1).describe('협력사명'),
      bizRegNo: z.string().trim().optional().describe('사업자등록번호'),
    }),
    annotations: READ,
    handler: async ({ name, bizRegNo }, { services }) => {
      const candidates = await services.suppliers.findDuplicates(name, bizRegNo);
      const exact = candidates.find((c) => c.exactBizRegNo);
      return {
        text: exact
          ? t`동일 사업자등록번호의 협력사가 이미 있습니다: ${exact.name} (${exact.code})`
          : candidates.length
            ? t`유사한 협력사 ${candidates.length}건: ${candidates.map((c) => `${c.name}(${c.code})`).join(', ')}`
            : t`중복 후보가 없습니다.`,
        data: { candidates },
      };
    },
  }),

  defineTool({
    name: 'supplier_create',
    title: '협력사 등록',
    description:
      '신규 협력사를 "잠재" 상태로 등록합니다. 승인(거래 개시)은 담당 권한자가 협력사 화면에서 직접 처리합니다. 사업자등록번호는 체크섬을 검증합니다.',
    permission: 'supplier:write',
    input: supplierCreateInput,
    annotations: WRITE,
    ui: { view: 'suppliers' },
    handler: async (args, { services, actor, principal }) => {
      const supplier = await services.suppliers.create(args, actor);
      return {
        text: t`협력사를 등록했습니다: ${supplier.name} (${supplier.code}), 상태 ${supplier.statusLabel}`,
        data: {
          kind: 'supplier_detail',
          supplier,
          canApprove: principal.permissions.has('supplier:approve'),
          canEdit: true,
        },
      };
    },
  }),

  defineTool({
    name: 'supplier_update',
    title: '협력사 정보 수정',
    description: '협력사 기본정보와 공급 가능 품목군을 수정합니다. 상태 변경은 이 도구로 할 수 없습니다.',
    permission: 'supplier:write',
    input: supplierUpdateInput,
    annotations: { ...WRITE, idempotentHint: true },
    ui: { view: 'suppliers' },
    handler: async (args, { services, actor, principal }) => {
      const supplier = await services.suppliers.update(args, actor);
      return {
        text: t`협력사 정보를 수정했습니다: ${supplier.name} (${supplier.code})`,
        data: {
          kind: 'supplier_detail',
          supplier,
          canApprove: principal.permissions.has('supplier:approve'),
          canEdit: true,
        },
      };
    },
  }),

  // UI-only: the model cannot approve/suspend suppliers; a person clicks the button in the view.
  defineTool({
    name: 'supplier_change_status',
    title: '협력사 상태 변경',
    description: '협력사 상태를 변경합니다 (화면 전용).',
    permission: 'supplier:write',
    input: z.object({
      id: z.uuid(),
      status: supplierStatusSchema,
      reason: z.string().trim().min(2).max(500),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    ui: { view: 'suppliers', visibility: ['app'] },
    handler: async ({ id, status, reason }, { services, actor, principal }) => {
      if (status === 'approved' || status === 'suspended' || status === 'blocked') {
        requirePermission(actor, 'supplier:approve');
      }
      const supplier = await services.suppliers.changeStatus(id, status, reason, actor);
      return {
        text: t`협력사 상태를 ${SUPPLIER_STATUS_LABELS[status]}(으)로 변경했습니다: ${supplier.name}`,
        data: {
          kind: 'supplier_detail',
          supplier,
          canApprove: principal.permissions.has('supplier:approve'),
          canEdit: principal.permissions.has('supplier:write'),
        },
      };
    },
  }),
];

export const itemTools = [
  defineTool({
    name: 'item_search',
    title: '품목 검색',
    description:
      '품목(자재)을 이름/코드/규격/도면번호/제조사 품번으로 검색합니다. 유사도 검색을 지원하며 결과를 품목 화면으로 표시합니다.',
    permission: 'masterdata:read',
    input: itemSearchInput,
    annotations: READ,
    ui: { view: 'items' },
    handler: async (args, { services }) => {
      const page = await services.items.search(args);
      const lines = page.items
        .slice(0, 10)
        .map(
          (i) =>
            `- ${i.code} ${i.name}${i.spec ? ` [${i.spec}]` : ''} (${i.itemTypeLabel}, ${i.uom}) id=${i.id}`,
        );
      return {
        text: t`품목 ${page.total}건 중 ${page.items.length}건을 표시합니다.\n${lines.join('\n')}`,
        data: { kind: 'item_list', query: args, ...page },
      };
    },
  }),

  defineTool({
    name: 'item_get',
    title: '품목 보기',
    description: '품목 한 건의 세부 정보(유형, 단위, 규격, 품목군, 도면번호, 제조사 정보)를 보여줍니다.',
    permission: 'masterdata:read',
    input: itemGetInput,
    annotations: READ,
    ui: { view: 'items' },
    handler: async ({ item: ref }, { services }) => {
      const item = await services.items.getByRef(ref);
      return {
        text: t`${item.code} ${item.name}${item.spec ? ` [${item.spec}]` : ''} (${item.itemTypeLabel}, ${item.uom}) id=${item.id}`,
        data: { kind: 'item_detail', item },
      };
    },
  }),

  defineTool({
    name: 'item_create',
    title: '품목 등록',
    description:
      '신규 품목을 등록합니다. 등록 전 item_search로 유사 품목이 있는지 확인하세요. 코드를 생략하면 품목유형별 채번 규칙으로 생성합니다.',
    permission: 'masterdata:write',
    input: itemCreateInput,
    annotations: WRITE,
    ui: { view: 'items' },
    handler: async (args, { services, actor }) => {
      const item = await services.items.create(args, actor);
      return {
        text: t`품목을 등록했습니다: ${item.code} ${item.name}`,
        data: { kind: 'item_detail', item },
      };
    },
  }),

  defineTool({
    name: 'item_update',
    title: '품목 수정',
    description:
      '품목의 이름, 규격, 품목군, 도면번호, 제조사 정보를 수정합니다. 품목유형과 단위는 BOM·단가에 영향을 주므로 바꿀 수 없습니다. null을 주면 값을 지웁니다.',
    permission: 'masterdata:write',
    input: itemUpdateInput,
    annotations: WRITE,
    ui: { view: 'items' },
    handler: async (args, { services, actor }) => {
      const item = await services.items.update(args, actor);
      return {
        text: t`품목을 수정했습니다: ${item.code} ${item.name}`,
        data: { kind: 'item_detail', item },
      };
    },
  }),

  defineTool({
    name: 'masterdata_reference',
    title: '기준정보 코드 조회',
    description:
      '품목군(카테고리) 목록과 단위(UoM) 목록을 조회합니다. 품목/협력사 등록 시 ID와 코드를 찾을 때 사용하세요.',
    permission: 'masterdata:read',
    input: z.object({}),
    annotations: READ,
    handler: async (_args, { services }) => {
      const [categories, uoms] = await Promise.all([
        services.items.listCategories(),
        services.items.listUoms(),
      ]);
      return {
        text: t`품목군 ${categories.length}개, 단위 ${uoms.length}개`,
        data: {
          // Seeded names are translated; names people entered pass through unchanged.
          categories: categories.map((c) => ({ ...c, name: tr(c.name) })),
          uoms: uoms.map((u) => ({ code: u.code, name: tr(u.name) })),
        },
      };
    },
  }),
];
