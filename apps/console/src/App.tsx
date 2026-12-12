import { ApiError, LOGIN_ERRORS, useLoad, usePath } from '@zaidentia/ui';
import { type ReactNode, useMemo } from 'react';
import { api, type Me } from './api';
import { AuditPage } from './pages/Audit';
import { ConnectionPage } from './pages/Connection';
import { DelegationsPage } from './pages/Delegations';
import { MailPage } from './pages/Mail';
import { OverviewPage } from './pages/Overview';
import { RolesPage } from './pages/Roles';
import { SystemPage } from './pages/System';
import { ToolCallsPage } from './pages/ToolCalls';
import { ToolsPage } from './pages/Tools';
import { UsersPage } from './pages/Users';

const BASE = '/console/';

interface NavEntry {
  path: string;
  label: string;
  perm?: string;
  render: (me: Me) => ReactNode;
}
const NAV: { section: string; items: NavEntry[] }[] = [
  { section: '운영', items: [{ path: '/', label: '대시보드', render: () => <OverviewPage /> }] },
  {
    section: 'MCP',
    items: [
      {
        path: '/mcp/tools',
        label: '도구 카탈로그',
        perm: 'admin:mcp',
        render: (me) => <ToolsPage me={me} />,
      },
      { path: '/mcp/calls', label: '호출 로그', perm: 'admin:mcp', render: () => <ToolCallsPage /> },
      { path: '/mcp/connect', label: '연결 안내', render: () => <ConnectionPage /> },
    ],
  },
  {
    section: '접근 관리',
    items: [
      { path: '/users', label: '사용자', perm: 'admin:users', render: (me) => <UsersPage me={me} /> },
      { path: '/roles', label: '역할·권한', perm: 'admin:users', render: () => <RolesPage /> },
      { path: '/delegations', label: '결재 위임', perm: 'admin:users', render: () => <DelegationsPage /> },
    ],
  },
  {
    section: '보안·시스템',
    items: [
      { path: '/audit', label: '감사 로그', perm: 'admin:audit', render: () => <AuditPage /> },
      { path: '/mail', label: '메일 발송함', perm: 'admin:system', render: () => <MailPage /> },
      { path: '/system', label: '시스템 정보', perm: 'admin:system', render: () => <SystemPage /> },
    ],
  },
];

export function App() {
  const me = useLoad(() =>
    api.get<Me>('/me').catch((err: unknown) => {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) return null;
      throw err;
    }),
  );
  if (me.loading && !me.data) return null;
  if (!me.data) return <Login error={me.error ?? undefined} />;
  return <Shell me={me.data} />;
}

function Login({ error }: { error?: string | undefined }) {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('login_error');
  const message = code ? (LOGIN_ERRORS[code] ?? `로그인 실패 (${code})`) : error;
  const returnTo = window.location.pathname.startsWith(BASE) ? window.location.pathname : BASE;
  return (
    <div className="login">
      <div className="card">
        <div className="brand-mark">Z</div>
        <h1>SRM 관리 콘솔</h1>
        <p className="muted" style={{ marginTop: 0 }}>
          사용자·권한, MCP 도구, 감사 로그를 관리합니다. 조직 계정(SSO)으로 로그인하세요.
        </p>
        {message && <div className="notice error">{message}</div>}
        <a
          className="btn primary"
          style={{ display: 'grid', placeItems: 'center' }}
          href={api.loginUrl(returnTo)}
        >
          SSO로 로그인
        </a>
        <p className="small muted" style={{ marginBottom: 0 }}>
          업무 화면은 Claude·ChatGPT의 MCP 앱으로 제공됩니다. 이 콘솔은 관리자 전용입니다.
        </p>
      </div>
    </div>
  );
}

function Shell({ me }: { me: Me }) {
  const [path, go] = usePath(BASE);
  const perms = useMemo(() => new Set(me.permissions), [me.permissions]);
  const nav = NAV.map((s) => ({ ...s, items: s.items.filter((i) => !i.perm || perms.has(i.perm)) })).filter(
    (s) => s.items.length,
  );
  const current = nav.flatMap((s) => s.items).find((i) => i.path === path) ?? nav[0]!.items[0]!;
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">
          <div className="brand-mark">Z</div>
          <div>
            Zaidentia SRM
            <small>관리 콘솔</small>
          </div>
        </div>
        {nav.map((s) => (
          <div key={s.section}>
            <div className="nav-label">{s.section}</div>
            {s.items.map((i) => (
              <button
                key={i.path}
                type="button"
                className="nav-item"
                aria-current={i.path === current.path ? 'page' : undefined}
                onClick={() => go(i.path)}
              >
                {i.label}
              </button>
            ))}
          </div>
        ))}
        <div className="side-foot">
          <strong>{me.name}</strong>
          {me.email}
          <div style={{ marginTop: 8 }}>
            <button type="button" className="btn sm" onClick={() => void api.logout()}>
              로그아웃
            </button>
          </div>
        </div>
      </aside>
      <main className="main">{current.render(me)}</main>
    </div>
  );
}

export function errorText(err: unknown) {
  return err instanceof ApiError ? err.message : (err as Error).message;
}
