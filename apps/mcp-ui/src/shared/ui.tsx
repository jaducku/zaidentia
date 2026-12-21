import { intlLocale, t, tx } from '@zaidentia/shared/i18n';
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';
import { type ReactNode, useEffect, useState, useSyncExternalStore } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { type BadgeVariant, Badge as UiBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { cancelAppend, requestAppend } from './paging';

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';
const TONE: Record<Tone, BadgeVariant> = {
  ok: 'success',
  warn: 'warning',
  bad: 'destructive',
  info: 'info',
  neutral: 'secondary',
};

/** A status badge: shadcn/ui's Badge in the tone of the state it names. */
export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <UiBadge variant={TONE[tone]} data-tone={tone}>
      {children}
    </UiBadge>
  );
}

/** A neutral label (type, revision, code): shadcn/ui's outline Badge. */
export function Tag({
  children,
  className,
  title,
}: {
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <UiBadge variant="outline" className={cn('font-normal', className)} title={title}>
      {children}
    </UiBadge>
  );
}

const NOTICE = {
  error: { variant: 'destructive', icon: CircleAlert },
  success: { variant: 'success', icon: CircleCheck },
  info: { variant: 'info', icon: Info },
  warn: { variant: 'warning', icon: TriangleAlert },
} as const;

/** A message above the content (errors, results of an action): shadcn/ui's Alert. */
export function Notice({
  tone,
  children,
  className,
}: {
  tone: keyof typeof NOTICE;
  children: ReactNode;
  className?: string;
}) {
  const { variant, icon: Icon } = NOTICE[tone];
  return (
    <Alert
      variant={variant}
      className={className}
      role={tone === 'error' ? 'alert' : 'status'}
      data-tone={tone}
    >
      <Icon />
      <AlertDescription className="text-current">{children}</AlertDescription>
    </Alert>
  );
}

/** A titled block of content: shadcn/ui's Card, compact for a chat view. */
export function Section({
  title,
  actions,
  children,
  className,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn('gap-3 py-4 shadow-xs', className)}>
      {(title || actions) && (
        <CardHeader className="flex flex-wrap items-center justify-between gap-2 px-4">
          {title && <CardTitle className="text-sm">{title}</CardTitle>}
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </CardHeader>
      )}
      <CardContent className="flex flex-col gap-3 px-4">{children}</CardContent>
    </Card>
  );
}

/** "Nothing here" in place of a list. */
export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="text-muted-foreground rounded-lg border border-dashed px-4 py-8 text-center text-sm">
      {children}
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <div>{children ?? <span className="muted">-</span>}</div>
    </div>
  );
}

/** The stylesheet's phone breakpoint (ADR-0029). */
const NARROW = '(max-width: 640px)';

/** Whether the host gives the view a phone's width. */
export function useNarrow(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const media = window.matchMedia(NARROW);
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    },
    () => window.matchMedia(NARROW).matches,
  );
}

/**
 * Paging under a list. Desktop: previous / next. Phones, when the view passes `shown` (the number
 * of rows on screen): one "more" button, and the next page is added below the rows already there.
 */
export function Pager({
  page,
  pageSize,
  total,
  shown,
  onPage,
  busy,
}: {
  page: number;
  pageSize: number;
  total: number;
  shown?: number;
  onPage: (p: number) => void;
  busy?: boolean;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const narrow = useNarrow();
  // A "more" request that failed must not turn a later page into an append.
  useEffect(() => {
    if (!busy) cancelAppend();
  }, [busy]);

  if (narrow && shown !== undefined) {
    // More rows than one page holds: earlier pages are still on screen, so there is no "previous".
    const appended = shown > pageSize;
    return (
      <div className="pager more">
        <span>{t`총 ${total.toLocaleString(intlLocale())}건 중 ${shown.toLocaleString(intlLocale())}건 표시`}</span>
        {(page > 1 && !appended) || page < pages ? (
          <div className="btns">
            {page > 1 && !appended && (
              <Button variant="outline" size="sm" disabled={busy} onClick={() => onPage(page - 1)}>
                {t`이전`}
              </Button>
            )}
            {page < pages && (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => {
                  requestAppend();
                  onPage(page + 1);
                }}
              >
                {busy ? t`불러오는 중` : t`더 보기`}
              </Button>
            )}
          </div>
        ) : null}
      </div>
    );
  }
  return (
    <div className="pager">
      <span>{t`총 ${total.toLocaleString(intlLocale())}건 · ${page}/${pages} 페이지`}</span>
      <div className="btns">
        <Button variant="outline" size="sm" disabled={busy || page <= 1} onClick={() => onPage(page - 1)}>
          {t`이전`}
        </Button>
        <Button variant="outline" size="sm" disabled={busy || page >= pages} onClick={() => onPage(page + 1)}>
          {t`다음`}
        </Button>
      </div>
    </div>
  );
}

export function Loading() {
  return (
    <div className="grid gap-3" role="status" aria-busy="true" aria-label={t`불러오는 중`}>
      <Skeleton className="h-6 w-48" />
      <Skeleton className="h-4 w-72 max-w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

export function formatDate(iso: string | null | undefined) {
  if (!iso) return '-';
  return new Date(iso).toLocaleDateString(intlLocale(), {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

/** Inline confirmation for decisions that need a reason (recorded in the audit log). */
export function ReasonConfirm({
  title,
  actionLabel,
  busy,
  danger,
  onConfirm,
  onCancel,
}: {
  title: string;
  actionLabel: string;
  busy?: boolean;
  danger?: boolean;
  onConfirm: (reason: string) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <form
      className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs"
      onSubmit={async (e) => {
        e.preventDefault();
        await onConfirm(reason.trim());
      }}
    >
      <strong>{title}</strong>
      <span className="text-muted-foreground text-xs">{t`사유는 감사 로그에 기록됩니다.`}</span>
      <Textarea
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder={t`사유 (2자 이상)`}
        required
        minLength={2}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          size="sm"
          variant={danger ? 'destructive' : 'default'}
          disabled={busy || reason.trim().length < 2}
        >
          {actionLabel}
        </Button>
        <Button variant="outline" size="sm" onClick={onCancel}>
          {tx('verb')`취소`}
        </Button>
      </div>
    </form>
  );
}

export function fmtQty(n: number) {
  return n.toLocaleString(intlLocale(), { maximumFractionDigits: 6 });
}

const KPI_BAR: Record<Exclude<Tone, 'neutral'>, string> = {
  ok: 'before:bg-success',
  info: 'before:bg-info',
  warn: 'before:bg-warning',
  bad: 'before:bg-destructive',
};

/**
 * A figure tile (count, amount, rate): a small shadcn/ui card. A tone adds a short status bar on the
 * left; with onClick the tile is a button (e.g. opens the list behind the figure).
 */
export function Kpi({
  label,
  value,
  sub,
  tone,
  onClick,
  disabled,
  pressed,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  tone?: Tone;
  onClick?: () => void;
  disabled?: boolean;
  /** For a tile that toggles a filter: whether it is on. */
  pressed?: boolean;
  className?: string;
}) {
  const cls = cn(
    'bg-card text-card-foreground relative flex min-w-0 flex-col items-start gap-0.5 rounded-xl border px-4 py-3 text-left shadow-xs',
    tone &&
      tone !== 'neutral' &&
      `pl-5 before:absolute before:inset-y-3 before:left-2 before:w-[3px] before:rounded-full ${KPI_BAR[tone]}`,
    onClick &&
      'hover:bg-accent/50 focus-visible:border-ring focus-visible:ring-ring/50 cursor-pointer outline-none transition-colors focus-visible:ring-[3px] disabled:cursor-default disabled:opacity-60',
    pressed && 'border-primary ring-primary/20 ring-2',
    className,
  );
  const body = (
    <>
      <span className="text-muted-foreground text-xs">{label}</span>
      <span className="text-xl font-semibold tabular-nums">{value}</span>
      {sub != null && <span className="text-muted-foreground text-xs">{sub}</span>}
    </>
  );
  return onClick ? (
    <button
      type="button"
      data-slot="kpi"
      className={cls}
      onClick={onClick}
      disabled={disabled}
      aria-pressed={pressed}
    >
      {body}
    </button>
  ) : (
    <div data-slot="kpi" className={cls}>
      {body}
    </div>
  );
}

/** A row of Kpi tiles that wraps to the width of the view. */
export function Kpis({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('grid grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-2', className)}>
      {children}
    </div>
  );
}
