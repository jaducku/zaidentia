import { intlLocale } from '@zaidentia/shared/i18n';
import { AlertCircle, CheckCircle2, Info, TriangleAlert } from 'lucide-react';
import { Fragment, type ReactNode } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge, type BadgeVariant } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0 space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="text-muted-foreground max-w-3xl text-sm">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

const NOTICE_ICON = {
  error: AlertCircle,
  success: CheckCircle2,
  info: Info,
  warning: TriangleAlert,
} as const;
const NOTICE_VARIANT = {
  error: 'destructive',
  success: 'success',
  info: 'info',
  warning: 'warning',
} as const;

/** Inline status message (icon + text, never color alone). */
export function Notice({
  tone,
  children,
  className,
}: {
  tone: keyof typeof NOTICE_ICON;
  children: ReactNode;
  className?: string;
}) {
  const Icon = NOTICE_ICON[tone];
  return (
    <Alert
      variant={NOTICE_VARIANT[tone]}
      className={cn('mb-4', className)}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      <Icon />
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}

/** Legacy tone names used across the console → shadcn badge variants. */
export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';
const TONE: Record<Tone, BadgeVariant> = {
  ok: 'success',
  warn: 'warning',
  bad: 'destructive',
  info: 'info',
  neutral: 'secondary',
};
export function ToneBadge({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <Badge variant={TONE[tone]}>{children}</Badge>;
}

export function StatCard({
  label,
  value,
  hint,
  icon,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <Card className="gap-2 py-4">
      <CardContent className="px-4">
        <div className="text-muted-foreground flex items-center justify-between gap-2 text-xs font-medium">
          {label}
          {icon && <span className="[&_svg]:size-4">{icon}</span>}
        </div>
        <div className="tabular mt-1.5 text-2xl font-semibold tracking-tight">{value}</div>
        {hint && <div className="text-muted-foreground mt-1 text-xs">{hint}</div>}
      </CardContent>
    </Card>
  );
}

export function Mono({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('font-mono text-xs', className)}>{children}</span>;
}

/**
 * Renders a translated sentence with the given code tokens (interpolated into it) in `<code>`,
 * so a sentence stays one message: `withCode(t`파일 ${'.mcp.json'}에 넣으세요`, ['.mcp.json'])`.
 */
export function withCode(text: string, codes: readonly string[]): ReactNode {
  const escaped = codes.map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!escaped.length) return text;
  return text.split(new RegExp(`(${escaped.join('|')})`)).map((part, i) =>
    // biome-ignore lint/suspicious/noArrayIndexKey: parts of one static sentence, never reordered
    codes.includes(part) ? <code key={i}>{part}</code> : <Fragment key={i}>{part}</Fragment>,
  );
}

export const fmtNum = (n: number | null | undefined) =>
  n === null || n === undefined ? '–' : n.toLocaleString(intlLocale());

/** Always-open modal for the console's "render when editing" pattern; closing calls onClose. */
export function AppDialog({
  title,
  description,
  onClose,
  className,
  children,
}: {
  title: string;
  description?: ReactNode;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={className} {...(description ? {} : { 'aria-describedby': undefined })}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
