import { intlLocale, t, tr, tx } from '@zaidentia/shared/i18n';
import { fmtDateTime, useLoad } from '@zaidentia/ui';
import { KeyRound, Plus } from 'lucide-react';
import { useState } from 'react';
import { errorText } from '../App';
import { api, type PatItem, type PatPolicy } from '../api';
import { AppDialog, Mono, Notice, PageHeader, ToneBadge } from '../components/app';
import { CopyButton, PAT_STATUS, PatUsage } from '../components/pat';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { DialogFooter } from '../components/ui/dialog';
import { Input, NativeSelect } from '../components/ui/input';
import { Field } from '../components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';

interface MyTokens {
  items: PatItem[];
  policy: PatPolicy;
  mcpUrl: string;
}

const LIFETIMES = [7, 30, 90, 180, 365, 730];

export function daysLeft(iso: string) {
  return Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000);
}

export function ExpiryCell({ item }: { item: PatItem }) {
  const left = daysLeft(item.expiresAt);
  return (
    <>
      {fmtDateTime(item.expiresAt)}
      {item.status === 'active' && (
        <div className={left <= 14 ? 'text-warning text-xs font-medium' : 'text-muted-foreground text-xs'}>
          {t`${left}일 남음`}
        </div>
      )}
    </>
  );
}

/** Self-service personal access tokens for the MCP endpoint (ADR-0021). */
export function MyTokensPage() {
  const { data, error: loadError, reload } = useLoad(() => api.get<MyTokens>('/me/tokens'));
  const [creating, setCreating] = useState(false);
  const [issued, setIssued] = useState<{ token: string; item: PatItem } | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function revoke(item: PatItem) {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/me/tokens/${item.id}/revoke`);
      setNotice(
        t`'${item.name}' 토큰을 폐기했습니다. 이 토큰을 쓰던 클라이언트는 더 이상 연결되지 않습니다.`,
      );
      setRevoking(null);
      await reload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const active = data?.items.filter((tok) => tok.status === 'active').length ?? 0;
  return (
    <>
      <PageHeader
        title={t`내 MCP 토큰`}
        description={t`개인 액세스 토큰(PAT)은 OAuth 로그인 창을 띄울 수 없는 도구(Claude Code, Claude API, 스크립트)에서 SRM MCP 서버에 연결할 때 씁니다. 토큰은 내 권한 그대로 동작합니다.`}
        actions={
          <Button onClick={() => setCreating(true)} disabled={!data?.policy.enabled}>
            <Plus />
            {t`새 토큰 발급`}
          </Button>
        }
      />
      {data && !data.policy.enabled && (
        <Notice tone="warning">{t`관리자가 개인 액세스 토큰 사용을 중지했습니다. 기존 토큰도 지금은 연결되지 않습니다.`}</Notice>
      )}
      {notice && <Notice tone="success">{notice}</Notice>}
      {(loadError || error) && <Notice tone="error">{loadError ?? error}</Notice>}

      <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,1fr)_420px]">
        <Card className="py-2">
          <CardContent className="px-3">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t`이름`}</TableHead>
                  <TableHead>{t`토큰`}</TableHead>
                  <TableHead>{t`상태`}</TableHead>
                  <TableHead>{t`만료`}</TableHead>
                  <TableHead>{t`마지막 사용`}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {data && data.items.length === 0 && (
                  <TableEmpty
                    colSpan={6}
                  >{t`발급한 토큰이 없습니다. 새 토큰 발급을 눌러 시작하세요.`}</TableEmpty>
                )}
                {data?.items.map((tok) => (
                  <TableRow key={tok.id}>
                    <TableCell className="min-w-44">
                      <div className="font-medium">{tok.name}</div>
                      <div className="text-muted-foreground text-xs">{t`${fmtDateTime(tok.createdAt)} 발급`}</div>
                    </TableCell>
                    <TableCell>
                      <Mono>{tok.tokenPrefix}…</Mono>
                    </TableCell>
                    <TableCell>
                      <ToneBadge tone={PAT_STATUS[tok.status].tone}>
                        {tr(PAT_STATUS[tok.status].label)}
                      </ToneBadge>
                    </TableCell>
                    <TableCell className="tabular text-sm whitespace-nowrap">
                      <ExpiryCell item={tok} />
                    </TableCell>
                    <TableCell className="tabular text-sm whitespace-nowrap">
                      {tok.lastUsedAt ? (
                        fmtDateTime(tok.lastUsedAt)
                      ) : (
                        <span className="text-muted-foreground">{t`사용 전`}</span>
                      )}
                      {tok.lastUsedIp && (
                        <div className="text-muted-foreground text-xs">{tok.lastUsedIp}</div>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {tok.status === 'active' &&
                        (revoking === tok.id ? (
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="destructive"
                              size="xs"
                              disabled={busy}
                              onClick={() => void revoke(tok)}
                            >{t`폐기 확정`}</Button>
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => setRevoking(null)}
                            >{t`닫기`}</Button>
                          </div>
                        ) : (
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={() => setRevoking(tok.id)}
                          >{t`폐기`}</Button>
                        ))}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <div className="grid content-start gap-4">
          <Card>
            <CardHeader>
              <CardTitle>{t`사용 방법`}</CardTitle>
              <CardDescription>{t`요청 헤더에 토큰을 넣어 연결합니다.`}</CardDescription>
            </CardHeader>
            <CardContent>{data && <PatUsage mcpUrl={data.mcpUrl} />}</CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t`알아둘 점`}</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="text-muted-foreground grid list-disc gap-1.5 pl-4 text-sm">
                <li>{t`Claude·ChatGPT 앱의 커넥터는 지금처럼 SSO(OAuth) 연결을 쓰세요.`}</li>
                <li>{t`토큰은 발급할 때 한 번만 보입니다. 잃어버리면 폐기하고 새로 발급하세요.`}</li>
                <li>{t`토큰이 노출됐다면 바로 폐기하세요. 폐기 즉시 연결이 끊깁니다.`}</li>
                <li>{t`사용 중인 토큰은 최대 10개, 유효기간은 최대 ${data?.policy.maxDays ?? '–'}일입니다. 지금 ${active}개를 쓰고 있습니다.`}</li>
              </ul>
            </CardContent>
          </Card>
        </div>
      </div>

      {creating && data && (
        <CreateDialog
          policy={data.policy}
          onClose={() => setCreating(false)}
          onCreated={async (result) => {
            setCreating(false);
            setIssued(result);
            setNotice(null);
            await reload();
          }}
        />
      )}
      {issued && data && (
        <IssuedDialog issued={issued} mcpUrl={data.mcpUrl} onClose={() => setIssued(null)} />
      )}
    </>
  );
}

function CreateDialog({
  policy,
  onClose,
  onCreated,
}: {
  policy: PatPolicy;
  onClose: () => void;
  onCreated: (result: { token: string; item: PatItem }) => Promise<void>;
}) {
  const options = [...new Set([...LIFETIMES, policy.defaultDays, policy.maxDays])]
    .filter((d) => d <= policy.maxDays)
    .sort((a, b) => a - b);
  const [name, setName] = useState('');
  const [days, setDays] = useState(policy.defaultDays);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await api.post<{ token: string; item: PatItem }>('/me/tokens', {
        name: name.trim(),
        expiresInDays: days,
      });
      await onCreated(result);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <AppDialog
      title={t`새 토큰 발급`}
      description={t`어디에 쓰는 토큰인지 알 수 있게 이름을 붙이세요. 토큰은 내 권한 그대로 동작합니다.`}
      onClose={onClose}
    >
      <form className="grid gap-4" onSubmit={(e) => void submit(e)}>
        {error && (
          <Notice tone="error" className="mb-0">
            {error}
          </Notice>
        )}
        <Field label={t`이름`} htmlFor="pat-name" hint={t`예: 노트북 Claude Code, 주간 리포트 스크립트`}>
          <Input
            id="pat-name"
            value={name}
            maxLength={60}
            required
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field
          label={t`유효기간`}
          htmlFor="pat-days"
          hint={t`관리자가 정한 최대 유효기간은 ${policy.maxDays}일입니다.`}
        >
          <NativeSelect id="pat-days" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {options.map((d) => (
              <option key={d} value={d}>
                {t`${d}일 (${new Date(Date.now() + d * 86_400_000).toLocaleDateString(intlLocale())} 만료)`}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>{tx('verb')`취소`}</Button>
          <Button type="submit" disabled={busy || !name.trim()}>
            <KeyRound />
            {t`발급`}
          </Button>
        </DialogFooter>
      </form>
    </AppDialog>
  );
}

function IssuedDialog({
  issued,
  mcpUrl,
  onClose,
}: {
  issued: { token: string; item: PatItem };
  mcpUrl: string;
  onClose: () => void;
}) {
  return (
    <AppDialog
      title={t`토큰이 발급되었습니다`}
      description={t`'${issued.item.name}' · ${fmtDateTime(issued.item.expiresAt)} 만료`}
      onClose={onClose}
      className="sm:max-w-2xl"
    >
      <div className="grid min-w-0 gap-4">
        <Notice
          tone="warning"
          className="mb-0"
        >{t`이 창을 닫으면 토큰을 다시 볼 수 없습니다. 지금 복사해 안전한 곳(비밀번호 관리자 등)에 보관하세요.`}</Notice>
        <div className="flex min-w-0 items-center gap-2">
          <code
            className="bg-muted min-w-0 flex-1 rounded-md border px-3 py-2 font-mono text-sm break-all"
            data-testid="pat-secret"
          >
            {issued.token}
          </code>
          <CopyButton value={issued.token} size="default" />
        </div>
        <div className="min-w-0">
          <h3 className="mb-2 text-sm font-semibold">{t`연결 예시`}</h3>
          <PatUsage mcpUrl={mcpUrl} token={issued.token} />
        </div>
        <DialogFooter>
          <Button onClick={onClose}>{t`복사했습니다`}</Button>
        </DialogFooter>
      </div>
    </AppDialog>
  );
}
