import { msg, t, tr, tx } from '@zaidentia/shared/i18n';
import {
  BOM_STATUS_LABELS,
  BOM_STATUSES,
  BOM_TYPE_LABELS,
  BOM_TYPES,
  type BomStatus,
  type BomType,
  type ProcurementType,
} from '@zaidentia/shared/labels';
import { StrictMode, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { FilterBar, MultiSelect } from '../shared/filters.js';
import { BackToList, rememberList } from '../shared/nav.js';
import { Badge, Field, fmtQty, formatDate, Loading, Pager, ReasonConfirm } from '../shared/ui.js';
import '../shared/styles.css';

interface ItemRef {
  id: string;
  code: string;
  name: string;
  spec: string | null;
  itemTypeLabel: string;
  uom: string;
}
interface Header {
  id: string;
  item: ItemRef;
  bomTypeLabel: string;
  bomType: string;
  revision: string;
  status: BomStatus;
  statusLabel: string;
  baseQty: number;
  description: string | null;
  ecoNo: string | null;
  changeReason: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  releasedAt: string | null;
  updatedAt: string;
}
interface Line {
  id: string;
  lineNo: number;
  component: ItemRef;
  qty: number;
  uom: string;
  scrapPct: number;
  procurement: ProcurementType;
  procurementLabel: string;
  position: string | null;
  remark: string | null;
  hasBom: boolean;
}
interface Revision {
  id: string;
  revision: string;
  status: BomStatus;
  statusLabel: string;
  ecoNo: string | null;
  releasedAt: string | null;
}
interface BomDetail {
  header: Header;
  lines: Line[];
  revisions: Revision[];
}
interface ExRow {
  path: string;
  depth: number;
  lineNo: number;
  component: ItemRef;
  qtyPer: number;
  extendedQty: number;
  uom: string;
  scrapPct: number;
  procurementLabel: string;
  expanded: boolean;
  leaf: boolean;
}
interface Material {
  component: ItemRef;
  totalQty: number;
  uom: string;
  occurrences: number;
}
interface Coverage {
  risk: 'none' | 'single' | 'multi';
  usableCount: number;
  candidateCount: number;
  suppliers: Array<{ name: string; code: string; status: string; sharePct: number | null; usable: boolean }>;
}
interface Usage {
  depth: number;
  parent: ItemRef;
  bomId: string;
  revision: string;
  status: BomStatus;
  statusLabel: string;
  lineNo: number;
  qty: number;
  uom: string;
}
interface Diff {
  item: ItemRef;
  from: { id: string; revision: string; status: string };
  to: { id: string; revision: string; status: string };
  added: Line[];
  removed: Line[];
  changed: Array<{
    component: ItemRef;
    fields: string[];
    before: Record<string, unknown>;
    after: Record<string, unknown>;
  }>;
  unchanged: number;
}

interface BomSummary {
  id: string;
  item: ItemRef;
  bomType: BomType;
  bomTypeLabel: string;
  revision: string;
  status: BomStatus;
  statusLabel: string;
  lineCount: number;
  ecoNo: string | null;
  releasedAt: string | null;
  updatedAt: string;
}
interface BomListQuery {
  q?: string;
  bomType?: BomType;
  statuses?: BomStatus[];
  page: number;
  pageSize: number;
}

type ViewData =
  | {
      kind: 'bom_list';
      page: { items: BomSummary[]; page: number; pageSize: number; total: number };
      query: BomListQuery;
    }
  | { kind: 'bom_detail'; bom: BomDetail; canEdit: boolean; canSeeSuppliers: boolean }
  | {
      kind: 'bom_explosion';
      explosion: { root: Header; qty: number; rows: ExRow[]; materials: Material[]; truncated: boolean };
      canSeeSuppliers: boolean;
    }
  | { kind: 'bom_coverage'; root: Header; qty: number; rows: Array<Material & { coverage: Coverage }> }
  | { kind: 'bom_where_used'; item: ItemRef; usages: Usage[] }
  | { kind: 'bom_compare'; diff: Diff }
  | { kind: 'bom_discarded'; bomId: string };

const STATUS_TONE: Record<BomStatus, 'ok' | 'info' | 'neutral'> = {
  released: 'ok',
  draft: 'info',
  obsolete: 'neutral',
};
const RISK: Record<Coverage['risk'], { tone: 'bad' | 'warn' | 'ok'; label: string }> = {
  none: { tone: 'bad', label: msg('공급처 없음') },
  single: { tone: 'warn', label: msg('단일 공급처') },
  multi: { tone: 'ok', label: msg('복수 공급처') },
};

type Tab = 'structure' | 'explode' | 'coverage' | 'where' | 'compare';

function BomView() {
  const { isConnected, connectError, data, setData, error, setError, call, informModel } =
    useSrmView<ViewData>('bom');
  const [busy, setBusy] = useState(false);
  // The BOM the tabs refer to; kept when switching to analysis results.
  const [ctx, setCtx] = useState<{ header: Header; revisions: Revision[]; canSeeSuppliers: boolean } | null>(
    null,
  );
  const [qty, setQty] = useState(1);

  const current = useMemo(() => {
    if (data?.kind === 'bom_detail')
      return {
        header: data.bom.header,
        revisions: data.bom.revisions,
        canSeeSuppliers: data.canSeeSuppliers,
      };
    if (ctx) return ctx;
    // Opened directly by an analysis tool: take the BOM from its result.
    if (data?.kind === 'bom_explosion')
      return { header: data.explosion.root, revisions: [], canSeeSuppliers: data.canSeeSuppliers };
    if (data?.kind === 'bom_coverage') return { header: data.root, revisions: [], canSeeSuppliers: true };
    return null;
  }, [data, ctx]);

  if (connectError)
    return (
      <div className="app">
        <div className="notice error">{t`호스트 연결 실패: ${connectError.message}`}</div>
      </div>
    );
  if (!isConnected || !data)
    return <div className="app">{error ? <div className="notice error">{error}</div> : <Loading />}</div>;

  async function run(tool: string, args: Record<string, unknown>) {
    setBusy(true);
    try {
      if (current) setCtx(current);
      const next = await call<ViewData>(tool, args);
      setData(next);
      setError(null);
      return next;
    } catch (err) {
      setError(err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`);
      return null;
    } finally {
      setBusy(false);
    }
  }

  if (data.kind === 'bom_list')
    return (
      <main className="app">
        {error && (
          <div className="notice error" role="alert">
            {error}
          </div>
        )}
        <BomList data={data} busy={busy} go={run} />
      </main>
    );

  const back = <BackToList go={run} busy={busy} tool="bom_list" args={{}} />;
  const tab: Tab =
    data.kind === 'bom_explosion'
      ? 'explode'
      : data.kind === 'bom_coverage'
        ? 'coverage'
        : data.kind === 'bom_where_used'
          ? 'where'
          : data.kind === 'bom_compare'
            ? 'compare'
            : 'structure';
  const h = current?.header;
  const previous = current?.revisions.find((r) => r.id !== h?.id && r.status !== 'draft');

  return (
    <main className="app">
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
      {data.kind === 'bom_discarded' && <div className="notice success">{t`작성중 BOM을 삭제했습니다.`}</div>}
      {!h && <div className="row">{back}</div>}
      {h && (
        <>
          <div className="header">
            <div>
              <div className="row">
                <h1 className="title">{h.item.name}</h1>
                <Badge tone={STATUS_TONE[h.status]}>{h.statusLabel}</Badge>
                <span className="tag">
                  {h.bomTypeLabel} · {t`리비전 ${h.revision}`}
                </span>
              </div>
              <p className="subtitle mono">
                {h.item.code}
                {h.item.spec ? ` · ${h.item.spec}` : ''}
              </p>
            </div>
            {back}
          </div>
          <fieldset className="chips" aria-label={t`BOM 화면`}>
            <button
              type="button"
              className="chip"
              aria-pressed={tab === 'structure'}
              disabled={busy}
              onClick={() => void run('bom_get', { bomId: h.id })}
            >
              {t`구성`}
            </button>
            <button
              type="button"
              className="chip"
              aria-pressed={tab === 'explode'}
              disabled={busy || h.status === 'obsolete'}
              onClick={() => void run('bom_explode', { bomId: h.id, qty, maxDepth: 10 })}
            >
              {t`정전개`}
            </button>
            {current?.canSeeSuppliers && (
              <button
                type="button"
                className="chip"
                aria-pressed={tab === 'coverage'}
                disabled={busy}
                onClick={() => void run('bom_sourcing_coverage', { bomId: h.id, qty, maxDepth: 10 })}
              >
                {t`소싱 커버리지`}
              </button>
            )}
            <button
              type="button"
              className="chip"
              aria-pressed={tab === 'where'}
              disabled={busy}
              onClick={() => void run('bom_where_used', { itemId: h.item.id })}
            >
              {t`사용처`}
            </button>
            {previous && (
              <button
                type="button"
                className="chip"
                aria-pressed={tab === 'compare'}
                disabled={busy}
                onClick={() => void run('bom_compare', { fromBomId: previous.id, toBomId: h.id })}
              >
                {t`${previous.revision} 대비 변경`}
              </button>
            )}
          </fieldset>
        </>
      )}

      {data.kind === 'bom_detail' && (
        <Structure
          data={data}
          busy={busy}
          onOpen={(args) => void run('bom_get', args)}
          onRelease={async (reason) => {
            const next = await run('bom_release', { bomId: data.bom.header.id, reason });
            if (next)
              await informModel(
                t`사용자가 ${data.bom.header.item.code} BOM 리비전 ${data.bom.header.revision}을(를) 확정했습니다. 사유: ${reason}`,
              );
          }}
          onDiscard={async () => {
            const next = await run('bom_discard_draft', { bomId: data.bom.header.id });
            if (next) {
              setCtx(null);
              await informModel(
                t`사용자가 ${data.bom.header.item.code} BOM 리비전 ${data.bom.header.revision} 작성본을 삭제했습니다.`,
              );
            }
          }}
        />
      )}
      {(data.kind === 'bom_explosion' || data.kind === 'bom_coverage') && (
        <form
          className="toolbar"
          onSubmit={(e) => {
            e.preventDefault();
            const root = data.kind === 'bom_explosion' ? data.explosion.root : data.root;
            void run(data.kind === 'bom_explosion' ? 'bom_explode' : 'bom_sourcing_coverage', {
              bomId: root.id,
              qty,
              maxDepth: 10,
            });
          }}
        >
          <label className="row">
            <span className="muted">{t`생산 수량`}</span>
            <input
              className="input"
              type="number"
              min={0.000001}
              step="any"
              value={qty}
              onChange={(e) => setQty(Number(e.target.value) || 1)}
              style={{ width: 120 }}
            />
          </label>
          <button type="submit" className="btn" disabled={busy}>
            {t`다시 계산`}
          </button>
        </form>
      )}
      {data.kind === 'bom_explosion' && (
        <Explosion
          ex={data.explosion}
          onOpen={(itemId) => void run('bom_get', { itemId, bomType: data.explosion.root.bomType })}
        />
      )}
      {data.kind === 'bom_coverage' && <CoverageTable rows={data.rows} />}
      {data.kind === 'bom_where_used' && (
        <WhereUsed data={data} onOpen={(bomId) => void run('bom_get', { bomId })} />
      )}
      {data.kind === 'bom_compare' && <Compare diff={data.diff} />}
    </main>
  );
}

function BomList({
  data,
  busy,
  go,
}: {
  data: Extract<ViewData, { kind: 'bom_list' }>;
  busy: boolean;
  go: (tool: string, args: Record<string, unknown>) => unknown;
}) {
  const { page, query } = data;
  const [q, setQ] = useState(query.q ?? '');
  rememberList('bom_list', { ...query, page: page.page, pageSize: page.pageSize });
  // No statuses sent = the server's default (released and draft).
  const statuses: string[] = query.statuses?.length ? query.statuses : ['released', 'draft'];
  const reload = (extra: Partial<BomListQuery>) =>
    go('bom_list', { ...query, pageSize: page.pageSize, page: 1, ...extra });
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`BOM 목록`}</h1>
          <p className="subtitle">{t`모품목별 BOM 리비전입니다. 행을 눌러 구성을 확인하세요.`}</p>
        </div>
      </div>
      <FilterBar>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            void reload({ q: q.trim() || undefined });
          }}
        >
          <input
            className="input search"
            value={q}
            placeholder={t`모품목 코드·이름`}
            aria-label={t`검색어`}
            onChange={(e) => setQ(e.target.value)}
          />
          <button type="submit" className="btn" disabled={busy}>
            {t`검색`}
          </button>
        </form>
        <MultiSelect
          label={t`상태`}
          options={BOM_STATUSES.map((st) => ({ value: st, label: BOM_STATUS_LABELS[st] }))}
          selected={statuses}
          disabled={busy}
          onChange={(values) =>
            void reload({ statuses: values.length ? (values as BomStatus[]) : undefined })
          }
        />
        <MultiSelect
          label={t`BOM 유형`}
          options={BOM_TYPES.map((bt) => ({ value: bt, label: BOM_TYPE_LABELS[bt] }))}
          selected={query.bomType ? [query.bomType] : []}
          disabled={busy}
          onChange={(values) =>
            void reload({ bomType: values.length === 1 ? (values[0] as BomType) : undefined })
          }
        />
      </FilterBar>
      {page.items.length === 0 ? (
        <div className="empty">{t`조건에 맞는 BOM이 없습니다.`}</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t`모품목`}</th>
                <th>{t`BOM 유형`}</th>
                <th>{t`리비전`}</th>
                <th>{t`상태`}</th>
                <th className="num">{t`라인 수`}</th>
                <th>{t`확정일`}</th>
              </tr>
            </thead>
            <tbody>
              {page.items.map((b) => (
                <tr key={b.id} className="clickable" onClick={() => void go('bom_get', { bomId: b.id })}>
                  <td>
                    <strong>{b.item.name}</strong>
                    <div className="mono">{b.item.code}</div>
                  </td>
                  <td>{b.bomTypeLabel}</td>
                  <td className="mono">
                    {b.revision}
                    {b.ecoNo ? <span className="muted"> · {b.ecoNo}</span> : null}
                  </td>
                  <td>
                    <Badge tone={STATUS_TONE[b.status]}>{b.statusLabel}</Badge>
                  </td>
                  <td className="num">{b.lineCount}</td>
                  <td className="muted">{b.releasedAt ? formatDate(b.releasedAt) : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager
        page={page.page}
        shown={page.items.length}
        pageSize={page.pageSize}
        total={page.total}
        busy={busy}
        onPage={(n) => void go('bom_list', { ...query, pageSize: page.pageSize, page: n })}
      />
    </>
  );
}

function Structure({
  data,
  busy,
  onOpen,
  onRelease,
  onDiscard,
}: {
  data: Extract<ViewData, { kind: 'bom_detail' }>;
  busy: boolean;
  onOpen: (args: Record<string, unknown>) => void;
  onRelease: (reason: string) => Promise<void>;
  onDiscard: () => Promise<void>;
}) {
  const { header: h, lines, revisions } = data.bom;
  const [confirm, setConfirm] = useState<'release' | 'discard' | null>(null);
  return (
    <>
      {revisions.length > 1 && (
        <div className="row" style={{ marginBottom: 10 }}>
          <span className="muted">{t`리비전`}</span>
          {revisions.map((r) => (
            <button
              key={r.id}
              type="button"
              className="chip"
              aria-pressed={r.id === h.id}
              disabled={busy}
              onClick={() => onOpen({ bomId: r.id })}
            >
              {r.revision} · {r.statusLabel}
            </button>
          ))}
        </div>
      )}
      {data.canEdit && h.status === 'draft' && !confirm && (
        <div className="row" style={{ marginBottom: 10 }}>
          <button type="button" className="btn primary" disabled={busy} onClick={() => setConfirm('release')}>
            {tx('action')`확정`}
          </button>
          <button type="button" className="btn danger" disabled={busy} onClick={() => setConfirm('discard')}>
            {t`작성본 삭제`}
          </button>
          <span className="muted">{t`라인 수정은 대화로 요청하세요 (예: “20번 라인 수량을 6으로”).`}</span>
        </div>
      )}
      {confirm === 'release' && (
        <ReasonConfirm
          title={t`리비전 ${h.revision} 확정 — 기존 확정본은 폐기됩니다`}
          actionLabel={tx('action')`확정`}
          busy={busy}
          onConfirm={async (reason) => {
            await onRelease(reason);
            setConfirm(null);
          }}
          onCancel={() => setConfirm(null)}
        />
      )}
      {confirm === 'discard' && (
        <div className="confirm">
          <strong>{t`리비전 ${h.revision} 작성본을 삭제할까요?`}</strong>
          <div className="row">
            <button
              type="button"
              className="btn danger"
              disabled={busy}
              onClick={async () => {
                await onDiscard();
                setConfirm(null);
              }}
            >
              {t`삭제`}
            </button>
            <button type="button" className="btn" onClick={() => setConfirm(null)}>
              {tx('action')`취소`}
            </button>
          </div>
        </div>
      )}
      <div className="section">
        <div className="grid">
          <Field label={t`기준수량`}>
            {fmtQty(h.baseQty)} {h.item.uom}
          </Field>
          <Field label={t`적용 기간`}>
            {h.effectiveFrom ? `${h.effectiveFrom} ~ ${h.effectiveTo ?? ''}` : null}
          </Field>
          <Field label="ECO">{h.ecoNo}</Field>
          <Field label={t`변경 사유`}>{h.changeReason}</Field>
          <Field label={t`확정일`}>{h.releasedAt ? formatDate(h.releasedAt) : null}</Field>
          <Field label={t`설명`}>{h.description}</Field>
        </div>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th className="num">{t`라인`}</th>
              <th>{t`구성품`}</th>
              <th>{t`규격`}</th>
              <th className="num">{t`소요량`}</th>
              <th className="num">{t`손실률`}</th>
              <th>{t`조달`}</th>
              <th>{t`위치`}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr
                key={l.id}
                className={l.hasBom ? 'clickable' : undefined}
                onClick={l.hasBom ? () => onOpen({ itemId: l.component.id, bomType: h.bomType }) : undefined}
                title={l.hasBom ? t`하위 BOM 열기` : undefined}
              >
                <td className="num mono">{l.lineNo}</td>
                <td>
                  <strong>{l.component.name}</strong>{' '}
                  {l.hasBom && <span className="tag">{t`하위 BOM ▸`}</span>}
                  <div className="mono">{l.component.code}</div>
                </td>
                <td className="muted">{l.component.spec ?? '-'}</td>
                <td className="num">
                  {fmtQty(l.qty)} {l.uom}
                </td>
                <td className="num">{l.scrapPct ? `${l.scrapPct}%` : '-'}</td>
                <td>
                  <Badge tone={l.procurement === 'make' ? 'info' : 'neutral'}>{l.procurementLabel}</Badge>
                </td>
                <td className="muted">{l.position ?? '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Explosion({
  ex,
  onOpen,
}: {
  ex: Extract<ViewData, { kind: 'bom_explosion' }>['explosion'];
  onOpen: (itemId: string) => void;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const visible = ex.rows.filter((r) => ![...collapsed].some((p) => r.path.startsWith(`${p}.`)));
  return (
    <>
      {ex.truncated && <div className="notice info">{t`행이 많아 일부만 표시합니다.`}</div>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t`레벨 · 구성품`}</th>
              <th className="num">{t`단위당`}</th>
              <th className="num">{t`총소요량`}</th>
              <th>{t`조달`}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => {
              const isCollapsed = collapsed.has(r.path);
              return (
                <tr key={r.path}>
                  <td style={{ paddingLeft: 10 + (r.depth - 1) * 18 }}>
                    {r.expanded ? (
                      <button
                        type="button"
                        className="btn ghost"
                        style={{ padding: '0 6px', minHeight: 0 }}
                        aria-expanded={!isCollapsed}
                        onClick={() => {
                          const next = new Set(collapsed);
                          if (isCollapsed) next.delete(r.path);
                          else next.add(r.path);
                          setCollapsed(next);
                        }}
                      >
                        {isCollapsed ? '▸' : '▾'}
                      </button>
                    ) : (
                      <span style={{ display: 'inline-block', width: 22 }} />
                    )}
                    <span className="mono">L{r.depth}</span>{' '}
                    {r.expanded ? (
                      <button
                        type="button"
                        className="link"
                        title={t`하위 BOM 열기`}
                        onClick={() => onOpen(r.component.id)}
                      >
                        <strong>{r.component.name}</strong>
                      </button>
                    ) : (
                      <strong>{r.component.name}</strong>
                    )}{' '}
                    <span className="mono">{r.component.code}</span>
                  </td>
                  <td className="num">
                    {fmtQty(r.qtyPer)}
                    {r.scrapPct ? <span className="muted"> (+{r.scrapPct}%)</span> : null}
                  </td>
                  <td className="num">
                    <strong>{fmtQty(r.extendedQty)}</strong> {r.uom}
                  </td>
                  <td>
                    <Badge tone={r.leaf ? 'neutral' : 'info'}>{r.procurementLabel}</Badge>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="section">
        <h3>{t`조달 자재 총소요량 (${ex.materials.length}종)`}</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t`자재`}</th>
                <th className="num">{t`총소요량`}</th>
                <th className="num">{t`사용 위치 수`}</th>
              </tr>
            </thead>
            <tbody>
              {ex.materials.map((m) => (
                <tr key={`${m.component.id}|${m.uom}`}>
                  <td>
                    <strong>{m.component.name}</strong> <span className="mono">{m.component.code}</span>
                  </td>
                  <td className="num">
                    {fmtQty(m.totalQty)} {m.uom}
                  </td>
                  <td className="num">{m.occurrences}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function CoverageTable({ rows }: { rows: Array<Material & { coverage: Coverage }> }) {
  const counts = { none: 0, single: 0, multi: 0 };
  for (const r of rows) counts[r.coverage.risk] += 1;
  return (
    <>
      <div className="row" style={{ marginBottom: 10 }}>
        <Badge tone="bad">
          {t`공급처 없음`} {counts.none}
        </Badge>
        <Badge tone="warn">
          {t`단일 공급처`} {counts.single}
        </Badge>
        <Badge tone="ok">
          {t`복수 공급처`} {counts.multi}
        </Badge>
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t`자재`}</th>
              <th className="num">{t`총소요량`}</th>
              <th>{t`리스크`}</th>
              <th>{t`AVL 협력사`}</th>
            </tr>
          </thead>
          <tbody>
            {[...rows]
              .sort((a, b) => a.coverage.usableCount - b.coverage.usableCount)
              .map((r) => (
                <tr key={r.component.id}>
                  <td>
                    <strong>{r.component.name}</strong>
                    <div className="mono">{r.component.code}</div>
                  </td>
                  <td className="num">
                    {fmtQty(r.totalQty)} {r.uom}
                  </td>
                  <td>
                    <Badge tone={RISK[r.coverage.risk].tone}>{tr(RISK[r.coverage.risk].label)}</Badge>
                  </td>
                  <td>
                    {r.coverage.suppliers.length ? (
                      <div className="chips">
                        {r.coverage.suppliers.map((s) => (
                          <span key={s.code} className="tag" title={s.status}>
                            {s.usable ? '✓ ' : ''}
                            {s.name}
                            {s.sharePct != null ? ` ${s.sharePct}%` : ''}
                            {!s.usable ? t` (미승인)` : ''}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="muted">{t`등록된 협력사 없음`}</span>
                    )}
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function WhereUsed({
  data,
  onOpen,
}: {
  data: Extract<ViewData, { kind: 'bom_where_used' }>;
  onOpen: (bomId: string) => void;
}) {
  if (!data.usages.length)
    return <div className="empty">{t`${data.item.name}을(를) 사용하는 BOM이 없습니다.`}</div>;
  return (
    <>
      <h3>
        {data.item.name} <span className="mono">{data.item.code}</span> {t`사용처`}
      </h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{t`레벨`}</th>
              <th>{t`모품목`}</th>
              <th>{t`리비전`}</th>
              <th className="num">{t`소요량`}</th>
            </tr>
          </thead>
          <tbody>
            {data.usages.map((u) => (
              <tr
                key={`${u.depth}-${u.bomId}-${u.lineNo}`}
                className="clickable"
                onClick={() => onOpen(u.bomId)}
              >
                <td className="mono">L{u.depth}</td>
                <td style={{ paddingLeft: 10 + (u.depth - 1) * 18 }}>
                  <strong>{u.parent.name}</strong> <span className="mono">{u.parent.code}</span>
                </td>
                <td>
                  {u.revision} <Badge tone={STATUS_TONE[u.status]}>{u.statusLabel}</Badge>
                </td>
                <td className="num">
                  {fmtQty(u.qty)} {u.uom}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Compare({ diff }: { diff: Diff }) {
  const none = !diff.added.length && !diff.removed.length && !diff.changed.length;
  const LABEL: Record<string, string> = {
    qty: t`소요량`,
    uom: t`단위`,
    scrapPct: t`손실률`,
    procurement: t`조달`,
    lineNo: t`라인`,
  };
  return (
    <>
      <p className="muted">
        {t`리비전 ${diff.from.revision}(${diff.from.status}) → ${diff.to.revision}(${diff.to.status}) · 동일 ${diff.unchanged}개`}
      </p>
      {none && <div className="empty">{t`변경된 구성품이 없습니다.`}</div>}
      {!none && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t`구분`}</th>
                <th>{t`구성품`}</th>
                <th>{t`내용`}</th>
              </tr>
            </thead>
            <tbody>
              {diff.added.map((l) => (
                <tr key={`a${l.id}`}>
                  <td>
                    <Badge tone="ok">{t`추가`}</Badge>
                  </td>
                  <td>
                    <strong>{l.component.name}</strong> <span className="mono">{l.component.code}</span>
                  </td>
                  <td>
                    {fmtQty(l.qty)} {l.uom} · {l.procurementLabel}
                  </td>
                </tr>
              ))}
              {diff.removed.map((l) => (
                <tr key={`r${l.id}`}>
                  <td>
                    <Badge tone="bad">{tx('diff')`삭제`}</Badge>
                  </td>
                  <td>
                    <strong>{l.component.name}</strong> <span className="mono">{l.component.code}</span>
                  </td>
                  <td>
                    {fmtQty(l.qty)} {l.uom}
                  </td>
                </tr>
              ))}
              {diff.changed.map((c) => (
                <tr key={`c${c.component.id}`}>
                  <td>
                    <Badge tone="warn">{t`변경`}</Badge>
                  </td>
                  <td>
                    <strong>{c.component.name}</strong> <span className="mono">{c.component.code}</span>
                  </td>
                  <td>
                    {c.fields
                      .map((f) => `${LABEL[f] ?? f} ${String(c.before[f])} → ${String(c.after[f])}`)
                      .join(', ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BomView />
  </StrictMode>,
);
