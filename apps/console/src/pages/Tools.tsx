import { localized, t, tx } from '@zaidentia/shared/i18n';
import { useLoad } from '@zaidentia/ui';
import { AppWindow, FormInput, Lock, Search } from 'lucide-react';
import {
  type KeyboardEvent,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { errorText } from '../App';
import { api, type Me, type ToolDetail, type ToolParam, type ToolRow } from '../api';
import { fmtNum, Mono, Notice, PageHeader } from '../components/app';
import { Badge } from '../components/ui/badge';
import { Input } from '../components/ui/input';
import { Segmented, Skeleton, Switch } from '../components/ui/misc';
import { Sheet, SheetContent } from '../components/ui/sheet';
import { cn } from '../lib/utils';

type Kind = 'all' | 'read' | 'write' | 'form';
const kinds = (): ReadonlyArray<{ value: Kind; label: string }> => [
  { value: 'all', label: t`전체` },
  { value: 'read', label: tx('toolKind')`조회` },
  { value: 'write', label: tx('toolKind')`변경` },
  { value: 'form', label: t`입력 화면` },
];

const TOOL_PARAM = 'tool';

function toolInUrl(): string | null {
  return new URLSearchParams(window.location.search).get(TOOL_PARAM);
}

function setToolInUrl(name: string | null, push: boolean) {
  const url = new URL(window.location.href);
  if (name) url.searchParams.set(TOOL_PARAM, name);
  else url.searchParams.delete(TOOL_PARAM);
  if (push) window.history.pushState({ [TOOL_PARAM]: name }, '', url);
  else window.history.replaceState(null, '', url);
}

export function ToolsPage({ me }: { me: Me }) {
  const { data, error, reload, setData } = useLoad(() => api.get<ToolRow[]>('/mcp/tools'));
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<string>('all');
  const [kind, setKind] = useState<Kind>('all');
  // The tool shown in the drawer; also in the URL, so a detail can be linked and Back closes it.
  const [view, setView] = useState<string | null>(toolInUrl);
  // Kept after closing, so the drawer can slide out with its content instead of emptying first.
  const lastView = useRef(view);
  if (view) lastView.current = view;
  const drawerName = view ?? lastView.current;
  const canEdit = me.permissions.includes('admin:mcp');

  const toggle = useCallback(
    async (tool: ToolRow, enabled: boolean) => {
      setData((rows) => rows?.map((r) => (r.name === tool.name ? { ...r, enabled } : r)) ?? rows);
      try {
        await api.put(`/mcp/tools/${encodeURIComponent(tool.name)}`, { enabled });
        setNotice({
          ok: true,
          text: enabled
            ? t`${tool.name} 도구를 활성화했습니다. 연결된 MCP 클라이언트에 30초 안에 반영됩니다.`
            : t`${tool.name} 도구를 비활성화했습니다. 연결된 MCP 클라이언트에 30초 안에 반영됩니다.`,
        });
      } catch (err) {
        setNotice({ ok: false, text: errorText(err) });
        void reload();
      }
    },
    [setData, reload],
  );
  const onToggle = useCallback((tool: ToolRow, v: boolean) => void toggle(tool, v), [toggle]);

  const onOpen = useCallback((tool: ToolRow) => {
    setToolInUrl(tool.name, true);
    setView(tool.name);
  }, []);
  const close = useCallback(() => {
    // Undo our own history entry when there is one, so the browser's back and forward stay in step.
    if (window.history.state?.[TOOL_PARAM]) window.history.back();
    else setToolInUrl(null, false);
    setView(null);
  }, []);
  useEffect(() => {
    const onPop = () => setView(toolInUrl());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const groups = useMemo(() => [...new Set(data?.map((t) => t.group) ?? [])], [data]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data ?? []).filter(
      (t) =>
        (group === 'all' || t.group === group) &&
        (kind === 'all' ||
          (kind === 'read' && t.readOnly) ||
          (kind === 'write' && !t.readOnly) ||
          (kind === 'form' && t.hasForm)) &&
        (!q || `${t.name} ${t.title} ${t.description}`.toLowerCase().includes(q)),
    );
  }, [data, query, group, kind]);
  const enabled = data?.filter((t) => t.enabled).length ?? 0;
  const viewTool = drawerName ? data?.find((t) => t.name === drawerName) : undefined;

  return (
    <>
      <PageHeader
        title={t`MCP 도구 카탈로그`}
        description={t`Claude·ChatGPT에 노출되는 업무 도구입니다. 카드를 누르면 파라미터와 속성을 볼 수 있습니다. 사용자는 자신의 권한에 해당하는 도구만 봅니다.`}
        actions={
          data && (
            <span className="text-muted-foreground text-sm">{t`전체 ${data.length}개 · 사용 중 ${enabled}개`}</span>
          )
        }
      />
      {error && <Notice tone="error">{error}</Notice>}
      {notice && <Notice tone={notice.ok ? 'success' : 'error'}>{notice.text}</Notice>}

      <div className="mb-4 flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-72">
            <Search className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t`도구 이름·설명 검색`}
              aria-label={t`도구 검색`}
              className="pl-8"
            />
          </div>
          <Segmented label={t`도구 유형`} value={kind} onValueChange={setKind} options={kinds()} />
          <span className="text-muted-foreground ml-auto text-sm tabular">{t`${visible.length}개 표시`}</span>
        </div>
        <fieldset className="m-0 flex flex-wrap gap-1.5 border-0 p-0">
          <legend className="sr-only">{t`업무 그룹`}</legend>
          {['all', ...groups].map((g) => (
            <button
              key={g}
              type="button"
              aria-pressed={group === g}
              onClick={() => setGroup(g)}
              className={cn(
                'hover:bg-muted h-7 rounded-full border px-3 text-xs font-medium transition-colors',
                group === g && 'bg-primary text-primary-foreground hover:bg-primary/90 border-transparent',
              )}
            >
              {g === 'all' ? t`전체 그룹` : g}
            </button>
          ))}
        </fieldset>
      </div>

      {!data && !error && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders.
            <Skeleton key={i} className="h-48 rounded-xl" />
          ))}
        </div>
      )}
      {data && visible.length === 0 && (
        <div className="text-muted-foreground rounded-xl border border-dashed py-16 text-center text-sm">{t`조건에 맞는 도구가 없습니다.`}</div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {visible.map((t) => (
          <ToolCard key={t.name} tool={t} canEdit={canEdit} onToggle={onToggle} onOpen={onOpen} />
        ))}
      </div>
      <Sheet open={!!view} onOpenChange={(o) => !o && close()}>
        {drawerName && (
          <SheetContent side="right" title={t`${viewTool?.title ?? drawerName} 상세`} closeLabel={t`닫기`}>
            <ToolDrawer
              key={drawerName}
              name={drawerName}
              tool={viewTool}
              loading={!data && !error}
              canEdit={canEdit}
              onToggle={onToggle}
            />
          </SheetContent>
        )}
      </Sheet>
    </>
  );
}

function TypeBadges({ tool }: { tool: ToolRow }) {
  return (
    <div className="flex flex-wrap gap-1">
      {tool.readOnly ? (
        <Badge variant="secondary">{tx('toolKind')`조회`}</Badge>
      ) : (
        <Badge variant="warning">{tx('toolKind')`변경`}</Badge>
      )}
      {tool.hasView && <Badge variant="info">{t`결과 화면`}</Badge>}
      {tool.hasForm && <Badge variant="info">{t`입력 화면`}</Badge>}
      {tool.appOnly && <Badge variant="outline">{t`앱 전용`}</Badge>}
    </div>
  );
}

function Metrics({ tool }: { tool: ToolRow }) {
  return (
    <dl className="text-muted-foreground flex gap-4 text-xs tabular">
      <div>
        <dt className="sr-only">{t`7일 호출`}</dt>
        <dd>
          {t`호출`} <span className="text-foreground font-medium">{fmtNum(tool.calls7d)}</span>
        </dd>
      </div>
      <div>
        <dt className="sr-only">{t`7일 실패`}</dt>
        <dd>
          {t`실패`}{' '}
          <span className={tool.errors7d ? 'text-destructive font-medium' : 'text-foreground font-medium'}>
            {fmtNum(tool.errors7d)}
          </span>
        </dd>
      </div>
      <div>
        <dt className="sr-only">{t`p95 응답 시간`}</dt>
        <dd>
          p95 <span className="text-foreground font-medium">{tool.p95Ms ? `${tool.p95Ms}ms` : '–'}</span>
        </dd>
      </div>
    </dl>
  );
}

/** Card content, shared by the grid card and the copy that grows into the panel. */
function ToolFront({
  tool,
  canEdit,
  onToggle,
}: {
  tool: ToolRow;
  canEdit: boolean;
  onToggle: (v: boolean) => void;
}) {
  return (
    <div className="flex h-full flex-col gap-3 p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-muted-foreground mb-1 text-[11px] font-medium tracking-wide">{tool.group}</div>
          <div className="truncate font-semibold">{tool.title}</div>
          <Mono className="text-muted-foreground block truncate text-xs">{tool.name}</Mono>
        </div>
        {/* The switch must not open the card. */}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: only stops the click from reaching the card. */}
        <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <Switch
            checked={tool.enabled}
            disabled={!canEdit || tool.name === 'srm_whoami'}
            aria-label={t`${tool.name} 사용`}
            onCheckedChange={onToggle}
          />
        </div>
      </div>
      <p className="text-muted-foreground line-clamp-3 text-sm leading-relaxed">{tool.description}</p>
      <div className="mt-auto flex flex-col gap-3">
        <TypeBadges tool={tool} />
        <div className="flex items-center justify-between gap-2 border-t pt-3">
          <Metrics tool={tool} />
          <span className="text-muted-foreground flex items-center gap-1 text-xs">
            <Lock className="size-3" />
            {tool.permissionLabel}
          </span>
        </div>
      </div>
    </div>
  );
}

/** Memoised: opening one card must not re-render the other ~200 while the drawer opens. */
const ToolCard = memo(function ToolCard({
  tool,
  canEdit,
  onToggle,
  onOpen,
}: {
  tool: ToolRow;
  canEdit: boolean;
  onToggle: (tool: ToolRow, v: boolean) => void;
  onOpen: (tool: ToolRow) => void;
}) {
  const open = () => onOpen(tool);
  return (
    // A <div> rather than a <button>: the card contains the enable switch, and buttons cannot nest.
    // biome-ignore lint/a11y/useSemanticElements: see above.
    <div
      data-slot="card"
      data-tool={tool.name}
      role="button"
      tabIndex={0}
      aria-label={t`${tool.title} 상세 보기`}
      onClick={open}
      onKeyDown={(e: KeyboardEvent) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      }}
      className={cn(
        'tool-card bg-card text-card-foreground focus-visible:ring-ring/50 h-52 cursor-pointer rounded-xl border shadow-sm outline-none focus-visible:ring-[3px]',
        !tool.enabled && 'opacity-60',
      )}
    >
      <ToolFront tool={tool} canEdit={canEdit} onToggle={(v) => onToggle(tool, v)} />
    </div>
  );
});

/** A tool's detail in the right-hand drawer. */
function ToolDrawer({
  name,
  tool,
  loading,
  canEdit,
  onToggle,
}: {
  name: string;
  tool: ToolRow | undefined;
  loading: boolean;
  canEdit: boolean;
  onToggle: (tool: ToolRow, v: boolean) => void;
}) {
  const detail = useLoad(() => api.get<ToolDetail>(`/mcp/tools/${encodeURIComponent(name)}`));
  return (
    <>
      <div className="flex items-start gap-3 border-b py-5 pr-14 pl-6">
        <div className="min-w-0 flex-1">
          {tool && <div className="text-muted-foreground mb-1 text-xs font-medium">{tool.group}</div>}
          {/* Plain text: the drawer's accessible name is its own (hidden) title. */}
          <div className="text-lg leading-tight font-semibold">{tool?.title ?? name}</div>
          <Mono className="text-muted-foreground text-xs">{name}</Mono>
        </div>
        {tool && (
          <Switch
            checked={tool.enabled}
            disabled={!canEdit || tool.name === 'srm_whoami'}
            aria-label={t`${tool.name} 사용`}
            onCheckedChange={(v) => onToggle(tool, v)}
            className="mt-1"
          />
        )}
      </div>
      <div className="flex-1 overflow-y-auto px-6 py-5">
        {!tool && !loading && <Notice tone="error">{t`${name} 도구를 찾을 수 없습니다.`}</Notice>}
        {tool && (
          <>
            <section className="mb-6">
              <SectionTitle>{t`설명`}</SectionTitle>
              <p className="text-sm leading-relaxed whitespace-pre-line">{tool.description}</p>
            </section>
            <section className="mb-6">
              <SectionTitle>{t`속성`}</SectionTitle>
              <Attributes tool={tool} detail={detail.data} />
            </section>
          </>
        )}
        <section>
          <SectionTitle>
            {t`파라미터`}
            {detail.data && (
              <span className="text-muted-foreground ml-1.5 font-normal">{t`${detail.data.params.length}개`}</span>
            )}
          </SectionTitle>
          {detail.error && <Notice tone="error">{detail.error}</Notice>}
          {!detail.data && !detail.error && <Skeleton className="h-32 rounded-lg" />}
          {detail.data && <Params params={detail.data.params} />}
        </section>
      </div>
    </>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="mb-2.5 text-sm font-semibold">{children}</h3>;
}

function Attr({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="bg-muted/50 rounded-lg px-3 py-2.5">
      <dt className="text-muted-foreground text-[11px] font-medium">{label}</dt>
      <dd className="mt-0.5 text-sm break-words">{children}</dd>
    </div>
  );
}

const ANNOTATION_LABELS: Record<string, string> = localized({
  readOnlyHint: '읽기 전용',
  destructiveHint: '파괴적 변경',
  idempotentHint: '멱등',
  openWorldHint: '외부 시스템 접근',
});

function Attributes({ tool, detail }: { tool: ToolRow; detail: ToolDetail | null }) {
  const flags = Object.entries(detail?.annotations ?? {}).filter(([k]) => k in ANNOTATION_LABELS);
  return (
    <dl className="grid grid-cols-2 gap-2">
      <Attr label={t`필요 권한`}>
        {tool.permissionLabel} <Mono className="text-muted-foreground text-xs">{tool.permission}</Mono>
      </Attr>
      <Attr label={t`유형`}>
        <TypeBadges tool={tool} />
      </Attr>
      <Attr label={t`상태`}>{tool.enabled ? t`사용 중` : t`사용 안 함`}</Attr>
      <Attr label={t`결과 화면 (MCP App)`}>
        {detail?.view ? (
          <span className="flex items-center gap-1.5">
            <AppWindow className="text-muted-foreground size-3.5" />
            <Mono className="text-xs break-all">{detail.resourceUri}</Mono>
          </span>
        ) : (
          t`없음`
        )}
      </Attr>
      <Attr label={t`노출 대상`}>
        {detail ? detail.visibility.map((v) => (v === 'model' ? t`모델` : t`앱(화면)`)).join(' · ') : '–'}
      </Attr>
      <Attr label={t`입력 화면`}>
        {tool.hasForm ? (
          <span className="flex items-center gap-1.5">
            <FormInput className="text-muted-foreground size-3.5" />
            {t`form_open 지원`}
          </span>
        ) : (
          t`없음`
        )}
      </Attr>
      <Attr label={t`7일 사용량`}>
        <Metrics tool={tool} />
      </Attr>
      <Attr label={t`MCP 힌트`}>
        {flags.length ? (
          <span className="flex flex-wrap gap-1">
            {flags.map(([k, v]) => (
              <Badge
                key={k}
                variant={v ? 'secondary' : 'outline'}
                className={v ? undefined : 'text-muted-foreground'}
              >
                {ANNOTATION_LABELS[k]} {v ? t`예` : t`아니오`}
              </Badge>
            ))}
          </span>
        ) : (
          '–'
        )}
      </Attr>
      {tool.note && <Attr label={t`관리 메모`}>{tool.note}</Attr>}
    </dl>
  );
}

function Params({ params, nested }: { params: ToolParam[]; nested?: boolean }) {
  if (params.length === 0)
    return <p className="text-muted-foreground text-sm">{t`입력 파라미터가 없습니다.`}</p>;
  return (
    <ul className={cn('divide-y rounded-lg border', nested && 'bg-muted/30 mt-2')}>
      {params.map((p) => (
        <li key={p.name} className="px-3 py-2.5">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <Mono className="text-sm font-medium">{p.name}</Mono>
            {p.label && <span className="text-muted-foreground text-xs">{p.label}</span>}
            <Badge variant="outline" className="font-mono text-[11px]">
              {p.type}
              {p.nullable ? ' | null' : ''}
            </Badge>
            {p.required ? (
              <Badge variant="warning">{t`필수`}</Badge>
            ) : (
              <Badge variant="secondary">{t`선택`}</Badge>
            )}
            {p.defaultValue !== null && (
              <span className="text-muted-foreground text-xs">
                {t`기본값`} <Mono className="text-foreground text-xs">{JSON.stringify(p.defaultValue)}</Mono>
              </span>
            )}
          </div>
          {p.description && (
            <p className="text-muted-foreground mt-1 text-xs leading-relaxed">{p.description}</p>
          )}
          {p.enumValues && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {p.enumValues.map((v) => (
                <Mono key={v} className="bg-muted rounded px-1.5 py-0.5 text-[11px]">
                  {v}
                </Mono>
              ))}
            </div>
          )}
          {p.children && <Params params={p.children} nested />}
        </li>
      ))}
    </ul>
  );
}
