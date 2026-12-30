import { intlLocale, t, tx } from '@zaidentia/shared/i18n';
import {
  IMPORT_KIND_LABELS,
  IMPORT_KINDS,
  IMPORT_MAX_FILE_BYTES,
  IMPORT_ROW_ACTION_LABELS,
  IMPORT_STATUS_LABELS,
  IMPORT_STATUSES,
  type ImportKind,
  type ImportRowAction,
  type ImportStatus,
} from '@zaidentia/shared/labels';
import { StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { readOnlyConnection, ToolCallError, useSrmView } from '../shared/bridge.js';
import { FilterBar, MultiSelect } from '../shared/filters.js';
import { BackToList, rememberList } from '../shared/nav.js';
import { Badge, Empty, formatDate, Loading, Notice, Pager, Section } from '../shared/ui.js';
import '../shared/styles.css';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';

interface Issue {
  field?: string;
  level: 'error' | 'warning' | 'info';
  message: string;
}
interface RowReport {
  rowNo: number;
  action: ImportRowAction;
  key: string;
  label: string;
  issues: Issue[];
}
interface Batch {
  id: string;
  code: string;
  kind: ImportKind;
  kindLabel: string;
  status: ImportStatus;
  statusLabel: string;
  source: 'file' | 'rows';
  fileName: string | null;
  rowCount: number;
  errorCount: number;
  warningCount: number;
  summary: Record<ImportRowAction, number>;
  columns: { matched: Array<{ header: string; key: string }>; unknown: string[]; missingRequired: string[] };
  createdAt: string;
  createdByName: string | null;
  committedAt: string | null;
  expiresAt: string;
  committable: boolean;
  result: {
    mode: 'all' | 'valid_only';
    created: number;
    updated: number;
    skipped: number;
    failed: number;
    details: Array<{
      rows: number[];
      outcome: 'created' | 'updated' | 'failed';
      ref?: string;
      message?: string;
    }>;
  } | null;
}
interface Column {
  key: string;
  header: string;
  required: boolean;
  description: string;
  choices?: string[];
}

type ViewData =
  | { kind: 'import_template'; importKind: ImportKind; kindLabel: string; columns: Column[]; url: string }
  | { kind: 'import_batch'; batch: Batch }
  | {
      kind: 'import_list';
      query: { kind?: ImportKind | ImportKind[]; status?: ImportStatus[]; page: number; pageSize: number };
      items: Batch[];
      page: number;
      pageSize: number;
      total: number;
    };

const ACTION_TONE: Record<ImportRowAction, Tone> = {
  create: 'ok',
  update: 'info',
  skip: 'neutral',
  error: 'bad',
};
const STATUS_TONE: Record<ImportStatus, Tone> = { validated: 'warn', committed: 'ok', discarded: 'neutral' };
const ROWS_PER_PAGE = 50;

type Shared = ReturnType<typeof useActions>;

function useActions() {
  const view = useSrmView<ViewData>('imports');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [rows, setRows] = useState<{ batchId: string; rows: RowReport[] } | null>(null);

  async function guarded<T>(fn: () => Promise<T>): Promise<T | null> {
    setBusy(true);
    setNotice(null);
    try {
      const r = await fn();
      view.setError(null);
      return r;
    } catch (err) {
      view.setError(err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`);
      return null;
    } finally {
      setBusy(false);
    }
  }

  /** Calls a tool that returns a batch and keeps its row report (view-only payload). */
  async function batchCall(tool: string, args: Record<string, unknown>) {
    return guarded(async () => {
      const { data, viewOnly } = await view.callWithMeta<
        ViewData & { kind: 'import_batch' },
        { rows?: RowReport[] }
      >(tool, args);
      setRows({ batchId: data.batch.id, rows: viewOnly.rows ?? [] });
      view.setData(data);
      return data.batch;
    });
  }

  async function open(tool: string, args: Record<string, unknown>) {
    return guarded(async () => {
      const r = await view.call<ViewData>(tool, args);
      view.setData(r);
      return r;
    });
  }

  async function openLinkFrom(tool: string, args: Record<string, unknown>) {
    await guarded(async () => {
      const r = await view.call<{ url: string }>(tool, args);
      await view.openLink(r.url);
    });
  }

  return { ...view, busy, notice, setNotice, rows, setRows, batchCall, open, openLinkFrom };
}

function View() {
  const s = useActions();
  const { data } = s;

  // A batch shown from the model's call carries no row report: load it once for the view.
  const batchId = data?.kind === 'import_batch' ? data.batch.id : null;
  const needsRows = batchId !== null && s.rows?.batchId !== batchId;
  const requested = useRef<string | null>(null);
  const { batchCall } = s;
  useEffect(() => {
    if (needsRows && batchId && requested.current !== batchId) {
      requested.current = batchId;
      void batchCall('import_batches', { batchId });
    }
  }, [needsRows, batchId, batchCall]);

  if (s.connectError)
    return (
      <div className="app">
        <Notice tone="error">{t`호스트 연결 실패: ${s.connectError.message}`}</Notice>
      </div>
    );
  if (!s.isConnected || !data)
    return <div className="app">{s.error ? <Notice tone="error">{s.error}</Notice> : <Loading />}</div>;

  return (
    <main className="app">
      {s.error && <Notice tone="error">{s.error}</Notice>}
      {s.notice && <Notice tone="success">{s.notice}</Notice>}
      {data.kind === 'import_template' && <Template data={data} s={s} />}
      {data.kind === 'import_batch' && <BatchView batch={data.batch} s={s} />}
      {data.kind === 'import_list' && <BatchList data={data} s={s} />}
    </main>
  );
}

// ------------------------------------------------------------------ template + upload

function Template({ data, s }: { data: ViewData & { kind: 'import_template' }; s: Shared }) {
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`${data.kindLabel} 엑셀 일괄 등록`}</h1>
          <div className="subtitle">
            {t`양식을 내려받아 채운 뒤 올리면, 등록 전에 행별 검증 결과를 보여 드립니다.`}
          </div>
        </div>
      </div>
      <Tabs
        value={data.importKind}
        activationMode="manual"
        onValueChange={(k) => s.open('import_template', { kind: k })}
      >
        <TabsList aria-label={t`대상`}>
          {IMPORT_KINDS.map((k) => (
            <TabsTrigger key={k} value={k} disabled={s.busy}>
              {IMPORT_KIND_LABELS[k]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <Section>
        <div className="row">
          <Button
            variant="outline"
            size="sm"
            disabled={s.busy}
            onClick={() => s.openLinkFrom('import_template', { kind: data.importKind }).then(() => undefined)}
          >
            {t`양식 다운로드 (.xlsx)`}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={s.busy}
            onClick={() => s.open('import_batches', { kind: data.importKind })}
          >
            {t`최근 이력`}
          </Button>
        </div>
        {data.importKind === 'bom' && (
          <p className="muted">
            {t`BOM의 모품목·구성품은 먼저 품목으로 등록되어 있어야 합니다. 같은 모품목·리비전의 행이 하나의 BOM이 됩니다.`}
          </p>
        )}
      </Section>
      <Upload kind={data.importKind} s={s} />
      <Section title={t`열 안내`}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`열`}</TableHead>
              <TableHead>{t`필수`}</TableHead>
              <TableHead>{t`설명`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.columns.map((c) => (
              <TableRow key={c.key}>
                <TableCell>{c.header}</TableCell>
                <TableCell>{c.required ? <Badge tone="warn">{t`필수`}</Badge> : ''}</TableCell>
                <TableCell className="muted">{c.description}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Section>
    </>
  );
}

function Upload({ kind, s, label = t`파일 올려 검증` }: { kind: ImportKind; s: Shared; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);

  function pick(f: File | undefined) {
    if (!f) return;
    if (f.size > IMPORT_MAX_FILE_BYTES) {
      s.setError(t`파일은 ${IMPORT_MAX_FILE_BYTES / 1024 / 1024}MB까지 올릴 수 있습니다.`);
      return;
    }
    s.setError(null);
    setFile(f);
  }

  async function submit() {
    if (!file) return;
    const contentBase64 = await toBase64(file);
    const batch = await s.batchCall('import_stage_file', { kind, fileName: file.name, contentBase64 });
    if (batch) {
      setFile(null);
      await s.informModel(
        t`사용자가 ${batch.kindLabel} 파일 "${file.name}"을(를) 올려 검증했습니다 (${batch.code}, batchId=${batch.id}): ` +
          t`신규 ${batch.summary.create}, 수정 ${batch.summary.update}, 건너뜀 ${batch.summary.skip}, 오류 ${batch.summary.error}.`,
      );
    }
  }

  // Staging a file writes a batch, which a read-only connection cannot.
  if (readOnlyConnection()) return null;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: drop target only; the file input below is the accessible path
    <div
      className={cn(
        'bg-card grid gap-2 rounded-lg border border-dashed p-4 shadow-xs transition-colors',
        dragging && 'border-primary bg-accent',
      )}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        pick(e.dataTransfer.files[0]);
      }}
    >
      <h3 className="text-sm font-semibold">{t`${IMPORT_KIND_LABELS[kind]} 파일 올리기`}</h3>
      <p className="muted">
        {t`xlsx 또는 csv(UTF-8/한글 Excel CSV), 최대 ${IMPORT_MAX_FILE_BYTES / 1024 / 1024}MB · 2,000행. 여기로 끌어다 놓아도 됩니다.`}
      </p>
      <div className="row">
        <Input
          ref={input}
          className="h-8 w-full min-w-0 sm:w-auto"
          type="file"
          accept=".xlsx,.csv,.tsv,.txt"
          aria-label={t`일괄 등록 파일`}
          onChange={(e) => pick(e.target.files?.[0])}
        />
        <Button size="sm" disabled={!file || s.busy} onClick={submit}>
          {s.busy ? t`검증 중…` : label}
        </Button>
      </div>
      {file && <p className="muted">{t`선택한 파일: ${file.name} (${(file.size / 1024).toFixed(0)}KB)`}</p>}
    </div>
  );
}

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error ?? new Error(t`파일을 읽지 못했습니다.`));
    reader.readAsDataURL(file);
  });
}

// ------------------------------------------------------------------ batch report

/** Row report filters (none picked = all rows); a row shows if it matches any picked one. */
type Filter = ImportRowAction | 'warning';

function BatchView({ batch, s }: { batch: Batch; s: Shared }) {
  const rows = s.rows?.batchId === batch.id ? s.rows.rows : null;
  const [filter, setFilter] = useState<Filter[]>(batch.errorCount ? ['error'] : []);
  const [page, setPage] = useState(1);
  const [confirm, setConfirm] = useState<'all' | 'valid_only' | null>(null);

  const filtered = useMemo(() => {
    if (!rows) return [];
    if (filter.length === 0) return rows;
    return rows.filter(
      (r) =>
        filter.includes(r.action) ||
        (filter.includes('warning') && r.issues.some((i) => i.level === 'warning')),
    );
  }, [rows, filter]);
  const visible = filtered.slice((page - 1) * ROWS_PER_PAGE, page * ROWS_PER_PAGE);
  const applicable = batch.summary.create + batch.summary.update;
  const expired = new Date(batch.expiresAt).getTime() < Date.now();

  async function commit(mode: 'all' | 'valid_only') {
    const b = await s.batchCall('import_commit', { batchId: batch.id, mode });
    setConfirm(null);
    if (!b) return;
    if (b.status === 'committed' && b.result) {
      s.setNotice(
        t`반영했습니다: 신규 ${b.result.created}, 수정 ${b.result.updated}${b.result.failed ? t`, 실패 ${b.result.failed}` : ''}`,
      );
      await s.informModel(
        t`사용자가 ${b.code}(${b.kindLabel})를 반영했습니다: 신규 ${b.result.created}, 수정 ${b.result.updated}, ` +
          t`건너뜀 ${b.result.skipped}, 실패 ${b.result.failed}, 오류로 제외 ${b.summary.error}.`,
      );
    } else {
      s.setError(t`반영 직전 다시 검증한 결과 오류가 있어 반영하지 않았습니다. 결과를 확인하세요.`);
      setFilter(['error']);
    }
  }

  async function discard() {
    const b = await s.batchCall('import_discard', { batchId: batch.id });
    if (b) await s.informModel(t`사용자가 일괄 등록 ${b.code}를 반영하지 않고 취소했습니다.`);
  }

  const filterOptions: Array<{ value: Filter; label: string }> = (
    [
      ['create', t`신규`, batch.summary.create],
      ['update', t`수정`, batch.summary.update],
      ['skip', t`건너뜀`, batch.summary.skip],
      ['error', t`오류`, batch.summary.error],
      ['warning', t`경고`, batch.warningCount],
    ] as const
  ).map(([value, label, n]) => ({ value, label: `${label} ${n.toLocaleString(intlLocale())}` }));

  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">
            {t`${batch.kindLabel} 일괄 등록 ${batch.code}`}{' '}
            <Badge tone={STATUS_TONE[batch.status]}>{batch.statusLabel}</Badge>
          </h1>
          <div className="subtitle">
            {batch.source === 'file'
              ? t`파일 ${batch.fileName ?? ''}`
              : t`대화에서 전달된 표${batch.fileName ? ` (${batch.fileName})` : ''}`}{' '}
            · {t`${batch.rowCount.toLocaleString(intlLocale())}행`} · {batch.createdByName ?? '-'} ·{' '}
            {formatDate(batch.createdAt)}
          </div>
        </div>
        <BackToList go={s.open} busy={s.busy} tool="import_batches" args={{ page: 1 }} />
      </div>

      {(batch.columns.missingRequired.length > 0 || batch.columns.unknown.length > 0) && (
        <Notice tone="info">
          {batch.columns.missingRequired.length > 0 && (
            <div>{t`필수 열이 없습니다: ${batch.columns.missingRequired.join(', ')}`}</div>
          )}
          {batch.columns.unknown.length > 0 && (
            <div>{t`인식하지 못한 열은 무시했습니다: ${batch.columns.unknown.join(', ')}`}</div>
          )}
        </Notice>
      )}

      {batch.result && (
        <Section title={t`반영 결과`}>
          <p>
            {t`신규`} <strong>{batch.result.created}</strong> · {t`수정`}{' '}
            <strong>{batch.result.updated}</strong> · {t`건너뜀`} {batch.result.skipped} · {t`실패`}{' '}
            {batch.result.failed} · {t`오류로 제외`} {batch.summary.error}
            {batch.committedAt ? ` · ${formatDate(batch.committedAt)}` : ''}
          </p>
          {batch.result.details.some((d) => d.outcome === 'failed') && (
            <ul className="list">
              {batch.result.details
                .filter((d) => d.outcome === 'failed')
                .map((d) => (
                  <li key={d.rows.join(',')}>
                    <Badge tone="bad">{t`실패`}</Badge> {t`${d.rows.join(', ')}행: ${d.message}`}
                  </li>
                ))}
            </ul>
          )}
        </Section>
      )}

      {batch.status === 'validated' && !readOnlyConnection() && (
        <Section>
          {expired ? (
            <p className="muted">{t`검증 후 24시간이 지나 반영할 수 없습니다. 파일을 다시 올려 주세요.`}</p>
          ) : confirm ? (
            <div className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs">
              <strong>
                {confirm === 'all'
                  ? t`${applicable.toLocaleString(intlLocale())}행을 반영할까요?`
                  : t`오류 ${batch.summary.error}행을 제외하고 ${applicable.toLocaleString(intlLocale())}행을 반영할까요?`}
              </strong>
              <span className="muted">
                {t`반영 직전에 현재 데이터로 다시 검증합니다. 반영 내역은 감사 로그에 남습니다.`}
              </span>
              <div className="row">
                <Button size="sm" disabled={s.busy} onClick={() => commit(confirm)}>
                  {s.busy ? t`반영 중…` : t`반영`}
                </Button>
                <Button variant="outline" size="sm" disabled={s.busy} onClick={() => setConfirm(null)}>
                  {t`돌아가기`}
                </Button>
              </div>
            </div>
          ) : (
            <div className="row">
              {applicable > 0 && batch.summary.error === 0 && (
                <Button size="sm" disabled={s.busy} onClick={() => setConfirm('all')}>
                  {t`반영 (${applicable.toLocaleString(intlLocale())}행)`}
                </Button>
              )}
              {applicable > 0 && batch.summary.error > 0 && (
                <Button size="sm" disabled={s.busy} onClick={() => setConfirm('valid_only')}>
                  {t`오류 행 제외하고 반영 (${applicable.toLocaleString(intlLocale())}행)`}
                </Button>
              )}
              {applicable === 0 && <span className="muted">{t`반영할 행이 없습니다.`}</span>}
              <span className="spacer" />
              <Button variant="destructive" size="sm" disabled={s.busy} onClick={discard}>
                {tx('action')`취소`}
              </Button>
            </div>
          )}
        </Section>
      )}

      <div className="row">
        <FilterBar>
          <MultiSelect
            label={t`결과 필터`}
            options={filterOptions}
            selected={filter}
            allLabel={t`전체 ${batch.rowCount.toLocaleString(intlLocale())}`}
            onChange={(values) => {
              setFilter(values as Filter[]);
              setPage(1);
            }}
          />
        </FilterBar>
        <span className="spacer" />
        {batch.source === 'file' || batch.errorCount > 0 ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={s.busy}
            onClick={() => s.openLinkFrom('import_report_link', { batchId: batch.id })}
          >
            {t`검증 결과 파일`}
          </Button>
        ) : null}
      </div>

      {!rows ? (
        <Loading />
      ) : filtered.length === 0 ? (
        <Empty>{t`해당하는 행이 없습니다.`}</Empty>
      ) : (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="num">{t`행`}</TableHead>
                <TableHead>{t`결과`}</TableHead>
                <TableHead>
                  {batch.kind === 'bom' ? 'BOM' : batch.kind === 'items' ? t`품목코드` : t`사업자등록번호`}
                </TableHead>
                <TableHead>{batch.kind === 'bom' ? t`구성품` : t`이름`}</TableHead>
                <TableHead>{t`메시지`}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((r) => (
                <TableRow key={r.rowNo}>
                  <TableCell className="num mono">{r.rowNo}</TableCell>
                  <TableCell>
                    <Badge tone={ACTION_TONE[r.action]}>{IMPORT_ROW_ACTION_LABELS[r.action]}</Badge>
                  </TableCell>
                  <TableCell className="mono">{r.key}</TableCell>
                  <TableCell>{r.label}</TableCell>
                  <TableCell>
                    {r.issues.map((i) => (
                      <div
                        key={`${i.level}:${i.field ?? ''}:${i.message}`}
                        className={
                          i.level === 'error'
                            ? 'issue error'
                            : i.level === 'warning'
                              ? 'issue warn'
                              : 'issue muted'
                        }
                      >
                        {i.message}
                      </div>
                    ))}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {filtered.length > ROWS_PER_PAGE && (
            <Pager page={page} pageSize={ROWS_PER_PAGE} total={filtered.length} onPage={setPage} />
          )}
        </>
      )}

      {batch.status !== 'validated' || batch.errorCount > 0 ? (
        <Upload kind={batch.kind} s={s} label={t`고친 파일 다시 올리기`} />
      ) : null}
    </>
  );
}

// ------------------------------------------------------------------ history

function BatchList({ data, s }: { data: ViewData & { kind: 'import_list' }; s: Shared }) {
  const kinds: string[] = [data.query.kind ?? []].flat();
  const status = data.query.status ?? [];
  rememberList('import_batches', { ...data.query, page: data.page });
  const search = (next: { kinds: string[]; status: string[] }) =>
    s.open('import_batches', {
      ...(next.kinds.length ? { kind: next.kinds } : {}),
      ...(next.status.length ? { status: next.status } : {}),
      page: 1,
    });
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`일괄 등록 이력`}</h1>
          <div className="subtitle">{t`검증만 하고 반영하지 않은 배치는 24시간 동안 반영할 수 있습니다.`}</div>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={s.busy}
          onClick={() => s.open('import_template', { kind: kinds.length === 1 ? kinds[0] : 'items' })}
        >
          {t`새로 올리기`}
        </Button>
      </div>
      <FilterBar>
        <MultiSelect
          label={t`대상`}
          options={IMPORT_KINDS.map((k) => ({ value: k, label: IMPORT_KIND_LABELS[k] }))}
          selected={kinds}
          disabled={s.busy}
          onChange={(values) => search({ kinds: values, status })}
        />
        <MultiSelect
          label={t`상태`}
          options={IMPORT_STATUSES.map((v) => ({ value: v, label: IMPORT_STATUS_LABELS[v] }))}
          selected={status}
          disabled={s.busy}
          onChange={(values) => search({ kinds, status: values })}
        />
      </FilterBar>
      {data.items.length === 0 ? (
        <Empty>{t`일괄 등록 이력이 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`번호`}</TableHead>
              <TableHead>{t`대상`}</TableHead>
              <TableHead>{t`상태`}</TableHead>
              <TableHead className="num">{t`행`}</TableHead>
              <TableHead>{t`신규/수정/건너뜀/오류`}</TableHead>
              <TableHead>{t`등록자`}</TableHead>
              <TableHead>{t`일자`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.items.map((b) => (
              <TableRow
                key={b.id}
                className="clickable"
                tabIndex={0}
                onClick={() => s.batchCall('import_batches', { batchId: b.id })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void s.batchCall('import_batches', { batchId: b.id });
                }}
              >
                <TableCell className="mono">{b.code}</TableCell>
                <TableCell>{b.kindLabel}</TableCell>
                <TableCell>
                  <Badge tone={STATUS_TONE[b.status]}>{b.statusLabel}</Badge>
                </TableCell>
                <TableCell className="num">{b.rowCount.toLocaleString(intlLocale())}</TableCell>
                <TableCell>
                  {b.summary.create}/{b.summary.update}/{b.summary.skip}/
                  <span className={b.summary.error ? 'issue error' : ''}>{b.summary.error}</span>
                </TableCell>
                <TableCell>{b.createdByName ?? '-'}</TableCell>
                <TableCell>{formatDate(b.createdAt)}</TableCell>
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
        busy={s.busy}
        onPage={(p) => s.open('import_batches', { ...data.query, page: p })}
      />
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <View />
  </StrictMode>,
);
