import { useLoad } from '@zaidentia/ui';
import { AppWindow, ArrowLeft, FormInput, Lock, Search } from 'lucide-react';
import {
  forwardRef,
  type KeyboardEvent,
  memo,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { errorText } from '../App';
import { api, type Me, type ToolDetail, type ToolParam, type ToolRow } from '../api';
import { fmtNum, Mono, Notice, PageHeader } from '../components/app';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Segmented, Skeleton, Switch } from '../components/ui/misc';
import { cn } from '../lib/utils';

type Kind = 'all' | 'read' | 'write' | 'form';
const KINDS: ReadonlyArray<{ value: Kind; label: string }> = [
  { value: 'all', label: '전체' },
  { value: 'read', label: '조회' },
  { value: 'write', label: '변경' },
  { value: 'form', label: '입력 화면' },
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
  // The tool whose detail fills the page (also in the URL), and the expansion running towards or from it.
  const [view, setView] = useState<string | null>(toolInUrl);
  const [morph, setMorph] = useState<Morph | null>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const catalogScroll = useRef(0);
  const reduced = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  const canEdit = me.permissions.includes('admin:mcp');

  const toggle = useCallback(
    async (tool: ToolRow, enabled: boolean) => {
      setData((rows) => rows?.map((r) => (r.name === tool.name ? { ...r, enabled } : r)) ?? rows);
      try {
        await api.put(`/mcp/tools/${encodeURIComponent(tool.name)}`, { enabled });
        setNotice({
          ok: true,
          text: `${tool.name} 도구를 ${enabled ? '활성화' : '비활성화'}했습니다. 연결된 MCP 클라이언트에 30초 안에 반영됩니다.`,
        });
      } catch (err) {
        setNotice({ ok: false, text: errorText(err) });
        void reload();
      }
    },
    [setData, reload],
  );
  const onToggle = useCallback((tool: ToolRow, v: boolean) => void toggle(tool, v), [toggle]);

  /** The box the detail page occupies on screen when the window is scrolled to the top. */
  const pageBox = useCallback((): Box => {
    const r = pageRef.current?.getBoundingClientRect();
    const top = r ? r.top + window.scrollY : 88;
    return {
      left: r?.left ?? 0,
      top,
      width: r?.width ?? window.innerWidth,
      height: Math.max(320, window.innerHeight - top - 24),
    };
  }, []);

  const onOpen = useCallback(
    (tool: ToolRow, card: HTMLElement) => {
      catalogScroll.current = window.scrollY;
      setToolInUrl(tool.name, true);
      if (reduced) {
        setView(tool.name);
        return;
      }
      // Grow from where the card is to the page's box on screen once the window is back at the top.
      setMorph({ tool, dir: 'open', from: card.getBoundingClientRect(), to: pageBox() });
    },
    [pageBox, reduced],
  );

  // Leaving the detail: show the catalog again where it was, then shrink the page back into its card.
  const leave = useCallback(() => {
    const rect = detailRef.current?.getBoundingClientRect();
    const name = view;
    setView(null);
    if (!name || !rect || reduced) return;
    const tool = data?.find((t) => t.name === name);
    if (!tool) return;
    const top = Math.max(rect.top, 56);
    const bottom = Math.min(rect.bottom, window.innerHeight);
    setMorph({
      tool,
      dir: 'close',
      from: { left: rect.left, top, width: rect.width, height: Math.max(bottom - top, 200) },
      to: null,
    });
  }, [data, reduced, view]);

  const back = useCallback(() => {
    // Undo our own history entry when there is one, so the browser's back and forward stay in step.
    if (window.history.state?.[TOOL_PARAM]) window.history.back();
    else {
      setToolInUrl(null, false);
      leave();
    }
  }, [leave]);

  // Browser back/forward.
  useEffect(() => {
    const onPop = () => {
      const name = toolInUrl();
      if (name === view) return;
      if (name) {
        catalogScroll.current = window.scrollY;
        setView(name);
      } else leave();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [leave, view]);

  useEffect(() => {
    if (!view) return;
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && back();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [back, view]);

  // Scroll positions are set before paint, so neither swap shows a jump.
  useLayoutEffect(() => {
    if (view) window.scrollTo(0, 0);
  }, [view]);
  useLayoutEffect(() => {
    if (morph?.dir !== 'close' || morph.to) return;
    window.scrollTo(0, catalogScroll.current);
    const card = document.querySelector<HTMLElement>(`[data-tool="${CSS.escape(morph.tool.name)}"]`);
    if (!card) return setMorph(null);
    let r = card.getBoundingClientRect();
    if (r.bottom < 56 || r.top > window.innerHeight) {
      card.scrollIntoView({ block: 'center' });
      r = card.getBoundingClientRect();
    }
    setMorph({ ...morph, to: r });
  }, [morph]);

  const onMorphDone = useCallback(() => {
    if (morph?.dir === 'open') setView(morph.tool.name);
    setMorph(null);
  }, [morph]);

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
  const viewTool = view ? data?.find((t) => t.name === view) : undefined;

  return (
    <div ref={pageRef} className="relative">
      {view && (
        <ToolDetailPage
          ref={detailRef}
          name={view}
          tool={viewTool}
          loading={!data && !error}
          minHeight={pageBox().height}
          canEdit={canEdit}
          onToggle={onToggle}
          onBack={back}
        />
      )}
      {/* Kept mounted and laid out while a detail is open, so search, filters and scroll survive the
          round trip and showing it again costs no layout of ~200 cards. */}
      <div
        className={cn(view && 'catalog-parked')}
        inert={!!view || undefined}
        aria-hidden={!!view || undefined}
      >
        <PageHeader
          title="MCP 도구 카탈로그"
          description="Claude·ChatGPT에 노출되는 업무 도구입니다. 카드를 누르면 파라미터와 속성을 볼 수 있습니다. 사용자는 자신의 권한에 해당하는 도구만 봅니다."
          actions={
            data && (
              <span className="text-muted-foreground text-sm">
                전체 {data.length}개 · 사용 중 {enabled}개
              </span>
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
                placeholder="도구 이름·설명 검색"
                aria-label="도구 검색"
                className="pl-8"
              />
            </div>
            <Segmented label="도구 유형" value={kind} onValueChange={setKind} options={KINDS} />
            <span className="text-muted-foreground ml-auto text-sm tabular">{visible.length}개 표시</span>
          </div>
          <fieldset className="m-0 flex flex-wrap gap-1.5 border-0 p-0">
            <legend className="sr-only">업무 그룹</legend>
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
                {g === 'all' ? '전체 그룹' : g}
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
          <div className="text-muted-foreground rounded-xl border border-dashed py-16 text-center text-sm">
            조건에 맞는 도구가 없습니다.
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((t) => (
            <ToolCard
              key={t.name}
              tool={t}
              hidden={morph?.tool.name === t.name}
              canEdit={canEdit}
              onToggle={onToggle}
              onOpen={onOpen}
            />
          ))}
        </div>
      </div>
      {morph?.to && <Expand morph={morph as Morph & { to: Box }} onDone={onMorphDone} />}
    </div>
  );
}

function TypeBadges({ tool }: { tool: ToolRow }) {
  return (
    <div className="flex flex-wrap gap-1">
      {tool.readOnly ? <Badge variant="secondary">조회</Badge> : <Badge variant="warning">변경</Badge>}
      {tool.hasView && <Badge variant="info">결과 화면</Badge>}
      {tool.hasForm && <Badge variant="info">입력 화면</Badge>}
      {tool.appOnly && <Badge variant="outline">앱 전용</Badge>}
    </div>
  );
}

function Metrics({ tool }: { tool: ToolRow }) {
  return (
    <dl className="text-muted-foreground flex gap-4 text-xs tabular">
      <div>
        <dt className="sr-only">7일 호출</dt>
        <dd>
          호출 <span className="text-foreground font-medium">{fmtNum(tool.calls7d)}</span>
        </dd>
      </div>
      <div>
        <dt className="sr-only">7일 실패</dt>
        <dd>
          실패{' '}
          <span className={tool.errors7d ? 'text-destructive font-medium' : 'text-foreground font-medium'}>
            {fmtNum(tool.errors7d)}
          </span>
        </dd>
      </div>
      <div>
        <dt className="sr-only">p95 응답 시간</dt>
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
            aria-label={`${tool.name} 사용`}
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

/** Memoised: opening one card must not re-render the other ~200 while the panel opens. */
const ToolCard = memo(function ToolCard({
  tool,
  hidden,
  canEdit,
  onToggle,
  onOpen,
}: {
  tool: ToolRow;
  hidden: boolean;
  canEdit: boolean;
  onToggle: (tool: ToolRow, v: boolean) => void;
  onOpen: (tool: ToolRow, card: HTMLElement) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const open = () => ref.current && onOpen(tool, ref.current);
  return (
    // A <div> rather than a <button>: the card contains the enable switch, and buttons cannot nest.
    // biome-ignore lint/a11y/useSemanticElements: see above.
    <div
      ref={ref}
      data-slot="card"
      data-tool={tool.name}
      role="button"
      tabIndex={0}
      aria-label={`${tool.title} 상세 보기`}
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
        hidden && 'invisible',
      )}
    >
      <ToolFront tool={tool} canEdit={canEdit} onToggle={(v) => onToggle(tool, v)} />
    </div>
  );
});

const OPEN_MS = 400;
const CLOSE_MS = 320;
// Fast start, long soft landing when opening; a quicker, symmetric ease when going back.
const OPEN_EASE = 'cubic-bezier(0.2, 0, 0, 1)';
const CLOSE_EASE = 'cubic-bezier(0.4, 0, 0.2, 1)';

type Box = { left: number; top: number; width: number; height: number };
type Morph = { tool: ToolRow; dir: 'open' | 'close'; from: Box; to: Box | null };

/**
 * The card's surface growing into the page (or the page shrinking back into its card). It is laid
 * out once at the large box and moved with transform and opacity only, so the compositor runs it
 * with no layout or repaint per frame. The surface is a plain panel, so stretching it shows no
 * distortion; the card's own content rides on it and fades out (in, when going back) near the card.
 */
function Expand({ morph, onDone }: { morph: Morph & { to: Box }; onDone: () => void }) {
  const opening = morph.dir === 'open';
  const big = opening ? morph.to : morph.from;
  const small = opening ? morph.from : morph.to;
  // The animation must start once per morph, not on every render: read the callback through a ref.
  const done = useRef(onDone);
  done.current = onDone;
  const surface = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = surface.current;
    const fg = content.current;
    if (!el || !fg) return;
    const opening = morph.dir === 'open';
    const big = opening ? morph.to : morph.from;
    const small = opening ? morph.from : morph.to;
    const dx = small.left + small.width / 2 - (big.left + big.width / 2);
    const dy = small.top + small.height / 2 - (big.top + big.height / 2);
    const asCard = `translate(${dx}px, ${dy}px) scale(${small.width / big.width}, ${small.height / big.height})`;
    const asPage = 'translate(0px, 0px) scale(1, 1)';
    const timing: KeyframeAnimationOptions = {
      duration: opening ? OPEN_MS : CLOSE_MS,
      easing: opening ? OPEN_EASE : CLOSE_EASE,
      fill: 'both',
    };
    const moves = opening
      ? [{ transform: asCard }, { transform: asPage }]
      : [{ transform: asPage }, { transform: asCard }];
    const a = el.animate(moves, timing);
    const b = fg.animate(
      opening
        ? [{ opacity: 1 }, { opacity: 1, offset: 0.1 }, { opacity: 0, offset: 0.35 }, { opacity: 0 }]
        : [{ opacity: 0 }, { opacity: 0, offset: 0.6 }, { opacity: 1 }],
      { ...timing, composite: 'replace' },
    );
    a.finished.then(
      () => done.current(),
      () => {},
    );
    return () => {
      a.cancel();
      b.cancel();
    };
  }, [morph]);

  return (
    <div
      ref={surface}
      aria-hidden="true"
      className="expand-layer bg-card text-card-foreground overflow-hidden rounded-xl border shadow-lg"
      style={big}
    >
      {/* The card's content at the card's own size, stretched to the surface, so the first frame is exact. */}
      <div
        ref={content}
        className="origin-top-left"
        style={{
          width: small.width,
          height: small.height,
          transform: `scale(${big.width / small.width}, ${big.height / small.height})`,
        }}
      >
        <ToolFront tool={morph.tool} canEdit={false} onToggle={() => {}} />
      </div>
    </div>
  );
}

/** A tool's detail, filling the page in place of the catalog. */
const ToolDetailPage = forwardRef<
  HTMLDivElement,
  {
    name: string;
    tool: ToolRow | undefined;
    loading: boolean;
    minHeight: number;
    canEdit: boolean;
    onToggle: (tool: ToolRow, v: boolean) => void;
    onBack: () => void;
  }
>(function ToolDetailPage({ name, tool, loading, minHeight, canEdit, onToggle, onBack }, ref) {
  const detail = useLoad(() => api.get<ToolDetail>(`/mcp/tools/${encodeURIComponent(name)}`));
  const backRef = useRef<HTMLButtonElement>(null);
  useEffect(() => backRef.current?.focus({ preventScroll: true }), []);

  return (
    <div
      ref={ref}
      className="bg-card text-card-foreground detail-enter flex flex-col rounded-xl border shadow-sm"
      style={{ minHeight }}
    >
      <div className="flex items-start gap-3 border-b px-6 py-5">
        <Button ref={backRef} variant="ghost" size="sm" onClick={onBack} className="-ml-2 shrink-0">
          <ArrowLeft />
          카탈로그
        </Button>
        <div className="min-w-0 flex-1 pt-0.5">
          {tool && (
            <>
              <div className="text-muted-foreground mb-1 text-xs font-medium">{tool.group}</div>
              <h2 className="text-lg leading-tight font-semibold">{tool.title}</h2>
            </>
          )}
          <Mono className="text-muted-foreground text-xs">{name}</Mono>
        </div>
        {tool && (
          <Switch
            checked={tool.enabled}
            disabled={!canEdit || tool.name === 'srm_whoami'}
            aria-label={`${tool.name} 사용`}
            onCheckedChange={(v) => onToggle(tool, v)}
          />
        )}
      </div>
      <div className="px-6 py-5">
        {!tool && !loading && <Notice tone="error">{name} 도구를 찾을 수 없습니다.</Notice>}
        {tool && (
          <>
            <section className="mb-6">
              <SectionTitle>설명</SectionTitle>
              <p className="text-sm leading-relaxed whitespace-pre-line">{tool.description}</p>
            </section>
            <section className="mb-6">
              <SectionTitle>속성</SectionTitle>
              <Attributes tool={tool} detail={detail.data} />
            </section>
          </>
        )}
        <section>
          <SectionTitle>
            파라미터
            {detail.data && (
              <span className="text-muted-foreground ml-1.5 font-normal">{detail.data.params.length}개</span>
            )}
          </SectionTitle>
          {detail.error && <Notice tone="error">{detail.error}</Notice>}
          {!detail.data && !detail.error && <Skeleton className="h-32 rounded-lg" />}
          {detail.data && <Params params={detail.data.params} />}
        </section>
      </div>
    </div>
  );
});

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

const ANNOTATION_LABELS: Record<string, string> = {
  readOnlyHint: '읽기 전용',
  destructiveHint: '파괴적 변경',
  idempotentHint: '멱등',
  openWorldHint: '외부 시스템 접근',
};

function Attributes({ tool, detail }: { tool: ToolRow; detail: ToolDetail | null }) {
  const flags = Object.entries(detail?.annotations ?? {}).filter(([k]) => k in ANNOTATION_LABELS);
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      <Attr label="필요 권한">
        {tool.permissionLabel} <Mono className="text-muted-foreground text-xs">{tool.permission}</Mono>
      </Attr>
      <Attr label="유형">
        <TypeBadges tool={tool} />
      </Attr>
      <Attr label="상태">{tool.enabled ? '사용 중' : '사용 안 함'}</Attr>
      <Attr label="결과 화면 (MCP App)">
        {detail?.view ? (
          <span className="flex items-center gap-1.5">
            <AppWindow className="text-muted-foreground size-3.5" />
            <Mono className="text-xs break-all">{detail.resourceUri}</Mono>
          </span>
        ) : (
          '없음'
        )}
      </Attr>
      <Attr label="노출 대상">
        {detail ? detail.visibility.map((v) => (v === 'model' ? '모델' : '앱(화면)')).join(' · ') : '–'}
      </Attr>
      <Attr label="입력 화면">
        {tool.hasForm ? (
          <span className="flex items-center gap-1.5">
            <FormInput className="text-muted-foreground size-3.5" />
            form_open 지원
          </span>
        ) : (
          '없음'
        )}
      </Attr>
      <Attr label="7일 사용량">
        <Metrics tool={tool} />
      </Attr>
      <Attr label="MCP 힌트">
        {flags.length ? (
          <span className="flex flex-wrap gap-1">
            {flags.map(([k, v]) => (
              <Badge
                key={k}
                variant={v ? 'secondary' : 'outline'}
                className={v ? undefined : 'text-muted-foreground'}
              >
                {ANNOTATION_LABELS[k]} {v ? '예' : '아니오'}
              </Badge>
            ))}
          </span>
        ) : (
          '–'
        )}
      </Attr>
      {tool.note && <Attr label="관리 메모">{tool.note}</Attr>}
    </dl>
  );
}

function Params({ params, nested }: { params: ToolParam[]; nested?: boolean }) {
  if (params.length === 0) return <p className="text-muted-foreground text-sm">입력 파라미터가 없습니다.</p>;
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
            {p.required ? <Badge variant="warning">필수</Badge> : <Badge variant="secondary">선택</Badge>}
            {p.defaultValue !== null && (
              <span className="text-muted-foreground text-xs">
                기본값 <Mono className="text-foreground text-xs">{JSON.stringify(p.defaultValue)}</Mono>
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
