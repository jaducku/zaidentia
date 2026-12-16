import { APPROVAL_SUBJECT_LABELS, DELEGATION_MAX_DAYS } from '@zaidentia/shared';
import { intlLocale, msg, t, tr, tx } from '@zaidentia/shared/i18n';
import { fmtDateTime, useLoad } from '@zaidentia/ui';
import { Plus, RefreshCw, Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorText } from '../App';
import { api } from '../api';
import { AppDialog, Notice, PageHeader } from '../components/app';
import { Badge, type BadgeVariant } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardContent } from '../components/ui/card';
import { DialogFooter } from '../components/ui/dialog';
import { Input, NativeSelect } from '../components/ui/input';
import { Field, Label } from '../components/ui/label';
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

type Status = 'scheduled' | 'active' | 'ended' | 'revoked';
interface Person {
  id: string;
  name: string;
  email: string;
  department: string | null;
}
interface Delegation {
  id: string;
  delegator: Person;
  delegate: Person;
  startsOn: string;
  endsOn: string;
  days: number;
  scopeLabel: string;
  reason: string;
  status: Status;
  statusLabel: string;
  createdBy: string | null;
  createdAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
  decided: number;
  canRevoke: boolean;
}
interface DelegationPage {
  items: Delegation[];
  total: number;
  page: number;
  pageSize: number;
}
interface Options {
  approvers: Array<Person & { roles: string[] }>;
  candidates: Person[];
}

/** `label` is a message id: show it with `tr()`. */
const STATUS: Record<Status, { label: string; variant: BadgeVariant }> = {
  scheduled: { label: msg('예정'), variant: 'info' },
  active: { label: msg('위임 중'), variant: 'success' },
  ended: { label: msg('종료'), variant: 'secondary' },
  revoked: { label: msg('취소'), variant: 'outline' },
};
const period = (d: { startsOn: string; endsOn: string }) =>
  d.startsOn === d.endsOn ? d.startsOn : `${d.startsOn} ~ ${d.endsOn}`;
const kstToday = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const plusDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Approval delegations (ADR-0019): review all, register one for an absent approver, end one. */
export function DelegationsPage() {
  const [status, setStatus] = useState<Status | ''>('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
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
    const p = new URLSearchParams({ page: String(page), pageSize: '30' });
    if (status) p.set('status', status);
    if (q) p.set('q', q);
    return api.get<DelegationPage>(`/delegations?${p}`);
  }, [status, q, page]);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  async function revoke(d: Delegation) {
    setBusy(true);
    setError(null);
    try {
      await api.post(`/delegations/${d.id}/revoke`);
      setNotice(
        d.status === 'scheduled'
          ? t`${d.delegator.name} → ${d.delegate.name} 위임을 취소했습니다.`
          : t`${d.delegator.name} → ${d.delegate.name} 위임을 종료했습니다.`,
      );
      setRevoking(null);
      await reload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title={t`결재 위임`}
        description={t`결재자가 자리를 비운 동안 다른 사람이 대신 결재(대결)하도록 맡긴 내역입니다. 결재자는 결재함에서 직접 위임하고, 급한 부재에는 관리자가 여기서 대신 등록할 수 있습니다.`}
        actions={
          <Button onClick={() => setCreating(true)}>
            <Plus />
            {t`위임 등록`}
          </Button>
        }
      />
      {notice && <Notice tone="success">{notice}</Notice>}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <NativeSelect
          className="w-36"
          value={status}
          aria-label={t`상태`}
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value as Status | '');
          }}
        >
          <option value="">{t`전체 상태`}</option>
          {(Object.keys(STATUS) as Status[]).map((s) => (
            <option key={s} value={s}>
              {tr(STATUS[s].label)}
            </option>
          ))}
        </NativeSelect>
        <div className="relative">
          <Search className="text-muted-foreground absolute top-2.5 left-2.5 size-4" />
          <Input
            className="w-64 pl-8"
            placeholder={t`위임자 또는 대결자`}
            aria-label={t`위임자 또는 대결자`}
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
                <TableHead>{t`위임자 → 대결자`}</TableHead>
                <TableHead>{t`기간`}</TableHead>
                <TableHead>{t`범위`}</TableHead>
                <TableHead>{t`상태`}</TableHead>
                <TableHead className="text-right">{t`대결`}</TableHead>
                <TableHead>{t`사유`}</TableHead>
                <TableHead>{tx('column')`등록`}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {data && data.items.length === 0 && (
                <TableEmpty colSpan={8}>{t`위임 내역이 없습니다.`}</TableEmpty>
              )}
              {data?.items.map((d) => (
                <TableRow key={d.id}>
                  <TableCell>
                    <span className="font-medium" title={d.delegator.email}>
                      {d.delegator.name}
                    </span>
                    <span className="text-muted-foreground"> → </span>
                    <span className="font-medium" title={d.delegate.email}>
                      {d.delegate.name}
                    </span>
                    <div className="text-muted-foreground text-xs">
                      {d.delegator.department ?? '–'} → {d.delegate.department ?? '–'}
                    </div>
                  </TableCell>
                  <TableCell className="tabular text-sm whitespace-nowrap">
                    {period(d)}
                    <div className="text-muted-foreground text-xs">{t`${d.days}일`}</div>
                  </TableCell>
                  <TableCell className="text-sm">{d.scopeLabel}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    <Badge variant={STATUS[d.status].variant}>{d.statusLabel}</Badge>
                    {d.revokedBy && <div className="text-muted-foreground mt-1 text-xs">{d.revokedBy}</div>}
                  </TableCell>
                  <TableCell className="tabular text-right">{d.decided}</TableCell>
                  <TableCell className="max-w-[240px] text-sm whitespace-normal">{d.reason}</TableCell>
                  <TableCell className="text-sm whitespace-nowrap">
                    {d.createdBy ?? '–'}
                    <div className="text-muted-foreground text-xs">{fmtDateTime(d.createdAt)}</div>
                  </TableCell>
                  <TableCell className="text-right">
                    {d.canRevoke &&
                      (revoking === d.id ? (
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="destructive"
                            size="xs"
                            disabled={busy}
                            onClick={() => void revoke(d)}
                          >
                            {d.status === 'scheduled' ? t`취소 확정` : t`종료 확정`}
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => setRevoking(null)}
                          >{t`닫기`}</Button>
                        </div>
                      ) : (
                        <Button variant="outline" size="xs" onClick={() => setRevoking(d.id)}>
                          {d.status === 'scheduled' ? tx('verb')`취소` : t`종료`}
                        </Button>
                      ))}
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
            {t`${data.total.toLocaleString(intlLocale())}건 · ${page}/${pages}`}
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
      {creating && (
        <CreateDialog
          onClose={() => setCreating(false)}
          onDone={async (message) => {
            setCreating(false);
            setNotice(message);
            await reload();
          }}
        />
      )}
    </>
  );
}

function CreateDialog({
  onClose,
  onDone,
}: {
  onClose: () => void;
  onDone: (message: string) => Promise<void>;
}) {
  const today = kstToday();
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<Options | null>(null);
  const [delegatorId, setDelegatorId] = useState('');
  const [delegate, setDelegate] = useState<Person | null>(null);
  const [startsOn, setStartsOn] = useState(today);
  const [endsOn, setEndsOn] = useState(today);
  const [types, setTypes] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      api
        .get<Options>(`/delegations/options?${new URLSearchParams({ q: query })}`)
        .then((o) => live && setOptions(o))
        .catch((err) => live && setError(errorText(err)));
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query]);

  const maxEnd = plusDays(startsOn, DELEGATION_MAX_DAYS - 1);
  const candidates = (options?.candidates ?? []).filter((p) => p.id !== delegatorId);
  const valid =
    !!delegatorId && !!delegate && endsOn >= startsOn && endsOn <= maxEnd && reason.trim().length >= 2;

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const d = await api.post<Delegation>('/delegations', {
        delegatorId,
        delegateId: delegate!.id,
        startsOn,
        endsOn,
        reason: reason.trim(),
        ...(types.length ? { subjectTypes: types } : {}),
      });
      await onDone(
        t`${d.delegator.name}님의 결재를 ${d.delegate.name}님에게 위임했습니다 (${period(d)}). 두 사람에게 메일로 알렸습니다.`,
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppDialog
      title={t`결재 위임 등록 (관리자)`}
      description={t`결재자가 부재중일 때 관리자가 대신 등록합니다. 최대 ${DELEGATION_MAX_DAYS}일까지 위임할 수 있습니다.`}
      onClose={onClose}
      className="sm:max-w-xl"
    >
      <div className="grid gap-4">
        {error && (
          <Notice tone="error" className="mb-0">
            {error}
          </Notice>
        )}
        <Field label={t`위임자 (결재 권한이 있는 사용자)`} htmlFor="dlg-delegator">
          <NativeSelect
            id="dlg-delegator"
            value={delegatorId}
            onChange={(e) => setDelegatorId(e.target.value)}
          >
            <option value="">{t`선택하세요`}</option>
            {options?.approvers.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.roles.join(', ')} · {a.email}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label={t`대결자 (결재 화면을 쓸 수 있는 사내 사용자)`} htmlFor="dlg-delegate">
          {delegate ? (
            <div className="bg-muted/50 flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm">
              <span className="font-medium">{delegate.name}</span>
              <span className="text-muted-foreground">{delegate.department ?? delegate.email}</span>
              <Button variant="ghost" size="xs" className="ml-auto" onClick={() => setDelegate(null)}>
                <X />
                {t`변경`}
              </Button>
            </div>
          ) : (
            <div className="grid gap-1.5">
              <Input
                id="dlg-delegate"
                placeholder={t`이름·이메일·부서 검색`}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <div className="grid max-h-40 gap-0.5 overflow-auto rounded-md border p-1">
                {candidates.length === 0 && (
                  <div className="text-muted-foreground px-2 py-1.5 text-sm">{t`검색 결과가 없습니다.`}</div>
                )}
                {candidates.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="hover:bg-accent focus-visible:bg-accent flex items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-hidden"
                    onClick={() => setDelegate(p)}
                  >
                    {p.name} <span className="text-muted-foreground text-xs">{p.department ?? p.email}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label={t`시작일`} htmlFor="dlg-start">
            <Input
              id="dlg-start"
              type="date"
              min={today}
              value={startsOn}
              onChange={(e) => {
                setStartsOn(e.target.value);
                if (endsOn < e.target.value) setEndsOn(e.target.value);
              }}
            />
          </Field>
          <Field label={t`종료일 (포함)`} htmlFor="dlg-end">
            <Input
              id="dlg-end"
              type="date"
              min={startsOn}
              max={maxEnd}
              value={endsOn}
              onChange={(e) => setEndsOn(e.target.value)}
            />
          </Field>
        </div>
        <Field label={t`범위 (선택하지 않으면 모든 결재)`}>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {Object.entries(APPROVAL_SUBJECT_LABELS).map(([value, label]) => (
              <div key={value} className="flex items-center gap-2">
                <Checkbox
                  id={`dlg-type-${value}`}
                  checked={types.includes(value)}
                  onCheckedChange={(v) =>
                    setTypes((cur) => (v === true ? [...cur, value] : cur.filter((t) => t !== value)))
                  }
                />
                <Label htmlFor={`dlg-type-${value}`} className="font-normal">
                  {label}
                </Label>
              </div>
            ))}
          </div>
        </Field>
        <Field label={t`사유`} htmlFor="dlg-reason">
          <Input
            id="dlg-reason"
            value={reason}
            maxLength={500}
            placeholder={t`예: 병가로 인한 부재`}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{t`닫기`}</Button>
        <Button disabled={!valid || busy} onClick={() => void submit()}>{t`위임 등록`}</Button>
      </DialogFooter>
    </AppDialog>
  );
}
