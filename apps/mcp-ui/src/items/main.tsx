import { t } from '@zaidentia/shared/i18n';
import { ITEM_TYPE_LABELS, ITEM_TYPES, type ItemType } from '@zaidentia/shared/labels';
import { type ReactNode, StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { FilterBar, MultiSelect, SearchBox } from '../shared/filters.js';
import { BackToList, rememberList } from '../shared/nav.js';
import { Badge, Empty, Field, Loading, Notice, Pager, Section } from '../shared/ui.js';
import '../shared/styles.css';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

interface ItemSummary {
  id: string;
  code: string;
  name: string;
  spec: string | null;
  itemType: ItemType;
  itemTypeLabel: string;
  uom: string;
  categoryName: string | null;
  status: string;
  drawingNo: string | null;
  makerName: string | null;
  makerPartNo: string | null;
  attributes?: Record<string, unknown>;
}
type ListData = {
  kind: 'item_list';
  query: { query?: string; itemType?: ItemType[]; page: number; pageSize: number };
  items: ItemSummary[];
  page: number;
  pageSize: number;
  total: number;
};
type DetailData = { kind: 'item_detail'; item: ItemSummary };
type ViewData = ListData | DetailData;

function ItemDetail({ item, back }: { item: ItemSummary; back: ReactNode }) {
  const attrs = Object.entries(item.attributes ?? {});
  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{item.name}</h1>
            <Badge tone="neutral">{item.itemTypeLabel}</Badge>
          </div>
          <p className="subtitle mono">{item.code}</p>
        </div>
        {back}
      </div>
      <Section title={t`품목 정보`}>
        <div className="grid">
          <Field label={t`규격`}>{item.spec}</Field>
          <Field label={t`단위`}>{item.uom}</Field>
          <Field label={t`품목군`}>{item.categoryName}</Field>
          <Field label={t`도면번호`}>{item.drawingNo}</Field>
          <Field label={t`제조사`}>{item.makerName}</Field>
          <Field label={t`제조사 품번`}>{item.makerPartNo}</Field>
          <Field label={t`상태`}>{item.status}</Field>
        </div>
      </Section>
      {attrs.length > 0 && (
        <Section title={t`속성`}>
          <div className="grid">
            {attrs.map(([k, v]) => (
              <Field key={k} label={k}>
                {String(v)}
              </Field>
            ))}
          </div>
        </Section>
      )}
    </>
  );
}

function ItemsView() {
  const { isConnected, connectError, data, setData, error, setError, call } = useSrmView<ViewData>('items');
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [selected, setSelected] = useState<ItemSummary | null>(null);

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
      setSelected(null);
      setQuery(null);
      setError(null);
    } catch (err) {
      setError(err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`);
    } finally {
      setBusy(false);
    }
  };

  if (data.kind === 'item_detail')
    return (
      <main className="app">
        {error && <Notice tone="error">{error}</Notice>}
        <ItemDetail item={data.item} back={<BackToList go={go} busy={busy} tool="item_search" args={{}} />} />
      </main>
    );
  if (selected)
    return (
      <main className="app">
        <ItemDetail
          item={selected}
          back={
            <Button variant="ghost" size="sm" onClick={() => setSelected(null)}>
              {t`목록`}
            </Button>
          }
        />
      </main>
    );

  const q = query ?? data.query.query ?? '';
  const types = data.query.itemType ?? [];
  rememberList('item_search', { ...data.query, page: data.page, pageSize: data.pageSize });
  const search = async (next: { query?: string; itemType?: ItemType[]; page: number }) => {
    setBusy(true);
    try {
      setData(await call<ListData>('item_search', { ...next, pageSize: data.pageSize }));
      setError(null);
    } catch (err) {
      setError(err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="app">
      {error && <Notice tone="error">{error}</Notice>}
      <div className="header">
        <div>
          <h1 className="title">{t`품목`}</h1>
          <p className="subtitle">{t`품목명·코드·규격·도면번호·제조사 품번으로 검색합니다.`}</p>
        </div>
      </div>
      <FilterBar>
        <SearchBox
          value={q}
          onChange={setQuery}
          onSearch={(v) => void search({ query: v, itemType: types, page: 1 })}
          placeholder={t`품목 검색`}
          busy={busy}
        />
        <MultiSelect
          label={t`유형`}
          options={ITEM_TYPES.map((type) => ({ value: type, label: ITEM_TYPE_LABELS[type] }))}
          selected={types}
          disabled={busy}
          onChange={(values) => void search({ query: q, itemType: values as ItemType[], page: 1 })}
        />
      </FilterBar>
      {data.items.length === 0 ? (
        <Empty>{t`조건에 맞는 품목이 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`코드`}</TableHead>
              <TableHead>{t`품목명`}</TableHead>
              <TableHead>{t`규격`}</TableHead>
              <TableHead>{t`유형`}</TableHead>
              <TableHead>{t`단위`}</TableHead>
              <TableHead>{t`품목군`}</TableHead>
              <TableHead>{t`도면`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.items.map((i) => (
              <TableRow key={i.id} className="clickable" onClick={() => setSelected(i)}>
                <TableCell className="mono">{i.code}</TableCell>
                <TableCell>
                  <strong>{i.name}</strong>
                </TableCell>
                <TableCell className="muted">{i.spec ?? '-'}</TableCell>
                <TableCell>
                  <Badge tone="neutral">{i.itemTypeLabel}</Badge>
                </TableCell>
                <TableCell>{i.uom}</TableCell>
                <TableCell>{i.categoryName ?? <span className="muted">-</span>}</TableCell>
                <TableCell className="mono">{i.drawingNo ?? '-'}</TableCell>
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
        onPage={(p) => void search({ query: q, itemType: types, page: p })}
      />
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ItemsView />
  </StrictMode>,
);
