import { currentLocale, LOCALE_NAMES, LOCALES, type Locale, t, tx } from '@zaidentia/shared/i18n';
import { applyLocale, fmtDateTime, useLoad } from '@zaidentia/ui';
import { Copy, KeyRound, Plus, Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorText } from '../App';
import { api, type Me, type Role, type UserRow } from '../api';
import { AppDialog, Mono, Notice, PageHeader } from '../components/app';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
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

interface Secret {
  label: string;
  loginId: string;
  password: string;
  supplier: boolean;
}

interface UserList {
  items: UserRow[];
  total: number;
  page: number;
  pageSize: number;
}

export function UsersPage({ me }: { me: Me }) {
  const [query, setQuery] = useState('');
  const [userType, setUserType] = useState('');
  const [page, setPage] = useState(1);
  const list = useLoad(() => {
    const q = new URLSearchParams({ page: String(page) });
    if (query) q.set('query', query);
    if (userType) q.set('userType', userType);
    return api.get<UserList>(`/users?${q}`);
  }, [query, userType, page]);
  const roles = useLoad(() => api.get<Role[]>('/roles'));
  const [dialog, setDialog] = useState<UserRow | 'new' | null>(null);
  const [secret, setSecret] = useState<Secret | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;
  return (
    <>
      <PageHeader
        title={t`사용자`}
        description={t`SRM 사용자와 역할을 관리합니다. 내부 사용자는 IdP(Keycloak) 계정이, 협력사 사용자는 포털 전용 아이디/비밀번호가 함께 만들어집니다.`}
        actions={
          <Button onClick={() => setDialog('new')}>
            <Plus />
            {t`사용자 등록`}
          </Button>
        }
      />
      {notice && <Notice tone="success">{notice}</Notice>}
      {secret && (
        <Card className="border-warning/50 mb-4 gap-4">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="text-warning size-4" />
              {t`임시 비밀번호 — 지금 한 번만 표시됩니다`}
            </CardTitle>
            <CardDescription>
              {t`${secret.label} 사용자에게 안전한 경로로 전달하세요. 첫 로그인 때 비밀번호 변경과 OTP 등록을 해야 합니다.`}
              {secret.supplier ? ` ${t`협력사 포털 주소:`} ` : ''}
              {secret.supplier && <Mono>{`${window.location.origin}/portal/`}</Mono>}
            </CardDescription>
            <CardAction>
              <Button variant="ghost" size="icon-sm" aria-label={t`닫기`} onClick={() => setSecret(null)}>
                <X />
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="grid gap-2">
            <div className="text-sm">
              {t`아이디`} <Mono>{secret.loginId}</Mono>
            </div>
            <div className="flex items-center gap-2">
              <code className="bg-muted flex-1 rounded-md border px-3 py-2 font-mono text-sm">
                {secret.password}
              </code>
              <Button variant="outline" onClick={() => void navigator.clipboard.writeText(secret.password)}>
                <Copy />
                {t`복사`}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative">
          <Search className="text-muted-foreground absolute top-2.5 left-2.5 size-4" />
          <Input
            className="w-72 pl-8"
            placeholder={t`이름 또는 이메일`}
            aria-label={t`이름 또는 이메일`}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
          />
        </div>
        <NativeSelect
          className="w-40"
          aria-label={t`사용자 유형`}
          value={userType}
          onChange={(e) => {
            setUserType(e.target.value);
            setPage(1);
          }}
        >
          <option value="">{t`전체 유형`}</option>
          <option value="internal">{t`내부 사용자`}</option>
          <option value="supplier">{t`협력사 사용자`}</option>
        </NativeSelect>
        <span className="text-muted-foreground ml-auto text-sm">{t`총 ${list.data?.total ?? 0}명`}</span>
      </div>
      {list.error && <Notice tone="error">{list.error}</Notice>}
      <Card className="py-2">
        <CardContent className="px-3">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t`이름`}</TableHead>
                <TableHead>{t`유형`}</TableHead>
                <TableHead>{t`역할`}</TableHead>
                <TableHead>{t`상태`}</TableHead>
                <TableHead>{t`언어`}</TableHead>
                <TableHead>{t`로그인 계정`}</TableHead>
                <TableHead>{t`최근 로그인`}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {list.data && !list.data.items.length && (
                <TableEmpty colSpan={8}>{t`사용자가 없습니다.`}</TableEmpty>
              )}
              {list.data?.items.map((u) => (
                <TableRow key={u.id}>
                  <TableCell>
                    <div className="font-medium">{u.name}</div>
                    <div className="text-muted-foreground text-xs">{u.email}</div>
                  </TableCell>
                  <TableCell className="text-sm">
                    {u.userType === 'internal' ? (
                      (u.department ?? t`내부`)
                    ) : (
                      <>{t`협력사 · ${u.supplierName}`}</>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {u.roles.map((r) => (
                        <Badge key={r.id} variant="secondary">
                          {r.name}
                        </Badge>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell>
                    {u.status === 'active' ? (
                      <Badge variant="success">{t`사용`}</Badge>
                    ) : (
                      <Badge variant="destructive">{t`중지`}</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-sm whitespace-nowrap" lang={u.locale}>
                    {LOCALE_NAMES[u.locale] ?? u.locale}
                  </TableCell>
                  <TableCell>
                    <AccountCell u={u} />
                  </TableCell>
                  <TableCell className="text-muted-foreground text-xs whitespace-nowrap">
                    {fmtDateTime(u.lastLoginAt)}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="outline" size="xs" onClick={() => setDialog(u)}>{t`편집`}</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >{t`이전`}</Button>
          <span className="tabular text-sm">
            {page} / {pages}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={page >= pages}
            onClick={() => setPage(page + 1)}
          >{t`다음`}</Button>
        </div>
      )}
      {dialog && roles.data && (
        <UserDialog
          user={dialog === 'new' ? null : dialog}
          roles={roles.data}
          isSelf={dialog !== 'new' && dialog.id === me.id}
          onClose={() => setDialog(null)}
          onDone={(msg, pw) => {
            setDialog(null);
            setNotice(msg);
            if (pw) setSecret(pw);
            void list.reload();
          }}
        />
      )}
    </>
  );
}

function AccountCell({ u }: { u: UserRow }) {
  if (u.userType === 'internal') {
    return u.linked ? (
      <Badge variant="info">{t`SSO 연결됨`}</Badge>
    ) : (
      <span className="text-muted-foreground text-xs">{t`SSO 첫 로그인 전`}</span>
    );
  }
  if (!u.portal) return <Badge variant="warning">{t`포털 계정 없음`}</Badge>;
  return (
    <div>
      <Mono>{u.portal.loginId}</Mono>
      <div className="mt-1 flex flex-wrap gap-1">
        {u.portal.locked && <Badge variant="destructive">{t`잠김`}</Badge>}
        {u.portal.mustChangePassword && <Badge variant="warning">{t`임시 비밀번호`}</Badge>}
        {u.portal.totpEnabled ? (
          <Badge variant="success">OTP</Badge>
        ) : (
          <Badge variant="outline">{t`OTP 미등록`}</Badge>
        )}
      </div>
    </div>
  );
}

function UserDialog({
  user,
  roles,
  isSelf,
  onClose,
  onDone,
}: {
  user: UserRow | null;
  roles: Role[];
  isSelf: boolean;
  onClose: () => void;
  onDone: (message: string, secret?: Secret) => void;
}) {
  const [email, setEmail] = useState(user?.email ?? '');
  const [name, setName] = useState(user?.name ?? '');
  const [userType, setUserType] = useState<'internal' | 'supplier'>(user?.userType ?? 'internal');
  const [department, setDepartment] = useState(user?.department ?? '');
  // New accounts start in the console's language; the server falls back to DEFAULT_LOCALE.
  const [locale, setLocale] = useState<Locale>(user?.locale ?? currentLocale());
  const [supplier, setSupplier] = useState<{ id: string; name: string } | null>(
    user?.supplierId ? { id: user.supplierId, name: user.supplierName ?? '' } : null,
  );
  const [supplierQuery, setSupplierQuery] = useState('');
  const [supplierOptions, setSupplierOptions] = useState<{ id: string; code: string; name: string }[]>([]);
  const [loginId, setLoginId] = useState('');
  const [roleIds, setRoleIds] = useState(new Set(user?.roles.map((r) => r.id) ?? []));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (userType !== 'supplier' || user) return;
    const timer = setTimeout(() => {
      void api
        .get<{ id: string; code: string; name: string }[]>(
          `/lookup/suppliers?query=${encodeURIComponent(supplierQuery)}`,
        )
        .then(setSupplierOptions)
        .catch(() => setSupplierOptions([]));
    }, 200);
    return () => clearTimeout(timer);
  }, [supplierQuery, userType, user]);

  const visibleRoles = roles.filter((r) =>
    userType === 'supplier' ? r.code === 'supplier_user' || !r.isSystem : r.code !== 'supplier_user',
  );

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const create = () =>
    run(async () => {
      const res = await api.post<{
        id: string;
        access: { kind: 'idp' | 'portal'; status: string; loginId?: string; temporaryPassword?: string };
      }>('/users', {
        email,
        name,
        userType,
        department: department || undefined,
        locale,
        supplierId: userType === 'supplier' ? supplier?.id : undefined,
        loginId: userType === 'supplier' && loginId.trim() ? loginId.trim() : undefined,
        roleIds: [...roleIds],
      });
      const { access } = res;
      const accessMsg =
        access.kind === 'portal'
          ? t`협력사 포털 계정을 만들었습니다.`
          : access.status === 'created'
            ? t`IdP 계정을 만들었습니다.`
            : access.status === 'exists'
              ? t`기존 IdP 계정과 이메일로 연결됩니다.`
              : t`IdP 계정은 IdP에서 직접 만들어야 합니다.`;
      onDone(
        t`${name} 사용자를 등록했습니다. ${accessMsg}`,
        access.temporaryPassword
          ? {
              label: `${name} <${email}>`,
              loginId: access.loginId ?? email,
              password: access.temporaryPassword,
              supplier: access.kind === 'portal',
            }
          : undefined,
      );
    });

  const update = () =>
    run(async () => {
      await api.patch(`/users/${user!.id}`, {
        name,
        department: department || null,
        locale,
        roleIds: [...roleIds],
      });
      // Your own language changed here: show the console in it straight away.
      if (isSelf && applyLocale(locale)) {
        window.location.reload();
        return;
      }
      onDone(t`${name} 사용자 정보를 저장했습니다.`);
    });

  const setStatus = (status: 'active' | 'disabled') =>
    run(async () => {
      await api.patch(`/users/${user!.id}`, { status });
      onDone(
        status === 'disabled'
          ? t`${user!.name} 사용자를 중지했습니다. 모든 세션이 종료됩니다.`
          : t`${user!.name} 사용자를 다시 사용하도록 했습니다.`,
      );
    });

  const resetPassword = () =>
    run(async () => {
      const res = await api.post<{ temporaryPassword: string; loginId: string }>(
        `/users/${user!.id}/reset-password`,
      );
      onDone(
        user!.userType === 'supplier'
          ? t`${user!.name} 사용자의 임시 비밀번호를 발급했습니다. 잠금도 해제되었습니다.`
          : t`${user!.name} 사용자의 임시 비밀번호를 발급했습니다.`,
        {
          label: `${user!.name} <${user!.email}>`,
          loginId: res.loginId,
          password: res.temporaryPassword,
          supplier: user!.userType === 'supplier',
        },
      );
    });

  const portalAction = (path: 'reset-mfa' | 'unlock', message: string) =>
    run(async () => {
      await api.post(`/users/${user!.id}/${path}`);
      onDone(message);
    });

  return (
    <AppDialog
      title={user ? t`사용자 편집 · ${user.name}` : t`사용자 등록`}
      onClose={onClose}
      className="sm:max-w-xl"
    >
      <div className="grid gap-4">
        {error && (
          <Notice tone="error" className="mb-0">
            {error}
          </Notice>
        )}
        {!user && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={userType === 'supplier' ? t`이메일` : t`이메일 (SSO 계정과 연결되는 키)`}
              htmlFor="user-email"
            >
              <Input id="user-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label={t`유형`} htmlFor="user-type">
              <NativeSelect
                id="user-type"
                value={userType}
                onChange={(e) => {
                  setUserType(e.target.value as 'internal' | 'supplier');
                  setRoleIds(new Set());
                }}
              >
                <option value="internal">{t`내부 사용자 (MCP·콘솔)`}</option>
                <option value="supplier">{t`협력사 사용자 (포털)`}</option>
              </NativeSelect>
            </Field>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t`이름`} htmlFor="user-name">
            <Input id="user-name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          {userType === 'internal' ? (
            <Field label={t`부서`} htmlFor="user-dept">
              <Input id="user-dept" value={department} onChange={(e) => setDepartment(e.target.value)} />
            </Field>
          ) : user ? (
            <Field label={t`소속 협력사`} htmlFor="user-supplier">
              <Input id="user-supplier" value={supplier?.name ?? ''} disabled />
            </Field>
          ) : null}
        </div>
        <Field label={t`언어`} htmlFor="user-locale">
          <NativeSelect
            id="user-locale"
            className="sm:w-[calc(50%-0.5rem)]"
            value={locale}
            onChange={(e) => setLocale(e.target.value as Locale)}
          >
            {LOCALES.map((code) => (
              <option key={code} value={code} lang={code}>
                {LOCALE_NAMES[code]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        {userType === 'supplier' && !user && (
          <Field label={t`소속 협력사`} htmlFor="user-supplier-q">
            {supplier ? (
              <div className="bg-muted/50 flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm">
                <span className="font-medium">{supplier.name}</span>
                <Button variant="ghost" size="xs" className="ml-auto" onClick={() => setSupplier(null)}>
                  <X />
                  {t`변경`}
                </Button>
              </div>
            ) : (
              <div className="grid gap-1.5">
                <Input
                  id="user-supplier-q"
                  placeholder={t`협력사명 또는 코드 검색`}
                  value={supplierQuery}
                  onChange={(e) => setSupplierQuery(e.target.value)}
                />
                <div className="grid max-h-40 gap-0.5 overflow-auto rounded-md border p-1">
                  {supplierOptions.length === 0 && (
                    <div className="text-muted-foreground px-2 py-1.5 text-sm">{t`검색 결과가 없습니다.`}</div>
                  )}
                  {supplierOptions.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className="hover:bg-accent focus-visible:bg-accent flex items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-hidden"
                      onClick={() => setSupplier(s)}
                    >
                      {s.name} <Mono className="text-muted-foreground">{s.code}</Mono>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </Field>
        )}
        {userType === 'supplier' && !user && (
          <Field label={t`포털 아이디 (비우면 이메일)`} htmlFor="user-login">
            <Input
              id="user-login"
              placeholder={email || 'vendor01'}
              value={loginId}
              onChange={(e) => setLoginId(e.target.value)}
            />
          </Field>
        )}
        {user?.userType === 'supplier' && (
          <div className="text-muted-foreground text-sm">
            {t`포털 아이디`} <Mono className="text-foreground">{user.portal?.loginId ?? t`없음`}</Mono>
            {user.portal?.locked ? ` · ${t`로그인 실패로 잠김`}` : ''}
          </div>
        )}
        <Field label={t`역할`}>
          <div className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2">
            {visibleRoles.map((r) => (
              <div key={r.id} className="flex items-center gap-2">
                <Checkbox
                  id={`role-${r.id}`}
                  checked={roleIds.has(r.id)}
                  onCheckedChange={(v) => {
                    const next = new Set(roleIds);
                    if (v === true) next.add(r.id);
                    else next.delete(r.id);
                    setRoleIds(next);
                  }}
                />
                <Label htmlFor={`role-${r.id}`} className="font-normal">
                  {r.name}
                </Label>
              </div>
            ))}
          </div>
        </Field>
        {user && !isSelf && (
          <div className="grid gap-2 rounded-lg border border-dashed p-3">
            <div className="text-muted-foreground text-xs font-medium">{t`계정 관리`}</div>
            <div className="flex flex-wrap gap-2">
              {user.status === 'active' ? (
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={busy}
                  onClick={() => void setStatus('disabled')}
                >{t`사용 중지`}</Button>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void setStatus('active')}
                >{t`다시 사용`}</Button>
              )}
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void resetPassword()}>
                {user.userType === 'supplier' && !user.portal ? t`포털 계정 발급` : t`임시 비밀번호`}
              </Button>
              {user.portal?.totpEnabled && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void portalAction(
                      'reset-mfa',
                      t`${user.name} 사용자의 OTP를 초기화했습니다. 다음 로그인 때 다시 등록합니다.`,
                    )
                  }
                >{t`OTP 초기화`}</Button>
              )}
              {user.portal?.locked && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => void portalAction('unlock', t`${user.name} 사용자의 잠금을 해제했습니다.`)}
                >{t`잠금 해제`}</Button>
              )}
            </div>
          </div>
        )}
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{tx('verb')`취소`}</Button>
        <Button
          disabled={busy || !name || (!user && (!email || (userType === 'supplier' && !supplier)))}
          onClick={() => void (user ? update() : create())}
        >
          {user ? t`저장` : t`등록`}
        </Button>
      </DialogFooter>
    </AppDialog>
  );
}
