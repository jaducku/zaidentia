import { t, tx } from '@zaidentia/shared/i18n';
import { AVL_STATUS_LABELS, type AvlStatus } from '@zaidentia/shared/labels';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { Badge, fmtQty, formatDate, Loading, ReasonConfirm } from '../shared/ui.js';
import '../shared/styles.css';

interface Entry {
  id: string;
  scope: 'item' | 'category';
  supplier: { id: string; code: string; name: string; statusLabel: string; status: string };
  item: { id: string; code: string; name: string } | null;
  category: { id: string; code: string; name: string } | null;
  status: AvlStatus;
  statusLabel: string;
  usable: boolean;
  priority: number;
  sharePct: number | null;
  supplierPartNo: string | null;
  leadTimeDays: number | null;
  moq: number | null;
  validFrom: string | null;
  validTo: string | null;
  note: string | null;
  statusReason: string | null;
  approvedAt: string | null;
}
type Target =
  | { kind: 'item'; item: { id: string; code: string; name: string } }
  | { kind: 'category'; category: { id: string; code: string; name: string } }
  | { kind: 'supplier'; supplier: { id: string; code: string; name: string } };
type ListData = {
  kind: 'avl_list';
  query: Record<string, unknown>;
  target: Target;
  entries: Entry[];
  canEdit: boolean;
  canApprove: boolean;
};
type ViewData = ListData | { kind: 'avl_entry'; entry: Entry };

const TONE: Record<AvlStatus, 'ok' | 'warn' | 'bad' | 'info' | 'neutral'> = {
  candidate: 'info',
  approved: 'ok',
  conditional: 'warn',
  suspended: 'neutral',
};

/** Transitions offered per status (labels in the current locale); approvals and suspension need supplier:approve. */
function actions(
  status: AvlStatus,
): Array<{ to: AvlStatus; label: string; approve: boolean; danger?: boolean }> {
  switch (status) {
    case 'candidate':
      return [
        { to: 'approved', label: tx('action')`승인`, approve: true },
        { to: 'conditional', label: tx('action')`조건부 승인`, approve: true },
      ];
    case 'approved':
      return [
        { to: 'conditional', label: t`조건부로 변경`, approve: true },
        { to: 'suspended', label: tx('action')`사용중지`, approve: true, danger: true },
      ];
    case 'conditional':
      return [
        { to: 'approved', label: tx('action')`승인`, approve: true },
        { to: 'suspended', label: tx('action')`사용중지`, approve: true, danger: true },
      ];
    case 'suspended':
      return [{ to: 'candidate', label: t`후보로 복원`, approve: false }];
  }
}

function targetTitle(target: Target) {
  if (target.kind === 'item') return { title: target.item.name, sub: t`품목 ${target.item.code}` };
  if (target.kind === 'category')
    return { title: target.category.name, sub: t`품목군 ${target.category.code}` };
  return { title: target.supplier.name, sub: t`협력사 ${target.supplier.code}` };
}

function AvlView() {
  const { isConnected, connectError, data, setData, error, setError, call, informModel } =
    useSrmView<ViewData>('avl');
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{
    entry: Entry;
    to: AvlStatus;
    label: string;
    danger?: boolean;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (connectError)
    return (
      <div className="app">
        <div className="notice error">{t`호스트 연결 실패: ${connectError.message}`}</div>
      </div>
    );
  if (!isConnected || !data)
    return <div className="app">{error ? <div className="notice error">{error}</div> : <Loading />}</div>;

  if (data.kind === 'avl_entry') {
    const e = data.entry;
    return (
      <main className="app">
        <div className="notice success">
          {t`AVL 저장: ${e.supplier.name} → ${e.item ? `${e.item.code} ${e.item.name}` : e.category?.name} (${e.statusLabel})`}
        </div>
        <button
          type="button"
          className="btn"
          onClick={async () => {
            try {
              setData(
                await call<ViewData>(
                  'avl_list',
                  e.item ? { itemId: e.item.id } : { categoryId: e.category!.id },
                ),
              );
            } catch (err) {
              setError(err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`);
            }
          }}
        >
          {t`AVL 전체 보기`}
        </button>
      </main>
    );
  }

  const { title, sub } = targetTitle(data.target);
  const usable = data.entries.filter((e) => e.usable);
  const share = usable.reduce((s, e) => s + (e.scope === 'item' ? (e.sharePct ?? 0) : 0), 0);

  async function changeStatus(entry: Entry, to: AvlStatus, reason: string) {
    setBusy(true);
    try {
      await call('avl_change_status', { id: entry.id, status: to, reason });
      setData(await call<ListData>('avl_list', (data as ListData).query));
      setError(null);
      setNotice(t`${entry.supplier.name}: ${AVL_STATUS_LABELS[to]}(으)로 변경했습니다.`);
      await informModel(
        t`사용자가 AVL을 변경했습니다: ${entry.supplier.name} → ${entry.item?.code ?? entry.category?.name}, ${AVL_STATUS_LABELS[entry.status]} → ${AVL_STATUS_LABELS[to]}. 사유: ${reason}`,
      );
    } catch (err) {
      setError(err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`);
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  return (
    <main className="app">
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
      {notice && <div className="notice success">{notice}</div>}
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{title}</h1>
            <span className="tag">AVL</span>
          </div>
          <p className="subtitle mono">{sub}</p>
        </div>
      </div>
      <div className="row" style={{ marginBottom: 10 }}>
        <Badge tone={usable.length === 0 ? 'bad' : usable.length === 1 ? 'warn' : 'ok'}>
          {t`사용 가능 ${usable.length}곳`}
        </Badge>
        {data.target.kind === 'item' && share > 0 && (
          <Badge tone={share === 100 ? 'ok' : 'info'}>{t`배분 합계 ${share}%`}</Badge>
        )}
        <span className="muted">{t`사용 가능 = AVL 승인/조건부 + 협력사 승인 + 유효기간 내`}</span>
      </div>
      {pending && (
        <ReasonConfirm
          title={`${pending.entry.supplier.name} · ${pending.label}${pending.entry.scope === 'category' ? t` (품목군 ${pending.entry.category?.name} 전체에 적용)` : ''}`}
          actionLabel={t`${pending.label} 확정`}
          danger={pending.danger}
          busy={busy}
          onConfirm={(reason) => changeStatus(pending.entry, pending.to, reason)}
          onCancel={() => setPending(null)}
        />
      )}
      {data.entries.length === 0 ? (
        <div className="empty">
          {t`등록된 AVL이 없습니다. 대화로 “○○ 협력사를 이 품목 AVL에 추가해줘”라고 요청하세요.`}
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t`협력사`}</th>
                {data.target.kind === 'supplier' && <th>{t`대상`}</th>}
                <th>{t`AVL 상태`}</th>
                <th className="num">{t`우선순위`}</th>
                <th className="num">{t`배분`}</th>
                <th className="num">{t`리드타임`}</th>
                <th className="num">MOQ</th>
                <th>{t`협력사 품번`}</th>
                <th>{t`유효기간`}</th>
                {data.canEdit && <th />}
              </tr>
            </thead>
            <tbody>
              {data.entries.map((e) => (
                <tr key={e.id}>
                  <td>
                    <strong>{e.supplier.name}</strong>
                    <div className="mono">{t`${e.supplier.code} · 협력사 ${e.supplier.statusLabel}`}</div>
                  </td>
                  {data.target.kind === 'supplier' && (
                    <td>{e.item ? `${e.item.code} ${e.item.name}` : t`품목군 ${e.category?.name}`}</td>
                  )}
                  <td>
                    <div className="row" style={{ gap: 4 }}>
                      <Badge tone={TONE[e.status]}>{e.statusLabel}</Badge>
                      {e.usable && <Badge tone="ok">{t`사용 가능`}</Badge>}
                      {e.scope === 'category' && data.target.kind === 'item' && (
                        <span className="tag" title={t`품목군 AVL에서 상속`}>
                          {t`품목군`}
                        </span>
                      )}
                    </div>
                    {e.statusReason && (
                      <div className="muted" style={{ fontSize: 12 }}>
                        {e.statusReason}
                      </div>
                    )}
                  </td>
                  <td className="num">{e.priority}</td>
                  <td className="num">{e.sharePct != null ? `${e.sharePct}%` : '-'}</td>
                  <td className="num">{e.leadTimeDays != null ? t`${e.leadTimeDays}일` : '-'}</td>
                  <td className="num">{e.moq != null ? fmtQty(e.moq) : '-'}</td>
                  <td className="mono">{e.supplierPartNo ?? '-'}</td>
                  <td className="muted">
                    {e.validFrom || e.validTo
                      ? `${e.validFrom ? formatDate(e.validFrom) : ''} ~ ${e.validTo ? formatDate(e.validTo) : ''}`
                      : '-'}
                  </td>
                  {data.canEdit && (
                    <td>
                      <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                        {e.status === 'candidate' && e.supplier.status !== 'approved' && (
                          <span className="muted" style={{ whiteSpace: 'nowrap' }}>
                            {t`협력사 승인 후 AVL 승인 가능`}
                          </span>
                        )}
                        {actions(e.status)
                          .filter((a) => !a.approve || data.canApprove)
                          .filter(
                            (a) =>
                              (a.to !== 'approved' && a.to !== 'conditional') ||
                              e.supplier.status === 'approved',
                          )
                          .map((a) => (
                            <button
                              key={a.to}
                              type="button"
                              className={`btn ${a.danger ? 'danger' : a.to === 'approved' ? 'primary' : ''}`}
                              disabled={busy}
                              onClick={() => {
                                setNotice(null);
                                setPending({ entry: e, to: a.to, label: a.label, danger: a.danger });
                              }}
                            >
                              {a.label}
                            </button>
                          ))}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AvlView />
  </StrictMode>,
);
