import { localized, t, tx } from '@zaidentia/shared/i18n';
import { NOTIFICATION_TOPIC_LABELS, NOTIFICATION_TOPICS } from '@zaidentia/shared/labels';
import { createContext, StrictMode, useContext, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { readOnlyConnection, ToolCallError, useSrmView } from '../shared/bridge.js';
import { FilterBar, MultiSelect } from '../shared/filters.js';
import { Badge, Empty, Kpi, Kpis, Loading, Notice, Section } from '../shared/ui.js';
import '../shared/styles.css';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral';
type State = 'overdue' | 'today' | 'soon' | 'later' | 'none';
type WaitingOn = 'me' | 'supplier' | 'buyer' | 'approver';
type EmailMode = 'immediate' | 'digest' | 'off';

interface AgendaItem {
  key: string;
  topic: string;
  topicLabel: string;
  waitingOn: WaitingOn;
  waitingOnLabel: string;
  title: string;
  subject: string;
  due: string | null;
  dueAt: string | null;
  state: State;
  stateLabel: string;
  count: number | null;
  ask: string | null;
}
interface Agenda {
  today: string;
  horizon: string;
  days: number;
  summary: { total: number; mine: number; overdue: number; today: number; soon: number };
  items: AgendaItem[];
}
interface Notification {
  id: string;
  topic: string;
  topicLabel: string;
  title: string;
  body: string;
  relatedType: string | null;
  relatedId: string | null;
  email: 'immediate' | 'digest' | 'off' | 'none';
  read: boolean;
  createdAt: string;
}
interface NotificationPage {
  items: Notification[];
  unread: number;
  next: string | null;
}
interface Preference {
  topic: string;
  label: string;
  email: EmailMode;
  emailLabel: string;
}
interface AgendaQuery {
  days?: number;
  waitingOn?: 'me' | 'others' | 'all';
}
interface ListQuery {
  unreadOnly?: boolean;
  topic?: string | string[];
}
type ViewData =
  | { kind: 'agenda'; agenda: Agenda; unread: number; query: AgendaQuery }
  | { kind: 'notifications'; list: NotificationPage; query: ListQuery }
  | { kind: 'settings'; preferences: Preference[]; saved?: boolean };

const STATE_TONE: Record<State, Tone> = {
  overdue: 'bad',
  today: 'warn',
  soon: 'info',
  later: 'neutral',
  none: 'neutral',
};
const STATE_ICON: Record<State, string> = { overdue: '!', today: '●', soon: '◷', later: '', none: '' };
function emailModes(): Array<[EmailMode, string]> {
  return [
    ['immediate', t`즉시`],
    ['digest', t`하루 한 번 요약`],
    ['off', tx('email')`받지 않음`],
  ];
}
const EMAIL_NOTE: Record<Notification['email'], string> = localized({
  immediate: '메일 발송',
  digest: '요약 메일',
  off: '메일 없음',
  none: '',
});

// Opening a related document goes through the assistant, which shows it in its own view.
const RELATED_ASK: Record<string, string> = localized({
  approval: '결재 문서',
  rfx: 'RFx',
  auction: '역경매',
  contract: '계약',
  purchase_order: '발주',
  ncr: '부적합 보고서',
  ppap: 'PPAP',
  car: '시정조치',
  evaluation_cycle: '협력사 평가',
  supplier_application: '협력사 등록 신청',
  supplier_document: '협력사 서류',
  esg_response: 'ESG 응답',
  supplier: '협력사 리스크',
});

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const kst = (iso: string) => new Date(Date.parse(iso) + KST_OFFSET_MS).toISOString();
function when(iso: string) {
  const d = kst(iso);
  const day = d.slice(0, 10);
  const todayKst = kst(new Date().toISOString()).slice(0, 10);
  return day === todayKst
    ? t`오늘 ${d.slice(11, 16)}`
    : `${d.slice(5, 10).replace('-', '.')} ${d.slice(11, 16)}`;
}
function dueText(i: AgendaItem) {
  if (i.dueAt) return when(i.dueAt);
  if (i.due) return i.due.slice(5).replace('-', '.');
  return '';
}
const errText = (err: unknown) =>
  err instanceof ToolCallError ? err.message : t`요청을 처리하지 못했습니다.`;

type View = ReturnType<typeof useSrmView<ViewData>>;
const NoticeContext = createContext<(notice: string | null) => void>(() => {});

function useRunner(view: View) {
  const [busy, setBusy] = useState(false);
  const setNotice = useContext(NoticeContext);
  async function go(tool: string, args: Record<string, unknown>) {
    setBusy(true);
    setNotice(null);
    try {
      const next = await view.call<ViewData>(tool, args);
      view.setData(next);
      view.setError(null);
      return next;
    } catch (err) {
      view.setError(errText(err));
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function ask(text: string) {
    const ok = await view.ask(text);
    if (!ok) setNotice(t`대화창에 "${text}"라고 입력해 주세요.`);
  }
  return { busy, go, ask, setNotice };
}

// ---------------------------------------------------------------- app

function NotificationsApp() {
  const view = useSrmView<ViewData>('notifications');
  const { data, error } = view;
  const [notice, setNotice] = useState<string | null>(null);
  if (!data)
    return error ? (
      <div className="app">
        <Notice tone="error">{error}</Notice>
      </div>
    ) : (
      <Loading />
    );
  return (
    <NoticeContext.Provider value={setNotice}>
      <main className="app">
        {error && <Notice tone="error">{error}</Notice>}
        {notice && !error && <Notice tone="info">{notice}</Notice>}
        {data.kind === 'agenda' && (
          <AgendaView a={data.agenda} unread={data.unread} q={data.query} view={view} />
        )}
        {data.kind === 'notifications' && <ListView list={data.list} q={data.query} view={view} />}
        {data.kind === 'settings' && (
          <SettingsView key={JSON.stringify(data.preferences)} prefs={data.preferences} view={view} />
        )}
      </main>
    </NoticeContext.Provider>
  );
}

function ViewTabs({
  active,
  go,
  busy,
  unread,
}: {
  active: ViewData['kind'];
  go: (tool: string, args: Record<string, unknown>) => unknown;
  busy: boolean;
  unread?: number;
}) {
  const tabs: Array<[ViewData['kind'], string, string]> = [
    ['agenda', t`할 일`, 'agenda_get'],
    ['notifications', unread ? t`알림 ${unread}` : t`알림`, 'notification_list'],
  ];
  // Settings are read and saved by one tool, which a read-only connection does not have.
  if (!readOnlyConnection()) tabs.push(['settings', t`메일 설정`, 'notification_settings']);
  return (
    <Tabs
      value={active}
      activationMode="manual"
      onValueChange={(kind) => {
        const tool = tabs.find(([k]) => k === kind)?.[2];
        if (tool && kind !== active) void go(tool, {});
      }}
    >
      <TabsList aria-label={t`알림 화면`}>
        {tabs.map(([kind, label]) => (
          <TabsTrigger key={kind} value={kind} disabled={busy}>
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

// ---------------------------------------------------------------- agenda

function AgendaView({ a, unread, q, view }: { a: Agenda; unread: number; q: AgendaQuery; view: View }) {
  const { busy, go, ask } = useRunner(view);
  const waitingOn = q.waitingOn ?? 'all';
  const groups: Array<[string, AgendaItem[]]> = [
    [t`기한 지남`, a.items.filter((i) => i.state === 'overdue')],
    [t`오늘`, a.items.filter((i) => i.state === 'today')],
    [t`7일 이내`, a.items.filter((i) => i.state === 'soon')],
    [t`이후 (~${a.horizon.slice(5).replace('-', '.')})`, a.items.filter((i) => i.state === 'later')],
    [t`기한 없음`, a.items.filter((i) => i.state === 'none')],
  ];
  const s = a.summary;
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`내 할 일`}</h1>
          <p className="subtitle">
            {t`${a.today} 기준 · 앞으로 ${a.days}일 · 지난 기한과 내 처리 건은 모두 표시`}
          </p>
        </div>
        <ViewTabs active="agenda" go={go} busy={busy} unread={unread} />
      </div>
      <Kpis>
        <Kpi label={t`내 처리`} value={t`${s.mine}건`} />
        <Kpi label={t`기한 지남`} value={t`${s.overdue}건`} tone={s.overdue ? 'bad' : 'ok'} />
        <Kpi label={t`오늘`} value={t`${s.today}건`} tone={s.today ? 'warn' : 'neutral'} />
        <Kpi label={t`7일 이내`} value={t`${s.soon}건`} />
        <Kpi label={t`읽지 않은 알림`} value={t`${unread}건`} tone={unread ? 'info' : 'neutral'} />
      </Kpis>
      <div className="toolbar">
        <MultiSelect
          label={t`대기 주체`}
          options={[
            { value: 'me', label: t`내 처리` },
            { value: 'others', label: t`회신·결재 대기` },
          ]}
          selected={waitingOn === 'all' ? [] : [waitingOn]}
          // Both or none picked = everything.
          onChange={(v) => void go('agenda_get', { ...q, waitingOn: v.length === 1 ? v[0] : 'all' })}
          disabled={busy}
        />
        <Tabs
          value={String(a.days)}
          activationMode="manual"
          onValueChange={(d) => void go('agenda_get', { ...q, days: Number(d) })}
        >
          <TabsList aria-label={t`기간`}>
            {[7, 14, 30].map((d) => (
              <TabsTrigger key={d} value={String(d)} disabled={busy}>
                {t`${d}일`}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
      {a.items.length === 0 ? (
        <Empty>{t`처리할 일이 없습니다.`}</Empty>
      ) : (
        groups
          .filter(([, list]) => list.length)
          .map(([label, list]) => (
            <Section
              key={label}
              title={
                <>
                  {label} <span className="muted">{list.length}</span>
                </>
              }
            >
              <ul className="agenda">
                {list.map((i) => (
                  <li
                    key={i.key}
                    className={`agenda-item ${i.state}${i.ask ? ' cursor-pointer' : ''}`}
                    onClick={i.ask && !busy ? () => void ask(i.ask!) : undefined}
                    onKeyDown={i.ask && !busy ? (e) => e.key === 'Enter' && void ask(i.ask!) : undefined}
                  >
                    <span className="agenda-due">
                      {i.state !== 'none' && (
                        <Badge tone={STATE_TONE[i.state]}>
                          {STATE_ICON[i.state] && (
                            <span aria-hidden="true">{`${STATE_ICON[i.state]}\u00a0`}</span>
                          )}
                          {dueText(i) || i.stateLabel}
                        </Badge>
                      )}
                    </span>
                    <span className="agenda-main">
                      <strong>{i.title}</strong>
                      <span className="muted"> · {i.subject}</span>
                      <span className="agenda-meta">
                        {i.topicLabel}
                        {i.waitingOn !== 'me' && <> · {i.waitingOnLabel}</>}
                      </span>
                    </span>
                    {i.ask && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation();
                          void ask(i.ask!);
                        }}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        {t`열기`}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </Section>
          ))
      )}
    </>
  );
}

// ---------------------------------------------------------------- notifications

function ListView({ list, q, view }: { list: NotificationPage; q: ListQuery; view: View }) {
  const { busy, go } = useRunner(view);
  const [items, setItems] = useState(list.items);
  const [next, setNext] = useState(list.next);
  // The notification shown in detail; the list (its filter and loaded pages) stays behind it.
  const [open, setOpen] = useState<Notification | null>(null);
  const [more, setMore] = useState(false);
  const unreadOnly = q.unreadOnly ?? false;

  // A new result (another filter, "모두 읽음") replaces what was loaded here.
  useEffect(() => {
    setItems(list.items);
    setNext(list.next);
    setOpen(null);
  }, [list]);

  async function loadMore() {
    if (!next) return;
    setMore(true);
    try {
      const r = await view.call<{ list: NotificationPage }>('notification_list', { ...q, before: next });
      setItems((cur) => [...cur, ...r.list.items]);
      setNext(r.list.next);
    } catch (err) {
      view.setError(errText(err));
    } finally {
      setMore(false);
    }
  }

  async function openDetail(n: Notification) {
    // A read-only connection cannot mark it read, so it stays unread here as it does on the server.
    if (readOnlyConnection()) {
      setOpen(n);
      return;
    }
    setOpen({ ...n, read: true });
    if (!n.read) {
      setItems((cur) => cur.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
      try {
        await view.call('notification_read', { ids: [n.id] });
      } catch {
        // Reading is best effort; the list is refreshed on the next load.
      }
    }
  }

  // The server count, less what was read here since the list loaded.
  const readHere = list.items.filter((n) => !n.read && items.find((x) => x.id === n.id)?.read).length;
  const unread = Math.max(0, list.unread - readHere);
  if (open) return <NotificationDetail n={open} unread={unread} onBack={() => setOpen(null)} view={view} />;
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`알림`}</h1>
          <p className="subtitle">{t`메일로 받은 내용도 모두 여기에 남습니다 · 읽은 알림은 180일 후 정리`}</p>
        </div>
        <ViewTabs active="notifications" go={go} busy={busy} unread={unread} />
      </div>
      <div className="toolbar">
        <FilterBar>
          <MultiSelect
            label={t`주제`}
            options={NOTIFICATION_TOPICS.map((v) => ({ value: v, label: NOTIFICATION_TOPIC_LABELS[v] }))}
            selected={q.topic === undefined ? [] : Array.isArray(q.topic) ? q.topic : [q.topic]}
            onChange={(v) => void go('notification_list', { ...q, topic: v.length ? v : undefined })}
            disabled={busy}
          />
          <MultiSelect
            label={t`조건`}
            options={[{ value: 'unreadOnly', label: t`읽지 않음 ${unread}` }]}
            selected={unreadOnly ? ['unreadOnly'] : []}
            onChange={(v) => void go('notification_list', { ...q, unreadOnly: v.includes('unreadOnly') })}
            disabled={busy}
            allLabel={t`없음`}
          />
        </FilterBar>
        {!readOnlyConnection() && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy || unread === 0}
            onClick={() => void go('notification_read', { all: true })}
          >
            {t`모두 읽음`}
          </Button>
        )}
      </div>
      {items.length === 0 ? (
        <Empty>{unreadOnly ? t`읽지 않은 알림이 없습니다.` : t`알림이 없습니다.`}</Empty>
      ) : (
        <ul className="inbox">
          {items.map((n) => (
            <li key={n.id} className={n.read ? 'read' : 'unread'}>
              <Button
                variant="ghost"
                className="inbox-row grid h-auto w-full justify-normal rounded-none text-left font-normal whitespace-normal"
                onClick={() => void openDetail(n)}
              >
                <span className="inbox-dot" aria-hidden="true" />
                <span className="sr-only">{n.read ? t`읽음` : t`읽지 않음`}</span>
                <span className="inbox-title">{n.title}</span>
                <span className="inbox-meta">
                  {n.topicLabel} · {when(n.createdAt)}
                  {EMAIL_NOTE[n.email] && <> · {EMAIL_NOTE[n.email]}</>}
                </span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      {next && (
        <Button variant="outline" size="sm" disabled={more} onClick={() => void loadMore()}>
          {more ? t`불러오는 중…` : t`더 보기`}
        </Button>
      )}
    </>
  );
}

function NotificationDetail({
  n,
  unread,
  onBack,
  view,
}: {
  n: Notification;
  unread: number;
  onBack: () => void;
  view: View;
}) {
  const { busy, go, ask } = useRunner(view);
  const related = n.relatedType ? RELATED_ASK[n.relatedType] : undefined;
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{n.title}</h1>
          <p className="subtitle">
            {n.topicLabel} · {when(n.createdAt)}
            {EMAIL_NOTE[n.email] && <> · {EMAIL_NOTE[n.email]}</>}
          </p>
        </div>
        <ViewTabs active="notifications" go={go} busy={busy} unread={unread} />
      </div>
      <div className="inbox-body">
        <pre>{n.body}</pre>
      </div>
      <div className="row">
        <Button variant="ghost" size="sm" onClick={onBack}>
          {t`목록`}
        </Button>
        {related && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void ask(t`이 알림의 ${related} 열어줘: ${n.title}`)}
          >
            {t`${related} 열기`}
          </Button>
        )}
      </div>
    </>
  );
}

// ---------------------------------------------------------------- settings

function SettingsView({ prefs, view }: { prefs: Preference[]; view: View }) {
  const { busy, go, setNotice } = useRunner(view);
  const [draft, setDraft] = useState<Record<string, EmailMode>>(() =>
    Object.fromEntries(prefs.map((p) => [p.topic, p.email])),
  );
  const changed = prefs.filter((p) => draft[p.topic] !== p.email);
  return (
    <>
      <div className="header">
        <div>
          <h1 className="title">{t`알림 메일 설정`}</h1>
          <p className="subtitle">
            {t`어떤 방식을 고르든 알림함에는 모두 남습니다. 요약 메일은 매일 오전 8시에 한 번 보냅니다.`}
          </p>
        </div>
        <ViewTabs active="settings" go={go} busy={busy} />
      </div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead scope="col">{t`주제`}</TableHead>
            <TableHead scope="col">{t`메일 수신`}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {prefs.map((p) => (
            <TableRow key={p.topic}>
              <TableCell>
                <strong>{p.label}</strong>
              </TableCell>
              <TableCell>
                <Tabs
                  value={draft[p.topic]}
                  onValueChange={(mode) => setDraft((d) => ({ ...d, [p.topic]: mode as EmailMode }))}
                >
                  <TabsList aria-label={t`${p.label} 메일 수신`}>
                    {emailModes().map(([mode, label]) => (
                      <TabsTrigger key={mode} value={mode} disabled={busy}>
                        {label}
                      </TabsTrigger>
                    ))}
                  </TabsList>
                </Tabs>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div className="row justify-end">
        <Button
          variant="outline"
          size="sm"
          disabled={busy || !changed.length}
          onClick={() => setDraft(Object.fromEntries(prefs.map((p) => [p.topic, p.email])))}
        >
          {t`되돌리기`}
        </Button>
        <Button
          size="sm"
          disabled={busy || !changed.length}
          onClick={async () => {
            const r = await go('notification_settings', {
              preferences: changed.map((p) => ({ topic: p.topic, email: draft[p.topic] })),
            });
            if (r) {
              setNotice(t`저장했습니다.`);
              void view.informModel(
                t`사용자가 알림 메일 설정을 바꿨습니다: ${changed
                  .map((p) => `${p.label} → ${emailModes().find(([m]) => m === draft[p.topic])?.[1] ?? ''}`)
                  .join(', ')}`,
              );
            }
          }}
        >
          {t`저장`} {changed.length ? `(${changed.length})` : ''}
        </Button>
      </div>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <NotificationsApp />
  </StrictMode>,
);
