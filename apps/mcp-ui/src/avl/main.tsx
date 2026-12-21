import { t, tx } from '@zaidentia/shared/i18n';
import { AVL_STATUS_LABELS, AVL_STATUSES, type AvlStatus } from '@zaidentia/shared/labels';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { FilterBar, MultiSelect } from '../shared/filters.js';
import { BackToList, rememberList } from '../shared/nav.js';
import { Badge, Field, fmtQty, formatDate, Loading, ReasonConfirm } from '../shared/ui.js';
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
/** One entry: from avl_upsert/avl_change_status, or opened from a list row (`opened`, with the list's rights). */
type EntryData = {
  kind: 'avl_entry';
  entry: Entry;
  canEdit?: boolean;
  canApprove?: boolean;
  opened?: boolean;
};
type ViewData = ListData | EntryData;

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

/** Status buttons for one entry (the rights come from the list it was opened from). */
function StatusActions({
  entry: e,
  canApprove,
  busy,
  onPick,
}: {
  entry: Entry;
  canApprove: boolean;
  busy: boolean;
  onPick: (a: { to: AvlStatus; label: string; danger?: boolean }) => void;
}) {
  return (
    <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
      {e.status === 'candidate' && e.supplier.status !== 'approved' && (
        <span className="muted" style={{ whiteSpace: 'nowrap' }}>
          {t`협력사 승인 후 AVL 승인 가능`}
        </span>
      )}
      {actions(e.status)
        .filter((a) => !a.approve || canApprove)
        .filter((a) => (a.to !== 'approved' && a.to !== 'conditional') || e.supplier.status === 'approved')
        .map((a) => (
          <button
            key={a.to}
            type="button"
            className={`btn ${a.danger ? 'danger' : a.to === 'approved' ? 'primary' : ''}`}
            disabled={busy}
            onClick={(ev) => {
              ev.stopPropagation();
              onPick(a);
            }}
          >
            {a.label}
          </button>
        ))}
    </div>
  );
}

const validity = (e: Entry) =>
  e.validFrom || e.validTo
    ? `${e.validFrom ? formatDate(e.validFrom) : ''} ~ ${e.validTo ? formatDate(e.validTo) : ''}`
    : null;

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

  const go = async (tool: string, args: Record<string, unknown>) => {
    setBusy(true);
    try {
      setData(await call<ViewData>(tool, args));
      setError(null);
      setNotice(null);
      setPending(null);
    } catch (err) {
      setError(err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`);
    } finally {
      setBusy(false);
    }
  };

  async function changeStatus(entry: Entry, to: AvlStatus, reason: string) {
    setBusy(true);
    try {
      const res = await call<EntryData>('avl_change_status', { id: entry.id, status: to, reason });
      if (data?.kind === 'avl_list') setData(await call<ListData>('avl_list', data.query));
      else setData({ ...(data as EntryData), entry: res.entry, opened: true });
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

  const confirm = pending && (
    <ReasonConfirm
      title={`${pending.entry.supplier.name} · ${pending.label}${pending.entry.scope === 'category' ? t` (품목군 ${pending.entry.category?.name} 전체에 적용)` : ''}`}
      actionLabel={t`${pending.label} 확정`}
      danger={pending.danger}
      busy={busy}
      onConfirm={(reason) => changeStatus(pending.entry, pending.to, reason)}
      onCancel={() => setPending(null)}
    />
  );

  if (data.kind === 'avl_entry') {
    const e = data.entry;
    const target = e.item ? `${e.item.code} ${e.item.name}` : t`품목군 ${e.category?.name}`;
    return (
      <main className="app">
        {error && (
          <div className="notice error" role="alert">
            {error}
          </div>
        )}
        {!data.opened && (
          <div className="notice success">
            {t`AVL 저장: ${e.supplier.name} → ${e.item ? `${e.item.code} ${e.item.name}` : e.category?.name} (${e.statusLabel})`}
          </div>
        )}
        {notice && <div className="notice success">{notice}</div>}
        <div className="header">
          <div>
            <div className="row">
              <h1 className="title">{e.supplier.name}</h1>
              <Badge tone={TONE[e.status]}>{e.statusLabel}</Badge>
              {e.usable && <Badge tone="ok">{t`사용 가능`}</Badge>}
              <span className="tag">AVL</span>
            </div>
            <p className="subtitle mono">{target}</p>
          </div>
          <BackToList
            go={go}
            busy={busy}
            tool="avl_list"
            args={e.item ? { itemId: e.item.id } : { categoryId: e.category?.id }}
          />
        </div>
        {confirm}
        <div className="section">
          <h3>{t`AVL 정보`}</h3>
          <div className="grid">
            <Field label={t`협력사`}>{t`${e.supplier.code} · 협력사 ${e.supplier.statusLabel}`}</Field>
            <Field label={t`대상`}>{target}</Field>
            <Field label={t`AVL 상태`}>{e.statusLabel}</Field>
            <Field label={t`사용 가능`}>{e.usable ? t`예` : t`아니오`}</Field>
            <Field label={t`우선순위`}>{e.priority}</Field>
            <Field label={t`배분`}>{e.sharePct != null ? `${e.sharePct}%` : null}</Field>
            <Field label={t`리드타임`}>{e.leadTimeDays != null ? t`${e.leadTimeDays}일` : null}</Field>
            <Field label="MOQ">{e.moq != null ? fmtQty(e.moq) : null}</Field>
            <Field label={t`협력사 품번`}>{e.supplierPartNo}</Field>
            <Field label={t`유효기간`}>{validity(e)}</Field>
            <Field label={t`승인일`}>{e.approvedAt ? formatDate(e.approvedAt) : null}</Field>
            <Field label={t`상태 사유`}>{e.statusReason}</Field>
            <Field label={t`메모`}>{e.note}</Field>
          </div>
        </div>
        {data.canEdit && (
          <StatusActions
            entry={e}
            canApprove={!!data.canApprove}
            busy={busy}
            onPick={(a) => {
              setNotice(null);
              setPending({ entry: e, to: a.to, label: a.label, danger: a.danger });
            }}
          />
        )}
      </main>
    );
  }

  const { title, sub } = targetTitle(data.target);
  const usable = data.entries.filter((e) => e.usable);
  const share = usable.reduce((s, e) => s + (e.scope === 'item' ? (e.sharePct ?? 0) : 0), 0);

  rememberList('avl_list', data.query);
  const list = data;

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
      <FilterBar>
        <MultiSelect
          label={t`AVL 상태`}
          options={AVL_STATUSES.map((st) => ({ value: st, label: AVL_STATUS_LABELS[st] }))}
          selected={Array.isArray(data.query.status) ? (data.query.status as string[]) : []}
          disabled={busy}
          onChange={(values) =>
            void go('avl_list', { ...list.query, status: values.length ? values : undefined })
          }
        />
      </FilterBar>
      <div className="row" style={{ marginBottom: 10 }}>
        <Badge tone={usable.length === 0 ? 'bad' : usable.length === 1 ? 'warn' : 'ok'}>
          {t`사용 가능 ${usable.length}곳`}
        </Badge>
        {data.target.kind === 'item' && share > 0 && (
          <Badge tone={share === 100 ? 'ok' : 'info'}>{t`배분 합계 ${share}%`}</Badge>
        )}
        <span className="muted">{t`사용 가능 = AVL 승인/조건부 + 협력사 승인 + 유효기간 내`}</span>
      </div>
      {confirm}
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
                <tr
                  key={e.id}
                  className="clickable"
                  onClick={() => {
                    setNotice(null);
                    setPending(null);
                    setData({
                      kind: 'avl_entry',
                      entry: e,
                      canEdit: list.canEdit,
                      canApprove: list.canApprove,
                      opened: true,
                    });
                  }}
                >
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
                  <td className="muted">{validity(e) ?? '-'}</td>
                  {data.canEdit && (
                    <td>
                      <StatusActions
                        entry={e}
                        canApprove={data.canApprove}
                        busy={busy}
                        onPick={(a) => {
                          setNotice(null);
                          setPending({ entry: e, to: a.to, label: a.label, danger: a.danger });
                        }}
                      />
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
