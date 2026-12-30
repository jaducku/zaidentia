import { t, tx } from '@zaidentia/shared/i18n';
import { AVL_STATUS_LABELS, AVL_STATUSES, type AvlStatus } from '@zaidentia/shared/labels';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { FilterBar, MultiSelect, SearchBox } from '../shared/filters.js';
import { BackToList, rememberList } from '../shared/nav.js';
import {
  Badge,
  Empty,
  Field,
  fmtQty,
  formatDate,
  Loading,
  Notice,
  Pager,
  ReasonConfirm,
  Section,
  Tag,
} from '../shared/ui.js';
import '../shared/styles.css';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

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
  | { kind: 'supplier'; supplier: { id: string; code: string; name: string } }
  | { kind: 'all' };
type ListData = {
  kind: 'avl_list';
  query: Record<string, unknown>;
  target: Target;
  /** One page of the list. */
  entries: Entry[];
  page?: number;
  pageSize?: number;
  total?: number;
  /** Of every entry of an item, category or supplier, not only the page shown. */
  summary?: { usable: number; sharePct: number };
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
    <div className="flex items-center gap-1">
      {e.status === 'candidate' && e.supplier.status !== 'approved' && (
        <span className="muted whitespace-nowrap">{t`협력사 승인 후 AVL 승인 가능`}</span>
      )}
      {actions(e.status)
        .filter((a) => !a.approve || canApprove)
        .filter((a) => (a.to !== 'approved' && a.to !== 'conditional') || e.supplier.status === 'approved')
        .map((a) => (
          <Button
            variant={a.danger ? 'destructive' : a.to === 'approved' ? 'default' : 'outline'}
            size="sm"
            key={a.to}
            disabled={busy}
            onClick={(ev) => {
              ev.stopPropagation();
              onPick(a);
            }}
          >
            {a.label}
          </Button>
        ))}
    </div>
  );
}

const validity = (e: Entry) =>
  e.validFrom || e.validTo
    ? `${e.validFrom ? formatDate(e.validFrom) : ''} ~ ${e.validTo ? formatDate(e.validTo) : ''}`
    : null;

function targetTitle(target: Target) {
  if (target.kind === 'all') return { title: t`AVL 전체`, sub: t`품목·품목군별 승인 협력사` };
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
  const [q, setQ] = useState('');

  if (connectError)
    return (
      <div className="app">
        <Notice tone="error">{t`호스트 연결 실패: ${connectError.message}`}</Notice>
      </div>
    );
  if (!isConnected || !data)
    return <div className="app">{error ? <Notice tone="error">{error}</Notice> : <Loading />}</div>;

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
        {error && <Notice tone="error">{error}</Notice>}
        {!data.opened && (
          <Notice tone="success">
            {t`AVL 저장: ${e.supplier.name} → ${e.item ? `${e.item.code} ${e.item.name}` : e.category?.name} (${e.statusLabel})`}
          </Notice>
        )}
        {notice && <Notice tone="success">{notice}</Notice>}
        <div className="header">
          <div>
            <div className="row">
              <h1 className="title">{e.supplier.name}</h1>
              <Badge tone={TONE[e.status]}>{e.statusLabel}</Badge>
              {e.usable && <Badge tone="ok">{t`사용 가능`}</Badge>}
              <Tag>AVL</Tag>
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
        <Section title={t`AVL 정보`}>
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
        </Section>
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
  const shownUsable = data.entries.filter((e) => e.usable);
  const usableCount = data.summary?.usable ?? shownUsable.length;
  const share =
    data.summary?.sharePct ??
    shownUsable.reduce((s, e) => s + (e.scope === 'item' ? (e.sharePct ?? 0) : 0), 0);

  rememberList('avl_list', data.query);
  const list = data;
  const all = data.target.kind === 'all';
  const showTarget = data.target.kind === 'supplier' || all;

  return (
    <main className="app">
      {error && <Notice tone="error">{error}</Notice>}
      {notice && <Notice tone="success">{notice}</Notice>}
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{title}</h1>
            <Tag>AVL</Tag>
          </div>
          <p className="subtitle mono">{sub}</p>
        </div>
        {!all && (
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void go('avl_list', {})}>
            {t`AVL 전체`}
          </Button>
        )}
      </div>
      <FilterBar>
        {all && (
          <SearchBox
            value={q}
            onChange={setQ}
            busy={busy}
            placeholder={t`협력사·품목·품목군 검색`}
            onSearch={(value) => void go('avl_list', { ...list.query, q: value || undefined, page: 1 })}
          />
        )}
        <MultiSelect
          label={t`AVL 상태`}
          options={AVL_STATUSES.map((st) => ({ value: st, label: AVL_STATUS_LABELS[st] }))}
          selected={Array.isArray(data.query.status) ? (data.query.status as string[]) : []}
          disabled={busy}
          onChange={(values) =>
            void go('avl_list', { ...list.query, status: values.length ? values : undefined, page: 1 })
          }
        />
      </FilterBar>
      {!all && (
        <div className="row">
          <Badge tone={usableCount === 0 ? 'bad' : usableCount === 1 ? 'warn' : 'ok'}>
            {t`사용 가능 ${usableCount}곳`}
          </Badge>
          {data.target.kind === 'item' && share > 0 && (
            <Badge tone={share === 100 ? 'ok' : 'info'}>{t`배분 합계 ${share}%`}</Badge>
          )}
          <span className="muted">{t`사용 가능 = AVL 승인/조건부 + 협력사 승인 + 유효기간 내`}</span>
        </div>
      )}
      {confirm}
      {data.entries.length === 0 ? (
        <Empty>{t`등록된 AVL이 없습니다. 대화로 “○○ 협력사를 이 품목 AVL에 추가해줘”라고 요청하세요.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`협력사`}</TableHead>
              {showTarget && <TableHead>{t`대상`}</TableHead>}
              <TableHead>{t`AVL 상태`}</TableHead>
              <TableHead className="num">{t`우선순위`}</TableHead>
              <TableHead className="num">{t`배분`}</TableHead>
              <TableHead className="num">{t`리드타임`}</TableHead>
              <TableHead className="num">MOQ</TableHead>
              <TableHead>{t`협력사 품번`}</TableHead>
              <TableHead>{t`유효기간`}</TableHead>
              {data.canEdit && !all && <TableHead />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.entries.map((e) => (
              <TableRow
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
                <TableCell>
                  <strong>{e.supplier.name}</strong>
                  <div className="muted text-xs">
                    <span className="mono whitespace-nowrap">{e.supplier.code}</span> ·{' '}
                    {t`협력사 ${e.supplier.statusLabel}`}
                  </div>
                </TableCell>
                {showTarget && (
                  <TableCell>
                    {e.item ? (
                      <>
                        {e.item.name}
                        <div className="mono muted text-xs whitespace-nowrap">{e.item.code}</div>
                      </>
                    ) : (
                      t`품목군 ${e.category?.name}`
                    )}
                  </TableCell>
                )}
                <TableCell>
                  <div className="flex flex-wrap items-center gap-1">
                    <Badge tone={TONE[e.status]}>{e.statusLabel}</Badge>
                    {e.usable && <Badge tone="ok">{t`사용 가능`}</Badge>}
                    {e.scope === 'category' && data.target.kind === 'item' && (
                      <Tag title={t`품목군 AVL에서 상속`}>{t`품목군`}</Tag>
                    )}
                  </div>
                  {e.statusReason && <div className="muted text-xs">{e.statusReason}</div>}
                </TableCell>
                <TableCell className="num">{e.priority}</TableCell>
                <TableCell className="num">{e.sharePct != null ? `${e.sharePct}%` : '-'}</TableCell>
                <TableCell className="num">{e.leadTimeDays != null ? t`${e.leadTimeDays}일` : '-'}</TableCell>
                <TableCell className="num">{e.moq != null ? fmtQty(e.moq) : '-'}</TableCell>
                <TableCell className="mono whitespace-normal">{e.supplierPartNo ?? '-'}</TableCell>
                <TableCell className="muted">{validity(e) ?? '-'}</TableCell>
                {data.canEdit && !all && (
                  <TableCell>
                    <StatusActions
                      entry={e}
                      canApprove={data.canApprove}
                      busy={busy}
                      onPick={(a) => {
                        setNotice(null);
                        setPending({ entry: e, to: a.to, label: a.label, danger: a.danger });
                      }}
                    />
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {data.page && data.pageSize && (all || (data.total ?? 0) > data.pageSize) && (
        <Pager
          page={data.page}
          pageSize={data.pageSize}
          total={data.total ?? data.entries.length}
          busy={busy}
          onPage={(p) => void go('avl_list', { ...list.query, page: p })}
        />
      )}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AvlView />
  </StrictMode>,
);
