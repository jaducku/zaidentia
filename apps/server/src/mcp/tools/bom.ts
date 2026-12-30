import {
  AVL_STATUS_LABELS,
  avlListInput,
  avlStatusSchema,
  avlUpsertInput,
  bomCreateInput,
  bomEditLinesInput,
  bomExplodeInput,
  bomListInput,
  bomRefInput,
  bomReviseInput,
} from '@zaidentia/shared';
import { t, tr } from '@zaidentia/shared/i18n';
import { z } from 'zod';
import { requirePermission } from '../../modules/actor.js';
import type { BomDetail } from '../../modules/masterdata/bom.service.js';
import type { Services } from '../../services.js';
import { defineTool, type ToolContext } from '../types.js';

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, openWorldHint: false } as const;
const DECISION = { readOnlyHint: false, destructiveHint: true, openWorldHint: false } as const;

const itemRef = {
  itemId: z.uuid().optional().describe('품목 ID'),
  itemCode: z.string().trim().max(60).optional().describe('품목코드 (ID 대신 사용 가능)'),
};

/** The BOM for the model and the view; the levels below it go to the view only. */
async function bomOutput(text: string, bom: BomDetail, { services, principal }: ToolContext) {
  return {
    text,
    data: {
      kind: 'bom_detail',
      bom,
      canEdit: principal.permissions.has('bom:write'),
      canSeeSuppliers: principal.permissions.has('supplier:read'),
    },
    viewOnly: { subBoms: await services.bom.subBoms(bom) },
  };
}

function bomText(prefix: string, bom: BomDetail) {
  const h = bom.header;
  const lines = bom.lines
    .slice(0, 30)
    .map(
      (l) =>
        `  ${l.lineNo} ${l.component.code} ${l.component.name} × ${l.qty} ${l.uom}` +
        `${l.scrapPct ? t` (손실 ${l.scrapPct}%)` : ''} [${l.procurementLabel}]${l.hasBom ? t` ▸하위BOM` : ''}`,
    );
  return [
    t`${prefix}${h.item.code} ${h.item.name} · ${h.bomTypeLabel} 리비전 ${h.revision} (${h.statusLabel}) · 기준수량 ${h.baseQty} · bomId=${h.id}`,
    ...lines,
    bom.lines.length > 30 ? t`  … 외 ${bom.lines.length - 30}개 라인` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/** Purchased materials of an explosion with their usable AVL sources. */
async function coverageOutput(ex: Awaited<ReturnType<Services['bom']['explode']>>, services: Services) {
  const cov = await services.avl.coverage(ex.materials.map((m) => m.component.id));
  const rows = ex.materials.map((m) => ({ ...m, coverage: cov.get(m.component.id)! }));
  const none = rows.filter((r) => r.coverage.risk === 'none');
  const single = rows.filter((r) => r.coverage.risk === 'single');
  const fmt = (r: (typeof rows)[number]) => `${r.component.code} ${r.component.name}`;
  return {
    text: [
      t`${ex.root.item.code} 리비전 ${ex.root.revision} 구매 자재 ${rows.length}종: 공급처 없음 ${none.length}, 단일 공급처 ${single.length}, 복수 공급처 ${rows.length - none.length - single.length}`,
      none.length ? t`공급처 없음: ${none.map(fmt).join(', ')}` : '',
      single.length ? t`단일 공급처: ${single.map(fmt).join(', ')}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
    data: { kind: 'bom_coverage', root: ex.root, qty: ex.qty, rows },
  };
}

export const bomTools = [
  defineTool({
    name: 'bom_list',
    title: 'BOM 목록',
    description:
      'BOM(모품목별 리비전) 목록입니다. 기본은 확정본과 작성중인 리비전이며 statuses=["obsolete"]로 폐기된 리비전도 봅니다. q로 모품목 코드·이름을 찾고 bomType으로 제조/설계 BOM을 구분합니다. 한 BOM의 구성은 bom_get(bomId).',
    permission: 'bom:read',
    input: bomListInput,
    annotations: READ,
    ui: { view: 'bom' },
    handler: async (input, { services }) => {
      const page = await services.bom.list(input);
      return {
        text: page.items.length
          ? t`BOM ${page.total}개:\n${page.items
              .map(
                (b) =>
                  t`  ${b.item.code} ${b.item.name} · ${b.bomTypeLabel} 리비전 ${b.revision} (${b.statusLabel}) · 라인 ${b.lineCount} · bomId=${b.id}`,
              )
              .join('\n')}`
          : t`조건에 맞는 BOM이 없습니다.`,
        data: { kind: 'bom_list', page, query: input },
      };
    },
  }),

  defineTool({
    name: 'bom_get',
    title: 'BOM 조회',
    description:
      'BOM 한 건(한 모품목의 한 단계 구성)을 조회합니다. 리비전을 생략하면 확정본, 없으면 작성중인 최신본을 보여줍니다. 리비전 목록도 함께 반환합니다. 여러 BOM을 보려면 bom_list를 쓰고, 이 도구를 반복 호출하지 마세요.',
    permission: 'bom:read',
    input: bomRefInput,
    annotations: READ,
    ui: { view: 'bom' },
    handler: async (args, ctx) => {
      const bom = await ctx.services.bom.get(args);
      return bomOutput(bomText('', bom), bom, ctx);
    },
  }),

  defineTool({
    name: 'bom_explode',
    title: 'BOM 정전개',
    description:
      '확정된 BOM을 다단계로 전개해 생산 수량 기준 소요량(손실률 반영)을 계산합니다. 자작(make) 라인만 하위로 전개하며, 구매 자재별 총소요량을 함께 반환합니다. sourcing=true면 구매 자재마다 사용 가능한 승인 협력사(AVL) 수를 확인해 공급처가 없는 자재와 단일 공급처 자재(소싱 리스크)를 보여줍니다.',
    permission: 'bom:read',
    input: bomExplodeInput,
    annotations: READ,
    ui: { view: 'bom' },
    handler: async (args, { services, principal, actor }) => {
      if (args.sourcing) requirePermission(actor, 'supplier:read');
      const ex = await services.bom.explode(args);
      if (args.sourcing) return coverageOutput(ex, services);
      const materials = ex.materials
        .slice(0, 30)
        .map((m) => `  ${m.component.code} ${m.component.name}: ${m.totalQty} ${m.uom} [${m.procurement}]`);
      return {
        text: [
          t`${ex.root.item.code} ${ex.root.item.name} ${ex.qty}${ex.root.item.uom} 정전개 (리비전 ${ex.root.revision}): ${ex.rows.length}개 행, 구매 자재 ${ex.materials.length}종${ex.truncated ? t` (일부 생략)` : ''}`,
          t`구매 자재 총소요량:`,
          ...materials,
        ].join('\n'),
        data: {
          kind: 'bom_explosion',
          explosion: ex,
          canSeeSuppliers: principal.permissions.has('supplier:read'),
        },
      };
    },
  }),

  defineTool({
    name: 'bom_where_used',
    title: 'BOM 역전개 (사용처)',
    description: '품목이 어느 모품목 BOM에 쓰이는지 찾습니다. 확정 BOM은 상위 단계까지 거슬러 올라갑니다.',
    permission: 'bom:read',
    input: z
      .object(itemRef)
      .refine((v) => !!v.itemId !== !!v.itemCode, 'itemId 또는 itemCode 중 하나를 지정하세요'),
    annotations: READ,
    ui: { view: 'bom' },
    handler: async (args, { services }) => {
      const wu = await services.bom.whereUsed(args);
      const lines = wu.usages
        .slice(0, 30)
        .map(
          (u) =>
            t`  ${'  '.repeat(u.depth - 1)}L${u.depth} ${u.parent.code} ${u.parent.name} 리비전 ${u.revision} (${u.statusLabel}) × ${u.qty} ${u.uom}`,
        );
      return {
        text: wu.usages.length
          ? [t`${wu.item.code} ${wu.item.name} 사용처 ${wu.usages.length}건:`, ...lines].join('\n')
          : t`${wu.item.code} ${wu.item.name}을(를) 사용하는 BOM이 없습니다.`,
        data: { kind: 'bom_where_used', ...wu },
      };
    },
  }),

  defineTool({
    name: 'bom_compare',
    title: 'BOM 리비전 비교',
    description:
      '같은 모품목의 두 BOM 리비전을 비교해 추가/삭제/변경된 구성품을 보여줍니다 (설계변경 검토용).',
    permission: 'bom:read',
    input: z.object({
      fromBomId: z.uuid().describe('이전 리비전 BOM ID'),
      toBomId: z.uuid().describe('새 리비전 BOM ID'),
    }),
    annotations: READ,
    ui: { view: 'bom' },
    handler: async ({ fromBomId, toBomId }, { services }) => {
      const diff = await services.bom.compare(fromBomId, toBomId);
      const lines = [
        ...diff.added.map((l) => `  + ${l.component.code} ${l.component.name} × ${l.qty} ${l.uom}`),
        ...diff.removed.map((l) => `  - ${l.component.code} ${l.component.name} × ${l.qty} ${l.uom}`),
        ...diff.changed.map(
          (c) =>
            `  ~ ${c.component.code} ${c.component.name}: ${c.fields.map((f) => `${f} ${c.before[f]}→${c.after[f]}`).join(', ')}`,
        ),
      ];
      return {
        text: [
          t`${diff.item.code} 리비전 ${diff.from.revision} → ${diff.to.revision}: 추가 ${diff.added.length}, 삭제 ${diff.removed.length}, 변경 ${diff.changed.length}, 동일 ${diff.unchanged}`,
          ...lines,
        ].join('\n'),
        data: { kind: 'bom_compare', diff },
      };
    },
  }),

  defineTool({
    name: 'bom_create',
    title: 'BOM 작성',
    description:
      '모품목의 새 BOM을 작성중(draft) 상태로 만듭니다. 구성품은 품목 ID나 품목코드로 지정하고, 없는 품목은 먼저 item_create로 등록하세요. 이미 BOM이 있으면 bom_revise로 새 리비전을 만드세요. 확정은 사용자가 BOM 화면에서 직접 합니다.',
    permission: 'bom:write',
    input: bomCreateInput,
    annotations: WRITE,
    ui: { view: 'bom' },
    handler: async (args, ctx) => {
      const bom = await ctx.services.bom.create(args, ctx.actor);
      return bomOutput(bomText(t`BOM을 작성했습니다 (작성중): `, bom), bom, ctx);
    },
  }),

  defineTool({
    name: 'bom_edit_lines',
    title: 'BOM 라인 수정',
    description:
      '작성중(draft) BOM의 라인을 추가(add)/수정(update)/삭제(remove)합니다. 확정된 BOM은 수정할 수 없으니 bom_revise로 새 리비전을 만든 뒤 수정하세요.',
    permission: 'bom:write',
    input: bomEditLinesInput,
    annotations: WRITE,
    ui: { view: 'bom' },
    handler: async (args, ctx) => {
      const bom = await ctx.services.bom.editLines(args, ctx.actor);
      return bomOutput(bomText(t`BOM 라인을 수정했습니다: `, bom), bom, ctx);
    },
  }),

  defineTool({
    name: 'bom_revise',
    title: 'BOM 새 리비전',
    description:
      '기존 BOM(보통 확정본)을 복사해 새 리비전을 작성중 상태로 만듭니다. 설계변경(ECO) 번호와 변경 사유를 기록합니다.',
    permission: 'bom:write',
    input: bomReviseInput,
    annotations: WRITE,
    ui: { view: 'bom' },
    handler: async (args, ctx) => {
      const bom = await ctx.services.bom.revise(args, ctx.actor);
      return bomOutput(bomText(t`새 리비전을 만들었습니다: `, bom), bom, ctx);
    },
  }),

  // UI-only decisions.
  defineTool({
    name: 'bom_release',
    title: 'BOM 확정',
    description: '작성중 BOM을 확정합니다. 기존 확정본은 폐기 처리됩니다 (화면 전용).',
    permission: 'bom:write',
    input: z.object({ bomId: z.uuid(), reason: z.string().trim().min(2).max(500) }),
    annotations: DECISION,
    ui: { view: 'bom', visibility: ['app'] },
    handler: async ({ bomId, reason }, ctx) => {
      const bom = await ctx.services.bom.release(bomId, reason, ctx.actor);
      return bomOutput(bomText(t`BOM을 확정했습니다: `, bom), bom, ctx);
    },
  }),

  defineTool({
    name: 'bom_discard_draft',
    title: '작성중 BOM 삭제',
    description: '작성중(draft) BOM 리비전을 삭제합니다 (화면 전용).',
    permission: 'bom:write',
    input: z.object({ bomId: z.uuid() }),
    annotations: DECISION,
    ui: { view: 'bom', visibility: ['app'] },
    handler: async ({ bomId }, { services, actor }) => {
      await services.bom.discardDraft(bomId, actor);
      return { text: t`작성중 BOM을 삭제했습니다.`, data: { kind: 'bom_discarded', bomId } };
    },
  }),
];

export const avlTools = [
  defineTool({
    name: 'avl_list',
    title: 'AVL(승인 협력사) 조회',
    description:
      '승인 협력사 목록(AVL)을 조회합니다. 인자 없이 부르면 전체 AVL 목록(검색 q, 상태, 페이지)을, 품목·품목군·협력사를 주면 그 대상의 AVL을 보여줍니다. 품목으로 조회하면 품목군에 등록된 협력사도 함께 보여줍니다. usable=true인 협력사만 발주·견적 대상으로 쓸 수 있습니다.',
    permission: 'supplier:read',
    input: avlListInput,
    annotations: READ,
    ui: { view: 'avl' },
    handler: async (args, { services, principal }) => {
      const res = await services.avl.list(args);
      // The supplier's id is what avl_upsert and the supplier tools take; the entry's own id
      // is used by the view only.
      const lines = res.entries.map(
        (e) =>
          t`- ${e.supplier.name} (${e.supplier.code}) → ${e.item?.code ?? tr(e.category?.name)} · ${e.statusLabel}${e.usable ? t` ✓사용가능` : ''} · 우선순위 ${e.priority}${e.sharePct != null ? ` · ${e.sharePct}%` : ''}${e.scope === 'category' ? t` (품목군)` : ''} supplierId=${e.supplier.id}`,
      );
      return {
        // A page past the end has no rows, yet the AVL is not empty.
        text: res.entries.length
          ? [t`AVL ${res.total}건:`, ...lines].join('\n')
          : res.total
            ? t`AVL ${res.total}건. 이 페이지에는 항목이 없습니다.`
            : t`등록된 AVL이 없습니다.`,
        data: {
          kind: 'avl_list',
          query: args,
          ...res,
          canEdit: principal.permissions.has('supplier:write'),
          canApprove: principal.permissions.has('supplier:approve'),
        },
      };
    },
  }),

  defineTool({
    name: 'avl_upsert',
    title: 'AVL 등록/수정',
    description:
      '협력사를 품목 또는 품목군의 AVL에 후보로 등록하거나, 이미 있으면 우선순위·배분비율·리드타임·MOQ 등 조건을 수정합니다. 승인은 권한자가 AVL 화면에서 직접 합니다.',
    permission: 'supplier:write',
    input: avlUpsertInput,
    annotations: { ...WRITE, idempotentHint: true },
    ui: { view: 'avl' },
    handler: async (args, { services, actor }) => {
      const entry = await services.avl.upsert(args, actor);
      return {
        text: t`AVL 저장: ${entry.supplier.name} → ${entry.item?.code ?? tr(entry.category?.name)} (${entry.statusLabel}) id=${entry.id}`,
        data: { kind: 'avl_entry', entry },
      };
    },
  }),

  defineTool({
    name: 'avl_change_status',
    title: 'AVL 상태 변경',
    description: 'AVL 항목을 승인/조건부 승인/사용중지/후보로 변경합니다 (화면 전용).',
    permission: 'supplier:write',
    input: z.object({ id: z.uuid(), status: avlStatusSchema, reason: z.string().trim().min(2).max(500) }),
    annotations: DECISION,
    ui: { view: 'avl', visibility: ['app'] },
    handler: async ({ id, status, reason }, { services, actor }) => {
      const entry = await services.avl.changeStatus(id, status, reason, actor);
      return {
        text: t`AVL 상태를 ${AVL_STATUS_LABELS[status]}(으)로 변경했습니다: ${entry.supplier.name} → ${entry.item?.code ?? tr(entry.category?.name)}`,
        data: { kind: 'avl_entry', entry },
      };
    },
  }),
];
