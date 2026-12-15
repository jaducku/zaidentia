import { useLoad } from '@zaidentia/ui';
import { useState } from 'react';
import { errorText } from '../App';
import { api, type Me, type ToolRow } from '../api';
import { fmtNum, Mono, Notice, PageHeader } from '../components/app';
import { Badge } from '../components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Switch } from '../components/ui/misc';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../components/ui/table';

export function ToolsPage({ me }: { me: Me }) {
  const { data, error, reload, setData } = useLoad(() => api.get<ToolRow[]>('/mcp/tools'));
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const canEdit = me.permissions.includes('admin:mcp');

  async function toggle(tool: ToolRow, enabled: boolean) {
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
  }

  const groups = [...new Set(data?.map((t) => t.group) ?? [])];
  const enabled = data?.filter((t) => t.enabled).length ?? 0;
  return (
    <>
      <PageHeader
        title="MCP 도구 카탈로그"
        description="Claude·ChatGPT에 노출되는 업무 도구입니다. 사용자는 자신의 권한에 해당하는 도구만 볼 수 있습니다."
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
      <div className="grid grid-cols-1 gap-4">
        {groups.map((g) => {
          const rows = data!.filter((t) => t.group === g);
          return (
            <Card key={g} className="gap-3 pb-2">
              <CardHeader>
                <CardTitle>{g}</CardTitle>
                <CardDescription>{rows.length}개 도구</CardDescription>
              </CardHeader>
              <CardContent className="px-3">
                <Table className="table-fixed">
                  <colgroup>
                    <col className="w-[30%]" />
                    <col className="w-[18%]" />
                    <col className="w-[22%]" />
                    <col className="w-[9%]" />
                    <col className="w-[7%]" />
                    <col className="w-[7%]" />
                    <col className="w-[7%]" />
                  </colgroup>
                  <TableHeader>
                    <TableRow>
                      <TableHead>도구</TableHead>
                      <TableHead>필요 권한</TableHead>
                      <TableHead>유형</TableHead>
                      <TableHead className="text-right">호출(7일)</TableHead>
                      <TableHead className="text-right">실패</TableHead>
                      <TableHead className="text-right">p95</TableHead>
                      <TableHead>사용</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody className="tabular">
                    {rows.map((t) => (
                      <TableRow key={t.name} className={t.enabled ? undefined : 'opacity-60'}>
                        <TableCell className="whitespace-normal">
                          <div className="font-medium">{t.title}</div>
                          <Mono className="text-muted-foreground break-all">{t.name}</Mono>
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs whitespace-normal">
                          {t.permissionLabel}
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {t.readOnly ? (
                              <Badge variant="secondary">조회</Badge>
                            ) : (
                              <Badge variant="warning">변경</Badge>
                            )}
                            {t.hasView && <Badge variant="info">결과 화면</Badge>}
                            {t.appOnly && <Badge variant="outline">앱 전용</Badge>}
                            {t.hasForm && <Badge variant="info">입력 화면</Badge>}
                          </div>
                        </TableCell>
                        <TableCell className="text-right">{fmtNum(t.calls7d)}</TableCell>
                        <TableCell className="text-right">
                          {t.errors7d ? (
                            <span className="text-destructive font-medium">{fmtNum(t.errors7d)}</span>
                          ) : (
                            <span className="text-muted-foreground">0</span>
                          )}
                        </TableCell>
                        <TableCell className="text-right">{t.p95Ms ? `${t.p95Ms}ms` : '–'}</TableCell>
                        <TableCell>
                          <Switch
                            checked={t.enabled}
                            disabled={!canEdit || t.name === 'srm_whoami'}
                            aria-label={`${t.name} 사용`}
                            onCheckedChange={(v) => void toggle(t, v)}
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </>
  );
}
