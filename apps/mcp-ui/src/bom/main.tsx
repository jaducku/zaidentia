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
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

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
        <Notice tone="error">{t`호스트 연결 실패: ${connectError.message}`}</Notice>
      </div>
    );
  if (!isConnected || !data)
    return <div className="app">{error ? <Notice tone="error">{error}</Notice> : <Loading />}</div>;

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
        {error && <Notice tone="error">{error}</Notice>}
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
      {error && <Notice tone="error">{error}</Notice>}
      {data.kind === 'bom_discarded' && <Notice tone="success">{t`작성중 BOM을 삭제했습니다.`}</Notice>}
      {!h && <div className="row">{back}</div>}
      {h && (
        <>
          <div className="header">
            <div>
              <div className="row">
                <h1 className="title">{h.item.name}</h1>
                <Badge tone={STATUS_TONE[h.status]}>{h.statusLabel}</Badge>
                <Tag>
                  {h.bomTypeLabel} · {t`리비전 ${h.revision}`}
                </Tag>
              </div>
              <p className="subtitle mono">
                {h.item.code}
                {h.item.spec ? ` · ${h.item.spec}` : ''}
              </p>
            </div>
            {back}
          </div>
          <Tabs
            value={tab}
            activationMode="manual"
            onValueChange={(v) => {
              if (v === 'structure') void run('bom_get', { bomId: h.id });
              else if (v === 'explode') void run('bom_explode', { bomId: h.id, qty, maxDepth: 10 });
              else if (v === 'coverage')
                void run('bom_sourcing_coverage', { bomId: h.id, qty, maxDepth: 10 });
              else if (v === 'where') void run('bom_where_used', { itemId: h.item.id });
              else if (v === 'compare' && previous)
                void run('bom_compare', { fromBomId: previous.id, toBomId: h.id });
            }}
          >
            <TabsList aria-label={t`BOM 화면`}>
              <TabsTrigger value="structure" disabled={busy}>
                {t`구성`}
              </TabsTrigger>
              <TabsTrigger value="explode" disabled={busy || h.status === 'obsolete'}>
                {t`정전개`}
              </TabsTrigger>
              {current?.canSeeSuppliers && (
                <TabsTrigger value="coverage" disabled={busy}>
                  {t`소싱 커버리지`}
                </TabsTrigger>
              )}
              <TabsTrigger value="where" disabled={busy}>
                {t`사용처`}
              </TabsTrigger>
              {previous && (
                <TabsTrigger value="compare" disabled={busy}>
                  {t`${previous.revision} 대비 변경`}
                </TabsTrigger>
              )}
            </TabsList>
          </Tabs>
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
            <Input
              className="h-8"
              type="number"
              min={0.000001}
              step="any"
              value={qty}
              onChange={(e) => setQty(Number(e.target.value) || 1)}
              style={{ width: 120 }}
            />
          </label>
          <Button variant="outline" size="sm" type="submit" disabled={busy}>
            {t`다시 계산`}
          </Button>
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
        <SearchBox
          value={q}
          onChange={setQ}
          onSearch={(v) => void reload({ q: v || undefined })}
          placeholder={t`모품목 코드·이름`}
          busy={busy}
        />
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
        <Empty>{t`조건에 맞는 BOM이 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`모품목`}</TableHead>
              <TableHead>{t`BOM 유형`}</TableHead>
              <TableHead>{t`리비전`}</TableHead>
              <TableHead>{t`상태`}</TableHead>
              <TableHead className="num">{t`라인 수`}</TableHead>
              <TableHead>{t`확정일`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((b) => (
              <TableRow key={b.id} className="clickable" onClick={() => void go('bom_get', { bomId: b.id })}>
                <TableCell>
                  <strong>{b.item.name}</strong>
                  <div className="mono">{b.item.code}</div>
                </TableCell>
                <TableCell>{b.bomTypeLabel}</TableCell>
                <TableCell className="mono">
                  {b.revision}
                  {b.ecoNo ? <span className="muted"> · {b.ecoNo}</span> : null}
                </TableCell>
                <TableCell>
                  <Badge tone={STATUS_TONE[b.status]}>{b.statusLabel}</Badge>
                </TableCell>
                <TableCell className="num">{b.lineCount}</TableCell>
                <TableCell className="muted">{b.releasedAt ? formatDate(b.releasedAt) : '-'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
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
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground text-sm">{t`리비전`}</span>
          <Tabs value={h.id} activationMode="manual" onValueChange={(id) => onOpen({ bomId: id })}>
            <TabsList aria-label={t`리비전`}>
              {revisions.map((r) => (
                <TabsTrigger key={r.id} value={r.id} disabled={busy}>
                  {r.revision} · {r.statusLabel}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>
      )}
      {data.canEdit && h.status === 'draft' && !confirm && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={busy} onClick={() => setConfirm('release')}>
            {tx('action')`확정`}
          </Button>
          <Button variant="destructive" size="sm" disabled={busy} onClick={() => setConfirm('discard')}>
            {t`작성본 삭제`}
          </Button>
          <span className="text-muted-foreground text-sm">
            {t`라인 수정은 대화로 요청하세요 (예: “20번 라인 수량을 6으로”).`}
          </span>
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
        <div className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs">
          <strong>{t`리비전 ${h.revision} 작성본을 삭제할까요?`}</strong>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={async () => {
                await onDiscard();
                setConfirm(null);
              }}
            >
              {t`삭제`}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setConfirm(null)}>
              {tx('action')`취소`}
            </Button>
          </div>
        </div>
      )}
      <Section>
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
      </Section>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="num">{t`라인`}</TableHead>
            <TableHead>{t`구성품`}</TableHead>
            <TableHead>{t`규격`}</TableHead>
            <TableHead className="num">{t`소요량`}</TableHead>
            <TableHead className="num">{t`손실률`}</TableHead>
            <TableHead>{t`조달`}</TableHead>
            <TableHead>{t`위치`}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {lines.map((l) => (
            <TableRow
              key={l.id}
              className={l.hasBom ? 'clickable' : undefined}
              onClick={l.hasBom ? () => onOpen({ itemId: l.component.id, bomType: h.bomType }) : undefined}
              title={l.hasBom ? t`하위 BOM 열기` : undefined}
            >
              <TableCell className="num mono">{l.lineNo}</TableCell>
              <TableCell>
                <strong>{l.component.name}</strong> {l.hasBom && <Tag>{t`하위 BOM ▸`}</Tag>}
                <div className="mono">{l.component.code}</div>
              </TableCell>
              <TableCell className="muted">{l.component.spec ?? '-'}</TableCell>
              <TableCell className="num">
                {fmtQty(l.qty)} {l.uom}
              </TableCell>
              <TableCell className="num">{l.scrapPct ? `${l.scrapPct}%` : '-'}</TableCell>
              <TableCell>
                <Badge tone={l.procurement === 'make' ? 'info' : 'neutral'}>{l.procurementLabel}</Badge>
              </TableCell>
              <TableCell className="muted">{l.position ?? '-'}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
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
      {ex.truncated && <Notice tone="info">{t`행이 많아 일부만 표시합니다.`}</Notice>}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t`레벨 · 구성품`}</TableHead>
            <TableHead className="num">{t`단위당`}</TableHead>
            <TableHead className="num">{t`총소요량`}</TableHead>
            <TableHead>{t`조달`}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {visible.map((r) => {
            const isCollapsed = collapsed.has(r.path);
            return (
              <TableRow key={r.path}>
                <TableCell style={{ paddingLeft: 10 + (r.depth - 1) * 18 }}>
                  {r.expanded ? (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="mr-1 size-6"
                      aria-label={isCollapsed ? t`펼치기` : t`접기`}
                      aria-expanded={!isCollapsed}
                      onClick={() => {
                        const next = new Set(collapsed);
                        if (isCollapsed) next.delete(r.path);
                        else next.add(r.path);
                        setCollapsed(next);
                      }}
                    >
                      {isCollapsed ? <ChevronRight /> : <ChevronDown />}
                    </Button>
                  ) : (
                    <span className="mr-1 inline-block w-6" />
                  )}
                  <span className="mono">L{r.depth}</span>{' '}
                  {r.expanded ? (
                    <Button
                      variant="link"
                      className="h-auto p-0 font-semibold"
                      title={t`하위 BOM 열기`}
                      onClick={() => onOpen(r.component.id)}
                    >
                      {r.component.name}
                    </Button>
                  ) : (
                    <strong>{r.component.name}</strong>
                  )}{' '}
                  <span className="mono">{r.component.code}</span>
                </TableCell>
                <TableCell className="num">
                  {fmtQty(r.qtyPer)}
                  {r.scrapPct ? <span className="muted"> (+{r.scrapPct}%)</span> : null}
                </TableCell>
                <TableCell className="num">
                  <strong>{fmtQty(r.extendedQty)}</strong> {r.uom}
                </TableCell>
                <TableCell>
                  <Badge tone={r.leaf ? 'neutral' : 'info'}>{r.procurementLabel}</Badge>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <Section title={t`조달 자재 총소요량 (${ex.materials.length}종)`}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`자재`}</TableHead>
              <TableHead className="num">{t`총소요량`}</TableHead>
              <TableHead className="num">{t`사용 위치 수`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {ex.materials.map((m) => (
              <TableRow key={`${m.component.id}|${m.uom}`}>
                <TableCell>
                  <strong>{m.component.name}</strong> <span className="mono">{m.component.code}</span>
                </TableCell>
                <TableCell className="num">
                  {fmtQty(m.totalQty)} {m.uom}
                </TableCell>
                <TableCell className="num">{m.occurrences}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>
    </>
  );
}

function CoverageTable({ rows }: { rows: Array<Material & { coverage: Coverage }> }) {
  const counts = { none: 0, single: 0, multi: 0 };
  for (const r of rows) counts[r.coverage.risk] += 1;
  return (
    <>
      <div className="flex flex-wrap gap-2">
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
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t`자재`}</TableHead>
            <TableHead className="num">{t`총소요량`}</TableHead>
            <TableHead>{t`리스크`}</TableHead>
            <TableHead>{t`AVL 협력사`}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {[...rows]
            .sort((a, b) => a.coverage.usableCount - b.coverage.usableCount)
            .map((r) => (
              <TableRow key={r.component.id}>
                <TableCell>
                  <strong>{r.component.name}</strong>
                  <div className="mono">{r.component.code}</div>
                </TableCell>
                <TableCell className="num">
                  {fmtQty(r.totalQty)} {r.uom}
                </TableCell>
                <TableCell>
                  <Badge tone={RISK[r.coverage.risk].tone}>{tr(RISK[r.coverage.risk].label)}</Badge>
                </TableCell>
                <TableCell>
                  {r.coverage.suppliers.length ? (
                    <div className="flex flex-wrap gap-1">
                      {r.coverage.suppliers.map((s) => (
                        <Tag key={s.code} title={s.status}>
                          {s.usable ? '✓ ' : ''}
                          {s.name}
                          {s.sharePct != null ? ` ${s.sharePct}%` : ''}
                          {!s.usable ? t` (미승인)` : ''}
                        </Tag>
                      ))}
                    </div>
                  ) : (
                    <span className="muted">{t`등록된 협력사 없음`}</span>
                  )}
                </TableCell>
              </TableRow>
            ))}
        </TableBody>
      </Table>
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
  if (!data.usages.length) return <Empty>{t`${data.item.name}을(를) 사용하는 BOM이 없습니다.`}</Empty>;
  return (
    <>
      <h3>
        {data.item.name} <span className="mono">{data.item.code}</span> {t`사용처`}
      </h3>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t`레벨`}</TableHead>
            <TableHead>{t`모품목`}</TableHead>
            <TableHead>{t`리비전`}</TableHead>
            <TableHead className="num">{t`소요량`}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {data.usages.map((u) => (
            <TableRow
              key={`${u.depth}-${u.bomId}-${u.lineNo}`}
              className="clickable"
              onClick={() => onOpen(u.bomId)}
            >
              <TableCell className="mono">L{u.depth}</TableCell>
              <TableCell style={{ paddingLeft: 10 + (u.depth - 1) * 18 }}>
                <strong>{u.parent.name}</strong> <span className="mono">{u.parent.code}</span>
              </TableCell>
              <TableCell>
                {u.revision} <Badge tone={STATUS_TONE[u.status]}>{u.statusLabel}</Badge>
              </TableCell>
              <TableCell className="num">
                {fmtQty(u.qty)} {u.uom}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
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
      {none && <Empty>{t`변경된 구성품이 없습니다.`}</Empty>}
      {!none && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`구분`}</TableHead>
              <TableHead>{t`구성품`}</TableHead>
              <TableHead>{t`내용`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {diff.added.map((l) => (
              <TableRow key={`a${l.id}`}>
                <TableCell>
                  <Badge tone="ok">{t`추가`}</Badge>
                </TableCell>
                <TableCell>
                  <strong>{l.component.name}</strong> <span className="mono">{l.component.code}</span>
                </TableCell>
                <TableCell>
                  {fmtQty(l.qty)} {l.uom} · {l.procurementLabel}
                </TableCell>
              </TableRow>
            ))}
            {diff.removed.map((l) => (
              <TableRow key={`r${l.id}`}>
                <TableCell>
                  <Badge tone="bad">{tx('diff')`삭제`}</Badge>
                </TableCell>
                <TableCell>
                  <strong>{l.component.name}</strong> <span className="mono">{l.component.code}</span>
                </TableCell>
                <TableCell>
                  {fmtQty(l.qty)} {l.uom}
                </TableCell>
              </TableRow>
            ))}
            {diff.changed.map((c) => (
              <TableRow key={`c${c.component.id}`}>
                <TableCell>
                  <Badge tone="warn">{t`변경`}</Badge>
                </TableCell>
                <TableCell>
                  <strong>{c.component.name}</strong> <span className="mono">{c.component.code}</span>
                </TableCell>
                <TableCell>
                  {c.fields
                    .map((f) => `${LABEL[f] ?? f} ${String(c.before[f])} → ${String(c.after[f])}`)
                    .join(', ')}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BomView />
  </StrictMode>,
);
