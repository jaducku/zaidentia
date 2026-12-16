import { t } from '@zaidentia/shared/i18n';
import { fmtDateTime, useLoad } from '@zaidentia/ui';
import { RefreshCw, Search } from 'lucide-react';
import { useState } from 'react';
import { api, type ToolCall } from '../api';
import { Mono, Notice, PageHeader } from '../components/app';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Checkbox } from '../components/ui/misc';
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

export function ToolCallsPage() {
  const [tool, setTool] = useState('');
  const [errorsOnly, setErrorsOnly] = useState(false);
  const { data, error, loading, reload } = useLoad(() => {
    const q = new URLSearchParams();
    if (tool) q.set('tool', tool);
    if (errorsOnly) q.set('outcome', 'error');
    return api.get<ToolCall[]>(`/mcp/calls?${q}`);
  }, [tool, errorsOnly]);
  return (
    <>
      <PageHeader
        title={t`MCP 호출 로그`}
        description={t`도구 호출 최근 200건. 인자 원문은 저장하지 않고 결과·소요시간만 기록합니다.`}
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative">
          <Search className="text-muted-foreground absolute top-2.5 left-2.5 size-4" />
          <Input
            className="w-72 pl-8"
            placeholder={t`도구 이름 (예: supplier_search)`}
            aria-label={t`도구 이름`}
            value={tool}
            onChange={(e) => setTool(e.target.value.trim())}
          />
        </div>
        <div className="flex items-center gap-2">
          <Checkbox
            id="errors-only"
            checked={errorsOnly}
            onCheckedChange={(v) => setErrorsOnly(v === true)}
          />
          <Label htmlFor="errors-only" className="font-normal">{t`실패만`}</Label>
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
      {error && <Notice tone="error">{error}</Notice>}
      <Card className="py-2">
        <CardContent className="px-3">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t`시각`}</TableHead>
                <TableHead>{t`도구`}</TableHead>
                <TableHead>{t`사용자`}</TableHead>
                <TableHead>{t`클라이언트`}</TableHead>
                <TableHead>{t`결과`}</TableHead>
                <TableHead className="text-right">{t`소요`}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="tabular">
              {data && !data.length && <TableEmpty colSpan={6}>{t`호출 기록이 없습니다.`}</TableEmpty>}
              {data?.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="text-muted-foreground text-xs whitespace-nowrap">
                    {fmtDateTime(c.occurredAt)}
                  </TableCell>
                  <TableCell>
                    <Mono>{c.toolName}</Mono>
                  </TableCell>
                  <TableCell>{c.userName ?? <span className="text-muted-foreground">–</span>}</TableCell>
                  <TableCell>
                    <Mono className="text-muted-foreground">
                      {c.clientId ? c.clientId.slice(0, 12) : '–'}
                    </Mono>
                  </TableCell>
                  <TableCell>
                    {c.outcome === 'success' ? (
                      <Badge variant="success">{t`성공`}</Badge>
                    ) : (
                      <div>
                        <Badge variant={c.outcome === 'denied' ? 'warning' : 'destructive'}>
                          {c.errorCode ?? c.outcome}
                        </Badge>
                        {c.errorMessage && (
                          <div
                            className="text-muted-foreground mt-1 max-w-[360px] truncate text-xs"
                            title={c.errorMessage}
                          >
                            {c.errorMessage}
                          </div>
                        )}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-right">{c.durationMs}ms</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}
