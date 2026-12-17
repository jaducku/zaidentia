import { t } from '@zaidentia/shared/i18n';
import { ITEM_TYPE_LABELS, type ItemType } from '@zaidentia/shared/labels';
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { Badge, Field, Loading, Pager } from '../shared/ui.js';
import '../shared/styles.css';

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

const TYPES: ItemType[] = ['raw', 'component', 'semi', 'finished', 'service', 'mro'];

function ItemDetail({ item, onBack }: { item: ItemSummary; onBack?: () => void }) {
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
        {onBack && (
          <button type="button" className="btn ghost" onClick={onBack}>
            {t`← 목록`}
          </button>
        )}
      </div>
      <div className="section">
        <h3>{t`품목 정보`}</h3>
        <div className="grid">
          <Field label={t`규격`}>{item.spec}</Field>
          <Field label={t`단위`}>{item.uom}</Field>
          <Field label={t`품목군`}>{item.categoryName}</Field>
          <Field label={t`도면번호`}>{item.drawingNo}</Field>
          <Field label={t`제조사`}>{item.makerName}</Field>
          <Field label={t`제조사 품번`}>{item.makerPartNo}</Field>
          <Field label={t`상태`}>{item.status}</Field>
        </div>
      </div>
      {attrs.length > 0 && (
        <div className="section">
          <h3>{t`속성`}</h3>
          <div className="grid">
            {attrs.map(([k, v]) => (
              <Field key={k} label={k}>
                {String(v)}
              </Field>
            ))}
          </div>
        </div>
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
        <div className="notice error">{t`호스트 연결 실패: ${connectError.message}`}</div>
      </div>
    );
  if (!isConnected || !data)
    return <div className="app">{error ? <div className="notice error">{error}</div> : <Loading />}</div>;
  if (data.kind === 'item_detail')
    return (
      <main className="app">
        <ItemDetail item={data.item} />
      </main>
    );
  if (selected)
    return (
      <main className="app">
        <ItemDetail item={selected} onBack={() => setSelected(null)} />
      </main>
    );

  const q = query ?? data.query.query ?? '';
  const types = data.query.itemType ?? [];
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
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
      <div className="header">
        <div>
          <h1 className="title">{t`품목`}</h1>
          <p className="subtitle">{t`품목명·코드·규격·도면번호·제조사 품번으로 검색합니다.`}</p>
        </div>
      </div>
      <form
        className="toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          void search({ query: q, itemType: types, page: 1 });
        }}
      >
        <input
          className="input search"
          value={q}
          placeholder={t`품목 검색`}
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="submit" className="btn" disabled={busy}>
          {t`검색`}
        </button>
      </form>
      <fieldset className="chips" aria-label={t`품목유형 필터`}>
        {TYPES.map((type) => (
          <button
            key={type}
            type="button"
            className="chip"
            aria-pressed={types.includes(type)}
            onClick={() =>
              void search({
                query: q,
                itemType: types.includes(type) ? types.filter((x) => x !== type) : [...types, type],
                page: 1,
              })
            }
          >
            {ITEM_TYPE_LABELS[type]}
          </button>
        ))}
      </fieldset>
      {data.items.length === 0 ? (
        <div className="empty">{t`조건에 맞는 품목이 없습니다.`}</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t`코드`}</th>
                <th>{t`품목명`}</th>
                <th>{t`규격`}</th>
                <th>{t`유형`}</th>
                <th>{t`단위`}</th>
                <th>{t`품목군`}</th>
                <th>{t`도면`}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((i) => (
                <tr key={i.id} className="clickable" onClick={() => setSelected(i)}>
                  <td className="mono">{i.code}</td>
                  <td>
                    <strong>{i.name}</strong>
                  </td>
                  <td className="muted">{i.spec ?? '-'}</td>
                  <td>
                    <Badge tone="neutral">{i.itemTypeLabel}</Badge>
                  </td>
                  <td>{i.uom}</td>
                  <td>{i.categoryName ?? <span className="muted">-</span>}</td>
                  <td className="mono">{i.drawingNo ?? '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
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
