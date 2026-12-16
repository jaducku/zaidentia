import { t, tx } from '@zaidentia/shared/i18n';
import { Badge, createApi, PageHead, useLoad } from '@zaidentia/ui';
import { useState } from 'react';

const api = createApi('portal');

type State = 'overdue' | 'today' | 'soon' | 'later' | 'none';
type EmailMode = 'immediate' | 'digest' | 'off';

export interface AgendaItem {
  key: string;
  topic: string;
  topicLabel: string;
  waitingOn: 'me' | 'supplier' | 'buyer' | 'approver';
  waitingOnLabel: string;
  title: string;
  subject: string;
  due: string | null;
  dueAt: string | null;
  state: State;
  stateLabel: string;
  count: number | null;
  relatedType: string;
  relatedId: string | null;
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

/** Opens the portal page of a related document; false when the portal has no page for it. */
export type OpenRelated = (relatedType: string, relatedId: string | null) => boolean;

const STATE_TONE: Record<State, 'ok' | 'warn' | 'bad' | 'info' | 'neutral'> = {
  overdue: 'bad',
  today: 'warn',
  soon: 'info',
  later: 'neutral',
  none: 'neutral',
};
const STATE_ICON: Record<State, string> = { overdue: '! ', today: '● ', soon: '', later: '', none: '' };
const emailModes = (): Array<[EmailMode, string]> => [
  ['immediate', t`즉시`],
  ['digest', t`하루 한 번 요약`],
  ['off', tx('email')`받지 않음`],
];

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const kst = (iso: string) => new Date(Date.parse(iso) + KST_OFFSET_MS).toISOString();
function when(iso: string) {
  const d = kst(iso);
  const todayKst = kst(new Date().toISOString()).slice(0, 10);
  return d.slice(0, 10) === todayKst
    ? t`오늘 ${d.slice(11, 16)}`
    : `${d.slice(5, 10).replace('-', '.')} ${d.slice(11, 16)}`;
}
function dueText(i: AgendaItem) {
  if (i.dueAt) return when(i.dueAt);
  if (i.due) return i.due.slice(5).replace('-', '.');
  return '';
}

// ---------------------------------------------------------------- home

export function HomePage({
  companyName,
  onOpen,
  onShowNotifications,
}: {
  companyName: string;
  onOpen: OpenRelated;
  onShowNotifications: () => void;
}) {
  const agenda = useLoad(() => api.get<Agenda>('/agenda?days=14'));
  const recent = useLoad(() => api.get<NotificationPage>('/notifications?unreadOnly=true&limit=5'));
  const a = agenda.data;
  const groups: Array<[string, AgendaItem[]]> = a
    ? [
        [t`기한 지남`, a.items.filter((i) => i.state === 'overdue')],
        [t`오늘`, a.items.filter((i) => i.state === 'today')],
        [t`7일 이내`, a.items.filter((i) => i.state === 'soon')],
        [t`이후`, a.items.filter((i) => i.state === 'later')],
        [t`기한 없음`, a.items.filter((i) => i.state === 'none')],
      ]
    : [];
  return (
    <>
      <PageHead
        title={t`홈`}
        description={t`${companyName} 담당자가 처리할 일과 새 알림입니다. 기한이 지난 일부터 보여줍니다.`}
      />
      {agenda.error && <div className="notice error">{agenda.error}</div>}
      {a && (
        <div className="stats">
          <div className="card stat">
            <div className="label">{t`처리할 일`}</div>
            <div className="value">{a.summary.mine}</div>
          </div>
          <div className={`card stat ${a.summary.overdue ? 'warn' : 'ok'}`}>
            <div className="label">{t`기한 지남`}</div>
            <div className="value">{a.summary.overdue}</div>
            <div className="sub">{a.summary.overdue ? t`! 지금 처리해 주세요` : t`✓ 없음`}</div>
          </div>
          <div className="card stat">
            <div className="label">{t`오늘 · 7일 이내`}</div>
            <div className="value">
              {a.summary.today} · {a.summary.soon}
            </div>
          </div>
          <div className="card stat">
            <div className="label">{t`읽지 않은 알림`}</div>
            <div className="value">{recent.data?.unread ?? '-'}</div>
          </div>
        </div>
      )}
      <div className="home-grid">
        <div className="card card-pad">
          <h2>{t`할 일`}</h2>
          {a && a.items.length === 0 && <div className="empty">{t`처리할 일이 없습니다.`}</div>}
          {groups
            .filter(([, list]) => list.length)
            .map(([label, list]) => (
              <div key={label} className="agenda-group">
                <div className="agenda-label">
                  {label} <span className="muted">{list.length}</span>
                </div>
                <ul className="agenda">
                  {list.map((i) => (
                    <li key={i.key}>
                      <span className="agenda-due">
                        {i.state !== 'none' && (
                          <Badge tone={STATE_TONE[i.state]}>
                            {STATE_ICON[i.state]}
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
                      <button
                        type="button"
                        className="btn sm"
                        onClick={() => onOpen(i.relatedType, i.relatedId)}
                      >
                        {t`열기`}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
        </div>
        <div className="card card-pad">
          <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>{t`새 알림`}</h2>
            <button type="button" className="btn sm" onClick={onShowNotifications}>
              {t`알림함`}
            </button>
          </div>
          {recent.data && recent.data.items.length === 0 && (
            <div className="empty">{t`새 알림이 없습니다.`}</div>
          )}
          <ul className="inbox compact">
            {recent.data?.items.map((n) => (
              <li key={n.id} className="unread">
                <button type="button" className="inbox-row" onClick={onShowNotifications}>
                  <span className="inbox-dot" aria-hidden="true" />
                  <span className="inbox-title">{n.title}</span>
                  <span className="inbox-meta">{when(n.createdAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- notifications

export function NotificationsPage({
  onOpen,
  onUnreadChange,
}: {
  onOpen: OpenRelated;
  onUnreadChange: (n: number) => void;
}) {
  const [tab, setTab] = useState<'inbox' | 'settings'>('inbox');
  return (
    <>
      <PageHead
        title={t`알림`}
        description={t`발주사가 보낸 요청·리마인더가 모두 여기에 남습니다. 메일 수신 방식은 주제별로 정할 수 있습니다.`}
        actions={
          <>
            <button
              type="button"
              className={`btn sm${tab === 'inbox' ? ' primary' : ''}`}
              aria-pressed={tab === 'inbox'}
              onClick={() => setTab('inbox')}
            >
              {t`알림함`}
            </button>
            <button
              type="button"
              className={`btn sm${tab === 'settings' ? ' primary' : ''}`}
              aria-pressed={tab === 'settings'}
              onClick={() => setTab('settings')}
            >
              {t`메일 설정`}
            </button>
          </>
        }
      />
      {tab === 'inbox' ? <Inbox onOpen={onOpen} onUnreadChange={onUnreadChange} /> : <Settings />}
    </>
  );
}

function Inbox({ onOpen, onUnreadChange }: { onOpen: OpenRelated; onUnreadChange: (n: number) => void }) {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const page = useLoad(
    () => api.get<NotificationPage>(`/notifications?limit=30${unreadOnly ? '&unreadOnly=true' : ''}`),
    [unreadOnly],
  );
  const [extra, setExtra] = useState<Notification[]>([]);
  const [next, setNext] = useState<string | null | undefined>(undefined);
  const [open, setOpen] = useState<string | null>(null);
  const [readIds, setReadIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const items = [...(page.data?.items ?? []), ...extra].map((n) =>
    readIds.has(n.id) ? { ...n, read: true } : n,
  );
  const [unreadNow, setUnreadNow] = useState<number | null>(null);
  const unreadCount = unreadNow ?? page.data?.unread ?? 0;
  const cursor = next === undefined ? (page.data?.next ?? null) : next;

  async function markRead(ids: string[] | 'all') {
    try {
      const r = await api.post<{ unread: number }>(
        '/notifications/read',
        ids === 'all' ? { all: true } : { ids },
      );
      onUnreadChange(r.unread);
      setUnreadNow(r.unread);
      if (ids === 'all') {
        setReadIds(new Set(items.map((n) => n.id)));
      } else {
        setReadIds((s) => new Set([...s, ...ids]));
      }
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function loadMore() {
    if (!cursor) return;
    try {
      const r = await api.get<NotificationPage>(
        `/notifications?limit=30${unreadOnly ? '&unreadOnly=true' : ''}&before=${encodeURIComponent(cursor)}`,
      );
      setExtra((cur) => [...cur, ...r.items]);
      setNext(r.next);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="card card-pad">
      <div className="toolbar">
        <button
          type="button"
          className={`btn sm${!unreadOnly ? ' primary' : ''}`}
          aria-pressed={!unreadOnly}
          onClick={() => {
            setExtra([]);
            setNext(undefined);
            setUnreadNow(null);
            setUnreadOnly(false);
          }}
        >
          {t`전체`}
        </button>
        <button
          type="button"
          className={`btn sm${unreadOnly ? ' primary' : ''}`}
          aria-pressed={unreadOnly}
          onClick={() => {
            setExtra([]);
            setNext(undefined);
            setUnreadNow(null);
            setUnreadOnly(true);
          }}
        >
          {t`읽지 않음 ${page.data ? unreadCount : ''}`}
        </button>
        <span className="spacer" />
        <button
          type="button"
          className="btn sm"
          disabled={!items.some((n) => !n.read)}
          onClick={() => void markRead('all')}
        >
          {t`모두 읽음`}
        </button>
      </div>
      {(page.error || error) && <div className="notice error">{page.error ?? error}</div>}
      {page.data && items.length === 0 && (
        <div className="empty">{unreadOnly ? t`읽지 않은 알림이 없습니다.` : t`알림이 없습니다.`}</div>
      )}
      <ul className="inbox">
        {items.map((n) => (
          <li key={n.id} className={n.read ? 'read' : 'unread'}>
            <button
              type="button"
              className="inbox-row"
              aria-expanded={open === n.id}
              onClick={() => {
                setOpen(open === n.id ? null : n.id);
                if (!n.read) void markRead([n.id]);
              }}
            >
              <span className="inbox-dot" aria-hidden="true" />
              <span className="sr-only">{n.read ? t`읽음` : t`읽지 않음`}</span>
              <span className="inbox-title">{n.title}</span>
              <span className="inbox-meta">
                {n.topicLabel} · {when(n.createdAt)}
              </span>
            </button>
            {open === n.id && (
              <div className="inbox-body">
                <pre>{n.body}</pre>
                {n.relatedType && (
                  <button
                    type="button"
                    className="btn sm primary"
                    onClick={() => {
                      if (!onOpen(n.relatedType!, n.relatedId))
                        setError(t`이 알림에는 열 수 있는 화면이 없습니다.`);
                    }}
                  >
                    {t`관련 화면 열기`}
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {cursor && (
        <div className="row" style={{ marginTop: 12 }}>
          <button type="button" className="btn sm" onClick={() => void loadMore()}>
            {t`더 보기`}
          </button>
        </div>
      )}
    </div>
  );
}

function Settings() {
  const prefs = useLoad(() => api.get<{ preferences: Preference[] }>('/notifications/preferences'));
  const [draft, setDraft] = useState<Record<string, EmailMode> | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = prefs.data?.preferences ?? [];
  const current = draft ?? Object.fromEntries(list.map((p) => [p.topic, p.email]));
  const changed = list.filter((p) => current[p.topic] !== p.email);
  return (
    <div className="card card-pad">
      <p className="muted" style={{ marginTop: 0 }}>
        {t`어떤 방식을 고르든 알림함에는 모두 남습니다. 요약 메일은 매일 오전 8시에 한 번 보냅니다.`}
      </p>
      {prefs.error && <div className="notice error">{prefs.error}</div>}
      {error && <div className="notice error">{error}</div>}
      {notice && <div className="notice success">{notice}</div>}
      <table>
        <thead>
          <tr>
            <th>{t`주제`}</th>
            <th>{t`메일 수신`}</th>
          </tr>
        </thead>
        <tbody>
          {list.map((p) => (
            <tr key={p.topic}>
              <td>{p.label}</td>
              <td>
                <div className="row">
                  {emailModes().map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      className={`btn sm${current[p.topic] === mode ? ' primary' : ''}`}
                      aria-pressed={current[p.topic] === mode}
                      disabled={saving}
                      onClick={() => {
                        setNotice(null);
                        setDraft({ ...current, [p.topic]: mode });
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
        <button
          type="button"
          className="btn"
          disabled={saving || !changed.length}
          onClick={() => setDraft(null)}
        >
          {t`되돌리기`}
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={saving || !changed.length}
          onClick={async () => {
            setSaving(true);
            setError(null);
            try {
              const r = await api.put<{ preferences: Preference[] }>('/notifications/preferences', {
                preferences: changed.map((p) => ({ topic: p.topic, email: current[p.topic] })),
              });
              prefs.setData(r);
              setDraft(null);
              setNotice(t`저장했습니다.`);
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setSaving(false);
            }
          }}
        >
          {t`저장${changed.length ? ` (${changed.length})` : ''}`}
        </button>
      </div>
    </div>
  );
}
