import { fmtDateTime, useLoad } from '@zaidentia/ui';
import { CalendarClock, KeyRound, RefreshCw, Search, Timer, UserRound, Zap } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorText } from '../App';
import { api, type PatAdminItem, type PatPolicy, type PatSummary } from '../api';
import { fmtNum, Mono, Notice, PageHeader, StatCard, ToneBadge } from '../components/app';
import { PAT_STATUS } from '../components/pat';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Field, Label } from '../components/ui/label';
import { Segmented, Switch } from '../components/ui/misc';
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
import { ExpiryCell } from './MyTokens';

interface TokenList {
  items: PatAdminItem[];
  summary: PatSummary;
  policy: PatPolicy;
}
type Filter = 'active' | 'inactive' | 'all';

/** Personal access tokens, all users (ADR-0021): policy, inventory and revocation. */
export function TokensPage() {
  const [status, setStatus] = useState<Filter>('active');
  const [q, setQ] = useState('');
  const [revoking, setRevoking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const {
    data,
    error: loadError,
    loading,
    reload,
  } = useLoad(() => {
    const p = new URLSearchParams({ status });
    if (q) p.set('q', q);
    return api.get<TokenList>(`/mcp/tokens?${p}`);
  }, [status, q]);

  async function revoke(item: PatAdminItem) {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/mcp/tokens/${item.id}/revoke`);
      setNotice(`${item.userName}의 '${item.name}' 토큰을 폐기했습니다.`);
      setRevoking(null);
      await reload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const s = data?.summary;
  return (
    <>
      <PageHeader
        title="개인 액세스 토큰"
        description="사용자가 발급한 MCP 개인 액세스 토큰(PAT)입니다. 토큰은 발급자의 현재 역할대로 동작하며, 사용자를 비활성화하거나 역할에서 'MCP 개인 액세스 토큰(PAT) 발급' 권한을 빼면 즉시 쓸 수 없게 됩니다."
      />
      {notice && <Notice tone="success">{notice}</Notice>}
      {(loadError || error) && <Notice tone="error">{loadError ?? error}</Notice>}

      <div className="mb-4 grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatCard label="사용 중인 토큰" value={fmtNum(s?.active)} icon={<KeyRound />} />
        <StatCard label="토큰 보유 사용자" value={fmtNum(s?.owners)} icon={<UserRound />} />
        <StatCard label="최근 7일 사용" value={fmtNum(s?.usedLast7d)} icon={<Zap />} />
        <StatCard label="14일 내 만료" value={fmtNum(s?.expiringIn14d)} icon={<CalendarClock />} />
        <StatCard label="한 번도 안 쓴 토큰" value={fmtNum(s?.neverUsed)} icon={<Timer />} />
      </div>

      <div className="grid grid-cols-1 gap-4 2xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0">
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <Segmented<Filter>
              label="상태"
              value={status}
              onValueChange={setStatus}
              options={[
                { value: 'active', label: '사용 중' },
                { value: 'inactive', label: '만료·폐기' },
                { value: 'all', label: '전체' },
              ]}
            />
            <div className="relative">
              <Search className="text-muted-foreground absolute top-2.5 left-2.5 size-4" />
              <Input
                className="w-64 pl-8"
                placeholder="사용자, 토큰 이름, 접두어"
                aria-label="사용자, 토큰 이름, 접두어"
                value={q}
                onChange={(e) => setQ(e.target.value.trim())}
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
              새로고침
            </Button>
          </div>
          <Card className="py-2">
            <CardContent className="px-3">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>사용자</TableHead>
                    <TableHead>토큰</TableHead>
                    <TableHead>상태</TableHead>
                    <TableHead>만료</TableHead>
                    <TableHead>마지막 사용</TableHead>
                    <TableHead>발급</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data && data.items.length === 0 && (
                    <TableEmpty colSpan={7}>해당하는 토큰이 없습니다.</TableEmpty>
                  )}
                  {data?.items.map((t) => (
                    <TableRow key={t.id}>
                      <TableCell>
                        <span className="font-medium">{t.userName}</span>
                        {t.userStatus !== 'active' && (
                          <span className="ml-1.5">
                            <ToneBadge tone="warn">비활성 사용자</ToneBadge>
                          </span>
                        )}
                        <div className="text-muted-foreground text-xs">{t.userEmail}</div>
                      </TableCell>
                      <TableCell>
                        <div className="text-sm">{t.name}</div>
                        <Mono className="text-muted-foreground">{t.tokenPrefix}…</Mono>
                      </TableCell>
                      <TableCell>
                        <ToneBadge tone={PAT_STATUS[t.status].tone}>{PAT_STATUS[t.status].label}</ToneBadge>
                      </TableCell>
                      <TableCell className="tabular text-sm whitespace-nowrap">
                        <ExpiryCell item={t} />
                      </TableCell>
                      <TableCell className="tabular text-sm whitespace-nowrap">
                        {t.lastUsedAt ? (
                          fmtDateTime(t.lastUsedAt)
                        ) : (
                          <span className="text-muted-foreground">사용 전</span>
                        )}
                        {t.lastUsedIp && <div className="text-muted-foreground text-xs">{t.lastUsedIp}</div>}
                      </TableCell>
                      <TableCell className="tabular text-sm whitespace-nowrap">
                        {fmtDateTime(t.createdAt)}
                      </TableCell>
                      <TableCell className="text-right">
                        {t.status === 'active' &&
                          (revoking === t.id ? (
                            <div className="flex justify-end gap-1">
                              <Button
                                variant="destructive"
                                size="xs"
                                disabled={busy}
                                onClick={() => void revoke(t)}
                              >
                                폐기 확정
                              </Button>
                              <Button variant="ghost" size="xs" onClick={() => setRevoking(null)}>
                                닫기
                              </Button>
                            </div>
                          ) : (
                            <Button variant="outline" size="xs" onClick={() => setRevoking(t.id)}>
                              폐기
                            </Button>
                          ))}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </div>
        {data && <PolicyCard policy={data.policy} onSaved={reload} />}
      </div>
    </>
  );
}

function PolicyCard({ policy, onSaved }: { policy: PatPolicy; onSaved: () => Promise<unknown> }) {
  const [draft, setDraft] = useState(policy);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => setDraft(policy), [policy]);
  const dirty =
    draft.enabled !== policy.enabled ||
    draft.maxDays !== policy.maxDays ||
    draft.defaultDays !== policy.defaultDays;
  const invalid =
    !Number.isInteger(draft.maxDays) ||
    !Number.isInteger(draft.defaultDays) ||
    draft.maxDays < 1 ||
    draft.maxDays > 730 ||
    draft.defaultDays < 1 ||
    draft.defaultDays > draft.maxDays;

  async function save() {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await api.put('/mcp/token-policy', draft);
      setSaved(true);
      await onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="h-fit max-w-3xl 2xl:max-w-none">
      <CardHeader>
        <CardTitle>발급 정책</CardTitle>
        <CardDescription>모든 사용자에게 적용됩니다.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-5">
        {error && (
          <Notice tone="error" className="mb-0">
            {error}
          </Notice>
        )}
        {saved && !dirty && (
          <Notice tone="success" className="mb-0">
            정책을 저장했습니다.
          </Notice>
        )}
        <div className="flex items-start justify-between gap-4">
          <div className="grid gap-1">
            <Label htmlFor="pat-enabled">PAT 사용 허용</Label>
            <p className="text-muted-foreground text-xs">
              끄면 새 발급이 막히고 이미 발급된 토큰도 바로 연결이 거부됩니다. 다시 켜면 만료·폐기되지 않은
              토큰은 다시 쓸 수 있습니다.
            </p>
          </div>
          <Switch
            id="pat-enabled"
            checked={draft.enabled}
            onCheckedChange={(enabled) => setDraft({ ...draft, enabled })}
          />
        </div>
        <Field
          label="최대 유효기간 (일)"
          htmlFor="pat-max"
          hint="1~730일. 줄여도 이미 발급된 토큰의 만료일은 바뀌지 않습니다."
        >
          <Input
            id="pat-max"
            type="number"
            min={1}
            max={730}
            value={draft.maxDays}
            onChange={(e) => setDraft({ ...draft, maxDays: Number(e.target.value) })}
          />
        </Field>
        <Field
          label="기본 유효기간 (일)"
          htmlFor="pat-default"
          hint="발급 화면에서 미리 선택되는 기간입니다."
        >
          <Input
            id="pat-default"
            type="number"
            min={1}
            max={draft.maxDays}
            value={draft.defaultDays}
            onChange={(e) => setDraft({ ...draft, defaultDays: Number(e.target.value) })}
          />
        </Field>
      </CardContent>
      <CardFooter className="justify-end gap-2">
        <Button variant="ghost" disabled={!dirty || busy} onClick={() => setDraft(policy)}>
          되돌리기
        </Button>
        <Button disabled={!dirty || invalid || busy} onClick={() => void save()}>
          저장
        </Button>
      </CardFooter>
    </Card>
  );
}
