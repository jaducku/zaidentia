import { intlLocale, t, tx } from '@zaidentia/shared/i18n';
import { COST_CATEGORIES, COST_CATEGORY_LABELS, type CostCategory } from '@zaidentia/shared/labels';
import { ApiError, Badge, createApi, fmtDateTime, PageHead, useLoad } from '@zaidentia/ui';
import { type FormEvent, Fragment, useState } from 'react';

const api = createApi('portal');

type MyStatus = 'invited' | 'viewed' | 'declined' | 'quoted';

interface RfxRow {
  id: string;
  code: string;
  typeLabel: string;
  title: string;
  statusLabel: string;
  round: number;
  dueAt: string | null;
  myStatus: MyStatus;
  myStatusLabel: string;
  canQuote: boolean;
  result: 'awarded' | 'not_awarded' | null;
}

interface QuoteLine {
  lineId: string;
  noBid: boolean;
  unitPrice: number | null;
  leadTimeDays: number | null;
  moq: number | null;
  toolingCost: number | null;
  remark: string | null;
  costBreakdown: CostLine[] | null;
}

interface CostLine {
  category: CostCategory;
  name: string;
  spec?: string | null;
  amount: number;
}

interface RfxDetail {
  id: string;
  code: string;
  rfxType: 'rfi' | 'rfq' | 'rfp';
  typeLabel: string;
  title: string;
  description: string | null;
  currency: string;
  paymentTerms: string | null;
  deliveryTerms: string | null;
  costBreakdown: 'none' | 'optional' | 'required';
  statusLabel: string;
  round: { round: number; dueAt: string; message: string | null };
  myStatus: MyStatus;
  declineReason: string | null;
  canQuote: boolean;
  canAsk: boolean;
  lines: Array<{
    id: string;
    lineNo: number;
    item: { code: string; name: string; spec: string | null };
    qty: number;
    uom: string;
    needBy: string | null;
    note: string | null;
  }>;
  myQuotes: Array<{
    round: number;
    revision: number;
    submittedAt: string;
    validUntil: string | null;
    paymentTerms: string | null;
    note: string | null;
    totalAmount: number | null;
    lines: QuoteLine[];
  }>;
  messages: Array<{
    id: string;
    parentId: string | null;
    from: 'buyer' | 'me' | 'other';
    body: string;
    isPublic: boolean;
    createdAt: string;
  }>;
  result: {
    awarded: boolean;
    lines: Array<{ lineNo: number; qty: number; unitPrice: number; currency: string }>;
  } | null;
}

const MY_TONE: Record<MyStatus, 'ok' | 'warn' | 'bad' | 'info' | 'neutral'> = {
  invited: 'info',
  viewed: 'warn',
  declined: 'neutral',
  quoted: 'ok',
};

const num = (n: number | null | undefined) =>
  n === null || n === undefined ? '-' : n.toLocaleString(intlLocale());

function errorText(err: unknown) {
  return err instanceof ApiError ? err.message : t`요청을 처리하지 못했습니다.`;
}

/** Quotation requests: list, detail, quote form, Q&A, decline and award result. */
export function RfxPage({ openId, onOpen }: { openId: string | null; onOpen: (id: string | null) => void }) {
  return openId ? <RfxView id={openId} onBack={() => onOpen(null)} /> : <RfxList onOpen={onOpen} />;
}

function RfxList({ onOpen }: { onOpen: (id: string) => void }) {
  const list = useLoad(() => api.get<{ items: RfxRow[] }>('/rfx'));
  const rows = list.data?.items ?? [];
  const open = rows.filter((r) => r.canQuote);
  return (
    <>
      <PageHead
        title={t`견적 요청`}
        description={t`발주사가 보낸 견적 요청(RFI/RFQ/RFP)입니다. 마감 전까지는 견적을 몇 번이든 고쳐 다시 제출할 수 있습니다.`}
      />
      {list.error && <div className="notice error">{list.error}</div>}
      {open.length > 0 && (
        <div className="notice">
          {t`견적을 받고 있는 요청이 ${open.length}건 있습니다. 가장 빠른 마감: ${fmtDateTime(open.map((r) => r.dueAt ?? '').sort()[0] ?? null)}`}
        </div>
      )}
      <div className="card" style={{ overflow: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>{t`번호`}</th>
              <th>{t`제목`}</th>
              <th>{t`상태`}</th>
              <th>{tx('column')`마감`}</th>
              <th>{t`우리 응답`}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="mono small">{r.code}</td>
                <td>
                  <button type="button" className="link" onClick={() => onOpen(r.id)}>
                    {r.title}
                  </button>
                  <div className="small muted">
                    {r.typeLabel}
                    {r.round > 1 ? t` · ${r.round}차` : ''}
                  </div>
                </td>
                <td>
                  {r.result === 'awarded' ? (
                    <Badge tone="ok">{t`낙찰`}</Badge>
                  ) : r.result === 'not_awarded' ? (
                    <Badge tone="neutral">{t`미선정`}</Badge>
                  ) : (
                    <Badge tone={r.canQuote ? 'info' : 'neutral'}>{r.statusLabel}</Badge>
                  )}
                </td>
                <td className="small">{fmtDateTime(r.dueAt)}</td>
                <td>
                  <Badge tone={MY_TONE[r.myStatus]}>{r.myStatusLabel}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && !list.loading && <div className="empty">{t`받은 견적 요청이 없습니다.`}</div>}
      </div>
    </>
  );
}

function RfxView({ id, onBack }: { id: string; onBack: () => void }) {
  const rfx = useLoad(() => api.get<RfxDetail>(`/rfx/${id}`), [id]);
  const [mode, setMode] = useState<'view' | 'quote' | 'decline'>('view');
  const [notice, setNotice] = useState<string | null>(null);
  const d = rfx.data;
  if (rfx.error) {
    return (
      <>
        <button type="button" className="btn sm" onClick={onBack}>
          {t`← 목록`}
        </button>
        <div className="notice error" style={{ marginTop: 12 }}>
          {rfx.error}
        </div>
      </>
    );
  }
  if (!d) return null;
  const current = d.myQuotes.find((q) => q.round === d.round.round);
  const done = (msg: string) => (next: RfxDetail) => {
    rfx.setData(next);
    setMode('view');
    setNotice(msg);
  };
  return (
    <>
      <div style={{ marginBottom: 12 }}>
        <button type="button" className="btn sm" onClick={onBack}>
          {t`← 견적 요청 목록`}
        </button>
      </div>
      <PageHead
        title={d.title}
        description={`${d.code} · ${d.typeLabel}${d.round.round > 1 ? t` · ${d.round.round}차 견적` : ''} · ${d.statusLabel}`}
        actions={
          mode === 'view' &&
          d.canQuote && (
            <>
              {d.myStatus !== 'quoted' && (
                <button type="button" className="btn" onClick={() => setMode('decline')}>
                  {tx('action')`불참`}
                </button>
              )}
              <button type="button" className="btn primary" onClick={() => setMode('quote')}>
                {current ? t`견적 수정·재제출` : tx('action')`견적 제출`}
              </button>
            </>
          )
        }
      />
      {notice && <div className="notice success">{notice}</div>}
      {d.result &&
        (d.result.awarded ? (
          <div className="notice success">
            {t`낙찰되었습니다.`}{' '}
            {d.result.lines
              .map((l) => t`라인 ${l.lineNo}: ${num(l.qty)} × ${num(l.unitPrice)} ${l.currency}`)
              .join(' / ')}
          </div>
        ) : (
          <div className="notice">{t`참여해 주셔서 감사합니다. 이번 건은 선정되지 않았습니다.`}</div>
        ))}
      {d.myStatus === 'declined' && (
        <div className="notice">
          {t`불참으로 응답했습니다${d.declineReason ? t` (사유: ${d.declineReason})` : ''}.`}
        </div>
      )}

      <div className="grid-2" style={{ marginBottom: 16 }}>
        <div className="card card-pad">
          <h2 style={{ marginTop: 0 }}>{t`요청 내용`}</h2>
          <dl className="kv">
            <dt>{t`견적 마감`}</dt>
            <dd>
              <strong>{fmtDateTime(d.round.dueAt)}</strong>
            </dd>
            <dt>{t`통화`}</dt>
            <dd>{d.currency}</dd>
            <dt>{t`결제 조건`}</dt>
            <dd>{d.paymentTerms ?? '-'}</dd>
            <dt>{t`인도 조건`}</dt>
            <dd>{d.deliveryTerms ?? '-'}</dd>
          </dl>
          {d.description && <p style={{ whiteSpace: 'pre-wrap' }}>{d.description}</p>}
          {d.round.message && (
            <div className="notice" style={{ whiteSpace: 'pre-wrap' }}>
              {t`${d.round.round}차 요청 사항: ${d.round.message}`}
            </div>
          )}
        </div>
        <div className="card card-pad">
          <h2 style={{ marginTop: 0 }}>{t`우리 견적`}</h2>
          {current ? (
            <p className="small">
              {t`${d.round.round}차 견적 제출 완료`}
              {current.revision > 1 ? t` (수정 ${current.revision - 1}회)` : ''} ·{' '}
              {fmtDateTime(current.submittedAt)}
              <br />
              {t`합계`} <strong>{num(current.totalAmount)}</strong> {d.currency}
              {current.validUntil && t` · 유효기간 ${current.validUntil}`}
            </p>
          ) : (
            <p className="small muted">{t`아직 이번 차수 견적을 제출하지 않았습니다.`}</p>
          )}
          <p className="small muted" style={{ marginBottom: 0 }}>
            {t`제출한 견적은 마감 후 발주사가 개찰할 때까지 열람되지 않습니다. 다른 협력사의 참여 여부나 가격은 공개되지 않습니다.`}
          </p>
        </div>
      </div>

      {mode === 'decline' && (
        <DeclineForm id={d.id} onCancel={() => setMode('view')} onDone={done(t`불참으로 응답했습니다.`)} />
      )}
      {mode === 'quote' ? (
        <QuoteForm
          d={d}
          initial={current ?? d.myQuotes[0]}
          onCancel={() => setMode('view')}
          onDone={done(t`견적을 제출했습니다. 마감 전까지는 다시 고쳐 제출할 수 있습니다.`)}
        />
      ) : (
        <LinesTable d={d} quote={current} />
      )}
      <Questions d={d} onChanged={(next) => rfx.setData(next)} />
    </>
  );
}

function LinesTable({ d, quote }: { d: RfxDetail; quote: RfxDetail['myQuotes'][number] | undefined }) {
  const byLine = new Map(quote?.lines.map((l) => [l.lineId, l]));
  return (
    <div className="card" style={{ overflow: 'auto', marginBottom: 16 }}>
      <table>
        <thead>
          <tr>
            <th>{t`라인`}</th>
            <th>{t`품목`}</th>
            <th className="num">{t`수량`}</th>
            <th>{t`납기 요청`}</th>
            {quote && (
              <>
                <th className="num">{t`단가`}</th>
                <th className="num">{t`리드타임`}</th>
                <th className="num">MOQ</th>
              </>
            )}
          </tr>
        </thead>
        <tbody>
          {d.lines.map((l) => {
            const q = byLine.get(l.id);
            return (
              <tr key={l.id}>
                <td className="mono small">{l.lineNo}</td>
                <td>
                  <strong>{l.item.name}</strong>
                  <div className="small muted">
                    {[l.item.code, l.item.spec, l.note].filter(Boolean).join(' · ')}
                  </div>
                </td>
                <td className="num">
                  {num(l.qty)} {l.uom}
                </td>
                <td className="small">{l.needBy ?? '-'}</td>
                {quote && (
                  <>
                    <td className="num">
                      {q?.noBid ? <Badge>{t`미응찰`}</Badge> : num(q?.unitPrice)}
                      {q?.costBreakdown && (
                        <div
                          className="small muted"
                          title={q.costBreakdown
                            .map((c) => `${COST_CATEGORY_LABELS[c.category]} ${c.name} ${num(c.amount)}`)
                            .join('\n')}
                        >
                          {t`원가 내역 ${q.costBreakdown.length}행`}
                        </div>
                      )}
                    </td>
                    <td className="num">{q?.leadTimeDays != null ? t`${q.leadTimeDays}일` : '-'}</td>
                    <td className="num">{num(q?.moq)}</td>
                  </>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

interface Draft {
  noBid: boolean;
  unitPrice: string;
  leadTimeDays: string;
  moq: string;
  toolingCost: string;
  remark: string;
  /** Cost breakdown rows (per unit); empty when not entered. */
  cost: CostDraft[];
}

interface CostDraft {
  category: CostCategory;
  name: string;
  amount: string;
}

/** Starting rows of the cost breakdown form: one per main category. */
const costTemplate = (): CostDraft[] =>
  (['material', 'process', 'overhead', 'logistics', 'profit'] as const).map((category) => ({
    category,
    name: COST_CATEGORY_LABELS[category],
    amount: '',
  }));

function QuoteForm({
  d,
  initial,
  onCancel,
  onDone,
}: {
  d: RfxDetail;
  initial: RfxDetail['myQuotes'][number] | undefined;
  onCancel: () => void;
  onDone: (next: RfxDetail) => void;
}) {
  const prev = new Map(initial?.lines.map((l) => [l.lineId, l]));
  const s = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n));
  const [lines, setLines] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(
      d.lines.map((l) => {
        const p = prev.get(l.id);
        return [
          l.id,
          {
            noBid: p?.noBid ?? false,
            unitPrice: s(p?.unitPrice),
            leadTimeDays: s(p?.leadTimeDays),
            moq: s(p?.moq),
            toolingCost: s(p?.toolingCost),
            remark: p?.remark ?? '',
            cost: p?.costBreakdown?.length
              ? p.costBreakdown.map((c) => ({ category: c.category, name: c.name, amount: String(c.amount) }))
              : d.costBreakdown === 'required'
                ? costTemplate()
                : [],
          },
        ];
      }),
    ),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (id: string, patch: Partial<Draft>) =>
    setLines((cur) => ({ ...cur, [id]: { ...cur[id]!, ...patch } }));
  const parse = (v: string) => {
    const s = v.replace(/,/g, '').trim();
    return s === '' ? undefined : Number(s);
  };
  const costRows = (x: Draft) =>
    x.cost
      .filter((c) => c.amount.trim() !== '')
      .map((c) => ({
        category: c.category,
        name: c.name.trim() || COST_CATEGORY_LABELS[c.category],
        amount: parse(c.amount)!,
      }));
  const setCost = (id: string, i: number, patch: Partial<CostDraft>) =>
    setLines((cur) => {
      const x = cur[id]!;
      return { ...cur, [id]: { ...x, cost: x.cost.map((c, j) => (j === i ? { ...c, ...patch } : c)) } };
    });
  const total = d.lines.reduce((sum, l) => {
    const x = lines[l.id]!;
    const p = parse(x.unitPrice);
    return sum + (!x.noBid && p !== undefined && Number.isFinite(p) ? p * l.qty : 0);
  }, 0);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const text = (k: string) => {
      const v = String(fd.get(k) ?? '').trim();
      return v || undefined;
    };
    const payload = {
      validUntil: text('validUntil'),
      paymentTerms: text('paymentTerms'),
      note: text('note'),
      lines: d.lines.map((l) => {
        const x = lines[l.id]!;
        return {
          lineId: l.id,
          noBid: x.noBid,
          ...(x.noBid
            ? {}
            : {
                unitPrice: parse(x.unitPrice),
                leadTimeDays: parse(x.leadTimeDays),
                moq: parse(x.moq),
                toolingCost: parse(x.toolingCost),
              }),
          remark: x.remark.trim() || undefined,
          ...(!x.noBid && d.costBreakdown !== 'none' && costRows(x).length
            ? { costBreakdown: { lines: costRows(x) } }
            : {}),
        };
      }),
    };
    const bad = payload.lines.find(
      (l) =>
        [l.unitPrice, l.leadTimeDays, l.moq, l.toolingCost].some(
          (v) => v !== undefined && !Number.isFinite(v),
        ) || l.costBreakdown?.lines.some((c) => !Number.isFinite(c.amount) || c.amount < 0),
    );
    if (bad) {
      setError(t`숫자 칸에는 숫자만 입력하세요.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onDone(await api.put<RfxDetail>(`/rfx/${d.id}/quote`, payload));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card" style={{ marginBottom: 16, overflow: 'auto' }} onSubmit={submit}>
      <div className="card-pad" style={{ paddingBottom: 0 }}>
        <h2 style={{ marginTop: 0 }}>
          {initial?.round === d.round.round
            ? t`${d.round.round}차 견적 수정`
            : t`${d.round.round}차 견적 작성`}
        </h2>
        <p className="small muted">
          {t`단가는 ${d.currency} 기준, 단위당 가격입니다. 금형·지그 등 일회성 비용은 따로 입력하세요. 공급하지 않는 품목은 미응찰로 표시하세요.`}
          {d.rfxType === 'rfi' && t` 정보요청(RFI)은 단가 없이 회신해도 됩니다.`}
        </p>
        {d.costBreakdown !== 'none' && (
          <p className="small">
            <Badge tone={d.costBreakdown === 'required' ? 'warn' : 'info'}>
              {d.costBreakdown === 'required' ? t`원가 내역 필수` : t`원가 내역 선택`}
            </Badge>{' '}
            {t`단위당 단가를 재료비·가공비·경비·물류비·이윤으로 나눠 입력하세요. 합계가 단가와 같아야 합니다.`}
          </p>
        )}
      </div>
      <table>
        <thead>
          <tr>
            <th style={{ minWidth: 180 }}>{t`품목`}</th>
            <th className="num">{t`수량`}</th>
            <th>{t`미응찰`}</th>
            <th>{t`단가`}</th>
            <th>{t`리드타임(일)`}</th>
            <th>MOQ</th>
            <th>{t`일회성 비용`}</th>
            <th>{t`비고`}</th>
          </tr>
        </thead>
        <tbody>
          {d.lines.map((l) => {
            const x = lines[l.id]!;
            return (
              <Fragment key={l.id}>
                <tr>
                  <td>
                    <strong>{l.item.name}</strong>
                    <div className="small muted">
                      {l.lineNo} · {l.item.code}
                    </div>
                  </td>
                  <td className="num small">
                    {num(l.qty)} {l.uom}
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={t`${l.item.name} 미응찰`}
                      checked={x.noBid}
                      onChange={(e) => set(l.id, { noBid: e.target.checked })}
                    />
                  </td>
                  {(['unitPrice', 'leadTimeDays', 'moq', 'toolingCost'] as const).map((k) => (
                    <td key={k}>
                      <input
                        className="input num"
                        style={{ width: k === 'unitPrice' ? 120 : 90 }}
                        inputMode="decimal"
                        aria-label={`${l.item.name} ${k}`}
                        disabled={x.noBid}
                        required={k === 'unitPrice' && !x.noBid && d.rfxType !== 'rfi'}
                        value={x[k]}
                        onChange={(e) => set(l.id, { [k]: e.target.value })}
                      />
                    </td>
                  ))}
                  <td>
                    <input
                      className="input"
                      style={{ minWidth: 140 }}
                      aria-label={t`${l.item.name} 비고`}
                      value={x.remark}
                      onChange={(e) => set(l.id, { remark: e.target.value })}
                    />
                  </td>
                </tr>
                {d.costBreakdown !== 'none' && !x.noBid && (
                  <tr className="cost-row">
                    <td colSpan={8}>
                      <CostEditor
                        itemName={l.item.name}
                        rows={x.cost}
                        unitPrice={parse(x.unitPrice)}
                        currency={d.currency}
                        required={d.costBreakdown === 'required'}
                        onRow={(i, patch) => setCost(l.id, i, patch)}
                        onRows={(cost) => set(l.id, { cost })}
                      />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      <div className="card-pad form">
        <div className="grid-2">
          <label>
            {t`견적 유효기간`}
            <input className="input" type="date" name="validUntil" defaultValue={initial?.validUntil ?? ''} />
          </label>
          <label>
            {t`결제 조건 제안`}
            <input
              className="input"
              name="paymentTerms"
              placeholder={d.paymentTerms ?? t`예: 월말 마감 60일`}
              defaultValue={initial?.paymentTerms ?? ''}
            />
          </label>
        </div>
        <label>
          {t`메모`}
          <textarea className="input" name="note" rows={3} defaultValue={initial?.note ?? ''} />
        </label>
        {error && <div className="notice error">{error}</div>}
        <div className="row">
          <span>
            {t`합계`} <strong>{num(Math.round(total * 100) / 100)}</strong> {d.currency}
          </span>
          <span className="spacer" />
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            {tx('action')`취소`}
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? t`제출 중…` : tx('action')`견적 제출`}
          </button>
        </div>
      </div>
    </form>
  );
}

function CostEditor({
  itemName,
  rows,
  unitPrice,
  currency,
  required,
  onRow,
  onRows,
}: {
  itemName: string;
  rows: CostDraft[];
  unitPrice: number | undefined;
  currency: string;
  required: boolean;
  onRow: (i: number, patch: Partial<CostDraft>) => void;
  onRows: (rows: CostDraft[]) => void;
}) {
  if (!rows.length) {
    return (
      <button type="button" className="link small" onClick={() => onRows(costTemplate())}>
        + {required ? t`${itemName} 원가 내역 입력 (필수)` : t`${itemName} 원가 내역 입력 (선택)`}
      </button>
    );
  }
  const sum = rows.reduce((s, c) => {
    const v = Number(c.amount.replace(/,/g, ''));
    return s + (c.amount.trim() && Number.isFinite(v) ? v : 0);
  }, 0);
  const diff =
    unitPrice !== undefined && Number.isFinite(unitPrice) ? Math.round((sum - unitPrice) * 100) / 100 : null;
  const ok = diff !== null && Math.abs(diff) <= Math.max(0.01, (unitPrice ?? 0) * 0.005);
  return (
    <div className="cost-editor">
      <div className="small muted">{t`${itemName} 원가 내역 (단위당)`}</div>
      {rows.map((c, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows are edited in place
        <div className="cost-line" key={i}>
          <select
            className="input"
            aria-label={t`${itemName} 원가 항목 ${i + 1}`}
            value={c.category}
            onChange={(e) => onRow(i, { category: e.target.value as CostCategory })}
          >
            {COST_CATEGORIES.map((k) => (
              <option key={k} value={k}>
                {COST_CATEGORY_LABELS[k]}
              </option>
            ))}
          </select>
          <input
            className="input"
            aria-label={t`${itemName} 원가 내용 ${i + 1}`}
            placeholder={t`내용 (예: SPCC 1.2t)`}
            value={c.name}
            onChange={(e) => onRow(i, { name: e.target.value })}
          />
          <input
            className="input num"
            inputMode="decimal"
            aria-label={t`${itemName} 원가 금액 ${i + 1}`}
            placeholder={t`금액`}
            value={c.amount}
            onChange={(e) => onRow(i, { amount: e.target.value })}
          />
          <button
            type="button"
            className="link small"
            aria-label={t`${itemName} 원가 행 ${i + 1} 삭제`}
            onClick={() => onRows(rows.filter((_, j) => j !== i))}
          >
            {t`삭제`}
          </button>
        </div>
      ))}
      <div className="row small">
        <button
          type="button"
          className="link"
          onClick={() => onRows([...rows, { category: 'other', name: '', amount: '' }])}
        >
          {t`+ 행 추가`}
        </button>
        <span className="spacer" />
        <span className={ok ? 'muted' : 'cost-mismatch'}>
          {t`합계 ${num(Math.round(sum * 10000) / 10000)} ${currency}`}
          {diff !== null &&
            !ok &&
            (diff > 0 ? t` · 단가와 ${num(Math.abs(diff))} 초과` : t` · 단가와 ${num(Math.abs(diff))} 부족`)}
          {diff === null && t` · 단가를 먼저 입력하세요`}
        </span>
      </div>
    </div>
  );
}

function DeclineForm({
  id,
  onCancel,
  onDone,
}: {
  id: string;
  onCancel: () => void;
  onDone: (d: RfxDetail) => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(await api.post<RfxDetail>(`/rfx/${id}/decline`, { reason }));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="card card-pad form" style={{ marginBottom: 16 }} onSubmit={submit}>
      <h2 style={{ marginTop: 0 }}>{t`불참 응답`}</h2>
      <label>
        {t`사유`}
        <input
          className="input"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t`예: 생산 능력 부족, 취급하지 않는 품목`}
          required
          minLength={2}
        />
      </label>
      {error && <div className="notice error">{error}</div>}
      <div className="row">
        <span className="spacer" />
        <button type="button" className="btn" onClick={onCancel} disabled={busy}>
          {tx('action')`취소`}
        </button>
        <button type="submit" className="btn primary" disabled={busy}>
          {t`불참으로 응답`}
        </button>
      </div>
    </form>
  );
}

function Questions({ d, onChanged }: { d: RfxDetail; onChanged: (d: RfxDetail) => void }) {
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const roots = d.messages.filter((m) => !m.parentId);
  const replies = (id: string) => d.messages.filter((m) => m.parentId === id);
  async function ask(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onChanged(await api.post<RfxDetail>(`/rfx/${d.id}/questions`, { body }));
      setBody('');
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="card card-pad">
      <h2 style={{ marginTop: 0 }}>{t`질의응답`}</h2>
      <p className="small muted">{t`공개 답변은 모든 참여 협력사에게 보이며, 질문한 회사는 밝혀지지 않습니다.`}</p>
      {roots.map((m) => (
        <div key={m.id} className="qa">
          <div className="small muted">
            {m.from === 'buyer' ? t`발주사 공지` : m.from === 'me' ? t`우리 질문` : t`다른 협력사 질문`} ·{' '}
            {fmtDateTime(m.createdAt)}
          </div>
          <div style={{ whiteSpace: 'pre-wrap' }}>{m.body}</div>
          {replies(m.id).map((r) => (
            <div key={r.id} className="qa-reply">
              <div className="small muted">
                {r.isPublic ? t`발주사 답변 (공개)` : t`발주사 답변`} · {fmtDateTime(r.createdAt)}
              </div>
              <div style={{ whiteSpace: 'pre-wrap' }}>{r.body}</div>
            </div>
          ))}
          {m.from === 'me' && !replies(m.id).length && <div className="small muted">{t`답변 대기중`}</div>}
        </div>
      ))}
      {!roots.length && <p className="small muted">{t`아직 질의응답이 없습니다.`}</p>}
      {d.canAsk && (
        <form className="form" onSubmit={ask} style={{ marginTop: 12 }}>
          <label>
            {t`질문하기`}
            <textarea
              className="input"
              rows={3}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder={t`사양, 수량, 납기 등 궁금한 점을 적어 주세요.`}
              required
              minLength={2}
            />
          </label>
          {error && <div className="notice error">{error}</div>}
          <div className="row">
            <span className="spacer" />
            <button type="submit" className="btn" disabled={busy}>
              {t`질문 등록`}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
