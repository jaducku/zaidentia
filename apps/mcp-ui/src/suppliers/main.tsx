import { t, tx } from '@zaidentia/shared/i18n';
import { SUPPLIER_STATUS_LABELS, type SupplierStatus } from '@zaidentia/shared/labels';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { FilterBar, MultiSelect, SearchBox } from '../shared/filters.js';
import { BackToList, rememberList } from '../shared/nav.js';
import {
  Badge,
  Empty,
  Field,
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

interface SupplierSummary {
  id: string;
  code: string;
  name: string;
  bizRegNo: string;
  status: SupplierStatus;
  statusLabel: string;
  grade: string | null;
  country: string;
  ceoName: string | null;
  updatedAt: string;
}
interface SupplierDetail extends SupplierSummary {
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  currency: string;
  memo: string | null;
  createdAt: string;
  contacts: Array<{
    id: string;
    name: string;
    email: string | null;
    phone: string | null;
    title: string | null;
    isPrimary: boolean;
  }>;
  categories: Array<{ id: string; code: string; name: string }>;
}
type ListData = {
  kind: 'supplier_list';
  query: { query?: string; status?: SupplierStatus[]; page: number; pageSize: number };
  items: SupplierSummary[];
  page: number;
  pageSize: number;
  total: number;
};
type DetailData = {
  kind: 'supplier_detail';
  supplier: SupplierDetail;
  canApprove: boolean;
  canEdit: boolean;
};
type ViewData = ListData | DetailData;

const STATUS_TONE: Record<SupplierStatus, 'ok' | 'warn' | 'bad' | 'info' | 'neutral'> = {
  prospect: 'neutral',
  pending: 'info',
  approved: 'ok',
  suspended: 'warn',
  blocked: 'bad',
};

/** Actions offered per status; approvals need supplier:approve (enforced again on the server). */
function actionsFor(
  status: SupplierStatus,
): Array<{ to: SupplierStatus; label: string; approve: boolean; danger?: boolean }> {
  const all: Record<
    SupplierStatus,
    Array<{ to: SupplierStatus; label: string; approve: boolean; danger?: boolean }>
  > = {
    prospect: [
      { to: 'pending', label: t`심사 요청`, approve: false },
      { to: 'blocked', label: t`거래불가 지정`, approve: true, danger: true },
    ],
    pending: [
      { to: 'approved', label: tx('action')`승인`, approve: true },
      { to: 'prospect', label: tx('action')`반려`, approve: false },
      { to: 'blocked', label: t`거래불가 지정`, approve: true, danger: true },
    ],
    approved: [
      { to: 'suspended', label: tx('action')`거래정지`, approve: true, danger: true },
      { to: 'blocked', label: t`거래불가 지정`, approve: true, danger: true },
    ],
    suspended: [
      { to: 'approved', label: t`거래 재개`, approve: true },
      { to: 'blocked', label: t`거래불가 지정`, approve: true, danger: true },
    ],
    blocked: [{ to: 'prospect', label: t`잠재로 복원`, approve: true }],
  };
  return all[status];
}

const FILTERS: SupplierStatus[] = ['approved', 'pending', 'prospect', 'suspended', 'blocked'];

function SupplierList({
  data,
  onOpen,
  onSearch,
  busy,
}: {
  data: ListData;
  onOpen: (id: string) => void;
  onSearch: (q: { query?: string; status?: SupplierStatus[]; page: number }) => void;
  busy: boolean;
}) {
  const [query, setQuery] = useState(data.query.query ?? '');
  const status = data.query.status ?? [];
  rememberList('supplier_search', { ...data.query, page: data.page, pageSize: data.pageSize });

  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`협력사`}</h1>
          <p className="subtitle">{t`이름·코드·사업자번호로 검색하고 행을 눌러 상세를 확인하세요.`}</p>
        </div>
      </div>
      <FilterBar>
        <SearchBox
          value={query}
          onChange={setQuery}
          onSearch={(v) => onSearch({ query: v, status, page: 1 })}
          placeholder={t`협력사 검색`}
          busy={busy}
        />
        <MultiSelect
          label={t`상태`}
          options={FILTERS.map((s) => ({ value: s, label: SUPPLIER_STATUS_LABELS[s] }))}
          selected={status}
          disabled={busy}
          onChange={(values) => onSearch({ query, status: values as SupplierStatus[], page: 1 })}
        />
      </FilterBar>
      {data.items.length === 0 ? (
        <Empty>{t`조건에 맞는 협력사가 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`협력사`}</TableHead>
              <TableHead>{t`코드`}</TableHead>
              <TableHead>{t`사업자번호`}</TableHead>
              <TableHead>{t`대표자`}</TableHead>
              <TableHead>{t`등급`}</TableHead>
              <TableHead>{t`상태`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.items.map((s) => (
              <TableRow key={s.id} className="clickable" onClick={() => onOpen(s.id)}>
                <TableCell>
                  <strong>{s.name}</strong>
                </TableCell>
                <TableCell className="mono">{s.code}</TableCell>
                <TableCell className="mono">{s.bizRegNo}</TableCell>
                <TableCell>{s.ceoName ?? <span className="muted">-</span>}</TableCell>
                <TableCell>{s.grade ?? <span className="muted">-</span>}</TableCell>
                <TableCell>
                  <Badge tone={STATUS_TONE[s.status]}>{s.statusLabel}</Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Pager
        page={data.page}
        shown={data.items.length}
        pageSize={data.pageSize}
        total={data.total}
        busy={busy}
        onPage={(p) => onSearch({ query, status, page: p })}
      />
    </>
  );
}

function SupplierDetailView({
  data,
  go,
  onStatus,
  busy,
}: {
  data: DetailData;
  go: (tool: string, args: Record<string, unknown>) => unknown;
  onStatus: (to: SupplierStatus, reason: string) => Promise<void>;
  busy: boolean;
}) {
  const s = data.supplier;
  const [pending, setPending] = useState<{ to: SupplierStatus; label: string } | null>(null);
  const actions = actionsFor(s.status).filter((a) => (a.approve ? data.canApprove : data.canEdit));

  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{s.name}</h1>
            <Badge tone={STATUS_TONE[s.status]}>{s.statusLabel}</Badge>
            {s.grade && <Tag>{t`등급 ${s.grade}`}</Tag>}
          </div>
          <p className="subtitle">
            <span className="mono">{s.code}</span> · {t`사업자번호`}{' '}
            <span className="mono">{s.bizRegNo}</span>
          </p>
        </div>
        <BackToList go={go} busy={busy} tool="supplier_search" args={{}} />
      </div>

      {actions.length > 0 && !pending && (
        <div className="row">
          {actions.map((a) => (
            <Button
              variant={a.danger ? 'destructive' : a.to === 'approved' ? 'default' : 'outline'}
              size="sm"
              key={a.to}
              disabled={busy}
              onClick={() => setPending({ to: a.to, label: a.label })}
            >
              {a.label}
            </Button>
          ))}
        </div>
      )}
      {pending && (
        <ReasonConfirm
          title={`${s.name} · ${pending.label}`}
          actionLabel={t`${pending.label} 확정`}
          busy={busy}
          onConfirm={async (reason) => {
            await onStatus(pending.to, reason);
            setPending(null);
          }}
          onCancel={() => setPending(null)}
        />
      )}

      <Section title={t`기본 정보`}>
        <div className="grid">
          <Field label={t`대표자`}>{s.ceoName}</Field>
          <Field label={t`국가 / 통화`}>
            {s.country} / {s.currency}
          </Field>
          <Field label={t`전화`}>{s.phone}</Field>
          <Field label={t`이메일`}>{s.email}</Field>
          <Field label={t`웹사이트`}>{s.website}</Field>
          <Field label={t`등록일`}>{formatDate(s.createdAt)}</Field>
          <Field label={t`주소`}>{s.address}</Field>
        </div>
      </Section>
      <Section title={t`공급 가능 품목군`}>
        {s.categories.length ? (
          <div className="flex flex-wrap gap-1.5">
            {s.categories.map((c) => (
              <Tag key={c.id}>{c.name}</Tag>
            ))}
          </div>
        ) : (
          <span className="muted">{t`지정된 품목군이 없습니다.`}</span>
        )}
      </Section>
      <Section title={t`담당자`}>
        {s.contacts.length ? (
          <ul className="list">
            {s.contacts.map((c) => (
              <li key={c.id}>
                <strong>{c.name}</strong>
                {c.title && <span className="muted">{c.title}</span>}
                {c.isPrimary && <Badge tone="info">{t`주담당`}</Badge>}
                <span className="muted">{[c.email, c.phone].filter(Boolean).join(' · ')}</span>
              </li>
            ))}
          </ul>
        ) : (
          <span className="muted">{t`등록된 담당자가 없습니다.`}</span>
        )}
      </Section>
      {s.memo && (
        <Section title={t`메모`}>
          <div className="whitespace-pre-wrap">{s.memo}</div>
        </Section>
      )}
    </>
  );
}

function SuppliersView() {
  const { isConnected, connectError, data, setData, error, setError, call, informModel } =
    useSrmView<ViewData>('suppliers');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setNotice(null);
    try {
      await fn();
      setError(null);
    } catch (err) {
      setError(err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`);
    } finally {
      setBusy(false);
    }
  };

  if (connectError)
    return (
      <div className="app">
        <Notice tone="error">{t`호스트 연결 실패: ${connectError.message}`}</Notice>
      </div>
    );
  if (!isConnected || !data)
    return <div className="app">{error ? <Notice tone="error">{error}</Notice> : <Loading />}</div>;

  return (
    <main className="app">
      {error && <Notice tone="error">{error}</Notice>}
      {notice && <Notice tone="success">{notice}</Notice>}
      {data.kind === 'supplier_list' ? (
        <SupplierList
          data={data}
          busy={busy}
          onSearch={(q) =>
            run(async () => {
              const next = await call<ListData>('supplier_search', { ...q, pageSize: data.pageSize });
              setData(next);
            })
          }
          onOpen={(id) =>
            run(async () => {
              setData(await call<DetailData>('supplier_get', { id }));
            })
          }
        />
      ) : (
        <SupplierDetailView
          data={data}
          busy={busy}
          go={(tool, args) =>
            run(async () => {
              setData(await call<ViewData>(tool, args));
            })
          }
          onStatus={(to, reason) =>
            run(async () => {
              const next = await call<DetailData>('supplier_change_status', {
                id: data.supplier.id,
                status: to,
                reason,
              });
              setData(next);
              setNotice(t`상태가 ${next.supplier.statusLabel}(으)로 변경되었습니다.`);
              await informModel(
                t`사용자가 화면에서 협력사 ${next.supplier.name}(${next.supplier.code})의 상태를 ${next.supplier.statusLabel}(으)로 변경했습니다. 사유: ${reason}`,
              );
            })
          }
        />
      )}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SuppliersView />
  </StrictMode>,
);
