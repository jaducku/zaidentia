import { localized, t } from '@zaidentia/shared/i18n';
import { useLoad } from '@zaidentia/ui';
import { api } from '../api';
import { Mono, Notice, PageHeader } from '../components/app';
import { Card, CardContent } from '../components/ui/card';
import { Table, TableBody, TableCell, TableRow } from '../components/ui/table';

const LABELS: Record<string, string> = localized({
  version: '버전',
  role: '실행 역할',
  nodeVersion: 'Node.js',
  publicUrl: 'MCP 공개 주소',
  consoleUrl: '콘솔 주소',
  portalUrl: '포털 주소',
  issuer: 'OIDC Issuer',
});

export function SystemPage() {
  const { data, error } = useLoad(() => api.get<Record<string, string>>('/system'));
  return (
    <>
      <PageHeader title={t`시스템 정보`} description={t`이 SRM 인스턴스의 실행 정보입니다.`} />
      {error && <Notice tone="error">{error}</Notice>}
      <Card className="max-w-3xl py-2">
        <CardContent className="px-3">
          <Table>
            <TableBody>
              {data &&
                Object.entries(data).map(([k, v]) => (
                  <TableRow key={k}>
                    <TableCell className="text-muted-foreground w-48 text-xs">{LABELS[k] ?? k}</TableCell>
                    <TableCell>
                      <Mono className="break-all">{v}</Mono>
                    </TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </>
  );
}
