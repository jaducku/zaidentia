import { currentLocale, LOCALE_NAMES, LOCALES, type Locale, msg, t, tr } from '@zaidentia/shared/i18n';
import { ApiError, applyLocale, LOGIN_ERRORS, useLoad, useMfaNotice, usePath } from '@zaidentia/ui';
import {
  Activity,
  ArrowRightLeft,
  ChevronRight,
  ChevronsUpDown,
  KeyRound,
  KeySquare,
  LayoutDashboard,
  LockKeyhole,
  LogOut,
  Mail,
  Monitor,
  Moon,
  PanelLeft,
  Plug,
  ScrollText,
  ServerCog,
  ShieldCheck,
  Sun,
  Ticket,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import {
  Component,
  type ComponentType,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { api, type Me } from './api';
import { Notice } from './components/app';
import { Button } from './components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './components/ui/dropdown-menu';
import { Skeleton } from './components/ui/misc';
import { Sheet, SheetContent } from './components/ui/sheet';
import { type ThemeMode, useTheme } from './lib/theme';
import { cn } from './lib/utils';
import { AuditPage } from './pages/Audit';
import { ConnectionPage } from './pages/Connection';
import { DelegationsPage } from './pages/Delegations';
import { MailPage } from './pages/Mail';
import { MySecurityPage } from './pages/MySecurity';
import { MyTokensPage } from './pages/MyTokens';
import { RequestsPage } from './pages/Requests';
import { RolesPage } from './pages/Roles';
import { SystemPage } from './pages/System';
import { TokensPage } from './pages/Tokens';
import { ToolsPage } from './pages/Tools';
import { UsersPage } from './pages/Users';

const BASE = '/console/';

// Chart pages pull in recharts; load them on demand so the shell and table pages stay small.
const OverviewPage = lazy(() => import('./pages/Overview').then((m) => ({ default: m.OverviewPage })));
const TrafficPage = lazy(() => import('./pages/Traffic').then((m) => ({ default: m.TrafficPage })));

interface NavEntry {
  path: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  perm?: string;
  /** Reachable by users without an admin permission (self-service, ADR-0021). */
  self?: boolean;
  render: (me: Me, go: (to: string) => void) => ReactNode;
}
const NAV: { section: string; items: NavEntry[] }[] = [
  {
    section: msg('운영'),
    items: [
      {
        path: '/',
        label: msg('대시보드'),
        icon: LayoutDashboard,
        render: (me, go) => <OverviewPage me={me} go={go} />,
      },
    ],
  },
  {
    section: 'MCP',
    items: [
      {
        path: '/mcp/traffic',
        label: msg('트래픽 관측'),
        icon: Activity,
        perm: 'admin:mcp',
        render: (_me, go) => <TrafficPage go={go} />,
      },
      {
        path: '/mcp/tools',
        label: msg('도구 카탈로그'),
        icon: Wrench,
        perm: 'admin:mcp',
        render: (me) => <ToolsPage me={me} />,
      },
      {
        path: '/mcp/requests',
        label: msg('요청 로그'),
        icon: ScrollText,
        perm: 'admin:mcp',
        render: () => <RequestsPage />,
      },
      {
        path: '/mcp/tokens',
        label: msg('개인 액세스 토큰'),
        icon: Ticket,
        perm: 'admin:mcp',
        render: () => <TokensPage />,
      },
      { path: '/mcp/connect', label: msg('연결 안내'), icon: Plug, render: () => <ConnectionPage /> },
    ],
  },
  {
    section: msg('접근 관리'),
    items: [
      {
        path: '/users',
        label: msg('사용자'),
        icon: Users,
        perm: 'admin:users',
        render: (me) => <UsersPage me={me} />,
      },
      {
        path: '/roles',
        label: msg('역할·권한'),
        icon: KeyRound,
        perm: 'admin:users',
        render: () => <RolesPage />,
      },
      {
        path: '/delegations',
        label: msg('결재 위임'),
        icon: ArrowRightLeft,
        perm: 'admin:users',
        render: () => <DelegationsPage />,
      },
    ],
  },
  {
    section: msg('보안·시스템'),
    items: [
      {
        path: '/audit',
        label: msg('감사 로그'),
        icon: ShieldCheck,
        perm: 'admin:audit',
        render: () => <AuditPage />,
      },
      {
        path: '/mail',
        label: msg('메일 발송함'),
        icon: Mail,
        perm: 'admin:system',
        render: () => <MailPage />,
      },
      {
        path: '/system',
        label: msg('시스템 정보'),
        icon: ServerCog,
        perm: 'admin:system',
        render: () => <SystemPage />,
      },
    ],
  },
  {
    section: msg('내 계정'),
    items: [
      {
        path: '/me/tokens',
        label: msg('내 MCP 토큰'),
        icon: KeySquare,
        perm: 'mcp:pat',
        self: true,
        render: () => <MyTokensPage />,
      },
      {
        path: '/me/security',
        label: msg('로그인 보안'),
        icon: LockKeyhole,
        self: true,
        render: () => <MySecurityPage />,
      },
    ],
  },
];
const ADMIN_PERMISSIONS = ['admin:users', 'admin:mcp', 'admin:system', 'admin:audit'];
/** Old addresses that still open their page. */
const ALIASES: Record<string, string> = { '/mcp/calls': '/mcp/requests' };

export function App() {
  const me = useLoad(() =>
    api.get<Me>('/me').catch((err: unknown) => {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) return null;
      throw err;
    }),
  );
  if (me.loading && !me.data) return null;
  if (!me.data) return <Login error={me.error ?? undefined} />;
  // Screens follow the account's language (ADR-0027).
  applyLocale(me.data.locale);
  return <Shell me={me.data} />;
}

function BrandMark({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        'bg-primary text-primary-foreground grid size-8 shrink-0 place-items-center rounded-lg text-sm font-bold',
        className,
      )}
      aria-hidden="true"
    >
      Z
    </div>
  );
}

function Login({ error }: { error?: string | undefined }) {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('login_error');
  const message = code ? (LOGIN_ERRORS[code] ?? t`로그인 실패 (${code})`) : error;
  const returnTo = window.location.pathname.startsWith(BASE) ? window.location.pathname : BASE;
  return (
    <div className="bg-muted/40 grid min-h-svh place-items-center p-6">
      <div className="absolute top-4 right-4">
        <ThemeMenu />
      </div>
      <Card className="w-full max-w-sm">
        <CardHeader>
          <BrandMark className="mb-2 size-10 text-base" />
          <CardTitle className="text-xl">{t`SRM 관리 콘솔`}</CardTitle>
          <CardDescription>{t`사용자·권한, MCP 도구와 트래픽, 감사 로그를 관리합니다. 조직 계정(SSO)으로 로그인하세요.`}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {message && (
            <Notice tone="error" className="mb-0">
              {message}
            </Notice>
          )}
          <Button asChild size="lg">
            <a href={api.loginUrl(returnTo)}>{t`SSO로 로그인`}</a>
          </Button>
          <p className="text-muted-foreground text-xs">{t`업무 화면은 Claude·ChatGPT의 MCP 앱으로 제공됩니다. 관리자가 아닌 사용자는 로그인하면 MCP 개인 액세스 토큰(PAT) 발급 화면만 볼 수 있습니다.`}</p>
        </CardContent>
      </Card>
    </div>
  );
}

const THEME_OPTIONS: { value: ThemeMode; label: string; icon: ComponentType<{ className?: string }> }[] = [
  { value: 'light', label: msg('라이트'), icon: Sun },
  { value: 'dark', label: msg('다크'), icon: Moon },
  { value: 'system', label: msg('시스템 설정'), icon: Monitor },
];

function ThemeMenu() {
  const { mode, setMode } = useTheme();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={t`화면 테마`}>
          <Sun className="dark:hidden" />
          <Moon className="hidden dark:block" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{t`화면 테마`}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={mode} onValueChange={(v) => setMode(v as ThemeMode)}>
          {THEME_OPTIONS.map((o) => (
            <DropdownMenuRadioItem key={o.value} value={o.value}>
              <o.icon className="size-4" />
              {tr(o.label)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{t`언어`}</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={currentLocale()}
          onValueChange={(v) => void changeLanguage(v as Locale)}
        >
          {LOCALES.map((code) => (
            <DropdownMenuRadioItem key={code} value={code} lang={code}>
              {LOCALE_NAMES[code]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Saves the signed-in account's language (the same setting MCP and mail use) and reloads.
 * Before sign-in the choice is kept in this browser only.
 */
async function changeLanguage(locale: Locale) {
  await api.put('/me/preferences', { locale }).catch(() => undefined);
  applyLocale(locale);
  window.location.reload();
}

function initials(name: string) {
  return name.trim().slice(0, 1).toUpperCase() || '?';
}

type NavSection = { section: string; items: NavEntry[] };
const COLLAPSE_KEY = 'zaidentia.console.sidebar';

/** Desktop collapse state, kept across visits. */
function useCollapsed() {
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSE_KEY) === 'collapsed';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(COLLAPSE_KEY, collapsed ? 'collapsed' : 'expanded');
    } catch {
      // Storage may be unavailable (private mode); the toggle still works for this visit.
    }
  }, [collapsed]);
  return [collapsed, setCollapsed] as const;
}

function SidebarBrand({ collapsed, isAdmin }: { collapsed: boolean; isAdmin: boolean }) {
  return (
    <div
      className={cn('flex h-14 shrink-0 items-center gap-2.5', collapsed ? 'justify-center px-0' : 'px-4')}
    >
      <BrandMark />
      {!collapsed && (
        <div className="min-w-0 leading-tight">
          <div className="truncate text-sm font-semibold">Zaidentia SRM</div>
          <div className="text-muted-foreground text-xs">{isAdmin ? t`관리 콘솔` : t`내 계정`}</div>
        </div>
      )}
    </div>
  );
}

function SidebarNav({
  nav,
  current,
  collapsed,
  onSelect,
}: {
  nav: NavSection[];
  current: string;
  collapsed: boolean;
  onSelect: (path: string) => void;
}) {
  return (
    <nav className="flex-1 overflow-y-auto px-2 pb-4" aria-label={t`콘솔 메뉴`}>
      {nav.map((s, idx) => (
        <div key={s.section} className={collapsed ? 'pt-2' : 'pt-4'}>
          {collapsed ? (
            idx > 0 && <div className="bg-sidebar-border mx-2 mb-2 h-px" />
          ) : (
            <div className="text-muted-foreground px-2 pb-1.5 text-[11px] font-medium tracking-wide">
              {tr(s.section)}
            </div>
          )}
          <ul className="grid gap-0.5">
            {s.items.map((i) => {
              const active = i.path === current;
              return (
                <li key={i.path}>
                  <button
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    aria-label={collapsed ? tr(i.label) : undefined}
                    title={collapsed ? tr(i.label) : undefined}
                    onClick={() => onSelect(i.path)}
                    className={cn(
                      'hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-sidebar-ring relative flex h-9 w-full items-center gap-2.5 rounded-md text-left text-sm outline-hidden transition-colors focus-visible:ring-2 [&_svg]:size-4 [&_svg]:shrink-0',
                      collapsed ? 'justify-center px-0' : 'px-2.5',
                      active && 'bg-sidebar-accent text-sidebar-accent-foreground font-medium',
                    )}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        className="bg-sidebar-primary absolute top-1.5 bottom-1.5 left-0 w-[3px] rounded-full"
                      />
                    )}
                    <i.icon className={active ? 'text-sidebar-primary' : 'text-muted-foreground'} />
                    {!collapsed && <span className="truncate">{tr(i.label)}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function UserMenu({ me, collapsed }: { me: Me; collapsed: boolean }) {
  return (
    <div className="border-sidebar-border border-t p-2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={collapsed ? t`${me.name} 계정 메뉴` : undefined}
            className={cn(
              'hover:bg-sidebar-accent focus-visible:ring-sidebar-ring flex w-full items-center gap-2 rounded-md p-2 text-left outline-hidden focus-visible:ring-2',
              collapsed && 'justify-center p-1.5',
            )}
          >
            <span className="bg-muted grid size-8 shrink-0 place-items-center rounded-lg text-sm font-medium">
              {initials(me.name)}
            </span>
            {!collapsed && (
              <>
                <span className="grid min-w-0 flex-1 leading-tight">
                  <span className="truncate text-sm font-medium">{me.name}</span>
                  <span className="text-muted-foreground truncate text-xs">{me.email}</span>
                </span>
                <ChevronsUpDown className="text-muted-foreground size-4" />
              </>
            )}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="w-56">
          <DropdownMenuLabel className="font-normal">
            <div className="text-sm font-medium">{me.name}</div>
            <div className="text-muted-foreground text-xs">{me.roles.join(', ') || t`역할 없음`}</div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void api.logout()}>
            <LogOut />
            {t`로그아웃`}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function Shell({ me }: { me: Me }) {
  const [rawPath, go] = usePath(BASE);
  // `go` may carry a query (drill-down filters); pages read it from the address bar themselves.
  const bare = rawPath.split('?')[0] || '/';
  const path = ALIASES[bare] ?? bare;
  const [collapsed, setCollapsed] = useCollapsed();
  const [drawer, setDrawer] = useState(false);
  const perms = useMemo(() => new Set(me.permissions), [me.permissions]);
  const isAdmin = ADMIN_PERMISSIONS.some((p) => perms.has(p));
  const nav = NAV.map((s) => ({
    ...s,
    items: s.items.filter((i) => (!i.perm || perms.has(i.perm)) && (isAdmin || i.self)),
  })).filter((s) => s.items.length);
  const current = nav.flatMap((s) => s.items).find((i) => i.path === path) ?? nav[0]!.items[0]!;
  const section = nav.find((s) => s.items.includes(current))?.section;
  const [mfaNotice, dismissMfaNotice] = useMfaNotice('console');

  // One toggle: collapses the rail on desktop, opens the drawer on small screens.
  const toggle = useCallback(() => {
    if (window.matchMedia('(min-width: 768px)').matches) setCollapsed((c) => !c);
    else setDrawer((o) => !o);
  }, [setCollapsed]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggle();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle]);

  return (
    <div className="flex min-h-svh">
      <aside
        data-collapsed={collapsed}
        className={cn(
          'bg-sidebar text-sidebar-foreground border-sidebar-border sticky top-0 hidden h-svh shrink-0 flex-col overflow-hidden border-r transition-[width] duration-300 ease-out md:flex',
          collapsed ? 'w-[60px]' : 'w-60',
        )}
      >
        <SidebarBrand collapsed={collapsed} isAdmin={isAdmin} />
        <SidebarNav nav={nav} current={current.path} collapsed={collapsed} onSelect={go} />
        <UserMenu me={me} collapsed={collapsed} />
      </aside>
      <Sheet open={drawer} onOpenChange={setDrawer}>
        <SheetContent title={t`콘솔 메뉴`} className="md:hidden">
          <SidebarBrand collapsed={false} isAdmin={isAdmin} />
          <SidebarNav
            nav={nav}
            current={current.path}
            collapsed={false}
            onSelect={(p) => {
              go(p);
              setDrawer(false);
            }}
          />
          <UserMenu me={me} collapsed={false} />
        </SheetContent>
      </Sheet>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="bg-background/80 sticky top-0 z-30 flex h-14 items-center gap-2 border-b px-3 backdrop-blur md:px-6">
          <Button
            variant="ghost"
            size="icon"
            onClick={toggle}
            aria-label={t`메뉴 열기·접기 (Ctrl+B)`}
            title={t`메뉴 열기·접기 (Ctrl+B)`}
            className="shrink-0"
          >
            <PanelLeft />
          </Button>
          <div className="bg-border mx-1 h-4 w-px" aria-hidden="true" />
          <div className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-sm">
            <span className="hidden sm:inline">{tr(section)}</span>
            <ChevronRight className="hidden size-3.5 sm:inline" />
            <span className="text-foreground truncate font-medium">{tr(current.label)}</span>
          </div>
          <div className="ml-auto flex items-center gap-1">
            <ThemeMenu />
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 md:px-8 md:py-8">
          {/* Keyed by the full address so a drill-down into the page already shown re-reads its filters. */}
          <PageErrorBoundary key={rawPath}>
            <Suspense fallback={<PageFallback />}>{current.render(me, go)}</Suspense>
          </PageErrorBoundary>
        </main>
      </div>
      {mfaNotice && current.path !== '/me/security' && (
        <MfaToast
          onSetup={() => {
            dismissMfaNotice();
            go('/me/security');
          }}
          onClose={dismissMfaNotice}
        />
      )}
    </div>
  );
}

/** Shown after every sign-in while the user has no second factor (MFA is optional). */
function MfaToast({ onSetup, onClose }: { onSetup: () => void; onClose: () => void }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-popover text-popover-foreground animate-in fade-in slide-in-from-bottom-2 fixed right-4 bottom-4 z-50 grid w-[min(380px,calc(100vw-2rem))] gap-2 rounded-lg border border-l-4 border-l-amber-500 p-4 shadow-lg"
    >
      <div className="flex items-start gap-2">
        <LockKeyhole className="text-warning mt-0.5 size-4 shrink-0" />
        <div className="grid flex-1 gap-1">
          <p className="text-sm font-medium">{t`2단계 인증이 설정되지 않았습니다`}</p>
          <p className="text-muted-foreground text-xs">
            {t`인증 앱을 등록하면 비밀번호가 유출되어도 계정을 보호할 수 있습니다. 내 계정 › 로그인 보안에서 등록하세요.`}
          </p>
        </div>
        <Button variant="ghost" size="icon-sm" className="-mt-1 -mr-2" onClick={onClose} aria-label={t`닫기`}>
          <X />
        </Button>
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="outline" size="sm" onClick={onClose}>
          {t`나중에`}
        </Button>
        <Button size="sm" onClick={onSetup}>
          {t`지금 등록`}
        </Button>
      </div>
    </div>
  );
}

/** Keeps the shell usable when one page throws while rendering. */
class PageErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <Notice tone="error">{t`화면을 표시하는 중 오류가 발생했습니다: ${this.state.error.message}. 새로고침 후에도 반복되면 관리자에게 알려 주세요.`}</Notice>
    );
  }
}

function PageFallback() {
  return (
    <div className="grid gap-4" aria-busy="true">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-[320px] rounded-xl" />
    </div>
  );
}

export function errorText(err: unknown) {
  return err instanceof ApiError ? err.message : (err as Error).message;
}
