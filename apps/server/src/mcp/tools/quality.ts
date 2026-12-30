import {
  inspectionListInput,
  inspectionPlanGetInput,
  inspectionPlanListInput,
  inspectionPlanSaveInput,
  inspectionRecordInput,
  inspectionRefInput,
  ncrAttachmentAddInput,
  ncrAttachmentOpenInput,
  ncrCancelInput,
  ncrCloseInput,
  ncrCreateInput,
  ncrDispositionInput,
  ncrIssueInput,
  ncrListInput,
  ncrRefInput,
  ncrUpdateInput,
  ppapCancelInput,
  ppapCreateInput,
  ppapFileOpenInput,
  ppapListInput,
  ppapRefInput,
  ppapRequestInput,
  ppapReviewInput,
  ppapUpdateInput,
} from '@zaidentia/shared';
import { intlLocale, t } from '@zaidentia/shared/i18n';
import type {
  InspectionPlanView,
  LotDetail,
  LotSummary,
  NcrDetail,
  NcrSummary,
  PpapDetail,
  PpapSummary,
} from '../../modules/quality/quality.service.js';
import { aqlText, samplingText } from '../../modules/quality/quality.service.js';
import { lotSampling } from '../../modules/quality/sampling.js';
import { signFileLink } from '../../platform/signed-link.js';
import { defineTool } from '../types.js';

const VIEW = 'quality';
const READ = { readOnlyHint: true, openWorldHint: false } as const;
const DRAFT = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;
const OUTWARD = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true,
} as const;
const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;

const n = (v: number) => v.toLocaleString(intlLocale(), { maximumFractionDigits: 4 });

function planText(p: InspectionPlanView) {
  const how =
    p.mode === 'aql'
      ? `AQL ${aqlText(p.aql)}`
      : p.mode === 'fixed'
        ? t`샘플 ${p.sampleSize}개 Ac ${p.acceptNo}`
        : p.modeLabel;
  return t`${p.item.code} ${p.item.name}${p.supplier ? t` (${named(p.supplier)} 전용)` : t` (공통)`} — ${how}${
    p.active ? '' : t` · 사용 안 함`
  } · 항목 ${p.characteristics.length}개 · 개정 ${p.revision}${
    p.characteristics.length
      ? `\n${p.characteristics
          .map(
            (c) =>
              `    ${c.key} ${c.name}${c.kind === 'measure' ? ` [${c.lsl ?? ''}~${c.usl ?? ''}${c.unit ? ` ${c.unit}` : ''}]` : ''}${
                c.critical ? t` · 치명` : ''
              }`,
          )
          .join('\n')}`
      : ''
  }`;
}

/** A supplier as a row names it: the code is what these tools take in place of an id. */
const named = (s: { name: string; code: string }) => `${s.name}(${s.code})`;

function lotLine(l: LotSummary) {
  return t`${l.code} ${l.statusLabel} · ${named(l.supplier)} ${l.item.code} ${l.item.name} ${n(l.lotQty)} ${l.item.uom}${
    l.lotNo ? ` LOT ${l.lotNo}` : ''
  } · ${l.po.code}-${l.po.lineNo} 입고 ${l.receivedOn}${l.waitingDays ? t` (${l.waitingDays}일 대기)` : ''} · 샘플 ${l.sampling.sampleSize} Ac ${
    l.sampling.accept
  }${l.defects !== null ? t` · 불량 ${l.defects}` : ''}${l.ncr ? ` · ${l.ncr.code}` : ''} · lotId=${l.id}`;
}

function lotText(prefix: string, l: LotDetail) {
  const parts = [`${prefix}${lotLine(l)}`, `  ${samplingText(l.sampling)}`];
  for (const c of l.characteristics) {
    const r = l.results.find((x) => x.key === c.key);
    parts.push(
      `  ${c.key} ${c.name}${c.critical ? t` (치명)` : ''}${r ? t`: ${r.inspected}개 중 불량 ${r.defects}` : ''}`,
    );
  }
  if (l.can.record) parts.push(t`[검사 결과 입력]은 사용자가 화면에서 합니다.`);
  return parts.join('\n');
}

function ncrLine(r: NcrSummary) {
  return `${r.code} ${r.statusLabel} · ${r.sourceLabel} · ${named(r.supplier)}${r.item ? ` ${r.item.code}` : ''} · ${r.title} · ${
    r.severityLabel
  }${r.dispositionLabel ? t` · 처분 ${r.dispositionLabel}` : t` · 처분 전`}${r.ack ? (r.ack.disputed ? t` · 협력사 이의` : t` · 협력사 확인`) : ''}${
    r.car ? ` · 8D ${r.car.code} ${r.car.statusLabel}` : ''
  } · ncrId=${r.id}`;
}

function ncrText(prefix: string, d: NcrDetail) {
  const parts = [`${prefix}${ncrLine(d)}`, d.description];
  if (d.affectedQty != null || d.defectQty != null)
    parts.push(
      t`대상 ${d.affectedQty != null ? n(d.affectedQty) : '-'} / 불량 ${d.defectQty != null ? n(d.defectQty) : '-'}`,
    );
  if (d.disposition)
    parts.push(
      t`처분: ${d.dispositionLabel}${d.rejectedQty ? t` (불합격 처리 ${n(d.rejectedQty)})` : ''} — ${d.dispositionNote ?? ''}`,
    );
  if (d.claimAmount != null) parts.push(t`비용 청구: ${n(d.claimAmount)} ${d.claimCurrency}`);
  if (d.ack?.comment) parts.push(t`협력사 의견: ${d.ack.comment}`);
  if (d.attachments.length) parts.push(t`첨부: ${d.attachments.map((a) => a.name).join(', ')}`);
  const buttons = [
    d.can.dispose && t`[처분]`,
    d.can.issue && t`[협력사 통보]`,
    d.can.close && t`[종결]`,
    d.can.cancel && t`[취소]`,
  ].filter(Boolean);
  if (buttons.length) parts.push(t`${buttons.join(' ')}은(는) 사용자가 화면에서 누릅니다.`);
  return parts.join('\n');
}

function ppapLine(p: PpapSummary) {
  return t`${p.code} ${p.statusLabel}${p.round > 1 ? t` (${p.round}차)` : ''} · ${named(p.supplier)} ${p.item.code} ${p.item.name} · ${
    p.levelLabel
  } · ${p.reasonLabel} · 요소 ${p.progress.accepted}/${p.progress.total} 승인${p.dueDate && p.status === 'requested' ? t` · 기한 ${p.dueDate}` : ''}${
    p.overdueDays ? t` (${p.overdueDays}일 초과)` : ''
  }${p.interimUntil && p.status === 'interim' ? t` · 임시 승인 ~${p.interimUntil}` : ''} · ppapId=${p.id}`;
}

function ppapText(prefix: string, d: PpapDetail) {
  const parts = [`${prefix}${ppapLine(d)}`];
  for (const e of d.elements) {
    parts.push(
      `  ${e.element}. ${e.name} — ${e.statusLabel}${e.files.length ? t` · 파일 ${e.files.length}` : ''}${e.comment ? ` · ${e.comment}` : ''}`,
    );
  }
  if (d.avl) parts.push(`AVL: ${d.avl.statusLabel}${d.avl.validTo ? ` (~${d.avl.validTo})` : ''}`);
  const buttons = [
    d.can.request && t`[협력사에 요청]`,
    d.can.review && t`[판정]`,
    d.can.cancel && t`[취소]`,
  ].filter(Boolean);
  if (buttons.length) parts.push(t`${buttons.join(' ')}은(는) 사용자가 화면에서 누릅니다.`);
  return parts.join('\n');
}

const lotData = (lot: LotDetail) => ({ kind: 'inspection' as const, lot });
const ncrData = (ncr: NcrDetail) => ({ kind: 'ncr' as const, ncr });
const ppapData = (ppap: PpapDetail) => ({ kind: 'ppap' as const, ppap });

export const qualityTools = [
  // ---------------------------------------------------------------- inspection
  defineTool({
    name: 'inspection_plan_list',
    title: '수입검사 기준 목록',
    description: '품목별 수입검사 기준(샘플링 방식, AQL, 검사 항목)을 보여줍니다.',
    permission: 'quality:read',
    input: inspectionPlanListInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const page = await services.quality.listPlans(input, actor);
      return {
        text: page.items.length
          ? t`수입검사 기준 ${page.total}개:\n${page.items.map((p) => `  ${planText(p)} · planId=${p.id}`).join('\n')}`
          : t`등록된 수입검사 기준이 없습니다. 기준이 없는 품목은 입고 즉시 합격으로 처리됩니다.`,
        data: { kind: 'inspection_plan_list', page, query: input },
      };
    },
  }),

  defineTool({
    name: 'inspection_plan_get',
    title: '수입검사 기준 보기',
    description:
      '품목(과 협력사)에 적용되는 수입검사 기준을 보여줍니다. 협력사 전용 기준이 공통 기준보다 우선합니다. lotSize를 주면 그 로트의 샘플 수와 합격·불합격 판정 개수를 계산하고, aql을 함께 주면 등록된 기준 대신 그 AQL(ISO 2859-1 일반 검사 수준 II, 보통 1회)로 계산합니다.',
    permission: 'quality:read',
    input: inspectionPlanGetInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const r = await services.quality.getPlan(input, actor);
      const text = r.plan
        ? r.supplier
          ? t`${r.supplier.name}에 적용 기준: ${planText(r.plan)}`
          : t`적용 기준: ${planText(r.plan)}`
        : t`${r.item.code} ${r.item.name}에는 수입검사 기준이 없습니다 (입고 즉시 합격).`;
      const { lotSize } = input;
      const sampling = lotSize
        ? lotSampling(lotSize, input.aql ? { mode: 'aql', aql: input.aql } : r.plan)
        : null;
      return {
        text: lotSize && sampling ? `${text}\n${t`로트 ${n(lotSize)}, ${samplingText(sampling)}`}` : text,
        data: { kind: 'inspection_plan', ...r, ...(sampling ? { lotSize, sampling } : {}) },
      };
    },
  }),

  defineTool({
    name: 'inspection_plan_save',
    title: '수입검사 기준 저장',
    description:
      '품목의 수입검사 기준을 만들거나 개정합니다. mode: aql(ISO 2859-1 일반 검사 수준 II, 보통 1회 샘플링 — aql 지정), fixed(sampleSize, acceptNo), full(전수), skip(무검사). supplier를 주면 그 협력사 전용 기준. characteristics: 검사 항목(name, kind measure|attribute, lsl/usl/unit, critical). 치명 항목에 불량이 하나라도 있으면 불합격입니다.',
    permission: 'quality:manage',
    input: inspectionPlanSaveInput,
    annotations: DRAFT,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const plan = await services.quality.savePlan(input, actor);
      return { text: t`저장했습니다: ${planText(plan)}`, data: { kind: 'inspection_plan_saved', plan } };
    },
  }),

  defineTool({
    name: 'inspection_list',
    title: '수입검사 로트',
    description:
      '입고 시 자동으로 만들어진 수입검사 로트 전체 목록입니다. 모든 조건은 선택이며, 조건 없이 부르면 전체 협력사의 로트를 보여줍니다 — 협력사를 묻지 말고 먼저 전체를 보여주세요. statuses=["pending"]면 검사 대기만 (오래된 순). q로 로트번호·LOT·협력사·품목 검색, supplier·item·from·to로 좁힙니다. 로트 한 건의 세부 현황은 inspection_get. 검사 기준이 있는 품목만 로트가 생깁니다.',
    permission: 'quality:read',
    input: inspectionListInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const page = await services.quality.listLots(input, actor);
      return {
        text: page.items.length
          ? t`검사 로트 ${page.total}개:\n${page.items.map((l) => `  ${lotLine(l)}`).join('\n')}`
          : t`해당하는 검사 로트가 없습니다.`,
        data: { kind: 'inspection_list', page, query: input },
      };
    },
  }),

  defineTool({
    name: 'inspection_get',
    title: '검사 로트 보기',
    description:
      '검사 로트 한 건의 세부 현황(샘플링 계획, 검사 항목, 항목별 결과, 판정, 부적합)을 보여줍니다. lotId에 id 또는 로트번호(IL-2026-00001)를 줍니다.',
    permission: 'quality:read',
    input: inspectionRefInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async ({ lotId }, { services, actor }) => {
      const lot = await services.quality.getLot(lotId, actor);
      return { text: lotText('', lot), data: lotData(lot) };
    },
  }),

  defineTool({
    name: 'inspection_record',
    title: '검사 결과 입력',
    description:
      '검사 항목별 검사 수량·불량 수·측정값을 기록하고 로트를 판정합니다. 불합격이면 부적합 보고서가 자동으로 열립니다. 화면에서 실행합니다.',
    permission: 'quality:write',
    input: inspectionRecordInput,
    annotations: DRAFT,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const lot = await services.quality.recordInspection(input, actor);
      return {
        text: lotText(lot.status === 'accepted' ? t`합격 판정했습니다: ` : t`불합격 판정했습니다: `, lot),
        data: lotData(lot),
      };
    },
  }),

  // ---------------------------------------------------------------- NCR
  defineTool({
    name: 'ncr_list',
    title: '부적합 보고서 목록',
    description:
      '부적합 보고서(NCR)를 보여줍니다. open=true면 처리중·협력사 통보 상태만. source로 수입검사/공정/고객 클레임 구분.',
    permission: 'quality:read',
    input: ncrListInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const page = await services.quality.listNcrs(input, actor);
      return {
        text: page.items.length
          ? t`부적합 보고서 ${page.total}건:\n${page.items.map((r) => `  ${ncrLine(r)}`).join('\n')}`
          : t`해당하는 부적합 보고서가 없습니다.`,
        data: { kind: 'ncr_list', page, query: input },
      };
    },
  }),

  defineTool({
    name: 'ncr_get',
    title: '부적합 보고서 보기',
    description: '부적합 내용, 검사 결과, 처분, 협력사 확인, 연결된 8D 시정조치를 보여줍니다.',
    permission: 'quality:read',
    input: ncrRefInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async ({ ncrId }, { services, actor }) => {
      const ncr = await services.quality.getNcr(ncrId, actor);
      return { text: ncrText('', ncr), data: ncrData(ncr) };
    },
  }),

  defineTool({
    name: 'ncr_create',
    title: '부적합 보고서 작성',
    description:
      '공정 불량·고객 클레임 등 수입검사 밖에서 발견한 부적합을 기록합니다 (수입검사 불합격은 자동 생성). 협력사 통보는 사용자가 화면에서 합니다.',
    permission: 'quality:write',
    input: ncrCreateInput,
    annotations: DRAFT,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const ncr = await services.quality.createNcr(input, actor);
      return { text: ncrText(t`부적합 보고서를 만들었습니다: `, ncr), data: ncrData(ncr) };
    },
  }),

  defineTool({
    name: 'ncr_update',
    title: '부적합 보고서 수정',
    description: '부적합 내용, 불량 수량, 비용 청구(claimAmount)를 고칩니다.',
    permission: 'quality:write',
    input: ncrUpdateInput,
    annotations: DRAFT,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const ncr = await services.quality.updateNcr(input, actor);
      return { text: ncrText(t`수정했습니다: `, ncr), data: ncrData(ncr) };
    },
  }),

  defineTool({
    name: 'ncr_dispose',
    title: '부적합 처분',
    description:
      '부적합품 처분을 정합니다: return(반품), sort(선별 — rejectedQty), rework(수리), use_as_is(특채), scrap(폐기). 수입검사 로트는 반품·폐기·선별 불량 수량이 발주의 불합격 수량으로 옮겨집니다. 화면에서 실행합니다.',
    permission: 'quality:manage',
    input: ncrDispositionInput,
    annotations: OUTWARD,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const ncr = await services.quality.disposeNcr(input, actor);
      return { text: ncrText(t`처분했습니다: `, ncr), data: ncrData(ncr) };
    },
  }),

  defineTool({
    name: 'ncr_issue',
    title: '협력사 통보',
    description:
      '부적합 보고서를 협력사 포털로 보냅니다. request8d면 8D 시정조치 요구도 함께 발행합니다. 화면에서 실행합니다.',
    permission: 'quality:write',
    input: ncrIssueInput,
    annotations: OUTWARD,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const ncr = await services.quality.issueNcr(input, actor);
      return { text: ncrText(t`협력사에 통보했습니다: `, ncr), data: ncrData(ncr) };
    },
  }),

  defineTool({
    name: 'ncr_close',
    title: '부적합 종결',
    description: '처분과 8D 시정조치가 끝난 부적합 보고서를 종결합니다. 화면에서 실행합니다.',
    permission: 'quality:write',
    input: ncrCloseInput,
    annotations: OUTWARD,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const ncr = await services.quality.closeNcr(input, actor);
      return { text: ncrText(t`종결했습니다: `, ncr), data: ncrData(ncr) };
    },
  }),

  defineTool({
    name: 'ncr_cancel',
    title: '부적합 취소',
    description:
      '잘못 만든 부적합 보고서를 취소합니다 (수입검사 불합격 보고서는 취소할 수 없음). 화면에서 실행합니다.',
    permission: 'quality:write',
    input: ncrCancelInput,
    annotations: DESTRUCTIVE,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const ncr = await services.quality.cancelNcr(input, actor);
      return { text: ncrText(t`취소했습니다: `, ncr), data: ncrData(ncr) };
    },
  }),

  defineTool({
    name: 'ncr_attachment_add',
    title: '부적합 사진·자료 첨부',
    description: '불량 사진이나 측정 자료(PDF, PNG, JPG, XLSX)를 첨부합니다. 화면에서 실행합니다.',
    permission: 'quality:write',
    input: ncrAttachmentAddInput,
    annotations: DRAFT,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const ncr = await services.quality.addNcrAttachment(input, actor);
      return { text: ncrText(t`${input.fileName}을(를) 첨부했습니다: `, ncr), data: ncrData(ncr) };
    },
  }),

  defineTool({
    name: 'ncr_attachment_open',
    title: '부적합 첨부 열기',
    description: '부적합 보고서 첨부 파일의 다운로드 링크(5분 유효)를 만듭니다 (화면 전용).',
    permission: 'quality:read',
    input: ncrAttachmentOpenInput,
    annotations: READ,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async ({ ncrId, fileId }, { services, actor }) => {
      const file = await services.quality.ncrFile(ncrId, fileId, actor);
      const url = signFileLink(services.options.fileLinkKey, services.options.publicUrl, file.id);
      return {
        text: t`${file.originalName} 링크 (5분간 유효): ${url}`,
        data: { kind: 'quality_file_link', ncrId, fileId, url, fileName: file.originalName },
      };
    },
  }),

  // ---------------------------------------------------------------- PPAP
  defineTool({
    name: 'ppap_list',
    title: 'PPAP 목록',
    description:
      '초도품 승인(PPAP) 요청을 보여줍니다. open=true면 진행 중만 (제출됨 → 요청됨 → 작성중 → 임시 승인 순).',
    permission: 'quality:read',
    input: ppapListInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const page = await services.quality.listPpap(input, actor);
      return {
        text: page.items.length
          ? t`PPAP ${page.total}건:\n${page.items.map((p) => `  ${ppapLine(p)}`).join('\n')}`
          : t`해당하는 PPAP가 없습니다.`,
        data: { kind: 'ppap_list', page, query: input },
      };
    },
  }),

  defineTool({
    name: 'ppap_get',
    title: 'PPAP 보기',
    description: 'PPAP의 요소별 제출 자료와 판정, 차수별 검토 이력, 품목 AVL 상태를 보여줍니다.',
    permission: 'quality:read',
    input: ppapRefInput,
    annotations: READ,
    ui: { view: VIEW },
    handler: async ({ ppapId }, { services, actor }) => {
      const ppap = await services.quality.getPpap(ppapId, actor);
      return { text: ppapText('', ppap), data: ppapData(ppap) };
    },
  }),

  defineTool({
    name: 'ppap_create',
    title: 'PPAP 작성',
    description:
      'PPAP 요청 초안을 만듭니다. level 1~5 (기본 3: 18개 요소 중 14개, 실물 제외), elements로 요소 직접 지정 가능 (18 부품 제출 보증서는 항상 포함). 협력사 요청은 사용자가 화면에서 보냅니다.',
    permission: 'quality:write',
    input: ppapCreateInput,
    annotations: DRAFT,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const ppap = await services.quality.createPpap(input, actor);
      return { text: ppapText(t`PPAP 초안을 만들었습니다: `, ppap), data: ppapData(ppap) };
    },
  }),

  defineTool({
    name: 'ppap_update',
    title: 'PPAP 수정',
    description: 'PPAP의 수준·요소(요청 전), 기한·도면 개정·요구사항을 고칩니다.',
    permission: 'quality:write',
    input: ppapUpdateInput,
    annotations: DRAFT,
    ui: { view: VIEW },
    handler: async (input, { services, actor }) => {
      const ppap = await services.quality.updatePpap(input, actor);
      return { text: ppapText(t`수정했습니다: `, ppap), data: ppapData(ppap) };
    },
  }),

  defineTool({
    name: 'ppap_request',
    title: 'PPAP 요청 발송',
    description: 'PPAP 요청을 협력사 포털로 보냅니다 (기한 기본 21일). 화면에서 실행합니다.',
    permission: 'quality:write',
    input: ppapRequestInput,
    annotations: OUTWARD,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const ppap = await services.quality.requestPpap(input, actor);
      return { text: ppapText(t`협력사에 요청했습니다: `, ppap), data: ppapData(ppap) };
    },
  }),

  defineTool({
    name: 'ppap_review',
    title: 'PPAP 판정',
    description:
      '제출된 PPAP를 요소별로 판정합니다: approved(전 요소 승인 → AVL 승인), interim(임시 승인, interimUntil까지 AVL 조건부), rejected(보완 요청 → 다음 차수). 화면에서 실행합니다.',
    permission: 'quality:manage',
    input: ppapReviewInput,
    annotations: OUTWARD,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const ppap = await services.quality.reviewPpap(input, actor);
      const label = {
        approved: t`승인했습니다`,
        interim: t`임시 승인했습니다`,
        rejected: t`보완을 요청했습니다`,
      }[input.decision];
      return { text: ppapText(`${label}: `, ppap), data: ppapData(ppap) };
    },
  }),

  defineTool({
    name: 'ppap_cancel',
    title: 'PPAP 취소',
    description: 'PPAP 요청을 취소합니다. 화면에서 실행합니다.',
    permission: 'quality:write',
    input: ppapCancelInput,
    annotations: DESTRUCTIVE,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async (input, { services, actor }) => {
      const ppap = await services.quality.cancelPpap(input, actor);
      return { text: ppapText(t`취소했습니다: `, ppap), data: ppapData(ppap) };
    },
  }),

  defineTool({
    name: 'ppap_file_open',
    title: 'PPAP 자료 열기',
    description: '협력사가 제출한 PPAP 자료의 다운로드 링크(5분 유효)를 만듭니다 (화면 전용).',
    permission: 'quality:read',
    input: ppapFileOpenInput,
    annotations: READ,
    ui: { view: VIEW, visibility: ['app'] },
    handler: async ({ ppapId, fileId }, { services, actor }) => {
      const file = await services.quality.ppapFile(ppapId, fileId, actor);
      const url = signFileLink(services.options.fileLinkKey, services.options.publicUrl, file.id);
      return {
        text: t`${file.originalName} 링크 (5분간 유효): ${url}`,
        data: { kind: 'quality_file_link', ppapId, fileId, url, fileName: file.originalName },
      };
    },
  }),
];
