import {
  itemGetInput,
  itemRegisterInput,
  itemSearchInput,
  itemUpdateInput,
  SUPPLIER_STATUS_LABELS,
  supplierRegisterInput,
  supplierSearchInput,
  supplierStatusSchema,
  supplierUpdateInput,
} from '@zaidentia/shared';
import { t, tr } from '@zaidentia/shared/i18n';
import { z } from 'zod';
import { requirePermission } from '../../modules/actor.js';
import { conflict } from '../../platform/errors.js';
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
      const lines = page.items.map(
        (s) => `- ${s.name} (${s.code}, ${s.bizRegNo}, ${s.statusLabel}) id=${s.id}`,
      );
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
      const primary = supplier.contacts.find((c) => c.isPrimary) ?? supplier.contacts[0];
      // supplier_update replaces the whole set by id, so what is there now has to be readable.
      const categories = supplier.categories
        .map((c) => `${c.code} ${tr(c.name)} categoryId=${c.id}`)
        .join(', ');
      return {
        text: [
          t`${supplier.name} (${supplier.code}) · 상태 ${supplier.statusLabel} · 담당자 ${supplier.contacts.length}명 · id=${supplier.id}`,
          t`사업자등록번호 ${supplier.bizRegNo} · 국가 ${supplier.country} · 통화 ${supplier.currency}`,
          ...(categories ? [t`공급 품목군: ${categories}`] : []),
          ...(primary ? [t`주 담당자: ${primary.name}${primary.email ? ` <${primary.email}>` : ''}`] : []),
        ].join('\n'),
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
    name: 'supplier_create',
    title: '협력사 등록',
    description:
      '신규 협력사를 "잠재" 상태로 등록합니다. 승인(거래 개시)은 담당 권한자가 협력사 화면에서 직접 처리합니다. 등록할 때 중복을 확인합니다: 같은 사업자등록번호는 거부하고, 이름이 비슷한 협력사가 있으면 등록하지 않고 후보를 알려줍니다.',
    permission: 'supplier:write',
    input: supplierRegisterInput,
    annotations: WRITE,
    ui: { view: 'suppliers' },
    handler: async (args, { services, actor, principal }) => {
      await services.suppliers.assertNotDuplicate(args);
      const supplier = await services.suppliers.create(args, actor);
      return {
        text: t`협력사를 등록했습니다: ${supplier.name} (${supplier.code}), 상태 ${supplier.statusLabel} · id=${supplier.id}`,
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
        text: t`협력사 정보를 수정했습니다: ${supplier.name} (${supplier.code}) · id=${supplier.id}`,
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
      const lines = page.items.map(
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
      '신규 품목을 등록합니다. 등록할 때 중복을 확인합니다: 이름·규격, 도면번호, 제조사 품번이 같은 품목이 있으면 등록하지 않고 후보를 알려줍니다. 코드를 생략하면 품목유형별 채번 규칙으로 생성합니다.',
    permission: 'masterdata:write',
    input: itemRegisterInput,
    annotations: WRITE,
    ui: { view: 'items' },
    handler: async (args, { services, actor }) => {
      const found = await services.items.findDuplicates(args);
      const list = (rows: typeof found) =>
        rows.map((i) => `${i.code} ${i.name}${i.spec ? ` [${i.spec}]` : ''}`).join(', ');
      const same = found.filter((i) => i.same);
      if (same.length && !args.allowSimilar) {
        throw conflict(
          t`같은 품목으로 보이는 품목이 있어 등록하지 않았습니다: ${list(same)}. 기존 품목을 쓸지 확인하고, 다른 품목이면 '비슷해도 진행'(allowSimilar)을 켜고 다시 실행하세요.`,
          { candidates: same.map((i) => i.id) },
        );
      }
      const item = await services.items.create(args, actor);
      const saved = t`품목을 등록했습니다: ${item.code} ${item.name}`;
      return {
        text: found.length ? `${saved}\n${t`이름이 비슷한 기존 품목: ${list(found)}`}` : saved,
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
      '품목군(카테고리) 목록과 단위(UoM) 목록을 조회합니다. 품목/협력사 등록 시 ID와 코드를 찾을 때 사용하세요. query를 주면 코드나 이름에 그 말이 들어간 품목군만 보여줍니다.',
    permission: 'masterdata:read',
    input: z.object({
      query: z.string().trim().max(100).optional().describe('품목군 코드 또는 이름의 일부'),
    }),
    annotations: READ,
    handler: async ({ query }, { services }) => {
      const [all, uoms] = await Promise.all([services.items.listCategories(), services.items.listUoms()]);
      // Seeded names are translated; names people entered pass through unchanged.
      const named = all.map((c) => ({ ...c, name: tr(c.name) }));
      const needle = query?.toLowerCase();
      const categories = needle
        ? named.filter((c) => c.code.toLowerCase().includes(needle) || c.name.toLowerCase().includes(needle))
        : named;
      const units = uoms.map((u) => ({ code: u.code, name: tr(u.name) }));
      return {
        // The lists themselves, not their sizes: a host may hand the model nothing but this text.
        text: [
          t`단위 ${units.length}개: ${units.map((u) => `${u.code}(${u.name})`).join(', ')}`,
          needle
            ? t`품목군 ${all.length}개 중 '${query}'에 맞는 ${categories.length}개 (코드 이름 id):`
            : t`품목군 ${categories.length}개 (코드 이름 id):`,
          ...categories.map(
            (c) => `${'  '.repeat(Math.max(0, c.level - 1))}- ${c.code} ${c.name} id=${c.id}`,
          ),
        ].join('\n'),
        data: { categories, uoms: units },
      };
    },
  }),
];
