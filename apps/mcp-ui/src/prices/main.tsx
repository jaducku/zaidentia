import { intlLocale, localized, t, tx } from '@zaidentia/shared/i18n';
import { PRICE_STATE_LABELS, PRICE_STATES } from '@zaidentia/shared/labels';
import { StrictMode, useId, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { FilterBar, MultiSelect, SearchBox } from '../shared/filters.js';
import { BackToList, rememberList } from '../shared/nav.js';
import { Badge, Empty, Field, fmtQty, Kpi, Kpis, Loading, Notice, Pager, Section } from '../shared/ui.js';
import '../shared/styles.css';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field as FormField } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';
type PriceState = 'current' | 'future' | 'expired' | 'superseded' | 'cancelled';
type CostCategory = 'material' | 'process' | 'overhead' | 'logistics' | 'profit' | 'other';

interface Price {
  id: string;
  item: { id: string; code: string; name: string; spec: string | null };
  supplier: { id: string; code: string; name: string };
  currency: string;
  unitPrice: number;
  uom: string;
  minQty: number;
  validFrom: string;
  validTo: string | null;
  leadTimeDays: number | null;
  moq: number | null;
  paymentTerms: string | null;
  deliveryTerms: string | null;
  state: PriceState;
  stateLabel: string;
  daysToExpiry: number | null;
  source: 'rfx' | 'manual' | 'import';
  sourceLabel: string;
  rfx: { id: string; code: string } | null;
  auction: { id: string; code: string } | null;
  reason: string | null;
  createdBy: string | null;
  createdAt: string;
}

interface ShouldCost {
  id: string;
  item: { id: string; code: string; name: string };
  currency: string;
  total: number;
  totals: Partial<Record<CostCategory, number>>;
  lines: Array<{
    category: CostCategory;
    name: string;
    spec?: string | null;
    qty?: number | null;
    unit?: string | null;
    unitCost?: number | null;
    amount: number;
  }>;
  basis: string | null;
  createdBy: string | null;
  createdAt: string;
}

type Page<T> = { items: T[]; page: number; pageSize: number; total: number };
type ViewData =
  | {
      kind: 'price_list';
      page: Page<Price> & { asOf: string };
      query: Record<string, unknown>;
      canWrite: boolean;
    }
  | { kind: 'price'; price: Price; canWrite: boolean }
  | { kind: 'should_cost'; shouldCost: ShouldCost | null; itemId?: string };

const STATE_TONE: Record<PriceState, Tone> = {
  current: 'ok',
  future: 'info',
  expired: 'neutral',
  superseded: 'neutral',
  cancelled: 'neutral',
};
const COST_LABELS: Record<CostCategory, string> = localized({
  material: '재료비',
  process: '가공비',
  overhead: '경비·관리비',
  logistics: '물류·포장비',
  profit: '이윤',
  other: '기타',
});

const money = (n: number | null | undefined) =>
  n === null || n === undefined ? '-' : n.toLocaleString(intlLocale(), { maximumFractionDigits: 4 });
const errText = (err: unknown) =>
  err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`;

function PricesApp() {
  const view = useSrmView<ViewData>('prices');
  const { data, error } = view;
  if (!data)
    return error ? (
      <div className="app">
        <Notice tone="error">{error}</Notice>
      </div>
    ) : (
      <Loading />
    );
  return (
    <main className="app">
      {error && <Notice tone="error">{error}</Notice>}
      {data.kind === 'price_list' && <ListView data={data} view={view} />}
      {data.kind === 'price' && (
        <PriceDetail key={data.price.id} p={data.price} canWrite={data.canWrite} view={view} />
      )}
      {data.kind === 'should_cost' && <ShouldCostView s={data.shouldCost} view={view} />}
    </main>
  );
}

type View = ReturnType<typeof useSrmView<ViewData>>;

function useGo(view: View) {
  const [busy, setBusy] = useState(false);
  async function go(tool: string, args: Record<string, unknown>) {
    setBusy(true);
    try {
      view.setData(await view.call<ViewData>(tool, args));
      view.setError(null);
      return true;
    } catch (err) {
      view.setError(errText(err));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, go };
}

function period(p: Price) {
  return `${p.validFrom} ~ ${p.validTo ?? ''}`;
}

function ListView({ data, view }: { data: Extract<ViewData, { kind: 'price_list' }>; view: View }) {
  const { busy, go } = useGo(view);
  const [q, setQ] = useState(String(data.query.query ?? ''));
  const { page } = data;
  rememberList('price_list', { ...data.query, page: page.page, pageSize: page.pageSize });
  // No states sent = the server's default (in force and upcoming).
  const states = Array.isArray(data.query.states) ? (data.query.states as string[]) : ['current', 'future'];
  const reload = (extra: Record<string, unknown>) => go('price_list', { ...data.query, page: 1, ...extra });
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`단가 마스터`}</h1>
          <p className="subtitle">
            {t`${page.asOf} 기준 · RFx 낙찰 단가는 결재가 끝나면 자동 반영됩니다. “브래킷 단가 이력 보여줘”처럼 물어보세요.`}
          </p>
        </div>
      </div>
      <FilterBar>
        <SearchBox
          value={q}
          onChange={setQ}
          onSearch={(v) => void reload({ query: v || undefined })}
          placeholder={t`품목코드·품목명·협력사명`}
          busy={busy}
        />
        <MultiSelect
          label={t`상태`}
          options={PRICE_STATES.map((st) => ({ value: st, label: PRICE_STATE_LABELS[st] }))}
          selected={states}
          disabled={busy}
          onChange={(values) => void reload({ states: values.length ? values : undefined })}
        />
        <MultiSelect
          label={t`조건`}
          allLabel={t`없음`}
          options={[{ value: 'expiring', label: t`30일 내 만료` }]}
          selected={data.query.expiringWithinDays ? ['expiring'] : []}
          disabled={busy}
          onChange={(values) =>
            void reload({ expiringWithinDays: values.includes('expiring') ? 30 : undefined })
          }
        />
      </FilterBar>
      {page.items.length === 0 ? (
        <Empty>{t`조건에 맞는 단가가 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`품목`}</TableHead>
              <TableHead>{t`협력사`}</TableHead>
              <TableHead className="num">{t`단가`}</TableHead>
              <TableHead className="num">{t`적용 수량`}</TableHead>
              <TableHead>{t`기간`}</TableHead>
              <TableHead>{t`상태`}</TableHead>
              <TableHead>{t`출처`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((p) => (
              <PriceRow key={p.id} p={p} onOpen={() => void go('price_get', { priceId: p.id })} />
            ))}
          </TableBody>
        </Table>
      )}
      <Pager
        page={page.page}
        shown={page.items.length}
        pageSize={page.pageSize}
        total={page.total}
        busy={busy}
        onPage={(n) => void go('price_list', { ...data.query, page: n })}
      />
    </>
  );
}

function PriceRow({ p, onOpen }: { p: Price; onOpen: () => void }) {
  return (
    <tr className="clickable" onClick={onOpen}>
      <td>
        <strong>{p.item.name}</strong>
        <div className="mono">{p.item.code}</div>
      </td>
      <td>{p.supplier.name}</td>
      <td className="num">
        <strong>{money(p.unitPrice)}</strong> {p.currency}/{p.uom}
      </td>
      <td className="num">{p.minQty ? t`${fmtQty(p.minQty)} 이상` : t`전체`}</td>
      <td className="mono">{period(p)}</td>
      <td>
        <Badge tone={p.daysToExpiry !== null && p.daysToExpiry <= 30 ? 'warn' : STATE_TONE[p.state]}>
          {p.stateLabel}
          {p.daysToExpiry !== null && p.daysToExpiry <= 30
            ? ` · ${p.daysToExpiry === 0 ? t`오늘 만료` : t`${p.daysToExpiry}일 남음`}`
            : ''}
        </Badge>
      </td>
      <td className="muted">
        {p.sourceLabel}
        {p.auction ? ` ${p.auction.code}` : p.rfx ? ` ${p.rfx.code}` : ''}
      </td>
    </tr>
  );
}

function PriceBody({
  p,
  canWrite,
  view,
  busy,
  go,
}: {
  p: Price;
  canWrite: boolean;
  view: View;
  busy: boolean;
  go: (tool: string, args: Record<string, unknown>) => Promise<boolean>;
}) {
  const [ending, setEnding] = useState(false);
  const formId = useId();
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState('');
  const endable = canWrite && (p.state === 'current' || p.state === 'future');

  async function end() {
    try {
      await view.call<ViewData>('price_end', { priceId: p.id, validTo: to, reason: reason.trim() });
      view.setError(null);
      await view.informModel(
        to < p.validFrom
          ? t`사용자가 ${p.item.code} / ${p.supplier.name} 단가(${money(p.unitPrice)} ${p.currency})를 취소했습니다. 사유: ${reason.trim()}`
          : t`사용자가 ${p.item.code} / ${p.supplier.name} 단가(${money(p.unitPrice)} ${p.currency})를 ${to}까지로 종료했습니다. 사유: ${reason.trim()}`,
      );
      setEnding(false);
      // Show the price as it is now (expired/cancelled); "목록" goes back to the list.
      await go('price_get', { priceId: p.id });
    } catch (err) {
      view.setError(errText(err));
    }
  }

  return (
    <Section>
      <div className="grid">
        <Field label={t`리드타임`}>{p.leadTimeDays !== null ? t`${p.leadTimeDays}일` : null}</Field>
        <Field label="MOQ">{p.moq ? fmtQty(p.moq) : null}</Field>
        <Field label={t`결제 조건`}>{p.paymentTerms}</Field>
        <Field label={t`인도 조건`}>{p.deliveryTerms}</Field>
        <Field label={t`사유`}>{p.reason}</Field>
        <Field label={t`등록`}>
          {p.createdBy ?? '-'} · {new Date(p.createdAt).toLocaleDateString(intlLocale())}
        </Field>
      </div>
      <div className="row">
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() =>
            void go('price_list', {
              itemId: p.item.id,
              supplierId: p.supplier.id,
              states: [...PRICE_STATES],
            })
          }
        >
          {t`이 협력사 단가 이력`}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => void go('price_list', { itemId: p.item.id })}
        >
          {t`이 품목 협력사별 단가`}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => void go('should_cost_get', { itemId: p.item.id })}
        >
          {t`적정 원가`}
        </Button>
        {endable && !ending && (
          <Button variant="destructive" size="sm" onClick={() => setEnding(true)}>
            {p.state === 'future' ? t`종료·취소` : tx('action')`종료`}
          </Button>
        )}
      </div>
      {ending && (
        <div className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs">
          <strong>{t`단가 종료`}</strong>
          <p className="muted">
            {t`마지막 적용일을 정합니다. 시작일(${p.validFrom})보다 이른 날을 고르면 단가가 취소됩니다.`}
          </p>
          <FormField label={t`마지막 적용일`} htmlFor={`${formId}-to`}>
            <Input
              id={`${formId}-to`}
              className="h-8"
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </FormField>
          <FormField label={t`사유 (감사 로그에 기록)`} htmlFor={`${formId}-reason`}>
            <Input
              id={`${formId}-reason`}
              className="h-8"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </FormField>
          <div className="row">
            <Button
              variant="destructive"
              size="sm"
              disabled={busy || reason.trim().length < 2 || !to}
              onClick={() => void end()}
            >
              {to < p.validFrom ? tx('action')`취소` : tx('action')`종료`}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setEnding(false)}>
              {t`닫기`}
            </Button>
          </div>
        </div>
      )}
    </Section>
  );
}

function PriceDetail({ p, canWrite, view }: { p: Price; canWrite: boolean; view: View }) {
  const { busy, go } = useGo(view);
  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">
              {p.item.name} · {p.supplier.name}
            </h1>
            <Badge tone={STATE_TONE[p.state]}>{p.stateLabel}</Badge>
          </div>
          <p className="subtitle mono">
            {p.item.code} · {money(p.unitPrice)} {p.currency}/{p.uom}
            {p.minQty ? t` · ${fmtQty(p.minQty)} 이상` : ''} · {period(p)} · {p.sourceLabel}
            {p.auction ? ` ${p.auction.code}` : p.rfx ? ` ${p.rfx.code}` : ''}
          </p>
        </div>
        <BackToList go={go} busy={busy} tool="price_list" args={{}} />
      </div>
      <PriceBody p={p} canWrite={canWrite} view={view} busy={busy} go={go} />
    </>
  );
}

function ShouldCostView({ s, view }: { s: ShouldCost | null; view: View }) {
  const { busy, go } = useGo(view);
  if (!s) {
    return (
      <>
        <div className="row">
          <BackToList go={go} busy={busy} tool="price_list" args={{}} />
        </div>
        <Empty>
          {t`이 품목에는 적정 원가가 등록되지 않았습니다. 대화에서 “재료비·가공비로 적정 원가 등록해줘”라고 요청하세요.`}
        </Empty>
      </>
    );
  }
  const cats = (Object.keys(COST_LABELS) as CostCategory[]).filter((k) => s.totals[k]);
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`적정 원가 · ${s.item.name}`}</h1>
          <p className="subtitle mono">
            {s.item.code} · {t`단위당 ${money(s.total)} ${s.currency}`} · {s.createdBy ?? '-'}{' '}
            {new Date(s.createdAt).toLocaleDateString(intlLocale())}
          </p>
        </div>
        <div className="row">
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void go('price_list', { itemId: s.item.id })}
          >
            {t`현재 단가`}
          </Button>
          <BackToList go={go} busy={busy} tool="price_list" args={{}} />
        </div>
      </div>
      <Kpis>
        {cats.map((k) => (
          <Kpi
            key={k}
            label={COST_LABELS[k]}
            value={money(s.totals[k])}
            sub={`${Math.round(((s.totals[k] ?? 0) / (s.total || 1)) * 1000) / 10}%`}
          />
        ))}
      </Kpis>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t`항목`}</TableHead>
            <TableHead>{t`내용`}</TableHead>
            <TableHead className="num">{t`수량`}</TableHead>
            <TableHead className="num">{t`단가`}</TableHead>
            <TableHead className="num">{t`금액`}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {s.lines.map((l, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static rows
            <TableRow key={i}>
              <TableCell>{COST_LABELS[l.category]}</TableCell>
              <TableCell>
                {l.name}
                {l.spec && <span className="muted"> · {l.spec}</span>}
              </TableCell>
              <TableCell className="num">
                {l.qty !== null && l.qty !== undefined ? `${fmtQty(l.qty)} ${l.unit ?? ''}` : ''}
              </TableCell>
              <TableCell className="num">{money(l.unitCost)}</TableCell>
              <TableCell className="num">{money(l.amount)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {s.basis && (
        <Section title={t`산정 근거`}>
          <p className="m-0 whitespace-pre-wrap">{s.basis}</p>
        </Section>
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PricesApp />
  </StrictMode>,
);
