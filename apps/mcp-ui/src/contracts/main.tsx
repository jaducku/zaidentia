import { intlLocale, t, tx } from '@zaidentia/shared/i18n';
import {
  CONTRACT_CLAUSE_CATEGORIES,
  CONTRACT_CLAUSE_CATEGORY_LABELS,
  CONTRACT_KIND_LABELS,
  CONTRACT_KINDS,
  CONTRACT_STATUS_LABELS,
  CONTRACT_STATUSES,
} from '@zaidentia/shared/labels';
import { Fragment, StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ToolCallError, useSrmView } from '../shared/bridge.js';
import { FilterBar, MultiSelect } from '../shared/filters.js';
import { BackToList, rememberList } from '../shared/nav.js';
import { Badge, Empty, Field, Loading, Notice, Pager, ReasonConfirm, Section, Tag } from '../shared/ui.js';
import '../shared/styles.css';
import { Button } from '@/components/ui/button';
import { Input, NativeSelect, Textarea } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';
type Status =
  | 'draft'
  | 'approving'
  | 'signing'
  | 'changes_requested'
  | 'active'
  | 'expired'
  | 'terminated'
  | 'superseded'
  | 'cancelled';

interface Summary {
  id: string;
  code: string;
  title: string;
  kindLabel: string;
  status: Status;
  statusLabel: string;
  relation: 'new' | 'renewal' | 'amendment';
  relationLabel: string;
  supplier: { id: string; code: string; name: string };
  startDate: string;
  endDate: string | null;
  autoRenew: boolean;
  amount: number | null;
  currency: string;
  currentVersion: number;
  daysToEnd: number | null;
  owner: string | null;
}

interface Clause {
  key: string;
  no: number;
  code: string | null;
  title: string;
  text: string;
  mandatory: boolean;
  deviates: boolean;
  clauseId: string | null;
}

interface Detail extends Summary {
  template: { id: string; code: string; name: string } | null;
  renewalMonths: number | null;
  noticeDays: number;
  noticeDeadline: string | null;
  paymentTerms: string | null;
  deliveryTerms: string | null;
  variables: Record<string, string>;
  renewalCount: number;
  version: {
    no: number;
    note: string | null;
    createdAt: string;
    createdBy: string | null;
    sha256: string;
    clauses: Clause[];
  };
  missing: string[];
  versions: Array<{
    no: number;
    note: string | null;
    createdAt: string;
    createdBy: string | null;
    sha256: string;
    sent: boolean;
    signed: boolean;
  }>;
  approvedVersion: number | null;
  signedVersion: number | null;
  sentAt: string | null;
  signedAt: string | null;
  signatures: Array<{
    party: 'buyer' | 'supplier';
    partyLabel: string;
    method: 'approval' | 'portal';
    signerName: string;
    signerTitle: string | null;
    versionNo: number;
    sha256: string;
    signedAt: string;
  }>;
  comments: Array<{
    id: string;
    party: 'buyer' | 'supplier';
    author: string | null;
    versionNo: number;
    clauseKey: string | null;
    clauseTitle: string | null;
    body: string;
    createdAt: string;
  }>;
  approval: { id: string; code: string; status: string; statusLabel: string } | null;
  previous: { id: string; code: string; title: string; statusLabel: string } | null;
  successors: Array<{ id: string; code: string; relationLabel: string; statusLabel: string }>;
  terminationDate: string | null;
  terminationReason: string | null;
  cancelReason: string | null;
  can: {
    edit: boolean;
    submit: boolean;
    cancel: boolean;
    terminate: boolean;
    renew: boolean;
    amend: boolean;
    comment: boolean;
  };
}

type LineDiff = Array<{ op: 'same' | 'add' | 'del'; text: string }>;
interface Diff {
  header: Array<{ field: string; label: string; from: unknown; to: unknown }>;
  clauses: Array<{
    key: string;
    change: 'added' | 'removed' | 'changed' | 'moved' | 'same';
    title: string;
    fromNo: number | null;
    toNo: number | null;
    titleFrom?: string;
    lines?: LineDiff;
  }>;
  summary: { added: number; removed: number; changed: number; moved: number };
}

interface ClauseRow {
  id: string;
  code: string;
  title: string;
  categoryLabel: string;
  body: string;
  mandatory: boolean;
  active: boolean;
  revision: number;
  usedBy: string[];
}

interface Template {
  id: string;
  code: string;
  name: string;
  kindLabel: string;
  description: string | null;
  defaultTermMonths: number | null;
  defaultAutoRenew: boolean;
  variables: Record<string, string>;
  active: boolean;
  clauses: Array<{ no: number; code: string; title: string; mandatory: boolean; body: string }>;
}

type Page<T> = { items: T[]; page: number; pageSize: number; total: number };
type ViewData =
  | { kind: 'contract_list'; page: Page<Summary>; query: Record<string, unknown> }
  | { kind: 'contract'; contract: Detail }
  | { kind: 'contract_diff'; contract: Summary; from: number; to: number; diff: Diff }
  | { kind: 'contract_clauses'; page: Page<ClauseRow>; query: Record<string, unknown> }
  | { kind: 'contract_templates'; templates: Template[] }
  | { kind: 'contract_template'; template: Template };

const TONE: Record<Status, Tone> = {
  draft: 'neutral',
  approving: 'info',
  signing: 'warn',
  changes_requested: 'bad',
  active: 'ok',
  expired: 'neutral',
  terminated: 'neutral',
  superseded: 'neutral',
  cancelled: 'neutral',
};
const money = (n: number | null | undefined) =>
  n === null || n === undefined ? '-' : n.toLocaleString(intlLocale(), { maximumFractionDigits: 2 });
const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString(intlLocale(), { dateStyle: 'short', timeStyle: 'short' }) : '-';
const errText = (err: unknown) =>
  err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`;
const period = (c: { startDate: string; endDate: string | null }) =>
  `${c.startDate} ~ ${c.endDate ?? t`기간 없음`}`;

type View = ReturnType<typeof useSrmView<ViewData>>;

/** Runs a tool from the view and swaps in its result. */
function useRunner(view: View) {
  const [busy, setBusy] = useState(false);
  async function go(tool: string, args: Record<string, unknown>) {
    setBusy(true);
    try {
      view.setData(await view.call<ViewData>(tool, args));
      view.setError(null);
      return true;
    } catch (err) {
      view.setError(errText(err));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, go };
}

function ContractApp() {
  const view = useSrmView<ViewData>('contracts');
  const { data, error } = view;
  if (!data)
    return error ? (
      <div className="app">
        <Notice tone="error">{error}</Notice>
      </div>
    ) : (
      <Loading />
    );
  return (
    <main className="app">
      {error && <Notice tone="error">{error}</Notice>}
      {data.kind === 'contract_list' && <ListView data={data} view={view} />}
      {data.kind === 'contract' && (
        <DetailView key={`${data.contract.id}:${data.contract.version.no}`} d={data.contract} view={view} />
      )}
      {data.kind === 'contract_diff' && <DiffView data={data} view={view} />}
      {data.kind === 'contract_clauses' && <ClausesView data={data} view={view} />}
      {data.kind === 'contract_templates' && <TemplatesView templates={data.templates} view={view} />}
      {data.kind === 'contract_template' && <TemplateView t={data.template} view={view} />}
    </main>
  );
}

/** Days used by the "90일 안 만료" condition. */
const EXPIRING_DAYS = 90;

function ListView({ data, view }: { data: Extract<ViewData, { kind: 'contract_list' }>; view: View }) {
  const { busy, go } = useRunner(view);
  const { page, query } = data;
  const statuses = (query.statuses as string[] | undefined) ?? [];
  const kinds = (query.kinds as string[] | undefined) ?? [];
  const expiring = query.expiringWithinDays !== undefined;
  const search = (next: { statuses: string[]; kinds: string[]; expiring: boolean }) => {
    const { statuses: _s, kinds: _k, expiringWithinDays: _e, page: _p, ...rest } = query;
    void go('contract_list', {
      ...rest,
      ...(next.statuses.length ? { statuses: next.statuses } : {}),
      ...(next.kinds.length ? { kinds: next.kinds } : {}),
      ...(next.expiring ? { expiringWithinDays: (query.expiringWithinDays as number) ?? EXPIRING_DAYS } : {}),
      page: 1,
    });
  };
  rememberList('contract_list', { ...query, page: page.page });
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`계약`}</h1>
          <p className="subtitle">
            {t`“A사와 기본거래계약서 작성해줘”처럼 대화로 작성·수정하고, 결재·해지는 이 화면에서 합니다.`}
          </p>
        </div>
        <div className="row">
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void go('contract_template_list', {})}
          >
            {t`템플릿`}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void go('contract_clause_list', {})}
          >
            {t`조항 라이브러리`}
          </Button>
        </div>
      </div>
      <FilterBar>
        <MultiSelect
          label={t`상태`}
          options={CONTRACT_STATUSES.map((v) => ({ value: v, label: CONTRACT_STATUS_LABELS[v] }))}
          selected={statuses}
          disabled={busy}
          onChange={(values) => search({ statuses: values, kinds, expiring })}
        />
        <MultiSelect
          label={t`유형`}
          options={CONTRACT_KINDS.map((v) => ({ value: v, label: CONTRACT_KIND_LABELS[v] }))}
          selected={kinds}
          disabled={busy}
          onChange={(values) => search({ statuses, kinds: values, expiring })}
        />
        <MultiSelect
          label={t`조건`}
          options={[
            {
              value: 'expiring',
              label:
                query.expiringWithinDays !== undefined && query.expiringWithinDays !== EXPIRING_DAYS
                  ? t`${query.expiringWithinDays}일 안 만료`
                  : t`90일 안 만료`,
            },
          ]}
          selected={expiring ? ['expiring'] : []}
          disabled={busy}
          onChange={(values) => search({ statuses, kinds, expiring: values.includes('expiring') })}
        />
      </FilterBar>
      {page.items.length === 0 ? (
        <Empty>{t`조건에 맞는 계약이 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`번호`}</TableHead>
              <TableHead>{t`계약`}</TableHead>
              <TableHead>{t`협력사`}</TableHead>
              <TableHead>{t`상태`}</TableHead>
              <TableHead>{t`기간`}</TableHead>
              <TableHead className="num">{t`남은 일수`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((c) => (
              <TableRow
                key={c.id}
                className="clickable"
                onClick={() => void go('contract_get', { contractId: c.id })}
              >
                <TableCell className="mono">{c.code}</TableCell>
                <TableCell>
                  <strong>{c.title}</strong>
                  <div className="muted text-xs">
                    {c.kindLabel}
                    {c.relation !== 'new' ? ` · ${c.relationLabel}` : ''} · v{c.currentVersion}
                  </div>
                </TableCell>
                <TableCell>{c.supplier.name}</TableCell>
                <TableCell>
                  <Badge tone={TONE[c.status]}>{c.statusLabel}</Badge>
                </TableCell>
                <TableCell className="muted">
                  {period(c)}
                  {c.autoRenew ? t` · 자동 갱신` : ''}
                </TableCell>
                <TableCell className="num">
                  {c.status === 'active' && c.daysToEnd !== null ? (
                    <span className={c.daysToEnd <= 30 ? 'warn-text' : undefined}>{t`${c.daysToEnd}일`}</span>
                  ) : (
                    '-'
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Pager
        page={page.page}
        shown={page.items.length}
        pageSize={page.pageSize}
        total={page.total}
        busy={busy}
        onPage={(p) => void go('contract_list', { ...query, page: p })}
      />
    </>
  );
}

/** Clause text with unresolved `{{placeholders}}` highlighted. */
function ClauseText({ text }: { text: string }) {
  const parts = text.split(/(\{\{[^}]+\}\})/g);
  return (
    <div className="clause-text">
      {parts.map((p, i) =>
        p.startsWith('{{') ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: static split of one string
          <mark key={i} className="ph-missing" title={t`값이 없는 자리표시자`}>
            {p}
          </mark>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: static split of one string
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </div>
  );
}

function DetailView({ d, view }: { d: Detail; view: View }) {
  const { busy, go } = useRunner(view);
  const [notice, setNotice] = useState<string | null>(null);
  const [mode, setMode] = useState<'none' | 'submit' | 'cancel' | 'terminate'>('none');
  const [tab, setTab] = useState<'text' | 'history' | 'comments'>(
    d.status === 'changes_requested' ? 'comments' : 'text',
  );
  const [termDate, setTermDate] = useState('');
  const [comment, setComment] = useState('');
  const [commentKey, setCommentKey] = useState('');
  const viewingOld = d.version.no !== d.currentVersion;

  async function act(tool: string, args: Record<string, unknown>, done: string, tell: string) {
    if (await go(tool, args)) {
      setNotice(done);
      setMode('none');
      await view.informModel(tell);
    }
  }

  const requests = d.comments.filter((c) => c.party === 'supplier' && c.versionNo === d.approvedVersion);
  const deviating = d.version.clauses.filter((c) => c.deviates).length;
  const compareFrom =
    d.approvedVersion && d.approvedVersion !== d.currentVersion ? d.approvedVersion : d.currentVersion - 1;
  return (
    <>
      {notice && <Notice tone="success">{notice}</Notice>}
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{d.title}</h1>
            <Badge tone={TONE[d.status]}>{d.statusLabel}</Badge>
          </div>
          <p className="subtitle mono">
            {d.code} · {d.kindLabel}
            {d.relation !== 'new' ? ` · ${d.relationLabel}${d.previous ? ` ← ${d.previous.code}` : ''}` : ''}{' '}
            · {t`담당 ${d.owner ?? '-'}`}
          </p>
        </div>
        <div className="row">
          {d.can.submit && (
            <Button
              size="sm"
              disabled={busy || d.missing.length > 0}
              title={d.missing.length ? t`값이 없는 자리표시자를 먼저 채우세요` : undefined}
              onClick={() => setMode('submit')}
            >
              {t`결재 올리기`}
            </Button>
          )}
          {d.can.terminate && (
            <Button variant="destructive" size="sm" disabled={busy} onClick={() => setMode('terminate')}>
              {tx('action')`해지`}
            </Button>
          )}
          {d.can.cancel && (
            <Button variant="destructive" size="sm" disabled={busy} onClick={() => setMode('cancel')}>
              {tx('action')`취소`}
            </Button>
          )}
          <BackToList go={go} busy={busy} tool="contract_list" />
        </div>
      </div>

      {viewingOld && (
        <Notice tone="info">
          <span className="flex flex-wrap items-center gap-x-2">
            <span>{t`지난 버전 v${d.version.no}을 보고 있습니다 (현재 v${d.currentVersion}).`}</span>
            <Button
              variant="link"
              className="h-auto p-0"
              onClick={() => void go('contract_get', { contractId: d.id })}
            >
              {t`현재 버전 보기`}
            </Button>
          </span>
        </Notice>
      )}
      {d.missing.length > 0 && !viewingOld && (
        <Notice tone="error">
          {t`값이 없는 자리표시자: ${d.missing.map((m) => `{{${m}}}`).join(', ')} — 대화로 계약 조건이나 변수를 채워 달라고 하세요.`}
        </Notice>
      )}
      {d.status === 'changes_requested' && requests.length > 0 && (
        <Notice tone="error">
          {t`협력사가 v${d.approvedVersion}에 수정을 요청했습니다 (${requests.length}건). 본문을 고친 뒤 다시 결재를 올리세요.`}
        </Notice>
      )}
      {d.approval && ['approving', 'signing', 'changes_requested'].includes(d.status) && (
        <Notice tone="info">
          {t`결재 ${d.approval.code}: ${d.approval.statusLabel}`}
          {d.status === 'signing' ? t` · ${when(d.sentAt)} 협력사에 서명 요청` : ''}
        </Notice>
      )}
      {d.status === 'terminated' && (
        <Notice tone="info">{t`${d.terminationDate} 해지 · ${d.terminationReason}`}</Notice>
      )}
      {d.status === 'cancelled' && <Notice tone="info">{t`취소 사유: ${d.cancelReason}`}</Notice>}

      {mode === 'submit' && (
        <ReasonConfirm
          title={t`${d.code} v${d.currentVersion} 결재 상신 — 승인되면 ${d.supplier.name}에 서명 요청이 나갑니다`}
          actionLabel={t`결재 올리기`}
          busy={busy}
          onConfirm={(r) =>
            act(
              'contract_submit',
              { contractId: d.id, reason: r },
              t`결재를 올렸습니다.`,
              t`사용자가 ${d.code} 계약(v${d.currentVersion}) 결재를 올렸습니다. 사유: ${r}`,
            )
          }
          onCancel={() => setMode('none')}
        />
      )}
      {mode === 'cancel' && (
        <ReasonConfirm
          title={t`${d.code} 진행 취소${d.sentAt ? t` (협력사에게 메일이 나갑니다)` : ''}`}
          actionLabel={t`계약 취소`}
          danger
          busy={busy}
          onConfirm={(r) =>
            act(
              'contract_cancel',
              { contractId: d.id, reason: r },
              t`취소했습니다.`,
              t`사용자가 ${d.code} 계약 진행을 취소했습니다. 사유: ${r}`,
            )
          }
          onCancel={() => setMode('none')}
        />
      )}
      {mode === 'terminate' && (
        <label className="field">
          <span className="field-label">{t`해지 효력일`}</span>
          <Input
            className="h-8"
            type="date"
            value={termDate}
            min={d.startDate}
            onChange={(e) => setTermDate(e.target.value)}
          />
        </label>
      )}
      {mode === 'terminate' && (
        <ReasonConfirm
          title={t`${d.code} 해지 — ${d.supplier.name}에 해지 통지 메일이 나갑니다`}
          actionLabel={termDate ? t`${termDate}자 해지` : t`해지일을 고르세요`}
          danger
          busy={busy || !termDate}
          onConfirm={(r) =>
            act(
              'contract_terminate',
              { contractId: d.id, terminationDate: termDate, reason: r },
              t`해지했습니다.`,
              t`사용자가 ${d.code} 계약을 ${termDate}자로 해지했습니다. 사유: ${r}`,
            )
          }
          onCancel={() => setMode('none')}
        />
      )}

      <div className="grid">
        <Field label={t`협력사`}>
          {d.supplier.name} <span className="muted mono">{d.supplier.code}</span>
        </Field>
        <Field label={t`기간`}>{period(d)}</Field>
        <Field label={t`갱신`}>
          {d.autoRenew
            ? t`자동 ${d.renewalMonths}개월 · 통지 기한 ${d.noticeDeadline ?? '-'}${d.renewalCount ? t` · ${d.renewalCount}회 갱신됨` : ''}`
            : t`자동 갱신 없음`}
        </Field>
        <Field label={t`계약 금액`}>
          {d.amount !== null ? `${money(d.amount)} ${d.currency}` : t`없음 (기본계약)`}
        </Field>
        <Field label={t`지급 조건`}>{d.paymentTerms}</Field>
        <Field label={t`납품 조건`}>{d.deliveryTerms}</Field>
        <Field label={t`템플릿`}>{d.template ? `${d.template.code} ${d.template.name}` : t`직접 구성`}</Field>
        <Field label={t`본문`}>
          v{d.version.no} · {t`조항 ${d.version.clauses.length}개`}
          {deviating ? <span className="warn-text"> · {t`표준과 다름 ${deviating}`}</span> : ''}
        </Field>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
          <TabsList aria-label={t`계약 화면`}>
            <TabsTrigger value="text">{t`본문`}</TabsTrigger>
            <TabsTrigger value="history">{t`버전·서명 (${d.versions.length})`}</TabsTrigger>
            <TabsTrigger value="comments">{t`의견 (${d.comments.length})`}</TabsTrigger>
          </TabsList>
        </Tabs>
        {d.currentVersion > 1 && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() =>
              void go('contract_diff', { contractId: d.id, from: compareFrom, to: d.currentVersion })
            }
          >
            {t`v${compareFrom} ↔ v${d.currentVersion} 비교`}
          </Button>
        )}
      </div>

      {tab === 'text' && (
        <Section>
          {d.version.note && <p className="muted">{t`이번 버전: ${d.version.note}`}</p>}
          {d.version.clauses.map((c) => (
            <article key={c.key} className="clause">
              <h4>
                {t`제${c.no}조 (${c.title})`}
                {c.mandatory && <Tag>{t`필수`}</Tag>}
                {c.clauseId === null ? (
                  <Badge tone="warn">{t`직접 작성`}</Badge>
                ) : (
                  c.deviates && <Badge tone="warn">{t`표준과 다름`}</Badge>
                )}
                <span className="muted mono clause-key">{c.key}</span>
              </h4>
              <ClauseText text={c.text} />
            </article>
          ))}
        </Section>
      )}

      {tab === 'history' && (
        <>
          <Section title={t`버전`}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t`버전`}</TableHead>
                  <TableHead>{t`변경 내용`}</TableHead>
                  <TableHead>{t`작성`}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {[...d.versions].reverse().map((v) => (
                  <TableRow key={v.no}>
                    <TableCell className="mono">
                      v{v.no}
                      {v.signed && <Badge tone="ok">{t`체결본`}</Badge>}
                      {!v.signed && v.sent && <Tag>{t`발송`}</Tag>}
                    </TableCell>
                    <TableCell>{v.note ?? <span className="muted">-</span>}</TableCell>
                    <TableCell className="muted">
                      {v.createdBy ?? '-'} · {when(v.createdAt)}
                    </TableCell>
                    <TableCell>
                      <div className="row">
                        {v.no !== d.version.no && (
                          <Button
                            variant="link"
                            className="h-auto p-0"
                            onClick={() => void go('contract_get', { contractId: d.id, versionNo: v.no })}
                          >
                            {t`보기`}
                          </Button>
                        )}
                        {v.no > 1 && (
                          <Button
                            variant="link"
                            className="h-auto p-0"
                            onClick={() =>
                              void go('contract_diff', { contractId: d.id, from: v.no - 1, to: v.no })
                            }
                          >
                            {t`이전과 비교`}
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Section>
          <Section title={t`서명`}>
            {d.signatures.length === 0 ? (
              <p className="muted">
                {t`아직 서명이 없습니다. 결재가 끝나면 발주사 서명이, 협력사가 포털에서 서명하면 협력사 서명이 남습니다.`}
              </p>
            ) : (
              <ul className="list">
                {d.signatures.map((s) => (
                  <li key={`${s.party}-${s.versionNo}`}>
                    <Badge tone={s.party === 'buyer' ? 'info' : 'ok'}>{s.partyLabel}</Badge>
                    <strong>{s.signerName}</strong>
                    {s.signerTitle && <span className="muted">{s.signerTitle}</span>}
                    <span className="muted">
                      v{s.versionNo} · {s.method === 'approval' ? t`결재 완료` : t`포털 전자서명`} ·{' '}
                      {when(s.signedAt)}
                    </span>
                    <span className="muted mono" title={s.sha256}>
                      sha256 {s.sha256.slice(0, 12)}…
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          {(d.previous || d.successors.length > 0) && (
            <Section title={t`연결된 계약`}>
              <ul className="list">
                {d.previous && (
                  <li>
                    <span className="muted">{t`이전`}</span>
                    <Button
                      variant="link"
                      className="h-auto p-0"
                      onClick={() => void go('contract_get', { contractId: d.previous!.id })}
                    >
                      {d.previous.code} {d.previous.title}
                    </Button>
                    <span className="muted">{d.previous.statusLabel}</span>
                  </li>
                )}
                {d.successors.map((s) => (
                  <li key={s.id}>
                    <span className="muted">{s.relationLabel}</span>
                    <Button
                      variant="link"
                      className="h-auto p-0"
                      onClick={() => void go('contract_get', { contractId: s.id })}
                    >
                      {s.code}
                    </Button>
                    <span className="muted">{s.statusLabel}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      )}

      {tab === 'comments' && (
        <Section title={t`의견`}>
          {d.comments.length === 0 ? (
            <p className="muted">{t`의견이 없습니다.`}</p>
          ) : (
            <ul className="list">
              {d.comments.map((m) => (
                <li key={m.id} className={m.party === 'supplier' ? 'comment supplier' : 'comment'}>
                  <Badge tone={m.party === 'supplier' ? 'warn' : 'info'}>
                    {m.party === 'supplier' ? t`협력사` : tx('party')`구매`}
                  </Badge>
                  <span className="muted">
                    {m.author ?? '-'} · v{m.versionNo} · {when(m.createdAt)}
                    {m.clauseTitle ? ` · ${m.clauseTitle}` : ''}
                  </span>
                  <div className="comment-body">{m.body}</div>
                </li>
              ))}
            </ul>
          )}
          {d.can.comment && (
            <div className="bg-card grid gap-2 rounded-lg border p-3 shadow-xs">
              <strong>
                {t`의견 남기기`}
                {d.sentAt ? t` (협력사에게 메일과 포털로 전달됩니다)` : ''}
              </strong>
              <NativeSelect
                className="w-auto [&>select]:h-8"
                value={commentKey}
                onChange={(e) => setCommentKey(e.target.value)}
              >
                <option value="">{t`계약 전체`}</option>
                {d.version.clauses.map((c) => (
                  <option key={c.key} value={c.key}>
                    {t`제${c.no}조`} {c.title}
                  </option>
                ))}
              </NativeSelect>
              <Textarea value={comment} onChange={(e) => setComment(e.target.value)} placeholder={t`의견`} />
              <div className="row">
                <Button
                  size="sm"
                  disabled={busy || !comment.trim()}
                  onClick={async () => {
                    if (
                      await go('contract_comment', {
                        contractId: d.id,
                        clauseKey: commentKey || null,
                        body: comment.trim(),
                      })
                    ) {
                      setComment('');
                      await view.informModel(
                        t`사용자가 ${d.code} 계약에 의견을 남겼습니다: ${comment.trim()}`,
                      );
                    }
                  }}
                >
                  {tx('action')`등록`}
                </Button>
              </div>
            </div>
          )}
        </Section>
      )}
    </>
  );
}

function changeOf(kind: string): { label: string; tone: Tone } | undefined {
  const all: Record<string, { label: string; tone: Tone }> = {
    added: { label: t`추가`, tone: 'ok' },
    removed: { label: tx('diff')`삭제`, tone: 'bad' },
    changed: { label: t`변경`, tone: 'warn' },
    moved: { label: t`이동`, tone: 'info' },
  };
  return all[kind];
}

function DiffView({ data, view }: { data: Extract<ViewData, { kind: 'contract_diff' }>; view: View }) {
  const { busy, go } = useRunner(view);
  const { diff, contract: c } = data;
  const changed = diff.clauses.filter((x) => x.change !== 'same');
  const show = (v: unknown) =>
    v === null || v === undefined || v === ''
      ? '-'
      : typeof v === 'boolean'
        ? v
          ? t`예`
          : t`아니오`
        : String(v);
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">
            {c.title} — v{data.from} ↔ v{data.to}
          </h1>
          <p className="subtitle">
            {t`추가 ${diff.summary.added} · 삭제 ${diff.summary.removed} · 변경 ${diff.summary.changed} · 이동 ${diff.summary.moved}`}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => void go('contract_get', { contractId: c.id })}
        >
          {t`계약으로`}
        </Button>
      </div>
      {diff.header.length > 0 && (
        <Section title={t`계약 조건`}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t`항목`}</TableHead>
                <TableHead>v{data.from}</TableHead>
                <TableHead>v{data.to}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {diff.header.map((h) => (
                <TableRow key={h.field}>
                  <TableCell>{h.label}</TableCell>
                  <TableCell className="diff-del-cell">{show(h.from)}</TableCell>
                  <TableCell className="diff-add-cell">{show(h.to)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Section>
      )}
      {changed.length === 0 && diff.header.length === 0 && <Empty>{t`바뀐 내용이 없습니다.`}</Empty>}
      {changed.map((x) => (
        <Section
          key={x.key}
          title={
            <span className="flex flex-wrap items-center gap-2">
              <Badge tone={changeOf(x.change)!.tone}>{changeOf(x.change)!.label}</Badge>
              <span>
                {x.toNo ? t`제${x.toNo}조` : t`(v${data.from} 제${x.fromNo}조)`} {x.title}
                {x.titleFrom ? ` ← ${x.titleFrom}` : ''}
                {x.change === 'moved' ? t` (제${x.fromNo}조에서)` : ''}
              </span>
            </span>
          }
        >
          {x.lines && (
            <div className="diff">
              {x.lines.map((l, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: diff lines have no identity
                <div key={i} className={`diff-line ${l.op}`}>
                  <span className="diff-mark">{l.op === 'add' ? '+' : l.op === 'del' ? '−' : ' '}</span>
                  {l.text || ' '}
                </div>
              ))}
            </div>
          )}
        </Section>
      ))}
    </>
  );
}

function ClausesView({ data, view }: { data: Extract<ViewData, { kind: 'contract_clauses' }>; view: View }) {
  const { busy, go } = useRunner(view);
  const { page } = data;
  // No server "get" for a clause: the row already holds it, so the detail is drawn locally.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = page.items.find((c) => c.id === selectedId) ?? null;
  rememberList('contract_clause_list', { ...data.query, page: page.page });
  const rawCategory = data.query.category as string | string[] | undefined;
  const categories =
    rawCategory === undefined ? [] : Array.isArray(rawCategory) ? rawCategory : [rawCategory];
  const includeInactive = data.query.includeInactive === true;
  const search = (next: { categories: string[]; includeInactive: boolean }) => {
    const { category: _c, includeInactive: _i, page: _p, ...rest } = data.query;
    void go('contract_clause_list', {
      ...rest,
      ...(next.categories.length ? { category: next.categories } : {}),
      ...(next.includeInactive ? { includeInactive: true } : {}),
      page: 1,
    });
  };
  if (selected) return <ClauseDetail c={selected} onBack={() => setSelectedId(null)} />;
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`조항 라이브러리`}</h1>
          <p className="subtitle">
            {t`조항을 고쳐도 이미 만든 계약의 본문은 바뀌지 않습니다. 등록·수정은 대화로 요청하세요.`}
          </p>
        </div>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void go('contract_list', {})}>
          {t`계약 목록`}
        </Button>
      </div>
      <FilterBar>
        <MultiSelect
          label={t`분류`}
          options={CONTRACT_CLAUSE_CATEGORIES.map((v) => ({
            value: v,
            label: CONTRACT_CLAUSE_CATEGORY_LABELS[v],
          }))}
          selected={categories}
          disabled={busy}
          onChange={(values) => search({ categories: values, includeInactive })}
        />
        <MultiSelect
          label={t`조건`}
          options={[{ value: 'inactive', label: t`사용 중지 포함` }]}
          selected={includeInactive ? ['inactive'] : []}
          disabled={busy}
          onChange={(values) => search({ categories, includeInactive: values.includes('inactive') })}
        />
      </FilterBar>
      {page.items.length === 0 ? (
        <Empty>{t`조항이 없습니다.`}</Empty>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t`코드`}</TableHead>
              <TableHead>{t`제목`}</TableHead>
              <TableHead>{t`분류`}</TableHead>
              <TableHead>{t`개정`}</TableHead>
              <TableHead>{t`사용 템플릿`}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {page.items.map((c) => (
              <TableRow key={c.id} className="clickable" onClick={() => setSelectedId(c.id)}>
                <TableCell className="mono nowrap">{c.code}</TableCell>
                <TableCell>
                  <strong>{c.title}</strong> {c.mandatory && <Tag>{t`필수`}</Tag>}
                  {!c.active && <Badge tone="warn">{t`사용 중지`}</Badge>}
                </TableCell>
                <TableCell>{c.categoryLabel}</TableCell>
                <TableCell className="nowrap">rev{c.revision}</TableCell>
                <TableCell className="muted">{c.usedBy.join(', ') || t`템플릿 없음`}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Pager
        page={page.page}
        shown={page.items.length}
        pageSize={page.pageSize}
        total={page.total}
        busy={busy}
        onPage={(p) => void go('contract_clause_list', { ...data.query, page: p })}
      />
    </>
  );
}

function ClauseDetail({ c, onBack }: { c: ClauseRow; onBack: () => void }) {
  return (
    <>
      <div className="header">
        <div>
          <div className="row">
            <h1 className="title">{c.title}</h1>
            <Tag>{c.categoryLabel}</Tag>
            {c.mandatory && <Tag>{t`필수`}</Tag>}
            {!c.active && <Badge tone="warn">{t`사용 중지`}</Badge>}
          </div>
          <p className="subtitle mono">
            {c.code} · rev{c.revision}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={onBack}>
          {t`목록`}
        </Button>
      </div>
      <div className="grid">
        <Field label={t`사용 템플릿`}>{c.usedBy.join(', ') || t`템플릿 없음`}</Field>
      </div>
      <Section>
        <ClauseText text={c.body} />
      </Section>
    </>
  );
}

function TemplatesView({ templates, view }: { templates: Template[]; view: View }) {
  const { busy, go } = useRunner(view);
  rememberList('contract_template_list', {});
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`계약 템플릿`}</h1>
          <p className="subtitle">{t`템플릿을 골라 “이 템플릿으로 B사와 계약 만들어줘”라고 요청하세요.`}</p>
        </div>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void go('contract_list', {})}>
          {t`계약 목록`}
        </Button>
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t`코드`}</TableHead>
            <TableHead>{t`이름`}</TableHead>
            <TableHead>{t`유형`}</TableHead>
            <TableHead className="num">{t`조항`}</TableHead>
            <TableHead>{t`기본 기간`}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {templates.map((tpl) => (
            <TableRow
              key={tpl.id}
              className="clickable"
              onClick={() => void go('contract_template_list', { templateId: tpl.id })}
            >
              <TableCell className="mono">{tpl.code}</TableCell>
              <TableCell>
                <strong>{tpl.name}</strong>
                {tpl.description && <div className="muted text-xs">{tpl.description}</div>}
              </TableCell>
              <TableCell>{tpl.kindLabel}</TableCell>
              <TableCell className="num">{tpl.clauses.length}</TableCell>
              <TableCell className="muted">
                {tpl.defaultTermMonths ? t`${tpl.defaultTermMonths}개월` : t`기간 없음`}
                {tpl.defaultAutoRenew ? t` · 자동 갱신` : ''}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  );
}

function TemplateView({ t: tpl, view }: { t: Template; view: View }) {
  const { busy, go } = useRunner(view);
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{tpl.name}</h1>
          <p className="subtitle mono">
            {tpl.code} · {tpl.kindLabel} ·{' '}
            {tpl.defaultTermMonths ? t`${tpl.defaultTermMonths}개월` : t`기간 없음`}
            {tpl.defaultAutoRenew ? t` · 자동 갱신` : ''}
          </p>
        </div>
        <BackToList go={go} busy={busy} tool="contract_template_list" />
      </div>
      {tpl.description && <Notice tone="info">{tpl.description}</Notice>}
      {Object.keys(tpl.variables).length > 0 && (
        <div className="grid">
          {Object.entries(tpl.variables).map(([k, v]) => (
            <Field key={k} label={t`{{var.${k}}} 기본값`}>
              {v}
            </Field>
          ))}
        </div>
      )}
      <Section>
        {tpl.clauses.map((c) => (
          <article key={c.code} className="clause">
            <h4>
              {t`제${c.no}조 (${c.title})`} <span className="muted mono clause-key">{c.code}</span>
              {c.mandatory && <Tag>{t`필수`}</Tag>}
            </h4>
            <div className="clause-text">{c.body}</div>
          </article>
        ))}
      </Section>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ContractApp />
  </StrictMode>,
);
