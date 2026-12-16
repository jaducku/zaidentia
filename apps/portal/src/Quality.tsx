import { intlLocale, t, tx } from '@zaidentia/shared/i18n';
import { ApiError, Badge, createApi, fmtDateTime, PageHead, useLoad } from '@zaidentia/ui';
import { useEffect, useState } from 'react';

const api = createApi('portal');
type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';

const errorText = (err: unknown) => (err instanceof ApiError ? err.message : t`요청을 처리하지 못했습니다.`);
const qty = (n: number | null | undefined) =>
  n == null ? '-' : n.toLocaleString(intlLocale(), { maximumFractionDigits: 4 });
const kb = (n: number) =>
  n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.ceil(n / 1024)}KB`;

async function send<T>(method: 'POST' | 'DELETE', path: string, body?: FormData): Promise<T> {
  const res = await fetch(`/portal/api${path}`, { method, credentials: 'same-origin', body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new ApiError(res.status, data.error ?? 'error', data.message ?? t`요청 실패 (${res.status})`);
  return data as T;
}

// ================================================================ NCR

interface Characteristic {
  key: string;
  name: string;
  kind: 'measure' | 'attribute';
  lsl?: number | null;
  usl?: number | null;
  unit?: string | null;
  critical?: boolean;
}
interface NcrRow {
  id: string;
  code: string;
  title: string;
  status: 'issued' | 'closed';
  statusLabel: string;
  item: { code: string; name: string } | null;
  severity: 'critical' | 'major' | 'minor';
  severityLabel: string;
  defectTypeLabel: string;
  defectQty: number | null;
  dispositionLabel: string | null;
  issuedAt: string | null;
  actionNeeded: boolean;
  car: { id: string; code: string; statusLabel: string } | null;
}
interface Ncr {
  id: string;
  code: string;
  buyerName: string;
  title: string;
  description: string;
  status: 'issued' | 'closed';
  statusLabel: string;
  sourceLabel: string;
  severity: NcrRow['severity'];
  severityLabel: string;
  defectTypeLabel: string;
  item: { code: string; name: string; uom: string } | null;
  po: { id: string; code: string } | null;
  lotNo: string | null;
  affectedQty: number | null;
  defectQty: number | null;
  lot: {
    code: string;
    lotQty: number;
    sampling: { sampleSize: number; accept: number; reject: number; aql: number | null };
    defects: number | null;
    characteristics: Characteristic[];
    results: Array<{
      key: string;
      inspected: number;
      defects: number;
      values: number[];
      note: string | null;
    }>;
  } | null;
  disposition: string | null;
  dispositionLabel: string | null;
  dispositionNote: string | null;
  rejectedQty: number | null;
  claimAmount: number | null;
  claimCurrency: string | null;
  claimNote: string | null;
  attachments: Array<{ id: string; fileId: string; name: string; size: number }>;
  issuedAt: string | null;
  ack: { at: string; by: string | null; comment: string | null; disputed: boolean } | null;
  car: { id: string; code: string; statusLabel: string } | null;
  closedAt: string | null;
  closeComment: string | null;
  canAck: boolean;
}

const SEVERITY_TONE: Record<NcrRow['severity'], Tone> = { critical: 'bad', major: 'warn', minor: 'neutral' };

/** Nonconformance reports the buyer sent: review, acknowledge or dispute, and see the disposition. */
export function NcrPage({
  openId,
  onOpen,
  onOpenCar,
  onOpenPo,
}: {
  openId: string | null;
  onOpen: (id: string | null) => void;
  onOpenCar: (id: string) => void;
  onOpenPo: (id: string) => void;
}) {
  return openId ? (
    <NcrView id={openId} onBack={() => onOpen(null)} onOpenCar={onOpenCar} onOpenPo={onOpenPo} />
  ) : (
    <NcrList onOpen={onOpen} />
  );
}

function NcrList({ onOpen }: { onOpen: (id: string) => void }) {
  const list = useLoad(() => api.get<{ items: NcrRow[] }>('/ncr'));
  const rows = list.data?.items ?? [];
  const waiting = rows.filter((r) => r.actionNeeded).length;
  return (
    <>
      <PageHead
        title={t`부적합 (NCR)`}
        description={t`발주사가 보낸 부적합 보고서입니다. 내용을 확인하고, 이견이 있으면 이의를 제기하세요. 8D 회신은 시정조치 메뉴에서 합니다.`}
      />
      {list.error && <div className="notice error">{list.error}</div>}
      {waiting > 0 && <div className="notice">{t`확인이 필요한 부적합 보고서가 ${waiting}건 있습니다.`}</div>}
      <div className="card" style={{ overflow: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>{t`번호`}</th>
              <th>{t`내용`}</th>
              <th>{t`중요도`}</th>
              <th>{t`상태`}</th>
              <th>{t`처분`}</th>
              <th>{t`통보일`}</th>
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
                    {r.item ? `${r.item.code} ${r.item.name} · ` : ''}
                    {r.defectTypeLabel}
                    {r.defectQty != null ? t` · 불량 ${qty(r.defectQty)}` : ''}
                    {r.car ? ` · 8D ${r.car.code}` : ''}
                  </div>
                </td>
                <td>
                  <Badge tone={SEVERITY_TONE[r.severity]}>{r.severityLabel}</Badge>
                </td>
                <td>
                  <Badge tone={r.actionNeeded ? 'warn' : r.status === 'closed' ? 'ok' : 'info'}>
                    {r.statusLabel}
                  </Badge>
                </td>
                <td className="small">{r.dispositionLabel ?? '-'}</td>
                <td className="small">{r.issuedAt ? fmtDateTime(r.issuedAt) : '-'}</td>
              </tr>
            ))}
            {!list.loading && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">
                  {t`받은 부적합 보고서가 없습니다.`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

function NcrView({
  id,
  onBack,
  onOpenCar,
  onOpenPo,
}: {
  id: string;
  onBack: () => void;
  onOpenCar: (id: string) => void;
  onOpenPo: (id: string) => void;
}) {
  const first = useLoad(() => api.get<Ncr>(`/ncr/${id}`), [id]);
  const [ncr, setNcr] = useState<Ncr | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [disputed, setDisputed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (first.data) setNcr(first.data);
  }, [first.data]);
  if (first.error) return <div className="notice error">{first.error}</div>;
  if (!ncr) return <div className="muted">{t`불러오는 중…`}</div>;

  async function ack() {
    setBusy(true);
    setError(null);
    try {
      const next = await api.post<Ncr>(`/ncr/${ncr!.id}/acknowledge`, {
        disputed,
        ...(comment.trim() ? { comment: comment.trim() } : {}),
      });
      setNcr(next);
      setNotice(
        disputed ? t`이의를 제기했습니다. 발주사에 알렸습니다.` : t`확인했습니다. 발주사에 알렸습니다.`,
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  const chars: Characteristic[] = ncr.lot?.characteristics.length
    ? ncr.lot.characteristics
    : [{ key: 'GENERAL', name: t`일반 검사`, kind: 'attribute' }];
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <button type="button" className="btn sm" onClick={onBack}>
          {t`← 부적합 목록`}
        </button>
      </div>
      <PageHead
        title={ncr.title}
        description={`${ncr.code} · ${ncr.buyerName} · ${ncr.sourceLabel}`}
        actions={
          <>
            <Badge tone={SEVERITY_TONE[ncr.severity]}>{ncr.severityLabel}</Badge>{' '}
            <Badge tone={ncr.status === 'closed' ? 'ok' : ncr.canAck ? 'warn' : 'info'}>
              {ncr.statusLabel}
            </Badge>
          </>
        }
      />
      {notice && <div className="notice success">{notice}</div>}
      {error && <div className="notice error">{error}</div>}
      {ncr.status === 'closed' && (
        <div className="notice success">
          {t`종결되었습니다${ncr.closedAt ? ` (${fmtDateTime(ncr.closedAt)})` : ''}.`}{' '}
          {ncr.closeComment ?? ''}
        </div>
      )}
      {ncr.car && (
        <div className="notice">
          {t`8D 시정조치 ${ncr.car.code}(${ncr.car.statusLabel})가 함께 발행되었습니다.`}{' '}
          <button type="button" className="link" onClick={() => onOpenCar(ncr.car!.id)}>
            {t`시정조치 회신하기 →`}
          </button>
        </div>
      )}

      <div className="card card-pad" style={{ marginBottom: 16 }}>
        <h2 style={{ marginTop: 0 }}>{t`부적합 내용`}</h2>
        <dl className="kv">
          <dt>{t`품목`}</dt>
          <dd>{ncr.item ? `${ncr.item.code} ${ncr.item.name}` : '-'}</dd>
          <dt>{t`구분`}</dt>
          <dd>{ncr.defectTypeLabel}</dd>
          {ncr.po && (
            <>
              <dt>{t`발주`}</dt>
              <dd>
                <button type="button" className="link" onClick={() => onOpenPo(ncr.po!.id)}>
                  {ncr.po.code}
                </button>
              </dd>
            </>
          )}
          <dt>LOT</dt>
          <dd>{ncr.lotNo ?? '-'}</dd>
          <dt>{t`대상 / 불량 수량`}</dt>
          <dd>
            {qty(ncr.affectedQty)} / {qty(ncr.defectQty)} {ncr.item?.uom ?? ''}
          </dd>
          <dt>{t`통보일`}</dt>
          <dd>{ncr.issuedAt ? fmtDateTime(ncr.issuedAt) : '-'}</dd>
        </dl>
        <div style={{ whiteSpace: 'pre-wrap', marginTop: 12 }}>{ncr.description}</div>
        {ncr.attachments.length > 0 && (
          <div className="small" style={{ marginTop: 10 }}>
            {t`첨부:`}{' '}
            {ncr.attachments.map((a, i) => (
              <span key={a.id}>
                {i > 0 && ', '}
                <a href={`/portal/api/ncr/${ncr.id}/files/${a.fileId}`} target="_blank" rel="noreferrer">
                  {a.name}
                </a>{' '}
                <span className="muted">({kb(a.size)})</span>
              </span>
            ))}
          </div>
        )}
      </div>

      {ncr.lot && (
        <div className="card" style={{ marginBottom: 16, overflow: 'auto' }}>
          <div className="card-pad" style={{ paddingBottom: 0 }}>
            <h2 style={{ marginTop: 0 }}>{t`수입검사 결과`}</h2>
            <p className="small muted">
              {ncr.lot.code} · {t`로트 ${qty(ncr.lot.lotQty)}`} · {t`샘플 ${ncr.lot.sampling.sampleSize}개`}
              {ncr.lot.sampling.aql
                ? ` (AQL ${Number.isInteger(ncr.lot.sampling.aql) ? ncr.lot.sampling.aql.toFixed(1) : ncr.lot.sampling.aql})`
                : ''}{' '}
              · {t`합격 판정 ${ncr.lot.sampling.accept}`} / {t`불합격 판정 ${ncr.lot.sampling.reject}`} ·{' '}
              {t`불량 ${ncr.lot.defects ?? '-'}`}
            </p>
          </div>
          <table>
            <thead>
              <tr>
                <th>{t`검사 항목`}</th>
                <th>{t`규격`}</th>
                <th>{t`검사`}</th>
                <th>{t`불량`}</th>
                <th>{t`측정값`}</th>
              </tr>
            </thead>
            <tbody>
              {chars.map((c) => {
                const r = ncr.lot!.results.find((x) => x.key === c.key);
                return (
                  <tr key={c.key}>
                    <td>
                      {c.name} {c.critical && <Badge tone="bad">{t`치명`}</Badge>}
                      {r?.note && <div className="small muted">{r.note}</div>}
                    </td>
                    <td className="small">
                      {c.kind === 'measure'
                        ? `${c.lsl ?? ''} ~ ${c.usl ?? ''}${c.unit ? ` ${c.unit}` : ''}`
                        : t`계수`}
                    </td>
                    <td>{r?.inspected ?? '-'}</td>
                    <td style={r?.defects ? { color: 'var(--bad-fg)' } : undefined}>{r?.defects ?? '-'}</td>
                    <td className="small muted">{r?.values.length ? r.values.join(', ') : '-'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {(ncr.disposition || ncr.claimAmount != null) && (
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          <h2 style={{ marginTop: 0 }}>{t`처분`}</h2>
          <dl className="kv">
            {ncr.disposition && (
              <>
                <dt>{t`처분`}</dt>
                <dd>
                  {ncr.dispositionLabel}
                  {ncr.rejectedQty ? t` · 불합격 처리 ${qty(ncr.rejectedQty)}` : ''}
                </dd>
                {ncr.dispositionNote && (
                  <>
                    <dt>{t`내용`}</dt>
                    <dd style={{ whiteSpace: 'pre-wrap' }}>{ncr.dispositionNote}</dd>
                  </>
                )}
              </>
            )}
            {ncr.claimAmount != null && (
              <>
                <dt>{t`비용 청구`}</dt>
                <dd>
                  {qty(ncr.claimAmount)} {ncr.claimCurrency}
                  {ncr.claimNote ? ` · ${ncr.claimNote}` : ''}
                </dd>
              </>
            )}
          </dl>
        </div>
      )}

      {ncr.canAck ? (
        <div className="card card-pad">
          <h2 style={{ marginTop: 0 }}>{t`확인`}</h2>
          <p className="small muted">
            {t`내용을 확인했다고 회신하세요. 판정이나 수량에 이견이 있으면 이의를 선택하고 근거를 적어 주세요.`}
          </p>
          <div className="row" style={{ gap: 16, marginBottom: 8 }}>
            <label className="row">
              <input type="radio" name="ncr-ack" checked={!disputed} onChange={() => setDisputed(false)} />{' '}
              {t`확인`}
            </label>
            <label className="row">
              <input type="radio" name="ncr-ack" checked={disputed} onChange={() => setDisputed(true)} />{' '}
              {t`이의 제기`}
            </label>
          </div>
          <textarea
            className="input"
            rows={3}
            style={{ width: '100%' }}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={disputed ? t`이의 사유 (5자 이상)` : t`의견 (선택)`}
          />
          <div className="row" style={{ marginTop: 8 }}>
            <button
              type="button"
              className={`btn ${disputed ? 'danger' : 'primary'}`}
              disabled={busy || (disputed && comment.trim().length < 5)}
              onClick={() => void ack()}
            >
              {disputed ? t`이의 제기` : t`확인 회신`}
            </button>
          </div>
        </div>
      ) : (
        ncr.ack && (
          <div className="card card-pad">
            <h2 style={{ marginTop: 0 }}>{t`회신`}</h2>
            <p>
              {ncr.ack.disputed ? (
                <Badge tone="bad">{t`이의 제기`}</Badge>
              ) : (
                <Badge tone="ok">{t`확인`}</Badge>
              )}{' '}
              <span className="small muted">
                {fmtDateTime(ncr.ack.at)} {ncr.ack.by ?? ''}
              </span>
            </p>
            {ncr.ack.comment && <div style={{ whiteSpace: 'pre-wrap' }}>{ncr.ack.comment}</div>}
          </div>
        )
      )}
    </>
  );
}

// ================================================================ PPAP

type PpapStatus = 'requested' | 'submitted' | 'interim' | 'approved' | 'cancelled';
type ElementStatus = 'pending' | 'submitted' | 'accepted' | 'rejected';
interface PpapRow {
  id: string;
  code: string;
  item: { code: string; name: string };
  levelLabel: string;
  reasonLabel: string;
  status: PpapStatus;
  statusLabel: string;
  round: number;
  dueDate: string | null;
  overdueDays: number | null;
  interimUntil: string | null;
  progress: { submitted: number; accepted: number; total: number };
  actionNeeded: boolean;
}
interface PpapElement {
  element: number;
  name: string;
  physical: boolean;
  status: ElementStatus;
  statusLabel: string;
  note: string | null;
  comment: string | null;
  files: Array<{ id: string; fileId: string; name: string; size: number; round: number; createdAt: string }>;
}
interface Ppap extends Omit<PpapRow, 'actionNeeded'> {
  buyerName: string;
  drawingRevision: string | null;
  requestNote: string | null;
  submitNote: string | null;
  decisionComment: string | null;
  decidedAt: string | null;
  elements: PpapElement[];
  reviews: Array<{
    round: number;
    decision: 'approved' | 'interim' | 'rejected';
    decisionLabel: string;
    comment: string | null;
    elements: Array<{ element: number; status: 'accepted' | 'rejected'; comment: string | null }>;
    interimUntil: string | null;
    createdAt: string;
  }>;
  canEdit: boolean;
  canSubmit: boolean;
}

const PPAP_TONE: Record<PpapStatus, Tone> = {
  requested: 'warn',
  submitted: 'info',
  interim: 'info',
  approved: 'ok',
  cancelled: 'neutral',
};
const EL_TONE: Record<ElementStatus, Tone> = {
  pending: 'neutral',
  submitted: 'info',
  accepted: 'ok',
  rejected: 'bad',
};

/** PPAP requests: upload the evidence for each element and submit it for approval. */
export function PpapPage({ openId, onOpen }: { openId: string | null; onOpen: (id: string | null) => void }) {
  return openId ? <PpapView id={openId} onBack={() => onOpen(null)} /> : <PpapList onOpen={onOpen} />;
}

function PpapList({ onOpen }: { onOpen: (id: string) => void }) {
  const list = useLoad(() => api.get<{ items: PpapRow[] }>('/ppap'));
  const rows = list.data?.items ?? [];
  const waiting = rows.filter((r) => r.actionNeeded).length;
  return (
    <>
      <PageHead
        title={t`초도품 승인 (PPAP)`}
        description={t`발주사가 요청한 PPAP입니다. 요소별 자료를 올리고 제출하세요. 승인되면 양산 납품을 시작할 수 있습니다.`}
      />
      {list.error && <div className="notice error">{list.error}</div>}
      {waiting > 0 && <div className="notice">{t`제출이 필요한 PPAP가 ${waiting}건 있습니다.`}</div>}
      <div className="card" style={{ overflow: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>{t`번호`}</th>
              <th>{t`품목`}</th>
              <th>{t`상태`}</th>
              <th>{t`요소`}</th>
              <th>{t`기한`}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="mono small">{r.code}</td>
                <td>
                  <button type="button" className="link" onClick={() => onOpen(r.id)}>
                    {r.item.code} {r.item.name}
                  </button>
                  <div className="small muted">
                    {r.levelLabel} · {r.reasonLabel}
                  </div>
                </td>
                <td>
                  <Badge tone={r.actionNeeded ? 'warn' : PPAP_TONE[r.status]}>{r.statusLabel}</Badge>
                  {r.round > 1 && <span className="small muted"> {t`${r.round}차`}</span>}
                </td>
                <td className="small">{t`${r.progress.accepted}/${r.progress.total} 승인`}</td>
                <td className="small">
                  {r.status === 'interim' ? t`임시 승인 ~${r.interimUntil}` : (r.dueDate ?? '-')}
                  {r.overdueDays ? (
                    <span style={{ color: 'var(--bad-fg)' }}> · {t`${r.overdueDays}일 지남`}</span>
                  ) : (
                    ''
                  )}
                </td>
              </tr>
            ))}
            {!list.loading && rows.length === 0 && (
              <tr>
                <td colSpan={5} className="muted">
                  {t`받은 PPAP 요청이 없습니다.`}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

function PpapView({ id, onBack }: { id: string; onBack: () => void }) {
  const first = useLoad(() => api.get<Ppap>(`/ppap/${id}`), [id]);
  const [p, setP] = useState<Ppap | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  useEffect(() => {
    if (first.data) setP(first.data);
  }, [first.data]);
  if (first.error) return <div className="notice error">{first.error}</div>;
  if (!p) return <div className="muted">{t`불러오는 중…`}</div>;

  async function run(fn: () => Promise<Ppap>, done?: string) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setP(await fn());
      if (done) setNotice(done);
    } catch (err) {
      setError(errorText(err));
      setP(await api.get<Ppap>(`/ppap/${p!.id}`).catch(() => p));
    } finally {
      setBusy(false);
    }
  }
  const upload = (element: number, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return run(() => send<Ppap>('POST', `/ppap/${p.id}/elements/${element}/files`, form));
  };
  const open = p.elements.filter((e) => e.status === 'pending' || e.status === 'rejected');
  const missing = open.filter((e) => !e.files.some((f) => f.round === p.round) && !(e.physical && e.note));
  return (
    <>
      <div className="row" style={{ marginBottom: 12 }}>
        <button type="button" className="btn sm" onClick={onBack}>
          {t`← PPAP 목록`}
        </button>
      </div>
      <PageHead
        title={`${p.item.code} ${p.item.name}`}
        description={`${p.code} · ${p.buyerName} · ${p.levelLabel} · ${p.reasonLabel}${p.drawingRevision ? t` · 도면 Rev. ${p.drawingRevision}` : ''}`}
        actions={
          <>
            <Badge tone={PPAP_TONE[p.status]}>{p.statusLabel}</Badge>
            {p.round > 1 && <span className="small muted"> {t`${p.round}차`}</span>}
          </>
        }
      />
      {notice && <div className="notice success">{notice}</div>}
      {error && <div className="notice error">{error}</div>}
      {p.status === 'requested' && p.dueDate && (
        <div className={p.overdueDays ? 'notice error' : 'notice'}>
          {t`제출 기한: ${p.dueDate}`}
          {p.overdueDays ? t` (${p.overdueDays}일 지났습니다)` : ''}
          {p.round > 1 ? t` · 보완 필요 요소만 다시 제출하면 됩니다.` : ''}
        </div>
      )}
      {p.status === 'submitted' && (
        <div className="notice">{t`제출했습니다. 발주사가 검토한 뒤 메일로 결과를 알려 드립니다.`}</div>
      )}
      {p.status === 'interim' && (
        <div className="notice">
          {t`임시 승인 상태입니다. ${p.interimUntil}까지 조건부로 납품할 수 있습니다. 그 전에 보완 요소를 다시 제출해 주세요.`}
        </div>
      )}
      {p.status === 'approved' && (
        <div className="notice success">{t`승인되었습니다. 양산 납품을 시작할 수 있습니다.`}</div>
      )}
      {p.status === 'cancelled' && <div className="notice">{t`발주사가 요청을 취소했습니다.`}</div>}
      {p.decisionComment && p.status !== 'approved' && (
        <div className="notice">{t`발주사 의견: ${p.decisionComment}`}</div>
      )}
      {p.requestNote && (
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          <h2 style={{ marginTop: 0 }}>{t`요구사항`}</h2>
          <div style={{ whiteSpace: 'pre-wrap' }}>{p.requestNote}</div>
        </div>
      )}

      <div className="card" style={{ marginBottom: 16, overflow: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>{t`제출 요소`}</th>
              <th>{t`상태`}</th>
              <th>{t`자료`}</th>
            </tr>
          </thead>
          <tbody>
            {p.elements.map((e) => {
              const editable = p.canEdit && (e.status === 'pending' || e.status === 'rejected');
              return (
                <tr key={e.element}>
                  <td>{e.element}</td>
                  <td>
                    {e.name}
                    {e.physical && (
                      <div className="small muted">{t`실물 — 발송 내역을 메모로 적어도 됩니다`}</div>
                    )}
                    {e.comment && e.status === 'rejected' && (
                      <div className="small" style={{ color: 'var(--bad-fg)' }}>
                        {t`보완 요청: ${e.comment}`}
                      </div>
                    )}
                  </td>
                  <td>
                    {editable && (e.files.some((f) => f.round === p.round) || (e.physical && e.note)) ? (
                      <Badge tone="info">{t`제출 준비`}</Badge>
                    ) : (
                      <Badge tone={EL_TONE[e.status]}>{e.statusLabel}</Badge>
                    )}
                  </td>
                  <td>
                    {e.files.map((f) => (
                      <div key={f.id} className="small">
                        <a
                          href={`/portal/api/ppap/${p.id}/files/${f.fileId}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          {f.name}
                        </a>{' '}
                        <span className="muted">
                          ({kb(f.size)}
                          {f.round !== p.round ? t`, ${f.round}차` : ''})
                        </span>
                        {editable && f.round === p.round && (
                          <button
                            type="button"
                            className="btn sm"
                            disabled={busy}
                            aria-label={t`${f.name} 삭제`}
                            onClick={() =>
                              void run(() => send<Ppap>('DELETE', `/ppap/${p.id}/files/${f.fileId}`))
                            }
                          >
                            {t`삭제`}
                          </button>
                        )}
                      </div>
                    ))}
                    {editable ? (
                      <>
                        <label className="btn sm" style={{ marginTop: 4, display: 'inline-block' }}>
                          {t`파일 올리기`}
                          <input
                            type="file"
                            hidden
                            accept=".pdf,.png,.jpg,.jpeg,.xlsx"
                            aria-label={t`${e.element} 파일`}
                            disabled={busy}
                            onChange={(ev) => {
                              const f = ev.target.files?.[0];
                              ev.target.value = '';
                              if (f) void upload(e.element, f);
                            }}
                          />
                        </label>
                        {(e.physical || e.note) && (
                          <ElementNote
                            key={`${e.element}:${e.note ?? ''}`}
                            value={e.note}
                            busy={busy}
                            label={t`${e.element} 메모`}
                            onSave={(v) =>
                              run(() => api.put<Ppap>(`/ppap/${p.id}/elements/${e.element}`, { note: v }))
                            }
                          />
                        )}
                      </>
                    ) : (
                      e.note && <div className="small muted">{e.note}</div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {p.canSubmit && (
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          <h2 style={{ marginTop: 0 }}>{t`${p.round}차 제출`}</h2>
          {missing.length > 0 ? (
            <p className="small" style={{ color: 'var(--warn-fg)' }}>
              {t`자료가 없는 요소: ${missing.map((e) => `${e.element}. ${e.name}`).join(', ')}`}
            </p>
          ) : (
            <p className="small muted">
              {t`요소 ${open.length}개를 제출합니다. 제출 후에는 검토가 끝날 때까지 고칠 수 없습니다.`}
            </p>
          )}
          <textarea
            className="input"
            rows={2}
            style={{ width: '100%' }}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t`발주사에 전할 말 (선택)`}
          />
          <div className="row" style={{ marginTop: 8 }}>
            <button
              type="button"
              className="btn primary"
              disabled={busy || missing.length > 0}
              onClick={() =>
                void run(
                  () => api.post<Ppap>(`/ppap/${p.id}/submit`, note.trim() ? { note: note.trim() } : {}),
                  t`제출했습니다. 발주사에 알렸습니다.`,
                )
              }
            >
              {tx('action')`제출`}
            </button>
          </div>
        </div>
      )}

      {p.reviews.length > 0 && (
        <div className="card card-pad">
          <h2 style={{ marginTop: 0 }}>{t`검토 결과`}</h2>
          {[...p.reviews].reverse().map((r) => (
            <div key={`${r.round}:${r.createdAt}`} className="qa">
              <div className="small muted">
                {t`${r.round}차`} · {fmtDateTime(r.createdAt)}{' '}
                <Badge tone={r.decision === 'approved' ? 'ok' : r.decision === 'interim' ? 'info' : 'bad'}>
                  {r.decisionLabel}
                </Badge>
                {r.interimUntil ? ` ~${r.interimUntil}` : ''}
              </div>
              {r.comment && <div style={{ whiteSpace: 'pre-wrap' }}>{r.comment}</div>}
              {r.elements.some((e) => e.status === 'rejected') && (
                <ul className="small" style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                  {r.elements
                    .filter((e) => e.status === 'rejected')
                    .map((e) => (
                      <li key={e.element}>{t`요소 ${e.element}: ${e.comment}`}</li>
                    ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function ElementNote({
  value,
  busy,
  label,
  onSave,
}: {
  value: string | null;
  busy: boolean;
  label: string;
  onSave: (v: string | null) => Promise<void>;
}) {
  const [text, setText] = useState(value ?? '');
  const dirty = text.trim() !== (value ?? '');
  return (
    <div className="row" style={{ marginTop: 4 }}>
      <input
        className="input"
        style={{ minWidth: 180 }}
        aria-label={label}
        placeholder={t`메모 (예: 샘플 발송 송장)`}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {dirty && (
        <button
          type="button"
          className="btn sm"
          disabled={busy}
          onClick={() => void onSave(text.trim() || null)}
        >
          {t`저장`}
        </button>
      )}
    </div>
  );
}
