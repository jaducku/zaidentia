import { localized, t } from '@zaidentia/shared/i18n';
import { fmtDateTime, useLoad } from '@zaidentia/ui';
import { ChevronDown, ChevronRight, Search, ShieldCheck } from 'lucide-react';
import { Fragment, useState } from 'react';
import { errorText } from '../App';
import { type AuditRow, api } from '../api';
import { Mono, Notice, PageHeader } from '../components/app';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input } from '../components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';

const CHANNELS: Record<string, string> = localized({
  mcp: 'MCP',
  console: '콘솔',
  portal: '포털',
  system: '시스템',
  worker: '워커',
});

export function AuditPage() {
  const [action, setAction] = useState('');
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [verify, setVerify] = useState<{ ok: boolean; text: string } | null>(null);
  const [verifying, setVerifying] = useState(false);
  const { error, loading } = useLoad(async () => {
    const q = new URLSearchParams();
    if (action) q.set('action', action);
    const data = await api.get<AuditRow[]>(`/audit?${q}`);
    setRows(data);
    return data;
  }, [action]);

  async function more() {
    const last = rows.at(-1);
    if (!last) return;
    const q = new URLSearchParams({ before: String(last.id) });
    if (action) q.set('action', action);
    const data = await api.get<AuditRow[]>(`/audit?${q}`);
    setRows((r) => [...r, ...data]);
  }

  async function runVerify() {
    setVerify(null);
    setVerifying(true);
    try {
      const r = await api.post<{ ok: boolean; checked: number; brokenAtId?: number }>('/audit/verify');
      setVerify(
        r.ok
          ? { ok: true, text: t`무결성 확인 완료: ${r.checked.toLocaleString()}건의 해시 체인이 정상입니다.` }
          : { ok: false, text: t`해시 체인 불일치: 이벤트 #${r.brokenAtId}에서 변조가 의심됩니다.` },
      );
    } catch (err) {
      setVerify({ ok: false, text: errorText(err) });
    } finally {
      setVerifying(false);
    }
  }

  return (
    <>
      <PageHeader
        title={t`감사 로그`}
        description={t`모든 변경과 로그인 이벤트가 해시 체인으로 기록됩니다 (수정·삭제 불가).`}
        actions={
          <Button variant="outline" onClick={() => void runVerify()} disabled={verifying}>
            <ShieldCheck />
            {t`무결성 검증`}
          </Button>
        }
      />
      {verify && <Notice tone={verify.ok ? 'success' : 'error'}>{verify.text}</Notice>}
      <div className="mb-4 flex items-center gap-3">
        <div className="relative">
          <Search className="text-muted-foreground absolute top-2.5 left-2.5 size-4" />
          <Input
            className="w-80 pl-8"
            placeholder={t`액션 접두어 (예: supplier., admin., auth.)`}
            aria-label={t`액션 접두어`}
            value={action}
            onChange={(e) => setAction(e.target.value.trim())}
          />
        </div>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <Card className="py-2">
        <CardContent className="px-3">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-8" />
                <TableHead>#</TableHead>
                <TableHead>{t`시각`}</TableHead>
                <TableHead>{t`채널`}</TableHead>
                <TableHead>{t`사용자`}</TableHead>
                <TableHead>{t`액션`}</TableHead>
                <TableHead>{t`내용`}</TableHead>
                <TableHead>{t`결과`}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {!loading && !rows.length && <TableEmpty colSpan={8}>{t`이벤트가 없습니다.`}</TableEmpty>}
              {rows.map((r) => {
                const open = expanded === r.id;
                return (
                  <Fragment key={r.id}>
                    <TableRow
                      className="cursor-pointer"
                      data-state={open ? 'selected' : undefined}
                      onClick={() => setExpanded(open ? null : r.id)}
                    >
                      <TableCell>
                        <button
                          type="button"
                          className="text-muted-foreground grid place-items-center"
                          aria-expanded={open}
                          aria-label={t`이벤트 ${r.id} 상세`}
                        >
                          {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                        </button>
                      </TableCell>
                      <TableCell>
                        <Mono className="text-muted-foreground">{r.id}</Mono>
                      </TableCell>
                      <TableCell className="text-muted-foreground text-xs whitespace-nowrap">
                        {fmtDateTime(r.occurredAt)}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{CHANNELS[r.channel] ?? r.channel}</Badge>
                      </TableCell>
                      <TableCell>{r.actorName ?? (r.actorType === 'system' ? t`시스템` : '–')}</TableCell>
                      <TableCell>
                        <Mono>{r.action}</Mono>
                      </TableCell>
                      <TableCell className="max-w-[420px] whitespace-normal">{r.summary}</TableCell>
                      <TableCell>
                        {r.outcome === 'success' ? (
                          <Badge variant="success">{t`성공`}</Badge>
                        ) : (
                          <Badge variant={r.outcome === 'denied' ? 'warning' : 'destructive'}>
                            {r.outcome}
                          </Badge>
                        )}
                      </TableCell>
                    </TableRow>
                    {open && (
                      <TableRow className="bg-muted/40 hover:bg-muted/40">
                        <TableCell colSpan={8} className="whitespace-normal">
                          <div className="text-muted-foreground text-xs">
                            {t`대상: ${r.entityType ?? '–'} ${r.entityId ?? ''} · IP ${r.ip ?? '–'}${r.clientId ? t` · 클라이언트 ${r.clientId}` : ''}`}
                          </div>
                          {r.data != null && (
                            <pre className="bg-background mt-2 max-h-80 overflow-auto rounded-md border p-3 font-mono text-xs whitespace-pre-wrap">
                              {JSON.stringify(r.data, null, 2)}
                            </pre>
                          )}
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {rows.length >= 100 && rows.length % 100 === 0 && (
        <div className="mt-4 flex justify-center">
          <Button variant="outline" onClick={() => void more()}>{t`이전 이벤트 더 보기`}</Button>
        </div>
      )}
    </>
  );
}
