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
import { type ReactNode, StrictMode, useEffect, useMemo, useRef, useState } from 'react';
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
import { ChevronRight, ChevronsDownUp, ChevronsUpDown } from 'lucide-react';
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
/** The released BOM of a component, shown under its line. */
interface SubBom {
  bomId: string;
  revision: string;
  baseQty: number;
  lines: Line[];
}
type SubBoms = Record<string, SubBom>;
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
  | {
      kind: 'bom_detail';
      bom: BomDetail;
      canEdit: boolean;
      canSeeSuppliers: boolean;
      /** Every level below, by component item (from the result's view-only payload). */
      subBoms?: SubBoms;
    }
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

const NONE_OPEN: ReadonlySet<string> = new Set();

type Tab = 'structure' | 'explode' | 'coverage' | 'where' | 'compare';

function BomView() {
  const { isConnected, connectError, data, setData, viewOnly, error, setError, callWithMeta, informModel } =
    useSrmView<ViewData>('bom');
  const [busy, setBusy] = useState(false);
  // The BOM the tabs refer to; kept when switching to analysis results.
  const [ctx, setCtx] = useState<{ header: Header; revisions: Revision[]; canSeeSuppliers: boolean } | null>(
    null,
  );
  const [qty, setQty] = useState(1);
  // Lines opened in the structure; kept while the user looks at another tab of the same BOM.
  const [tree, setTree] = useState<{ bomId: string; open: ReadonlySet<string> }>({
    bomId: '',
    open: new Set(),
  });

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
      const res = await callWithMeta<ViewData, { subBoms?: SubBoms }>(tool, args);
      const next: ViewData =
        res.data.kind === 'bom_detail' ? { ...res.data, subBoms: res.viewOnly.subBoms ?? {} } : res.data;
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
                void run('bom_explode', { bomId: h.id, qty, maxDepth: 10, sourcing: true });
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
          key={data.bom.header.id}
          data={data}
          subBoms={data.subBoms ?? (viewOnly?.subBoms as SubBoms | undefined) ?? {}}
          open={tree.bomId === data.bom.header.id ? tree.open : NONE_OPEN}
          setOpen={(open) => setTree({ bomId: data.bom.header.id, open })}
          loadSub={async (itemId) => {
            const { bom } = (
              await callWithMeta<Extract<ViewData, { kind: 'bom_detail' }>>('bom_get', {
                itemId,
                bomType: data.bom.header.bomType,
              })
            ).data;
            const { id: bomId, revision, baseQty } = bom.header;
            return { bomId, revision, baseQty, lines: bom.lines };
          }}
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
            void run('bom_explode', {
              bomId: root.id,
              qty,
              maxDepth: 10,
              sourcing: data.kind === 'bom_coverage',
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
      {data.kind === 'bom_explosion' && <Explosion ex={data.explosion} />}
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

/** The name cell of a tree row: indented by level, with the control that opens the row in place. */
function TreeCell({
  depth,
  expandable,
  open,
  name,
  children,
}: {
  depth: number;
  expandable: boolean;
  open: boolean;
  name: string;
  children: ReactNode;
}) {
  return (
    <TableCell style={{ paddingLeft: 10 + (depth - 1) * 18 }}>
      <div className="flex items-start gap-1">
        {expandable ? (
          // The row handles the click; the button is what the keyboard and screen readers use.
          <Button
            variant="ghost"
            size="icon-sm"
            className="-my-0.5 size-6 shrink-0"
            aria-label={open ? t`${name} 접기` : t`${name} 펼치기`}
            aria-expanded={open}
          >
            <ChevronRight className={open ? 'rotate-90 transition-transform' : 'transition-transform'} />
          </Button>
        ) : (
          <span className="w-6 shrink-0" />
        )}
        <div className="min-w-0">{children}</div>
      </div>
    </TableCell>
  );
}

type TreeRow =
  | { path: string; depth: number; line: Line; open: boolean; sub: SubBom | undefined }
  /** A level that is not here yet: being loaded, or failed with a message. */
  | { path: string; depth: number; line: null; error: string | undefined };

function Structure({
  data,
  subBoms,
  open,
  setOpen,
  loadSub,
  busy,
  onOpen,
  onRelease,
  onDiscard,
}: {
  data: Extract<ViewData, { kind: 'bom_detail' }>;
  subBoms: SubBoms;
  /** Paths (line numbers from the top, joined by dots) of the opened lines. */
  open: ReadonlySet<string>;
  setOpen: (open: ReadonlySet<string>) => void;
  loadSub: (itemId: string) => Promise<SubBom>;
  busy: boolean;
  onOpen: (args: Record<string, unknown>) => void;
  onRelease: (reason: string) => Promise<void>;
  onDiscard: () => Promise<void>;
}) {
  const { header: h, lines, revisions } = data.bom;
  const [confirm, setConfirm] = useState<'release' | 'discard' | null>(null);
  // Levels the result did not carry (a host that drops view-only data, or a very large BOM).
  const [loaded, setLoaded] = useState<SubBoms>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  const subOf = (l: Line): SubBom | undefined => subBoms[l.component.id] ?? loaded[l.component.id];

  const loading = useRef(new Set<string>());

  async function load(itemId: string) {
    loading.current.add(itemId);
    try {
      const sub = await loadSub(itemId);
      setLoaded((prev) => ({ ...prev, [itemId]: sub }));
    } catch (err) {
      const message = err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`;
      setFailed((prev) => ({ ...prev, [itemId]: message }));
    } finally {
      loading.current.delete(itemId);
    }
  }

  function toggle(path: string, line: Line) {
    const next = new Set(open);
    if (!next.delete(path)) {
      next.add(path);
      // Opening it again retries a level that failed.
      setFailed(({ [line.component.id]: _, ...rest }) => rest);
    }
    setOpen(next);
  }

  /** Opens every level that is here; a level still missing is loaded and opens one step at a time. */
  function openAll() {
    const next = new Set<string>();
    const walk = (list: Line[], prefix: string) => {
      for (const l of list) {
        if (!l.hasBom) continue;
        const path = `${prefix}${l.lineNo}`;
        next.add(path);
        const sub = subOf(l);
        if (sub) walk(sub.lines, `${path}.`);
      }
    };
    walk(lines, '');
    setFailed({});
    setOpen(next);
  }

  const rows: TreeRow[] = [];
  const missing = new Set<string>();
  const collect = (list: Line[], prefix: string, depth: number) => {
    for (const line of list) {
      const path = `${prefix}${line.lineNo}`;
      const isOpen = line.hasBom && open.has(path);
      const sub = line.hasBom ? subOf(line) : undefined;
      rows.push({ path, depth, line, open: isOpen, sub });
      if (!isOpen) continue;
      if (sub) collect(sub.lines, `${path}.`, depth + 1);
      else {
        const error = failed[line.component.id];
        if (!error) missing.add(line.component.id);
        rows.push({ path: `${path}.`, depth: depth + 1, line: null, error });
      }
    }
  };
  collect(lines, '', 1);

  // Whatever is open but not here is loaded, also when the tab comes back with lines still open.
  useEffect(() => {
    for (const itemId of missing) if (!loading.current.has(itemId)) void load(itemId);
  });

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
      {lines.some((l) => l.hasBom) && (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={openAll}>
            <ChevronsUpDown /> {t`모두 펼치기`}
          </Button>
          <Button variant="outline" size="sm" disabled={!open.size} onClick={() => setOpen(NONE_OPEN)}>
            <ChevronsDownUp /> {t`모두 접기`}
          </Button>
        </div>
      )}
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t`구성품`}</TableHead>
            <TableHead className="num">{t`라인`}</TableHead>
            <TableHead>{t`규격`}</TableHead>
            <TableHead className="num">{t`소요량`}</TableHead>
            <TableHead className="num">{t`손실률`}</TableHead>
            <TableHead>{t`조달`}</TableHead>
            <TableHead>{t`위치`}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            if (!r.line)
              return (
                <TableRow key={r.path} className="child">
                  <TableCell colSpan={7} style={{ paddingLeft: 38 + (r.depth - 1) * 18 }}>
                    {r.error ? (
                      <span role="alert" className="text-destructive">
                        {r.error}
                      </span>
                    ) : (
                      <span role="status" className="muted">{t`하위 BOM을 불러오는 중…`}</span>
                    )}
                  </TableCell>
                </TableRow>
              );
            const { line: l, path, sub } = r;
            return (
              <TableRow
                key={path}
                className={[r.depth > 1 && 'child', l.hasBom && 'cursor-pointer'].filter(Boolean).join(' ')}
                onClick={l.hasBom ? () => toggle(path, l) : undefined}
              >
                <TreeCell depth={r.depth} expandable={l.hasBom} open={r.open} name={l.component.name}>
                  <strong>{l.component.name}</strong>{' '}
                  {l.hasBom && (
                    <Tag>
                      {sub ? t`하위 ${sub.lines.length}개 · 리비전 ${sub.revision}` : t`하위 BOM`}
                      {sub && sub.baseQty !== 1 ? ` · ${t`기준수량`} ${fmtQty(sub.baseQty)}` : ''}
                    </Tag>
                  )}
                  <div className="mono">{l.component.code}</div>
                </TreeCell>
                <TableCell className="num mono">{path}</TableCell>
                <TableCell className="muted">{l.component.spec ?? '-'}</TableCell>
                <TableCell className="num">
                  {fmtQty(l.qty)} {l.uom}
                </TableCell>
                <TableCell className="num">{l.scrapPct ? `${l.scrapPct}%` : '-'}</TableCell>
                <TableCell>
                  <Badge tone={l.procurement === 'make' ? 'info' : 'neutral'}>{l.procurementLabel}</Badge>
                </TableCell>
                <TableCell className="muted">
                  {l.position ?? (l.remark ? null : '-')}
                  {l.remark && <div className="text-xs">{l.remark}</div>}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </>
  );
}

function Explosion({ ex }: { ex: Extract<ViewData, { kind: 'bom_explosion' }>['explosion'] }) {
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
            const toggle = () => {
              const next = new Set(collapsed);
              if (!next.delete(r.path)) next.add(r.path);
              setCollapsed(next);
            };
            return (
              <TableRow
                key={r.path}
                className={r.expanded ? 'cursor-pointer' : undefined}
                onClick={r.expanded ? toggle : undefined}
              >
                <TreeCell depth={r.depth} expandable={r.expanded} open={!isCollapsed} name={r.component.name}>
                  <span className="mono">L{r.depth}</span> <strong>{r.component.name}</strong>{' '}
                  <span className="mono">{r.component.code}</span>
                </TreeCell>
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
