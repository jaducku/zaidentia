import { useLoad } from '@zaidentia/ui';
import { AppWindow, FormInput, Lock, Search, X } from 'lucide-react';
import {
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

export function ToolsPage({ me }: { me: Me }) {
  const { data, error, reload, setData } = useLoad(() => api.get<ToolRow[]>('/mcp/tools'));
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<string>('all');
  const [kind, setKind] = useState<Kind>('all');
  const [open, setOpen] = useState<{ tool: ToolRow; card: HTMLElement } | null>(null);
  const canEdit = me.permissions.includes('admin:mcp');

  const toggle = useCallback(
    async (tool: ToolRow, enabled: boolean) => {
      setData((rows) => rows?.map((r) => (r.name === tool.name ? { ...r, enabled } : r)) ?? rows);
      setOpen((o) => (o && o.tool.name === tool.name ? { ...o, tool: { ...o.tool, enabled } } : o));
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
  const onOpen = useCallback((tool: ToolRow, card: HTMLElement) => setOpen({ tool, card }), []);
  const onClosed = useCallback(() => setOpen(null), []);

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

  return (
    <>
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
            hidden={open?.tool.name === t.name}
            canEdit={canEdit}
            onToggle={onToggle}
            onOpen={onOpen}
          />
        ))}
      </div>
      {open && (
        <ToolFlip
          tool={open.tool}
          card={open.card}
          canEdit={canEdit}
          onToggle={(v) => onToggle(open.tool, v)}
          onClosed={onClosed}
        />
      )}
    </>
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

/** Front face content, shared by the grid card and the flipping copy. */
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
        {/* The switch must not flip the card. */}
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

/** Memoised: opening one card must not re-render the other ~200 while the flip runs. */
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
        'bg-card text-card-foreground focus-visible:ring-ring/50 h-52 cursor-pointer rounded-xl border shadow-sm outline-none focus-visible:ring-[3px]',
        !tool.enabled && 'opacity-60',
        hidden && 'invisible',
      )}
    >
      <ToolFront tool={tool} canEdit={canEdit} onToggle={(v) => onToggle(tool, v)} />
    </div>
  );
});

const FLIP_MS = 620;
// One ease over the whole move; keyframe segments stay linear so the turn never stalls half way.
const FLIP_EASE = 'cubic-bezier(0.45, 0, 0.2, 1)';

type Box = { left: number; top: number; width: number; height: number };

function panelBox(): Box {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(760, vw - 32);
  const height = Math.min(720, vh - 48);
  return { left: (vw - width) / 2, top: (vh - height) / 2, width, height };
}

/**
 * Keyframes for the two faces. Each face is an ordinary 2D element with its own perspective, laid out
 * once at the panel's box: the front turns from 0 to 90 degrees (edge-on, invisible), then the back
 * turns from -90 to 0 while the pair grows from the card's box to the panel's. No preserve-3d and no
 * backface-visibility, which some browsers and GPU settings flatten (the flip then shows as a zoom).
 * Only transform and opacity change, so the compositor runs it with no layout or repaint per frame.
 */
function flipFrames(from: DOMRect, to: Box): { front: Keyframe[]; back: Keyframe[] } {
  const dx = from.left + from.width / 2 - (to.left + to.width / 2);
  const dy = from.top + from.height / 2 - (to.top + to.height / 2);
  const sx = from.width / to.width;
  const sy = from.height / to.height;
  const at = (p: number, z: number, r: number) =>
    `perspective(1600px) translate3d(${dx * (1 - p)}px, ${dy * (1 - p)}px, ${z}px) ` +
    `scale(${sx + (1 - sx) * p}, ${sy + (1 - sy) * p}) rotateY(${r}deg)`;
  // Lift towards the viewer while edge-on, for depth.
  const LIFT = 80;
  return {
    front: [
      { offset: 0, transform: at(0, 0, 0), opacity: 1 },
      { offset: 0.5, transform: at(0.5, LIFT, 90), opacity: 1 },
      { offset: 0.5, transform: at(0.5, LIFT, 90), opacity: 0 },
      { offset: 1, transform: at(1, 0, 90), opacity: 0 },
    ],
    back: [
      { offset: 0, transform: at(0, 0, -90), opacity: 0 },
      { offset: 0.5, transform: at(0.5, LIFT, -90), opacity: 0 },
      { offset: 0.5, transform: at(0.5, LIFT, -90), opacity: 1 },
      { offset: 1, transform: at(1, 0, 0), opacity: 1 },
    ],
  };
}

/** The clicked card, lifted out of the grid: it flips over while growing into the detail panel. */
function ToolFlip({
  tool,
  card,
  canEdit,
  onToggle,
  onClosed,
}: {
  tool: ToolRow;
  card: HTMLElement;
  canEdit: boolean;
  onToggle: (v: boolean) => void;
  onClosed: () => void;
}) {
  const [box] = useState(panelBox);
  const [from] = useState(() => card.getBoundingClientRect());
  // The detail is shown once the flip has finished, so its arrival never repaints a face mid-turn.
  const [settled, setSettled] = useState(false);
  const frontRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLButtonElement>(null);
  const anims = useRef<Animation[]>([]);
  const closing = useRef(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const detail = useLoad(() => api.get<ToolDetail>(`/mcp/tools/${encodeURIComponent(tool.name)}`));
  const reduced = useMemo(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
  const shown = settled ? detail.data : null;

  // Before the first paint, so the panel never shows at full size for a frame.
  useLayoutEffect(() => {
    const back = backRef.current;
    const bd = backdrop.current;
    if (!back || !bd) return;
    const timing: KeyframeAnimationOptions = {
      duration: reduced ? 150 : FLIP_MS,
      easing: FLIP_EASE,
      fill: 'both',
    };
    const list: Animation[] = [bd.animate([{ opacity: 0 }, { opacity: 1 }], timing)];
    if (reduced) list.push(back.animate([{ opacity: 0 }, { opacity: 1 }], timing));
    else {
      const frames = flipFrames(from, box);
      list.push(back.animate(frames.back, timing));
      if (frontRef.current) list.push(frontRef.current.animate(frames.front, timing));
    }
    anims.current = list;
    list[1]?.finished.then(
      () => {
        if (closing.current) return;
        setSettled(true);
        closeRef.current?.focus({ preventScroll: true });
      },
      () => {},
    );
    return () => {
      for (const a of list) a.cancel();
    };
  }, [box, from, reduced]);

  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    const [fade, back, front] = anims.current;
    if (!fade || !back) return onClosed();
    // Go back to where the card is now (the page may have scrolled), from wherever the flip is.
    if (!reduced && front) {
      const frames = flipFrames(card.getBoundingClientRect(), box);
      (back.effect as KeyframeEffect).setKeyframes(frames.back);
      (front.effect as KeyframeEffect).setKeyframes(frames.front);
    }
    for (const a of anims.current) a.reverse();
    back.finished.then(onClosed, onClosed);
  }, [box, card, onClosed, reduced]);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  return (
    <div className="fixed inset-0 z-50">
      <button
        ref={backdrop}
        type="button"
        aria-label="닫기"
        tabIndex={-1}
        onClick={close}
        className="absolute inset-0 bg-black/45 opacity-0"
      />
      <div role="dialog" aria-modal="true" aria-label={`${tool.title} 상세`}>
        {!reduced && (
          <div ref={frontRef} className="flip-face" style={box} aria-hidden="true">
            {/* Laid out at the card's own size and stretched to the panel, so at the start it is pixel-exact. */}
            <div
              className="bg-card text-card-foreground origin-top-left overflow-hidden rounded-xl border shadow-sm"
              style={{
                width: from.width,
                height: from.height,
                transform: `scale(${box.width / from.width}, ${box.height / from.height})`,
              }}
            >
              <ToolFront tool={tool} canEdit={false} onToggle={() => {}} />
            </div>
          </div>
        )}
        <div
          ref={backRef}
          className="flip-face bg-card text-card-foreground flex flex-col overflow-hidden rounded-2xl border shadow-2xl"
          style={box}
        >
          <div className="flex items-start gap-3 border-b px-6 py-5">
            <div className="min-w-0 flex-1">
              <div className="text-muted-foreground mb-1 text-xs font-medium">{tool.group}</div>
              <h2 className="text-lg leading-tight font-semibold">{tool.title}</h2>
              <Mono className="text-muted-foreground text-xs">{tool.name}</Mono>
            </div>
            <Switch
              checked={tool.enabled}
              disabled={!canEdit || tool.name === 'srm_whoami'}
              aria-label={`${tool.name} 사용`}
              onCheckedChange={onToggle}
            />
            <Button ref={closeRef} variant="ghost" size="icon" onClick={close} aria-label="닫기">
              <X />
            </Button>
          </div>
          <div className="flex-1 overflow-y-auto px-6 py-5">
            <section className="mb-6">
              <SectionTitle>설명</SectionTitle>
              <p className="text-sm leading-relaxed whitespace-pre-line">{tool.description}</p>
            </section>
            <section className="mb-6">
              <SectionTitle>속성</SectionTitle>
              <Attributes tool={tool} detail={shown ?? null} />
            </section>
            <section>
              <SectionTitle>
                파라미터
                {shown && (
                  <span className="text-muted-foreground ml-1.5 font-normal">{shown.params.length}개</span>
                )}
              </SectionTitle>
              {detail.error && <Notice tone="error">{detail.error}</Notice>}
              {!shown && !detail.error && <Skeleton className="h-32 rounded-lg" />}
              {shown && <Params params={shown.params} />}
            </section>
          </div>
        </div>
      </div>
    </div>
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
