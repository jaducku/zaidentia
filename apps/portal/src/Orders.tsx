import { intlLocale, t, tx } from '@zaidentia/shared/i18n';
import { ApiError, Badge, createApi, fmtDateTime, PageHead, useLoad } from '@zaidentia/ui';
import { type FormEvent, useEffect, useRef, useState } from 'react';

const api = createApi('portal');

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';
type Status = 'issued' | 'confirmed' | 'closed' | 'cancelled';

interface Row {
  id: string;
  code: string;
  status: Status;
  statusLabel: string;
  currency: string;
  totalAmount: number;
  lineCount: number;
  nextDue: string | null;
  overdueLines: number;
  progress: number;
  revision: number;
  issuedAt: string | null;
  ackDueDate: string | null;
  actionNeeded: boolean;
}

interface Line {
  id: string;
  lineNo: number;
  item: { id: string; code: string; name: string; spec: string | null };
  qty: number;
  uom: string;
  unitPrice: number;
  amount: number;
  needDate: string;
  promisedDate: string | null;
  dueDate: string;
  late: boolean;
  status: 'open' | 'cancelled';
  state: 'open' | 'partial' | 'received' | 'cancelled';
  stateLabel: string;
  receivedQty: number;
  rejectedQty: number;
  inTransitQty: number;
  remainingQty: number;
  shippableQty: number;
  overdueDays: number | null;
  note: string | null;
}

interface Change {
  id: string;
  seq: number;
  initiator: 'buyer' | 'supplier';
  initiatorLabel: string;
  kind: 'confirmation' | 'change';
  kindLabel: string;
  status: 'open' | 'accepted' | 'rejected' | 'withdrawn';
  statusLabel: string;
  reason: string | null;
  response: string | null;
  lines: string[];
  createdBy: string | null;
  createdAt: string;
  decidedAt: string | null;
}

interface Asn {
  id: string;
  code: string;
  poId: string;
  poCode: string;
  status: 'shipped' | 'received' | 'cancelled';
  statusLabel: string;
  shipDate: string;
  eta: string | null;
  carrier: string | null;
  trackingNo: string | null;
  note: string | null;
  packingFile: { id: string; name: string } | null;
  lines: Array<{
    lineNo: number;
    poLineId: string;
    item: string;
    qty: number;
    uom: string;
    lotNo: string | null;
  }>;
  createdAt: string;
  receivedAt: string | null;
}

interface Receipt {
  id: string;
  code: string;
  asnCode: string | null;
  receivedOn: string;
  lines: Array<{
    lineNo: number;
    item: string;
    acceptedQty: number;
    rejectedQty: number;
    rejectReason: string | null;
    lotNo: string | null;
  }>;
}

interface Po {
  id: string;
  code: string;
  buyerName: string;
  status: Status;
  statusLabel: string;
  revision: number;
  currency: string;
  totalAmount: number;
  paymentTerms: string | null;
  deliveryTerms: string | null;
  shipTo: string | null;
  note: string | null;
  issuedAt: string | null;
  ackDueDate: string | null;
  confirmedAt: string | null;
  closedAt: string | null;
  closeReason: string | null;
  cancelReason: string | null;
  lines: Line[];
  changes: Change[];
  asns: Asn[];
  receipts: Receipt[];
  openChange: Change | null;
  can: { confirm: boolean; propose: boolean; respond: boolean; withdraw: boolean; ship: boolean };
}

const TONE: Record<Status, Tone> = { issued: 'warn', confirmed: 'info', closed: 'ok', cancelled: 'neutral' };
const LINE_TONE: Record<Line['state'], Tone> = {
  open: 'neutral',
  partial: 'warn',
  received: 'ok',
  cancelled: 'neutral',
};
const ASN_TONE: Record<Asn['status'], Tone> = { shipped: 'info', received: 'ok', cancelled: 'neutral' };
const CHANGE_TONE: Record<Change['status'], Tone> = {
  open: 'warn',
  accepted: 'ok',
  rejected: 'bad',
  withdrawn: 'neutral',
};
const errorText = (err: unknown) => (err instanceof ApiError ? err.message : t`요청을 처리하지 못했습니다.`);
const num = (n: number) => n.toLocaleString(intlLocale(), { maximumFractionDigits: 6 });
const money = (n: number) => n.toLocaleString(intlLocale(), { maximumFractionDigits: 2 });
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());

async function upload<T>(path: string, body: FormData): Promise<T> {
  const res = await fetch(`/portal/api${path}`, { method: 'POST', credentials: 'same-origin', body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new ApiError(res.status, data.error ?? 'error', data.message ?? t`요청 실패 (${res.status})`);
  return data as T;
}

/** Purchase orders: confirm delivery dates, negotiate changes and notify shipments. */
export function OrdersPage({
  openId,
  onOpen,
}: {
  openId: string | null;
  onOpen: (id: string | null) => void;
}) {
  return openId ? <PoView id={openId} onBack={() => onOpen(null)} /> : <PoList onOpen={onOpen} />;
}

function PoList({ onOpen }: { onOpen: (id: string) => void }) {
  const list = useLoad(() => api.get<{ items: Row[] }>('/po'));
  const rows = list.data?.items ?? [];
  const waiting = rows.filter((r) => r.actionNeeded).length;
  return (
    <>
      <PageHead
        title={t`발주`}
        description={t`받은 발주서입니다. 라인별 납기를 확약해 발주를 확인하고, 출하할 때 출하 통지(ASN)를 등록하세요.`}
      />
      {list.error && <div className="notice error">{list.error}</div>}
      {waiting > 0 && <div className="notice">{t`확인이나 회신이 필요한 발주가 ${waiting}건 있습니다.`}</div>}
      <div className="card" style={{ overflow: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>{t`발주번호`}</th>
              <th>{t`상태`}</th>
              <th className="num">{t`금액`}</th>
              <th>{t`입고`}</th>
              <th>{t`다음 납기`}</th>
              <th>{t`발주일`}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <button type="button" className="link mono" onClick={() => onOpen(r.id)}>
                    {r.code}
                  </button>
                  {r.revision > 0 && <span className="small muted">{t` · 변경 ${r.revision}차`}</span>}
                  <div className="small muted">{t`${r.lineCount}개 품목`}</div>
                </td>
                <td>
                  <Badge tone={TONE[r.status]}>{r.statusLabel}</Badge>{' '}
                  {r.actionNeeded && <Badge tone="warn">{t`회신 필요`}</Badge>}
                  {r.status === 'issued' && r.ackDueDate && (
                    <div className="small muted">{t`확인 기한 ${r.ackDueDate}`}</div>
                  )}
                </td>
                <td className="num">
                  {money(r.totalAmount)} <span className="small muted">{r.currency}</span>
                </td>
                <td className="small">
                  <span className="meter" style={{ width: 70 }}>
                    <span style={{ width: `${r.progress}%` }} />
                  </span>{' '}
                  {r.progress}%
                </td>
                <td className="small">
                  {r.nextDue ?? '-'}
                  {r.overdueLines > 0 && (
                    <span style={{ color: 'var(--bad-fg)' }}>{t` · 지연 ${r.overdueLines}건`}</span>
                  )}
                </td>
                <td className="small">{r.issuedAt ? fmtDateTime(r.issuedAt) : '-'}</td>
              </tr>
            ))}
            {!list.loading && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">
                  {t`받은 발주가 없습니다.`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

type Mode = 'none' | 'confirm' | 'propose' | 'ship';

function PoView({ id, onBack }: { id: string; onBack: () => void }) {
  const first = useLoad(() => api.get<Po>(`/po/${id}`), [id]);
  const [po, setPo] = useState<Po | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>('none');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (first.data) setPo(first.data);
  }, [first.data]);
  if (first.error) return <div className="notice error">{first.error}</div>;
  if (!po) return <div className="muted">{t`불러오는 중…`}</div>;

  async function run(fn: () => Promise<Po>, done: string | ((next: Po) => string)) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const next = await fn();
      setPo(next);
      setNotice(typeof done === 'string' ? done : done(next));
      setMode('none');
      window.scrollTo({ top: 0 });
    } catch (err) {
      setError(errorText(err));
      // The order may have changed underneath (a new revision, or the notice was saved but the
      // packing list was refused): show the current state.
      setPo(await api.get<Po>(`/po/${po!.id}`).catch(() => po!));
    } finally {
      setBusy(false);
    }
  }
  const open = po.openChange;
  const openLines = po.lines.filter((l) => l.status === 'open');

  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <button type="button" className="btn sm" onClick={onBack}>
          {t`← 발주 목록`}
        </button>
      </div>
      <PageHead
        title={t`발주서 ${po.code}`}
        description={`${po.buyerName} · ${po.issuedAt ? fmtDateTime(po.issuedAt) : ''}${po.revision > 0 ? t` · 변경 ${po.revision}차` : ''}`}
        actions={<Badge tone={TONE[po.status]}>{po.statusLabel}</Badge>}
      />
      {notice && <div className="notice success">{notice}</div>}
      {error && <div className="notice error">{error}</div>}
      {po.can.confirm && mode !== 'confirm' && (
        <div className="notice">
          {t`라인별 납품 가능일을 확약해 발주를 확인해 주세요${po.ackDueDate ? t` (기한 ${po.ackDueDate})` : ''}. 요청 납기보다 늦거나 수량·단가가 다르면 제안으로 전달되고 발주사가 검토합니다.`}{' '}
          <button type="button" className="btn sm primary" onClick={() => setMode('confirm')}>
            {t`발주 확인`}
          </button>
        </div>
      )}
      {open?.initiator === 'supplier' && (
        <div className="notice">
          {t`보낸 ${open.kindLabel}을(를) 발주사가 검토하고 있습니다. 결과는 메일로 알려 드립니다.`}{' '}
          {po.can.withdraw && (
            <button
              type="button"
              className="btn sm"
              disabled={busy}
              onClick={() =>
                void run(
                  () => api.post<Po>(`/po/${po.id}/changes/${open.id}/withdraw`, {}),
                  t`제안을 철회했습니다.`,
                )
              }
            >
              {t`제안 철회`}
            </button>
          )}
        </div>
      )}
      {po.status === 'closed' && (
        <div className="notice success">
          {t`발주가 완료되었습니다${po.closedAt ? ` (${fmtDateTime(po.closedAt)})` : ''}.`}
          {po.closeReason ? t` 잔량 마감 사유: ${po.closeReason}` : ''}
        </div>
      )}
      {po.status === 'cancelled' && (
        <div className="notice error">
          {t`발주사가 이 발주를 취소했습니다.`} {po.cancelReason ?? ''}
        </div>
      )}

      {po.can.respond && open && (
        <RespondForm
          change={open}
          busy={busy}
          onRespond={(decision, response) =>
            run(
              () =>
                api.post<Po>(`/po/${po.id}/changes/${open.id}/respond`, {
                  decision,
                  ...(response ? { response } : {}),
                }),
              decision === 'accepted'
                ? t`변경 요청을 수락했습니다. 발주에 반영되었습니다.`
                : t`변경 요청을 거절했습니다.`,
            )
          }
        />
      )}
      {mode === 'confirm' && (
        <ConfirmForm
          po={po}
          busy={busy}
          onCancel={() => setMode('none')}
          onSubmit={(body) =>
            run(
              () => api.post<Po>(`/po/${po.id}/confirm`, body),
              (next) =>
                next.status === 'confirmed'
                  ? t`발주를 확인했습니다. 납기에 맞춰 출하하고 출하 통지를 등록해 주세요.`
                  : t`조건 제안을 보냈습니다. 발주사가 검토한 뒤 메일로 알려 드립니다.`,
            )
          }
        />
      )}
      {mode === 'propose' && (
        <ProposeForm
          po={po}
          busy={busy}
          onCancel={() => setMode('none')}
          onSubmit={(body) =>
            run(
              () => api.post<Po>(`/po/${po.id}/changes`, body),
              t`변경을 요청했습니다. 발주사가 수락하면 발주에 반영됩니다.`,
            )
          }
        />
      )}
      {mode === 'ship' && (
        <ShipForm
          po={po}
          busy={busy}
          onCancel={() => setMode('none')}
          onSubmit={(body, file) =>
            run(async () => {
              const next = await api.post<Po>(`/po/${po.id}/asn`, body);
              if (file) {
                const target = [...next.asns].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
                if (target) {
                  const form = new FormData();
                  form.append('file', file);
                  return upload<Po>(`/asn/${target.id}/packing`, form);
                }
              }
              return next;
            }, t`출하 통지를 등록했습니다. 발주사 입고 담당자에게 알렸습니다.`)
          }
        />
      )}

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <div className="row">
          <h2 style={{ margin: 0 }}>{t`발주 내용`}</h2>
          <span className="spacer" />
          {po.can.ship && mode === 'none' && (
            <button type="button" className="btn primary" onClick={() => setMode('ship')}>
              {t`출하 통지 등록`}
            </button>
          )}
          {po.can.propose && mode === 'none' && (
            <button type="button" className="btn" onClick={() => setMode('propose')}>
              {t`납기·수량 변경 요청`}
            </button>
          )}
        </div>
        <dl className="kv">
          <dt>{t`금액`}</dt>
          <dd>
            <strong>
              {money(po.totalAmount)} {po.currency}
            </strong>{' '}
            <span className="small muted">{t`(부가세 별도)`}</span>
          </dd>
          <dt>{t`결제 조건`}</dt>
          <dd>{po.paymentTerms ?? '-'}</dd>
          <dt>{t`인도 조건`}</dt>
          <dd>{po.deliveryTerms ?? '-'}</dd>
          <dt>{t`납품 장소`}</dt>
          <dd>{po.shipTo ?? '-'}</dd>
          {po.confirmedAt && (
            <>
              <dt>{t`확인`}</dt>
              <dd>{fmtDateTime(po.confirmedAt)}</dd>
            </>
          )}
          {po.note && (
            <>
              <dt>{t`비고`}</dt>
              <dd style={{ whiteSpace: 'pre-wrap' }}>{po.note}</dd>
            </>
          )}
        </dl>
        <div style={{ overflow: 'auto', marginTop: 12 }}>
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>{t`품목`}</th>
                <th className="num">{t`수량`}</th>
                <th className="num">{t`단가`}</th>
                <th className="num">{t`금액`}</th>
                <th>{t`요청 납기`}</th>
                <th>{t`확약일`}</th>
                <th className="num">{t`입고 / 운송중`}</th>
                <th>{t`상태`}</th>
              </tr>
            </thead>
            <tbody>
              {po.lines.map((l) => (
                <tr key={l.id} style={l.status === 'cancelled' ? { opacity: 0.55 } : undefined}>
                  <td>{l.lineNo}</td>
                  <td>
                    <span className="mono small nowrap">{l.item.code}</span> {l.item.name}
                    {l.item.spec && <div className="small muted">{l.item.spec}</div>}
                    {l.note && <div className="small muted">{l.note}</div>}
                  </td>
                  <td className="num">
                    {num(l.qty)} <span className="small muted">{l.uom}</span>
                  </td>
                  <td className="num">{money(l.unitPrice)}</td>
                  <td className="num">{money(l.amount)}</td>
                  <td className="small nowrap">{l.needDate}</td>
                  <td className="small" style={l.late ? { color: 'var(--bad-fg)' } : undefined}>
                    {l.promisedDate ?? '-'}
                  </td>
                  <td className="num small">
                    {num(l.receivedQty)} / {num(l.inTransitQty)}
                    {l.rejectedQty > 0 && (
                      <div style={{ color: 'var(--bad-fg)' }}>{t`불합격 ${num(l.rejectedQty)}`}</div>
                    )}
                  </td>
                  <td>
                    <Badge tone={LINE_TONE[l.state]}>{l.stateLabel}</Badge>
                    {l.overdueDays ? (
                      <div className="small" style={{ color: 'var(--bad-fg)' }}>
                        {t`${l.overdueDays}일 지연`}
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {openLines.length === 0 && <p className="small muted">{t`진행 중인 라인이 없습니다.`}</p>}
      </div>

      {po.asns.length > 0 && (
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          <h2 style={{ marginTop: 0 }}>{t`출하 통지`}</h2>
          <AsnTable
            asns={po.asns}
            busy={busy}
            onCancel={(a) =>
              run(() => api.post<Po>(`/asn/${a.id}/cancel`, {}), t`${a.code} 출하 통지를 취소했습니다.`)
            }
            onUpload={(a, file) => {
              const form = new FormData();
              form.append('file', file);
              return run(() => upload<Po>(`/asn/${a.id}/packing`, form), t`포장 명세서를 올렸습니다.`);
            }}
          />
        </div>
      )}

      {po.receipts.length > 0 && (
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          <h2 style={{ marginTop: 0 }}>{t`입고 결과`}</h2>
          <table>
            <thead>
              <tr>
                <th>{t`입고 번호`}</th>
                <th>{t`입고일`}</th>
                <th>{t`출하 통지`}</th>
                <th>{t`내용`}</th>
              </tr>
            </thead>
            <tbody>
              {po.receipts.map((r) => (
                <tr key={r.id}>
                  <td className="mono small nowrap">{r.code}</td>
                  <td className="small nowrap">{r.receivedOn}</td>
                  <td className="mono small nowrap">{r.asnCode ?? '-'}</td>
                  <td className="small">
                    {r.lines.map((l) => (
                      <div key={l.lineNo}>
                        #{l.lineNo} {l.item} · {t`합격 ${num(l.acceptedQty)}`}
                        {l.rejectedQty > 0 && (
                          <span style={{ color: 'var(--bad-fg)' }}>
                            {' '}
                            · {t`불합격 ${num(l.rejectedQty)} (${l.rejectReason})`}
                          </span>
                        )}
                        {l.lotNo && <span className="muted"> · LOT {l.lotNo}</span>}
                      </div>
                    ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {po.changes.length > 0 && (
        <div className="card card-pad">
          <h2 style={{ marginTop: 0 }}>{t`확인·변경 이력`}</h2>
          {[...po.changes].reverse().map((c) => (
            <div key={c.id} className="qa">
              <div className="small muted">
                #{c.seq} {c.initiatorLabel} {c.kindLabel} · {fmtDateTime(c.createdAt)}
                {c.createdBy ? ` · ${c.createdBy}` : ''}{' '}
                <Badge tone={CHANGE_TONE[c.status]}>{c.statusLabel}</Badge>
              </div>
              {c.reason && <div className="small">{t`사유: ${c.reason}`}</div>}
              <ul style={{ margin: '4px 0', paddingLeft: 20 }}>
                {c.lines.map((line) => (
                  <li key={line} className="small">
                    {line}
                  </li>
                ))}
              </ul>
              {c.response && (
                <div className="qa-reply">
                  <div className="small muted">
                    {t`회신`}
                    {c.decidedAt ? ` · ${fmtDateTime(c.decidedAt)}` : ''}
                  </div>
                  <div style={{ whiteSpace: 'pre-wrap' }}>{c.response}</div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function AsnTable({
  asns,
  busy,
  showPo,
  onOpenPo,
  onCancel,
  onUpload,
}: {
  asns: Asn[];
  busy: boolean;
  showPo?: boolean;
  onOpenPo?: (poId: string) => void;
  onCancel?: (a: Asn) => void | Promise<void>;
  onUpload?: (a: Asn, file: File) => void | Promise<void>;
}) {
  return (
    <div style={{ overflow: 'auto' }}>
      <table>
        <thead>
          <tr>
            <th>{t`번호`}</th>
            {showPo && <th>{t`발주`}</th>}
            <th>{t`상태`}</th>
            <th>{t`출하일 / 도착 예정`}</th>
            <th>{t`운송`}</th>
            <th>{t`내용`}</th>
            <th>{t`포장 명세서`}</th>
            {onCancel && <th />}
          </tr>
        </thead>
        <tbody>
          {asns.map((a) => (
            <tr key={a.id}>
              <td className="mono small nowrap">{a.code}</td>
              {showPo && (
                <td>
                  <button type="button" className="link mono" onClick={() => onOpenPo?.(a.poId)}>
                    {a.poCode}
                  </button>
                </td>
              )}
              <td>
                <Badge tone={ASN_TONE[a.status]}>{a.statusLabel}</Badge>
              </td>
              <td className="small">
                {a.shipDate} / {a.eta ?? '-'}
              </td>
              <td className="small">{[a.carrier, a.trackingNo].filter(Boolean).join(' ') || '-'}</td>
              <td className="small">
                {a.lines.map((l) => (
                  <div key={l.poLineId}>
                    #{l.lineNo} {l.item} {num(l.qty)} {l.uom}
                    {l.lotNo && <span className="muted"> · LOT {l.lotNo}</span>}
                  </div>
                ))}
              </td>
              <td className="small">
                {a.packingFile ? (
                  <a href={`/portal/api/asn/${a.id}/packing`} target="_blank" rel="noreferrer">
                    {a.packingFile.name}
                  </a>
                ) : a.status === 'shipped' && onUpload ? (
                  <PackingUpload busy={busy} onFile={(f) => onUpload(a, f)} />
                ) : (
                  '-'
                )}
              </td>
              {onCancel && (
                <td>
                  {a.status === 'shipped' && (
                    <button
                      type="button"
                      className="btn sm"
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm(t`${a.code} 출하 통지를 취소할까요?`)) void onCancel(a);
                      }}
                    >
                      {tx('action')`취소`}
                    </button>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PackingUpload({ busy, onFile }: { busy: boolean; onFile: (f: File) => void | Promise<void> }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={ref}
        type="file"
        accept=".pdf,.png,.jpg,.jpeg,.xlsx"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void onFile(f);
          e.target.value = '';
        }}
      />
      <button type="button" className="btn sm" disabled={busy} onClick={() => ref.current?.click()}>
        {t`올리기`}
      </button>
    </>
  );
}

// ================================================================ forms

type ConfirmDraft = {
  promisedDate: string;
  qty: string;
  unitPrice: string;
  split: Array<{ qty: string; date: string }> | null;
};

function ConfirmForm({
  po,
  busy,
  onSubmit,
  onCancel,
}: {
  po: Po;
  busy: boolean;
  onSubmit: (body: Record<string, unknown>) => Promise<void>;
  onCancel: () => void;
}) {
  const lines = po.lines.filter((l) => l.status === 'open');
  const [drafts, setDrafts] = useState<Record<number, ConfirmDraft>>(() =>
    Object.fromEntries(
      lines.map((l) => [
        l.lineNo,
        {
          promisedDate: l.promisedDate ?? l.needDate,
          qty: String(l.qty),
          unitPrice: String(l.unitPrice),
          split: null,
        },
      ]),
    ),
  );
  const [note, setNote] = useState('');
  const set = (no: number, patch: Partial<ConfirmDraft>) =>
    setDrafts((prev) => ({ ...prev, [no]: { ...prev[no]!, ...patch } }));

  const problems: string[] = [];
  const deviations: string[] = [];
  const body = lines.map((l) => {
    const d = drafts[l.lineNo]!;
    if (d.split) {
      const sum = d.split.reduce((s, p) => s + Number(p.qty || 0), 0);
      if (d.split.some((p) => !p.date || !(Number(p.qty) > 0)))
        problems.push(t`#${l.lineNo}: 분할 수량과 날짜를 모두 적어 주세요.`);
      else if (Math.abs(sum - l.qty) > 1e-6)
        problems.push(t`#${l.lineNo}: 분할 수량 합계 ${num(sum)}이(가) 발주 수량 ${num(l.qty)}과 달라요.`);
      deviations.push(t`#${l.lineNo} 분할 납품`);
      return {
        lineNo: l.lineNo,
        promisedDate: d.split[0]?.date || l.needDate,
        split: d.split.map((p) => ({ qty: Number(p.qty), date: p.date })),
      };
    }
    const qty = Number(d.qty);
    const price = Number(d.unitPrice);
    if (!d.promisedDate) problems.push(t`#${l.lineNo}: 확약일을 적어 주세요.`);
    if (!(qty > 0)) problems.push(t`#${l.lineNo}: 수량을 확인해 주세요.`);
    if (!(price >= 0) || d.unitPrice === '') problems.push(t`#${l.lineNo}: 단가를 확인해 주세요.`);
    if (d.promisedDate > l.needDate)
      deviations.push(t`#${l.lineNo} 납기 지연 (${l.needDate} → ${d.promisedDate})`);
    if (Math.abs(qty - l.qty) > 1e-9) deviations.push(t`#${l.lineNo} 수량 ${num(l.qty)} → ${num(qty)}`);
    if (Math.abs(price - l.unitPrice) > 1e-9)
      deviations.push(t`#${l.lineNo} 단가 ${money(l.unitPrice)} → ${money(price)}`);
    return {
      lineNo: l.lineNo,
      promisedDate: d.promisedDate,
      ...(Math.abs(qty - l.qty) > 1e-9 ? { qty } : {}),
      ...(Math.abs(price - l.unitPrice) > 1e-9 ? { unitPrice: price } : {}),
    };
  });

  return (
    <form
      className="card card-pad"
      style={{ marginBottom: 16 }}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void onSubmit({ revision: po.revision, lines: body, ...(note.trim() ? { note: note.trim() } : {}) });
      }}
    >
      <h2 style={{ marginTop: 0 }}>{t`발주 확인 (납기 확약)`}</h2>
      <p className="small muted">
        {t`라인마다 납품할 수 있는 날짜를 적어 주세요. 요청 납기 안이면 바로 확인되고, 늦거나 수량·단가가 다르거나 나눠서 납품하려면 발주사 검토를 거칩니다.`}
      </p>
      <div style={{ overflow: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>{t`품목`}</th>
              <th>{t`요청 납기`}</th>
              <th>{t`확약일`}</th>
              <th>{t`수량`}</th>
              <th>{t`단가`}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const d = drafts[l.lineNo]!;
              return (
                <tr key={l.id}>
                  <td>{l.lineNo}</td>
                  <td>
                    <span className="mono small nowrap">{l.item.code}</span> {l.item.name}
                    <div className="small muted">
                      {num(l.qty)} {l.uom} × {money(l.unitPrice)}
                    </div>
                  </td>
                  <td className="small nowrap">{l.needDate}</td>
                  {d.split ? (
                    <td colSpan={3}>
                      {d.split.map((p, i) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: delivery rows have no identity of their own
                        <div key={`${l.lineNo}-${i}`} className="row" style={{ marginBottom: 4 }}>
                          <input
                            className="input"
                            type="date"
                            aria-label={t`${l.lineNo} 분할 ${i + 1} 날짜`}
                            value={p.date}
                            onChange={(e) =>
                              set(l.lineNo, {
                                split: d.split!.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)),
                              })
                            }
                          />
                          <input
                            className="input"
                            style={{ width: 100 }}
                            inputMode="decimal"
                            aria-label={t`${l.lineNo} 분할 ${i + 1} 수량`}
                            value={p.qty}
                            onChange={(e) =>
                              set(l.lineNo, {
                                split: d.split!.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)),
                              })
                            }
                          />
                          <span className="small muted">{l.uom}</span>
                          {d.split!.length > 2 && (
                            <button
                              type="button"
                              className="btn sm"
                              onClick={() => set(l.lineNo, { split: d.split!.filter((_, j) => j !== i) })}
                            >
                              −
                            </button>
                          )}
                        </div>
                      ))}
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => set(l.lineNo, { split: [...d.split!, { qty: '', date: '' }] })}
                      >
                        {t`+ 납품 회차`}
                      </button>
                    </td>
                  ) : (
                    <>
                      <td>
                        <input
                          className="input"
                          type="date"
                          aria-label={t`${l.lineNo} 확약일`}
                          value={d.promisedDate}
                          onChange={(e) => set(l.lineNo, { promisedDate: e.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          className="input"
                          style={{ width: 100 }}
                          inputMode="decimal"
                          aria-label={t`${l.lineNo} 수량`}
                          value={d.qty}
                          onChange={(e) => set(l.lineNo, { qty: e.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          className="input"
                          style={{ width: 110 }}
                          inputMode="decimal"
                          aria-label={t`${l.lineNo} 단가`}
                          value={d.unitPrice}
                          onChange={(e) => set(l.lineNo, { unitPrice: e.target.value })}
                        />
                      </td>
                    </>
                  )}
                  <td>
                    <button
                      type="button"
                      className="btn sm"
                      onClick={() =>
                        set(l.lineNo, {
                          split: d.split
                            ? null
                            : [
                                { qty: '', date: d.promisedDate },
                                { qty: '', date: '' },
                              ],
                        })
                      }
                    >
                      {d.split ? t`분할 취소` : t`분할 납품`}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <label className="form" style={{ marginTop: 12 }}>
        <span className="small muted">{t`발주사에 전할 말 (선택)`}</span>
        <textarea
          className="input"
          rows={2}
          maxLength={2000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      {deviations.length > 0 && (
        <div className="notice" style={{ marginTop: 12 }}>
          {t`요청과 다른 조건이 있어 발주사 검토 후 확정됩니다: ${deviations.join(', ')}`}
        </div>
      )}
      {problems.map((p) => (
        <div key={p} className="small" style={{ color: 'var(--bad-fg)' }}>
          {p}
        </div>
      ))}
      <div className="row" style={{ marginTop: 14 }}>
        <span className="spacer" />
        <button type="button" className="btn" onClick={onCancel}>
          {t`닫기`}
        </button>
        <button type="submit" className="btn primary" disabled={busy || problems.length > 0}>
          {busy ? t`처리 중…` : deviations.length ? t`조건 제안 보내기` : t`발주 확인`}
        </button>
      </div>
    </form>
  );
}

type ProposeDraft = {
  op: 'none' | 'update' | 'split' | 'cancel';
  promisedDate: string;
  qty: string;
  parts: Array<{ qty: string; date: string }>;
};

function ProposeForm({
  po,
  busy,
  onSubmit,
  onCancel,
}: {
  po: Po;
  busy: boolean;
  onSubmit: (body: Record<string, unknown>) => void | Promise<void>;
  onCancel: () => void;
}) {
  const lines = po.lines.filter((l) => l.status === 'open' && l.state !== 'received');
  const [drafts, setDrafts] = useState<Record<number, ProposeDraft>>(() =>
    Object.fromEntries(
      lines.map((l) => [
        l.lineNo,
        {
          op: 'none',
          promisedDate: l.promisedDate ?? l.needDate,
          qty: String(l.qty),
          parts: [
            { qty: '', date: l.dueDate },
            { qty: '', date: '' },
          ],
        },
      ]),
    ),
  );
  const [reason, setReason] = useState('');
  const set = (no: number, patch: Partial<ProposeDraft>) =>
    setDrafts((prev) => ({ ...prev, [no]: { ...prev[no]!, ...patch } }));

  const problems: string[] = [];
  const changes: Array<Record<string, unknown>> = [];
  for (const l of lines) {
    const d = drafts[l.lineNo]!;
    if (d.op === 'cancel') changes.push({ op: 'cancel', lineNo: l.lineNo });
    if (d.op === 'split') {
      const sum = d.parts.reduce((s, p) => s + Number(p.qty || 0), 0);
      if (d.parts.some((p) => !p.date || !(Number(p.qty) > 0)))
        problems.push(t`#${l.lineNo}: 분할 수량과 날짜를 모두 적어 주세요.`);
      else if (Math.abs(sum - l.qty) > 1e-6)
        problems.push(t`#${l.lineNo}: 분할 수량 합계가 발주 수량 ${num(l.qty)}과 달라요.`);
      changes.push({
        op: 'split',
        lineNo: l.lineNo,
        parts: d.parts.map((p) => ({ qty: Number(p.qty), date: p.date })),
      });
    }
    if (d.op === 'update') {
      const c: Record<string, unknown> = { op: 'update', lineNo: l.lineNo };
      if (d.promisedDate && d.promisedDate !== (l.promisedDate ?? '')) c.promisedDate = d.promisedDate;
      const qty = Number(d.qty);
      if (!(qty > 0)) problems.push(t`#${l.lineNo}: 수량을 확인해 주세요.`);
      else if (Math.abs(qty - l.qty) > 1e-9) c.qty = qty;
      if (Object.keys(c).length === 2) problems.push(t`#${l.lineNo}: 바꿀 내용이 없습니다.`);
      changes.push(c);
    }
  }
  if (!changes.length) problems.push(t`변경할 라인을 고르세요.`);
  if (reason.trim().length < 2) problems.push(t`변경 사유를 적어 주세요.`);

  return (
    <form
      className="card card-pad"
      style={{ marginBottom: 16 }}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void onSubmit({ revision: po.revision, reason: reason.trim(), changes });
      }}
    >
      <h2 style={{ marginTop: 0 }}>{t`납기·수량 변경 요청`}</h2>
      <p className="small muted">
        {t`확인한 발주의 확약일·수량을 바꾸거나, 나눠서 납품하거나, 라인을 취소하자고 요청합니다. 발주사가 수락해야 반영됩니다.`}
      </p>
      <div style={{ overflow: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>{t`품목`}</th>
              <th>{t`현재`}</th>
              <th>{t`변경`}</th>
              <th>{t`내용`}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => {
              const d = drafts[l.lineNo]!;
              return (
                <tr key={l.id}>
                  <td>{l.lineNo}</td>
                  <td>
                    <span className="mono small nowrap">{l.item.code}</span> {l.item.name}
                  </td>
                  <td className="small">
                    {num(l.qty)} {l.uom} · {t`확약 ${l.promisedDate ?? '-'}`}
                  </td>
                  <td>
                    <select
                      className="input"
                      aria-label={t`${l.lineNo} 변경 종류`}
                      value={d.op}
                      onChange={(e) => set(l.lineNo, { op: e.target.value as ProposeDraft['op'] })}
                    >
                      <option value="none">{t`변경 없음`}</option>
                      <option value="update">{t`확약일·수량`}</option>
                      <option value="split">{t`분할 납품`}</option>
                      <option value="cancel">{t`라인 취소`}</option>
                    </select>
                  </td>
                  <td>
                    {d.op === 'update' && (
                      <div className="row">
                        <input
                          className="input"
                          type="date"
                          aria-label={t`${l.lineNo} 새 확약일`}
                          value={d.promisedDate}
                          onChange={(e) => set(l.lineNo, { promisedDate: e.target.value })}
                        />
                        <input
                          className="input"
                          style={{ width: 100 }}
                          inputMode="decimal"
                          aria-label={t`${l.lineNo} 새 수량`}
                          value={d.qty}
                          onChange={(e) => set(l.lineNo, { qty: e.target.value })}
                        />
                      </div>
                    )}
                    {d.op === 'split' &&
                      d.parts.map((p, i) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: delivery rows have no identity of their own
                        <div key={`${l.lineNo}-${i}`} className="row" style={{ marginBottom: 4 }}>
                          <input
                            className="input"
                            type="date"
                            value={p.date}
                            aria-label={t`${l.lineNo} 분할 ${i + 1} 날짜`}
                            onChange={(e) =>
                              set(l.lineNo, {
                                parts: d.parts.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)),
                              })
                            }
                          />
                          <input
                            className="input"
                            style={{ width: 100 }}
                            inputMode="decimal"
                            value={p.qty}
                            aria-label={t`${l.lineNo} 분할 ${i + 1} 수량`}
                            onChange={(e) =>
                              set(l.lineNo, {
                                parts: d.parts.map((x, j) => (j === i ? { ...x, qty: e.target.value } : x)),
                              })
                            }
                          />
                          {i === d.parts.length - 1 && (
                            <button
                              type="button"
                              className="btn sm"
                              onClick={() => set(l.lineNo, { parts: [...d.parts, { qty: '', date: '' }] })}
                            >
                              +
                            </button>
                          )}
                        </div>
                      ))}
                    {d.op === 'cancel' && (
                      <span className="small muted">{t`이 라인을 납품하지 않습니다.`}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <label className="form" style={{ marginTop: 12 }}>
        <span className="small muted">{t`변경 사유`}</span>
        <textarea
          className="input"
          rows={2}
          required
          maxLength={2000}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      {problems
        .filter((p) => changes.length || p === t`변경할 라인을 고르세요.`)
        .map((p) => (
          <div key={p} className="small" style={{ color: 'var(--bad-fg)' }}>
            {p}
          </div>
        ))}
      <div className="row" style={{ marginTop: 14 }}>
        <span className="spacer" />
        <button type="button" className="btn" onClick={onCancel}>
          {t`닫기`}
        </button>
        <button type="submit" className="btn primary" disabled={busy || problems.length > 0}>
          {busy ? t`처리 중…` : t`변경 요청 보내기`}
        </button>
      </div>
    </form>
  );
}

function RespondForm({
  change,
  busy,
  onRespond,
}: {
  change: Change;
  busy: boolean;
  onRespond: (decision: 'accepted' | 'rejected', response: string) => void | Promise<void>;
}) {
  const [response, setResponse] = useState('');
  return (
    <div className="card card-pad" style={{ marginBottom: 16, borderColor: 'var(--warn-fg)' }}>
      <h2 style={{ marginTop: 0 }}>{t`발주사 변경 요청`}</h2>
      <div className="small muted">{fmtDateTime(change.createdAt)}</div>
      {change.reason && <p>{t`사유: ${change.reason}`}</p>}

      <ul style={{ paddingLeft: 20 }}>
        {change.lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <label className="form">
        <span className="small muted">{t`회신 (거절할 때는 사유를 적어 주세요)`}</span>
        <textarea
          className="input"
          rows={2}
          maxLength={2000}
          value={response}
          onChange={(e) => setResponse(e.target.value)}
        />
      </label>
      <div className="row" style={{ marginTop: 12 }}>
        <span className="spacer" />
        <button
          type="button"
          className="btn"
          disabled={busy || response.trim().length < 2}
          onClick={() => void onRespond('rejected', response.trim())}
        >
          {tx('action')`거절`}
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={() => void onRespond('accepted', response.trim())}
        >
          {tx('action')`수락`}
        </button>
      </div>
    </div>
  );
}

function ShipForm({
  po,
  busy,
  onSubmit,
  onCancel,
}: {
  po: Po;
  busy: boolean;
  onSubmit: (body: Record<string, unknown>, file: File | null) => void | Promise<void>;
  onCancel: () => void;
}) {
  const lines = po.lines.filter((l) => l.status === 'open' && l.shippableQty > 0);
  const [qty, setQty] = useState<Record<number, string>>(() =>
    Object.fromEntries(lines.map((l) => [l.lineNo, String(l.shippableQty)])),
  );
  const [lot, setLot] = useState<Record<number, string>>({});
  const [shipDate, setShipDate] = useState(today());
  const [eta, setEta] = useState('');
  const [carrier, setCarrier] = useState('');
  const [trackingNo, setTrackingNo] = useState('');
  const [note, setNote] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const problems: string[] = [];
  const body = lines
    .map((l) => ({ line: l, q: Number(qty[l.lineNo] || 0), lotNo: (lot[l.lineNo] ?? '').trim() }))
    .filter((x) => x.q !== 0);
  for (const x of body) {
    if (!(x.q > 0)) problems.push(t`#${x.line.lineNo}: 수량을 확인해 주세요.`);
    else if (x.q > x.line.shippableQty + 1e-9)
      problems.push(t`#${x.line.lineNo}: 출하 가능 수량 ${num(x.line.shippableQty)}보다 많습니다.`);
  }
  if (!body.length) problems.push(t`출하할 수량을 적어 주세요.`);
  if (eta && eta < shipDate) problems.push(t`도착 예정일이 출하일보다 빠릅니다.`);

  return (
    <form
      className="card card-pad"
      style={{ marginBottom: 16 }}
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        void onSubmit(
          {
            shipDate,
            ...(eta ? { eta } : {}),
            ...(carrier.trim() ? { carrier: carrier.trim() } : {}),
            ...(trackingNo.trim() ? { trackingNo: trackingNo.trim() } : {}),
            ...(note.trim() ? { note: note.trim() } : {}),
            lines: body.map((x) => ({
              lineNo: x.line.lineNo,
              qty: x.q,
              ...(x.lotNo ? { lotNo: x.lotNo } : {}),
            })),
          },
          fileRef.current?.files?.[0] ?? null,
        );
      }}
    >
      <h2 style={{ marginTop: 0 }}>{t`출하 통지 등록`}</h2>
      <p className="small muted">
        {t`이번에 보내는 수량과 LOT를 적어 주세요. 발주사 입고 담당자가 이 내용으로 입고를 준비합니다. 수량이 0인 라인은 빠집니다.`}
      </p>
      <div className="form" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <label>
          {t`출하일`}
          <input
            className="input"
            type="date"
            required
            value={shipDate}
            onChange={(e) => setShipDate(e.target.value)}
          />
        </label>
        <label>
          {t`도착 예정일 (선택)`}
          <input
            className="input"
            type="date"
            value={eta}
            min={shipDate}
            onChange={(e) => setEta(e.target.value)}
          />
        </label>
        <label>
          {t`운송사 (선택)`}
          <input
            className="input"
            maxLength={100}
            value={carrier}
            onChange={(e) => setCarrier(e.target.value)}
          />
        </label>
        <label>
          {t`송장 번호 (선택)`}
          <input
            className="input"
            maxLength={100}
            value={trackingNo}
            onChange={(e) => setTrackingNo(e.target.value)}
          />
        </label>
      </div>
      <div style={{ overflow: 'auto', marginTop: 12 }}>
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>{t`품목`}</th>
              <th>{t`납기`}</th>
              <th className="num">{t`출하 가능`}</th>
              <th>{t`이번 출하`}</th>
              <th>LOT</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id}>
                <td>{l.lineNo}</td>
                <td>
                  <span className="mono small nowrap">{l.item.code}</span> {l.item.name}
                </td>
                <td className="small nowrap">{l.dueDate}</td>
                <td className="num small">
                  {num(l.shippableQty)} {l.uom}
                </td>
                <td>
                  <input
                    className="input"
                    style={{ width: 100 }}
                    inputMode="decimal"
                    aria-label={t`${l.lineNo} 출하 수량`}
                    value={qty[l.lineNo] ?? ''}
                    onChange={(e) => setQty((p) => ({ ...p, [l.lineNo]: e.target.value }))}
                  />
                </td>
                <td>
                  <input
                    className="input"
                    style={{ width: 120 }}
                    maxLength={100}
                    aria-label={`${l.lineNo} LOT`}
                    value={lot[l.lineNo] ?? ''}
                    onChange={(e) => setLot((p) => ({ ...p, [l.lineNo]: e.target.value }))}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="form" style={{ gridTemplateColumns: '1fr', marginTop: 12 }}>
        <label>
          {t`메모 (선택)`}
          <input className="input" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <label>
          {t`포장 명세서 (선택 · PDF, 이미지, 엑셀 xlsx)`}
          <input ref={fileRef} className="input" type="file" accept=".pdf,.png,.jpg,.jpeg,.xlsx" />
        </label>
      </div>
      {problems.map((p) => (
        <div key={p} className="small" style={{ color: 'var(--bad-fg)' }}>
          {p}
        </div>
      ))}
      <div className="row" style={{ marginTop: 14 }}>
        <span className="spacer" />
        <button type="button" className="btn" onClick={onCancel}>
          {t`닫기`}
        </button>
        <button type="submit" className="btn primary" disabled={busy || problems.length > 0}>
          {busy ? t`처리 중…` : t`출하 통지 등록`}
        </button>
      </div>
    </form>
  );
}

// ================================================================ shipments

/** Every shipping notice of the supplier, newest first. */
export function ShipmentsPage({ onOpenPo }: { onOpenPo: (poId: string) => void }) {
  const list = useLoad(() => api.get<{ items: Asn[] }>('/asn'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  async function run(fn: () => Promise<unknown>, done: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      await list.reload();
      setNotice(done);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  const rows = list.data?.items ?? [];
  return (
    <>
      <PageHead
        title={t`출하`}
        description={t`등록한 출하 통지(ASN)와 입고 여부입니다. 새 출하는 발주 화면에서 등록하세요.`}
      />
      {list.error && <div className="notice error">{list.error}</div>}
      {error && <div className="notice error">{error}</div>}
      {notice && <div className="notice success">{notice}</div>}
      <div className="card card-pad">
        {rows.length === 0 && !list.loading ? (
          <p className="muted" style={{ margin: 0 }}>
            {t`등록한 출하 통지가 없습니다.`}
          </p>
        ) : (
          <AsnTable
            asns={rows}
            busy={busy}
            showPo
            onOpenPo={onOpenPo}
            onCancel={(a) =>
              run(() => api.post(`/asn/${a.id}/cancel`, {}), t`${a.code} 출하 통지를 취소했습니다.`)
            }
            onUpload={(a, file) => {
              const form = new FormData();
              form.append('file', file);
              return run(() => upload(`/asn/${a.id}/packing`, form), t`포장 명세서를 올렸습니다.`);
            }}
          />
        )}
      </div>
    </>
  );
}
