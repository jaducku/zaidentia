import {
  auctionAwardInput,
  auctionCancelInput,
  auctionCreateInput,
  auctionExtendInput,
  auctionListInput,
  auctionRefInput,
  auctionUpdateInput,
} from '@zaidentia/shared';
import { intlLocale, t } from '@zaidentia/shared/i18n';
import type { AuctionDetail } from '../../modules/sourcing/auction.service.js';
import { defineTool } from '../types.js';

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

const won = (n: number | null | undefined) =>
  n === null || n === undefined ? '-' : n.toLocaleString(intlLocale(), { maximumFractionDigits: 2 });
const kst = (iso: string) =>
  new Date(iso).toLocaleString(intlLocale(), {
    timeZone: 'Asia/Seoul',
    dateStyle: 'short',
    timeStyle: 'short',
  });

function detailText(prefix: string, d: AuctionDetail) {
  const rule = t`${d.visibilityLabel}, 최소 인하 ${d.decrementType === 'percent' ? `${d.decrementValue}%` : won(d.decrementValue)}, 마감 ${d.extensionMinutes}분 전 입찰 시 연장(최대 ${d.maxExtensions}회, ${d.extensionCount}회 사용)`;
  const head = `${prefix}${d.code} ${d.title} — ${d.statusLabel}, ${kst(d.startsAt)} ~ ${kst(d.endsAt)} · auctionId=${d.id}`;
  const money = t`시작가 ${won(d.ceilingTotal)} · 기준 ${won(d.baselineTotal)}${d.rfx ? ` (${d.rfx.code})` : ''} ${d.currency}`;
  const lines = d.lines.map((l) => `  ${l.lineNo} ${l.item.code} ${l.item.name} ${won(l.qty)} ${l.uom}`);
  const ranking = d.ranking.map(
    (r) =>
      `  ${r.rank ? t`${r.rank}위` : '-'} ${r.name}: ${r.bestTotal !== null ? t`${won(r.bestTotal)} (입찰 ${r.bidCount}회${r.savingPct !== null ? t`, 기준 대비 -${r.savingPct}%` : ''})` : r.accepted ? t`규칙 동의, 입찰 없음` : t`미참여`} · supplierId=${r.supplierId}`,
  );
  const next: string[] = [];
  if (d.status === 'draft') next.push(t`공지는 사용자가 화면에서 [공지]를 눌러야 합니다.`);
  if (d.status === 'closed') next.push(t`낙찰은 사용자가 화면에서 협력사를 골라 결재를 올립니다.`);
  if (d.approval) next.push(t`낙찰 결재 ${d.approval.code}: ${d.approval.statusLabel}`);
  return [head, t`규칙: ${rule}`, money, t`라인:`, ...lines, t`순위:`, ...ranking, ...next].join('\n');
}

const out = (prefix: string, d: AuctionDetail) => ({
  text: detailText(prefix, d),
  data: { kind: 'auction', auction: d },
});

export const auctionTools = [
  defineTool({
    name: 'auction_list',
    title: '역경매 목록',
    description: '역경매 목록을 조회합니다. 번호·제목으로 검색하고 상태로 거를 수 있습니다.',
    permission: 'rfx:read',
    input: auctionListInput,
    annotations: READ,
    ui: { view: 'auctions' },
    handler: async (input, { services, actor }) => {
      const page = await services.auctions.list(input, actor);
      return {
        text: page.items.length
          ? t`역경매 ${page.total}건:\n${page.items
              .map(
                (a) =>
                  t`  ${a.code} ${a.title} — ${a.statusLabel}, ${kst(a.startsAt)} ~ ${kst(a.endsAt)}, 입찰 ${a.bidderCount}/${a.supplierCount}곳${a.bestTotal !== null ? t`, 최저 ${won(a.bestTotal)}` : ''} · auctionId=${a.id}`,
              )
              .join('\n')}`
          : t`역경매가 없습니다.`,
        data: { kind: 'auction_list', page, query: input },
      };
    },
  }),

  defineTool({
    name: 'auction_get',
    title: '역경매 현황',
    description: '역경매의 규칙, 라인, 실시간 순위와 입찰 내역, 절감률, 낙찰·결재 상태를 보여줍니다.',
    permission: 'rfx:read',
    input: auctionRefInput,
    annotations: READ,
    ui: { view: 'auctions' },
    handler: async ({ auctionId }, { services, actor }) =>
      out('', await services.auctions.detail(auctionId, actor)),
  }),

  defineTool({
    name: 'auction_create',
    title: '역경매 작성',
    description:
      '역경매(로트 단위)를 작성중 상태로 만듭니다. 협력사는 모든 라인의 단가를 입력하고 합계로 순위가 정해집니다. fromRfxId를 주면 개찰된 RFQ의 라인과 전 라인 응찰 협력사를 가져오고, 최저 견적 합계를 기준·시작가로 씁니다. 시작 일시는 시간대를 포함한 ISO 8601로 주세요. 공지는 사용자가 화면에서 확인 후 합니다.',
    permission: 'auction:manage',
    input: auctionCreateInput,
    annotations: DRAFT,
    ui: { view: 'auctions' },
    handler: async (input, { services, actor }) =>
      out(t`작성했습니다: `, await services.auctions.create(input, actor)),
  }),

  defineTool({
    name: 'auction_update',
    title: '역경매 수정 (작성중)',
    description: '작성중인 역경매의 일정·규칙·시작가·라인(전체 교체)·초대 협력사를 고칩니다.',
    permission: 'auction:manage',
    input: auctionUpdateInput,
    annotations: DRAFT,
    ui: { view: 'auctions' },
    handler: async (input, { services, actor }) =>
      out(t`수정했습니다: `, await services.auctions.update(input, actor)),
  }),

  defineTool({
    name: 'auction_publish',
    title: '역경매 공지',
    description:
      '작성중인 역경매를 초대 협력사에게 공지합니다(메일·포털). 화면에서 사용자가 확인 후 실행합니다.',
    permission: 'auction:manage',
    input: auctionRefInput,
    annotations: OUTWARD,
    ui: { view: 'auctions', visibility: ['app'] },
    handler: async ({ auctionId }, { services, actor }) =>
      out(t`공지했습니다: `, await services.auctions.publish(auctionId, actor)),
  }),

  defineTool({
    name: 'auction_extend',
    title: '역경매 연장',
    description: '진행 중이거나 시작 전인 역경매의 종료를 늦춥니다(접속 장애 등). 화면에서 실행합니다.',
    permission: 'auction:manage',
    input: auctionExtendInput,
    annotations: OUTWARD,
    ui: { view: 'auctions', visibility: ['app'] },
    handler: async (input, { services, actor }) =>
      out(t`연장했습니다: `, await services.auctions.extend(input, actor)),
  }),

  defineTool({
    name: 'auction_cancel',
    title: '역경매 취소',
    description: '역경매를 취소합니다. 공지된 경우 협력사에게 메일이 나갑니다. 화면에서 실행합니다.',
    permission: 'auction:manage',
    input: auctionCancelInput,
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    ui: { view: 'auctions', visibility: ['app'] },
    handler: async (input, { services, actor }) =>
      out(t`취소했습니다: `, await services.auctions.cancel(input, actor)),
  }),

  defineTool({
    name: 'auction_award_propose',
    title: '역경매 낙찰 상신',
    description: '종료된 역경매의 낙찰 협력사를 정해 결재를 올립니다. 화면에서 사용자가 실행합니다.',
    permission: 'rfx:award',
    input: auctionAwardInput,
    annotations: DRAFT,
    ui: { view: 'auctions', visibility: ['app'] },
    handler: async (input, { services, actor }) =>
      out(t`낙찰 결재를 올렸습니다: `, await services.auctions.proposeAward(input, actor)),
  }),
];
