import { intlLocale, msg, t, tr } from '@zaidentia/shared/i18n';
import { fmtDateTime, useLoad } from '@zaidentia/ui';
import { CheckCircle2, Clock, RefreshCw, Search, Settings2, XCircle } from 'lucide-react';
import { useState } from 'react';
import { api } from '../api';
import { fmtNum, Notice, PageHeader, StatCard } from '../components/app';
import { Badge, type BadgeVariant } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input, NativeSelect } from '../components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';
import { cn } from '../lib/utils';

type MailStatus = 'queued' | 'sent' | 'failed' | 'not_configured';
interface MailRow {
  id: string;
  to: string;
  subject: string;
  status: MailStatus;
  attempts: number;
  lastError: string | null;
  relatedType: string | null;
  createdAt: string;
  sentAt: string | null;
}
interface MailPage {
  items: MailRow[];
  total: number;
  page: number;
  pageSize: number;
  counts: Partial<Record<MailStatus, number>>;
}

/** `label` is a message id: show it with `tr()`. */
const STATUS: Record<MailStatus, { label: string; variant: BadgeVariant; icon: typeof Clock }> = {
  queued: { label: msg('대기'), variant: 'info', icon: Clock },
  sent: { label: msg('발송'), variant: 'success', icon: CheckCircle2 },
  failed: { label: msg('실패'), variant: 'destructive', icon: XCircle },
  not_configured: { label: msg('SMTP 미설정'), variant: 'warning', icon: Settings2 },
};

export function MailPage() {
  const [status, setStatus] = useState<MailStatus | ''>('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const {
    data,
    error: loadError,
    loading,
    reload,
  } = useLoad(() => {
    const p = new URLSearchParams({ page: String(page), pageSize: '50' });
    if (status) p.set('status', status);
    if (q) p.set('q', q);
    return api.get<MailPage>(`/mail?${p}`);
  }, [status, q, page]);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <>
      <PageHeader
        title={t`메일 발송함`}
        description={t`SRM이 보낸 메일과 발송 상태입니다. SMTP를 고친 뒤 실패·미발송 메일을 다시 보낼 수 있습니다. 사용자가 받는 알림은 메일 설정과 관계없이 알림함에 남습니다.`}
      />
      <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        {(Object.keys(STATUS) as MailStatus[]).map((s) => {
          const Icon = STATUS[s].icon;
          return (
            <StatCard
              key={s}
              icon={<Icon />}
              label={tr(STATUS[s].label)}
              value={fmtNum(data ? (data.counts[s] ?? 0) : undefined)}
            />
          );
        })}
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <NativeSelect
          className="w-40"
          value={status}
          aria-label={t`상태`}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value as MailStatus | '');
          }}
        >
          <option value="">{t`전체 상태`}</option>
          {(Object.keys(STATUS) as MailStatus[]).map((s) => (
            <option key={s} value={s}>
              {tr(STATUS[s].label)}
            </option>
          ))}
        </NativeSelect>
        <div className="relative">
          <Search className="text-muted-foreground absolute top-2.5 left-2.5 size-4" />
          <Input
            className="w-72 pl-8"
            placeholder={t`받는 사람 또는 제목`}
            aria-label={t`받는 사람 또는 제목`}
            value={q}
            onChange={(e) => {
              setPage(1);
              setQ(e.target.value.trim());
            }}
          />
        </div>
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          onClick={() => void reload()}
          disabled={loading}
        >
          <RefreshCw className={cn(loading && 'animate-spin')} />
          {t`새로고침`}
        </Button>
      </div>
      {(loadError || error) && <Notice tone="error">{loadError ?? error}</Notice>}
      <Card className="py-2">
        <CardContent className="px-3">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t`생성`}</TableHead>
                <TableHead>{t`받는 사람`}</TableHead>
                <TableHead>{t`제목`}</TableHead>
                <TableHead>{t`상태`}</TableHead>
                <TableHead className="text-right">{t`시도`}</TableHead>
                <TableHead>{t`발송`}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {data && !data.items.length && <TableEmpty colSpan={7}>{t`메일이 없습니다.`}</TableEmpty>}
              {data?.items.map((m) => (
                <TableRow key={m.id}>
                  <TableCell className="text-muted-foreground text-xs whitespace-nowrap">
                    {fmtDateTime(m.createdAt)}
                  </TableCell>
                  <TableCell className="text-sm">{m.to}</TableCell>
                  <TableCell className="max-w-[360px] truncate">{m.subject}</TableCell>
                  <TableCell>
                    <Badge variant={STATUS[m.status].variant}>{tr(STATUS[m.status].label)}</Badge>
                    {m.lastError && (
                      <div
                        className="text-muted-foreground mt-1 max-w-[280px] truncate text-xs"
                        title={m.lastError}
                      >
                        {m.lastError}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="tabular text-right">{m.attempts}</TableCell>
                  <TableCell className="text-muted-foreground text-xs whitespace-nowrap">
                    {fmtDateTime(m.sentAt)}
                  </TableCell>
                  <TableCell className="text-right">
                    {(m.status === 'failed' || m.status === 'not_configured') && (
                      <Button
                        variant="outline"
                        size="xs"
                        disabled={busy === m.id}
                        onClick={async () => {
                          setBusy(m.id);
                          setError(null);
                          try {
                            await api.post(`/mail/${m.id}/retry`);
                            await reload();
                          } catch (err) {
                            setError((err as Error).message);
                          } finally {
                            setBusy(null);
                          }
                        }}
                      >{t`다시 보내기`}</Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {data && data.total > data.pageSize && (
        <div className="mt-4 flex items-center justify-end gap-2">
          <span className="text-muted-foreground text-sm">
            {t`총 ${data.total.toLocaleString(intlLocale())}건 · ${page}/${pages}`}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >{t`이전`}</Button>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= pages}
            onClick={() => setPage(page + 1)}
          >{t`다음`}</Button>
        </div>
      )}
    </>
  );
}
