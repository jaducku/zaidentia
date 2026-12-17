import { intlLocale, msg, t, tr } from '@zaidentia/shared/i18n';
import { useLoad } from '@zaidentia/ui';
import { Copy, RefreshCw, Search, X } from 'lucide-react';
import { type FormEvent, type ReactNode, useCallback, useEffect, useState } from 'react';
import {
  api,
  type McpRequestRow,
  type RequestDetail,
  type RequestLogPage,
  type RequestLogStatus,
} from '../api';
import { fmtNum, Mono, Notice, PageHeader } from '../components/app';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input, NativeSelect } from '../components/ui/input';
import { Segmented, Skeleton } from '../components/ui/misc';
import { Sheet, SheetContent } from '../components/ui/sheet';
import {
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import {
  CODE_LABELS,
  fmtBytes,
  fmtMs,
  fmtTimeSec,
  HOST_LABELS,
  HOST_OPTIONS,
  LOG_STATUS_LABELS,
  type LogFilters,
  STATUS_LABELS,
} from '../lib/mcp-format';
import { cn } from '../lib/utils';

/** `label` is a message id: show it with `tr()`. */
const RANGES = [
  { value: '1h', label: msg('1시간') },
  { value: '6h', label: msg('6시간') },
  { value: '24h', label: msg('24시간') },
  { value: '7d', label: msg('7일') },
  { value: '30d', label: msg('30일') },
] as const;
const METHODS = [
  'tools/call',
  'resources/read',
  'initialize',
  'tools/list',
  'resources/list',
  'http:GET',
  'http:POST',
];
const SLOW = [
  { value: '', label: msg('전체 소요시간') },
  { value: '1000', label: msg('1초 이상') },
  { value: '3000', label: msg('3초 이상') },
  { value: '10000', label: msg('10초 이상') },
] as const;

const FILTER_KEYS = [
  'range',
  'from',
  'to',
  'status',
  'host',
  'method',
  'target',
  'user',
  'code',
  'minMs',
  'q',
] as const;

function readFilters(): LogFilters {
  const p = new URLSearchParams(window.location.search);
  const f: LogFilters = {};
  for (const k of [...FILTER_KEYS, 'id'] as const) {
    const v = p.get(k);
    if (v) (f as Record<string, string>)[k] = v;
  }
  return f;
}

/** Keeps the filters in the address bar so a drill-down link or a refresh shows the same rows. */
function writeFilters(f: LogFilters, push = false) {
  const url = new URL(window.location.href);
  url.search = '';
  for (const [k, v] of Object.entries(f)) if (v) url.searchParams.set(k, String(v));
  if (push) window.history.pushState({ requestId: f.id ?? null }, '', url);
  else window.history.replaceState(window.history.state, '', url);
}

export function RequestsPage() {
  const [filters, setFilters] = useState<LogFilters>(readFilters);
  const [search, setSearch] = useState(filters.q ?? '');
  const [extra, setExtra] = useState<McpRequestRow[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [more, setMore] = useState(false);

  useEffect(() => {
    const onPop = () => {
      const f = readFilters();
      setFilters(f);
      setSearch(f.q ?? '');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const query = new URLSearchParams();
  for (const k of FILTER_KEYS) if (filters[k]) query.set(k, String(filters[k]));
  const qs = query.toString();
  const { data, error, loading, reload } = useLoad(
    () => api.get<RequestLogPage>(`/mcp/requests?${qs}`),
    [qs],
  );
  useEffect(() => {
    setExtra([]);
    setNext(data?.next ?? null);
  }, [data]);

  const update = (patch: Partial<LogFilters>) => {
    const f = { ...filters, ...patch };
    for (const k of Object.keys(f) as (keyof LogFilters)[]) if (!f[k]) delete f[k];
    setFilters(f);
    writeFilters(f);
  };
  const open = (id: number) => {
    const f = { ...filters, id: String(id) };
    setFilters(f);
    writeFilters(f, true);
  };
  const close = () => {
    const { id: _id, ...rest } = filters;
    // Undo our own history entry when there is one, so back and forward stay in step.
    if (window.history.state?.requestId) window.history.back();
    else {
      setFilters(rest);
      writeFilters(rest);
    }
  };
  const loadMore = async () => {
    if (!next) return;
    setMore(true);
    try {
      const p = new URLSearchParams(qs);
      p.set('before', String(next));
      const page = await api.get<RequestLogPage>(`/mcp/requests?${p}`);
      setExtra((rows) => [...rows, ...page.items]);
      setNext(page.next);
    } finally {
      setMore(false);
    }
  };
  const submitSearch = (e: FormEvent) => {
    e.preventDefault();
    update({ q: search.trim() || undefined });
  };

  const rows = [...(data?.items ?? []), ...extra];
  const window_ = filters.from || filters.to;
  const chips: { key: keyof LogFilters; label: ReactNode }[] = [];
  if (window_)
    chips.push({
      key: 'from',
      label: t`구간 ${fmtTimeSec(filters.from ?? null)} ~ ${fmtTimeSec(filters.to ?? null)}`,
    });
  if (filters.target) chips.push({ key: 'target', label: t`대상 ${filters.target}` });
  if (filters.user) chips.push({ key: 'user', label: t`사용자 ${data?.user?.name ?? filters.user}` });
  if (filters.code)
    chips.push({
      key: 'code',
      label: t`오류 코드 ${filters.code}${CODE_LABELS[filters.code] ? ` (${CODE_LABELS[filters.code]})` : ''}`,
    });

  return (
    <>
      <PageHeader
        title={t`요청 로그`}
        description={t`MCP 엔드포인트가 받은 요청을 한 건씩 봅니다. 행을 누르면 그 요청이 실행한 도구와 남긴 변경 기록(감사 로그)을 함께 볼 수 있습니다. 인자와 결과 원문은 저장하지 않습니다.`}
        actions={
          <Button variant="outline" size="sm" onClick={() => void reload()} disabled={loading}>
            <RefreshCw className={cn(loading && 'animate-spin')} />
            {t`새로고침`}
          </Button>
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {!window_ && (
          <Segmented
            label={t`조회 기간`}
            value={filters.range ?? '24h'}
            onValueChange={(v) => update({ range: v })}
            options={RANGES.map((r) => ({ value: r.value, label: tr(r.label) }))}
          />
        )}
        <NativeSelect
          className="w-48"
          aria-label={t`결과`}
          value={filters.status ?? 'all'}
          onChange={(e) => update({ status: e.target.value as RequestLogStatus })}
        >
          {(Object.keys(LOG_STATUS_LABELS) as RequestLogStatus[]).map((s) => (
            <option key={s} value={s}>
              {LOG_STATUS_LABELS[s]}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          className="w-40"
          aria-label={t`클라이언트`}
          value={filters.host ?? ''}
          onChange={(e) => update({ host: e.target.value })}
        >
          <option value="">{t`전체 클라이언트`}</option>
          {HOST_OPTIONS.map((h) => (
            <option key={h} value={h}>
              {HOST_LABELS[h]}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          className="w-44"
          aria-label={t`메서드`}
          value={filters.method ?? ''}
          onChange={(e) => update({ method: e.target.value })}
        >
          <option value="">{t`전체 메서드`}</option>
          {[...new Set([...METHODS, ...(filters.method ? [filters.method] : [])])].map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect
          className="w-36"
          aria-label={t`소요시간`}
          value={filters.minMs ?? ''}
          onChange={(e) => update({ minMs: e.target.value })}
        >
          {SLOW.map((s) => (
            <option key={s.value} value={s.value}>
              {tr(s.label)}
            </option>
          ))}
        </NativeSelect>
        <form onSubmit={submitSearch} className="relative">
          <Search className="text-muted-foreground absolute top-2.5 left-2.5 size-4" />
          <Input
            className="w-72 pl-8"
            placeholder={t`요청 ID, IP, 도구, 사용자 (Enter)`}
            aria-label={t`검색`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </form>
      </div>
      {chips.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {chips.map((c) => (
            <span
              key={c.key}
              className="bg-muted text-foreground inline-flex max-w-full items-center gap-1 rounded-md py-0.5 pr-1 pl-2 text-xs"
            >
              <span className="truncate">{c.label}</span>
              <Button
                variant="ghost"
                size="icon"
                className="size-5"
                aria-label={t`필터 해제`}
                onClick={() =>
                  update(c.key === 'from' ? { from: undefined, to: undefined } : { [c.key]: undefined })
                }
              >
                <X className="size-3" />
              </Button>
            </span>
          ))}
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {data && (
        <p className="text-muted-foreground tabular mb-2 text-xs">
          {t`${fmtNum(data.total)}건 · 오류 ${fmtNum(data.errors)}건 · p95 ${fmtMs(data.p95)}`} ·{' '}
          {new Date(data.from).toLocaleString(intlLocale())} ~{' '}
          {new Date(data.to).toLocaleString(intlLocale())}
        </p>
      )}
      <Card className="py-2">
        <CardContent className="px-3">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t`시각`}</TableHead>
                <TableHead>{t`요청`}</TableHead>
                <TableHead>{t`사용자`}</TableHead>
                <TableHead>{t`클라이언트`}</TableHead>
                <TableHead>{t`결과`}</TableHead>
                <TableHead className="text-right">{t`소요`}</TableHead>
                <TableHead className="text-right">{t`응답`}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="tabular">
              {!data && loading && (
                <TableRow>
                  <TableCell colSpan={7}>
                    <Skeleton className="h-24 w-full" />
                  </TableCell>
                </TableRow>
              )}
              {data && rows.length === 0 && (
                <TableEmpty colSpan={7}>{t`조건에 맞는 요청이 없습니다.`}</TableEmpty>
              )}
              {rows.map((r) => (
                <TableRow key={r.id} className={cn(String(r.id) === filters.id && 'bg-muted')}>
                  <TableCell className="text-xs whitespace-nowrap">
                    <button
                      type="button"
                      className="text-primary hover:underline"
                      onClick={() => open(r.id)}
                      aria-label={t`요청 ${r.id} 상세`}
                    >
                      {fmtTimeSec(r.occurredAt)}
                    </button>
                  </TableCell>
                  <TableCell className="max-w-[260px]">
                    <RequestName row={r} />
                  </TableCell>
                  <TableCell className="text-sm whitespace-nowrap">
                    {r.userName ?? <span className="text-muted-foreground">–</span>}
                  </TableCell>
                  <TableCell>
                    <ClientCell row={r} />
                  </TableCell>
                  <TableCell className="max-w-[320px]">
                    <Outcome row={r} />
                  </TableCell>
                  <TableCell className="text-right">{fmtMs(r.durationMs)}</TableCell>
                  <TableCell className="text-muted-foreground text-right text-xs">
                    {fmtBytes(r.responseBytes)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {next && (
        <div className="mt-4 flex justify-center">
          <Button variant="outline" onClick={() => void loadMore()} disabled={more}>{t`더 보기`}</Button>
        </div>
      )}
      <Sheet open={!!filters.id} onOpenChange={(o) => !o && close()}>
        {filters.id && (
          <SheetContent side="right" title={t`요청 상세`} closeLabel={t`닫기`}>
            <RequestDrawer key={filters.id} id={filters.id} />
          </SheetContent>
        )}
      </Sheet>
    </>
  );
}

function RequestName({ row }: { row: McpRequestRow }) {
  return (
    <div className="min-w-0">
      <Mono>{row.method}</Mono>
      {row.target && (
        <div className="text-muted-foreground truncate text-xs" title={row.target}>
          {row.targetTitle ? `${row.targetTitle} · ` : ''}
          {row.target}
        </div>
      )}
    </div>
  );
}

function ClientCell({ row }: { row: McpRequestRow }) {
  return (
    <div className="min-w-0 text-xs">
      <div className="flex items-center gap-1">
        <span className="text-sm whitespace-nowrap">{HOST_LABELS[row.host] ?? row.host}</span>
        {row.authMethod === 'pat' && <Badge variant="info">PAT</Badge>}
      </div>
      <div
        className="text-muted-foreground truncate font-mono"
        title={row.clientId ?? row.userAgent ?? undefined}
      >
        {row.clientName
          ? `${row.clientName}${row.clientVersion ? ` ${row.clientVersion}` : ''}`
          : (row.clientId ?? row.ip ?? '–')}
      </div>
    </div>
  );
}

function Outcome({ row, full }: { row: McpRequestRow; full?: boolean }) {
  if (row.status === 'ok') return <Badge variant="success">{t`정상`}</Badge>;
  const label = row.errorCode ? CODE_LABELS[row.errorCode] : null;
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-1">
        <Badge variant={row.status === 'unauthorized' ? 'warning' : 'destructive'}>
          {STATUS_LABELS[row.status]}
        </Badge>
        {row.server && <Badge variant="outline">{t`서버 원인`}</Badge>}
        <Mono className="text-xs">{row.errorCode ?? row.httpStatus}</Mono>
      </div>
      {(label || row.errorMessage) && (
        <div
          className={cn('text-muted-foreground mt-0.5 text-xs', !full && 'truncate')}
          title={row.errorMessage ?? undefined}
        >
          {label ?? row.errorMessage}
        </div>
      )}
    </div>
  );
}

function RequestDrawer({ id }: { id: string }) {
  const { data, error } = useLoad(
    () => api.get<RequestDetail>(`/mcp/requests/${encodeURIComponent(id)}`),
    [id],
  );
  const [copied, setCopied] = useState(false);
  const copy = useCallback(async (text: string) => {
    await navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }, []);
  if (error)
    return (
      <div className="p-6">
        <Notice tone="error">{error}</Notice>
      </div>
    );
  if (!data)
    return (
      <div className="grid gap-3 p-6">
        <Skeleton className="h-6 w-1/2" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  const r = data.request;
  return (
    <div className="grid gap-6 overflow-y-auto p-6 text-sm">
      <div>
        <div className="text-muted-foreground text-xs">{fmtTimeSec(r.occurredAt)}</div>
        <h2 className="mt-1 text-lg font-semibold">
          <Mono className="text-base">{r.method}</Mono>
        </h2>
        {r.target && (
          <div className="text-muted-foreground break-all">
            {r.targetTitle ? `${r.targetTitle} · ` : ''}
            <Mono>{r.target}</Mono>
          </div>
        )}
        <div className="mt-3">
          <Outcome row={r} full />
        </div>
        {r.errorMessage && (
          <pre className="bg-muted mt-3 max-h-48 overflow-auto rounded-md p-3 text-xs whitespace-pre-wrap">
            {r.errorMessage}
          </pre>
        )}
      </div>

      <Section title={t`요청`}>
        <Field label={t`요청 ID`}>
          {r.requestId ? (
            <span className="inline-flex items-center gap-1">
              <Mono className="break-all">{r.requestId}</Mono>
              <Button
                variant="ghost"
                size="icon"
                className="size-6"
                aria-label={t`요청 ID 복사`}
                onClick={() => void copy(r.requestId!)}
              >
                <Copy className="size-3.5" />
              </Button>
              {copied && <span className="text-muted-foreground text-xs">{t`복사됨`}</span>}
            </span>
          ) : (
            '–'
          )}
        </Field>
        <Field label={t`HTTP 상태`}>{r.httpStatus}</Field>
        <Field label={t`소요시간`}>{fmtMs(r.durationMs)}</Field>
        <Field label={t`요청 / 응답 크기`}>
          {fmtBytes(r.requestBytes)} / {fmtBytes(r.responseBytes)}
        </Field>
      </Section>

      <Section title={t`사용자와 클라이언트`}>
        <Field label={t`사용자`}>
          {r.userName ? `${r.userName}${r.userEmail ? ` (${r.userEmail})` : ''}` : '–'}
        </Field>
        <Field label={t`클라이언트`}>
          {HOST_LABELS[r.host] ?? r.host}
          {r.clientName ? ` · ${r.clientName}${r.clientVersion ? ` ${r.clientVersion}` : ''}` : ''}
        </Field>
        <Field label={t`인증 방식`}>
          {r.authMethod === 'pat' ? t`개인 액세스 토큰` : r.authMethod === 'oauth' ? 'OAuth (SSO)' : '–'}
        </Field>
        <Field label={t`클라이언트 ID`}>
          <Mono className="break-all">{r.clientId ?? '–'}</Mono>
        </Field>
        <Field label="IP">
          <Mono>{r.ip ?? '–'}</Mono>
        </Field>
        <Field label="User-Agent">
          <Mono className="break-all">{r.userAgent ?? '–'}</Mono>
        </Field>
      </Section>

      <Section title={t`도구 실행 (${data.toolCalls.length})`}>
        {data.toolCalls.length === 0 ? (
          <p className="text-muted-foreground">{t`이 요청은 도구를 실행하지 않았습니다.`}</p>
        ) : (
          data.toolCalls.map((c) => (
            <div key={c.id} className="flex items-start justify-between gap-3 rounded-md border p-3">
              <div className="min-w-0">
                <Mono>{c.toolName}</Mono>
                {c.errorMessage && (
                  <div className="text-muted-foreground mt-1 text-xs break-words">{c.errorMessage}</div>
                )}
              </div>
              <div className="shrink-0 text-right">
                {c.outcome === 'success' ? (
                  <Badge variant="success">{t`성공`}</Badge>
                ) : (
                  <Badge variant={c.outcome === 'denied' ? 'warning' : 'destructive'}>
                    {c.errorCode ?? c.outcome}
                  </Badge>
                )}
                <div className="text-muted-foreground tabular mt-1 text-xs">{fmtMs(c.durationMs)}</div>
              </div>
            </div>
          ))
        )}
      </Section>

      <Section title={t`변경 기록 (${data.audit.length})`}>
        {data.audit.length === 0 ? (
          <p className="text-muted-foreground">{t`이 요청이 남긴 감사 이벤트가 없습니다 (조회 요청이거나 실패).`}</p>
        ) : (
          data.audit.map((a) => (
            <div key={a.id} className="rounded-md border p-3">
              <div className="flex items-center justify-between gap-2">
                <Mono>{a.action}</Mono>
                <span className="text-muted-foreground text-xs">#{a.id}</span>
              </div>
              {a.summary && <div className="mt-1">{a.summary}</div>}
              {a.entityType && (
                <div className="text-muted-foreground mt-1 text-xs">
                  {a.entityType} {a.entityId ?? ''}
                </div>
              )}
            </div>
          ))
        )}
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-2">
      <h3 className="text-muted-foreground text-xs font-medium">{title}</h3>
      {children}
    </section>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[120px_1fr] gap-3">
      <div className="text-muted-foreground text-xs leading-5">{label}</div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
