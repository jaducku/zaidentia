import { Badge, Dialog, fmtDateTime, PageHead, useLoad } from '@zaidentia/ui';
import { useEffect, useState } from 'react';
import { errorText } from '../App';
import { api, type Me, type Role, type UserRow } from '../api';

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
  const [secret, setSecret] = useState<{ email: string; password: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;
  return (
    <>
      <PageHead
        title="사용자"
        description="SRM 사용자와 역할을 관리합니다. 등록 시 IdP(Keycloak) 계정이 함께 만들어집니다."
        actions={
          <button type="button" className="btn primary" onClick={() => setDialog('new')}>
            사용자 등록
          </button>
        }
      />
      {notice && <div className="notice success">{notice}</div>}
      {secret && (
        <div className="card card-pad" style={{ marginBottom: 16, borderColor: 'var(--warn-fg)' }}>
          <h2>임시 비밀번호 — 지금 한 번만 표시됩니다</h2>
          <p className="small muted" style={{ marginTop: 0 }}>
            {secret.email} 사용자에게 안전한 경로로 전달하세요. 첫 로그인 때 비밀번호 변경과 OTP 등록을 해야
            합니다.
          </p>
          <div className="row">
            <div className="code" style={{ flex: 1 }}>
              {secret.password}
            </div>
            <button
              type="button"
              className="btn"
              onClick={() => void navigator.clipboard.writeText(secret.password)}
            >
              복사
            </button>
            <button type="button" className="btn" onClick={() => setSecret(null)}>
              닫기
            </button>
          </div>
        </div>
      )}
      <div className="toolbar">
        <input
          className="input"
          placeholder="이름 또는 이메일"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(1);
          }}
          style={{ width: 260 }}
        />
        <select
          className="input"
          value={userType}
          onChange={(e) => {
            setUserType(e.target.value);
            setPage(1);
          }}
        >
          <option value="">전체 유형</option>
          <option value="internal">내부 사용자</option>
          <option value="supplier">협력사 사용자</option>
        </select>
        <span className="spacer" />
        <span className="small muted">총 {list.data?.total ?? 0}명</span>
      </div>
      {list.error && <div className="notice error">{list.error}</div>}
      <div className="card" style={{ overflow: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>이름</th>
              <th>유형</th>
              <th>역할</th>
              <th>상태</th>
              <th>SSO 연결</th>
              <th>최근 로그인</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.data?.items.map((u) => (
              <tr key={u.id}>
                <td>
                  <div style={{ fontWeight: 550 }}>{u.name}</div>
                  <div className="small muted">{u.email}</div>
                </td>
                <td className="small">
                  {u.userType === 'internal' ? (u.department ?? '내부') : <>협력사 · {u.supplierName}</>}
                </td>
                <td>
                  <div className="row">
                    {u.roles.map((r) => (
                      <Badge key={r.id} tone="neutral">
                        {r.name}
                      </Badge>
                    ))}
                  </div>
                </td>
                <td>
                  {u.status === 'active' ? <Badge tone="ok">사용</Badge> : <Badge tone="bad">중지</Badge>}
                </td>
                <td>
                  {u.linked ? (
                    <Badge tone="info">연결됨</Badge>
                  ) : (
                    <span className="small muted">첫 로그인 전</span>
                  )}
                </td>
                <td className="small">{fmtDateTime(u.lastLoginAt)}</td>
                <td className="num">
                  <button type="button" className="btn sm" onClick={() => setDialog(u)}>
                    편집
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {list.data && !list.data.items.length && <div className="empty">사용자가 없습니다.</div>}
      </div>
      {pages > 1 && (
        <div className="row" style={{ justifyContent: 'center', marginTop: 12 }}>
          <button type="button" className="btn sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            이전
          </button>
          <span className="small">
            {page} / {pages}
          </span>
          <button type="button" className="btn sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            다음
          </button>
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
  onDone: (message: string, secret?: { email: string; password: string }) => void;
}) {
  const [email, setEmail] = useState(user?.email ?? '');
  const [name, setName] = useState(user?.name ?? '');
  const [userType, setUserType] = useState<'internal' | 'supplier'>(user?.userType ?? 'internal');
  const [department, setDepartment] = useState(user?.department ?? '');
  const [supplier, setSupplier] = useState<{ id: string; name: string } | null>(
    user?.supplierId ? { id: user.supplierId, name: user.supplierName ?? '' } : null,
  );
  const [supplierQuery, setSupplierQuery] = useState('');
  const [supplierOptions, setSupplierOptions] = useState<{ id: string; code: string; name: string }[]>([]);
  const [roleIds, setRoleIds] = useState(new Set(user?.roles.map((r) => r.id) ?? []));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (userType !== 'supplier' || user) return;
    const t = setTimeout(() => {
      void api
        .get<{ id: string; code: string; name: string }[]>(
          `/lookup/suppliers?query=${encodeURIComponent(supplierQuery)}`,
        )
        .then(setSupplierOptions)
        .catch(() => setSupplierOptions([]));
    }, 200);
    return () => clearTimeout(t);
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
      const res = await api.post<{ id: string; idp: { status: string; temporaryPassword?: string } }>(
        '/users',
        {
          email,
          name,
          userType,
          department: department || undefined,
          supplierId: userType === 'supplier' ? supplier?.id : undefined,
          roleIds: [...roleIds],
        },
      );
      const idpMsg =
        res.idp.status === 'created'
          ? 'IdP 계정을 만들었습니다.'
          : res.idp.status === 'exists'
            ? '기존 IdP 계정과 이메일로 연결됩니다.'
            : 'IdP 계정은 IdP에서 직접 만들어야 합니다.';
      onDone(
        `${name} 사용자를 등록했습니다. ${idpMsg}`,
        res.idp.temporaryPassword ? { email, password: res.idp.temporaryPassword } : undefined,
      );
    });

  const update = () =>
    run(async () => {
      await api.patch(`/users/${user!.id}`, { name, department: department || null, roleIds: [...roleIds] });
      onDone(`${name} 사용자 정보를 저장했습니다.`);
    });

  const setStatus = (status: 'active' | 'disabled') =>
    run(async () => {
      await api.patch(`/users/${user!.id}`, { status });
      onDone(
        status === 'disabled'
          ? `${user!.name} 사용자를 중지했습니다. 모든 세션이 종료됩니다.`
          : `${user!.name} 사용자를 다시 사용하도록 했습니다.`,
      );
    });

  const resetPassword = () =>
    run(async () => {
      const res = await api.post<{ temporaryPassword: string }>(`/users/${user!.id}/reset-password`);
      onDone(`${user!.name} 사용자의 임시 비밀번호를 발급했습니다.`, {
        email: user!.email,
        password: res.temporaryPassword,
      });
    });

  return (
    <Dialog title={user ? `사용자 편집 · ${user.name}` : '사용자 등록'} onClose={onClose}>
      <div className="form">
        {error && <div className="notice error">{error}</div>}
        {!user && (
          <>
            <label>
              이메일 (SSO 계정과 연결되는 키)
              <input
                className="input"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <label>
              유형
              <select
                className="input"
                value={userType}
                onChange={(e) => {
                  setUserType(e.target.value as 'internal' | 'supplier');
                  setRoleIds(new Set());
                }}
              >
                <option value="internal">내부 사용자 (MCP·콘솔)</option>
                <option value="supplier">협력사 사용자 (포털)</option>
              </select>
            </label>
          </>
        )}
        <label>
          이름
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {userType === 'internal' ? (
          <label>
            부서
            <input className="input" value={department} onChange={(e) => setDepartment(e.target.value)} />
          </label>
        ) : user ? (
          <label>
            소속 협력사
            <input className="input" value={supplier?.name ?? ''} disabled />
          </label>
        ) : (
          <div className="form-group">
            <span className="small muted" style={{ fontWeight: 500 }}>
              소속 협력사
            </span>
            {supplier ? (
              <div className="row">
                <span className="input" style={{ flex: 1, display: 'flex', alignItems: 'center' }}>
                  {supplier.name}
                </span>
                <button type="button" className="btn sm" onClick={() => setSupplier(null)}>
                  변경
                </button>
              </div>
            ) : (
              <>
                <input
                  className="input"
                  placeholder="협력사명 또는 코드 검색"
                  value={supplierQuery}
                  onChange={(e) => setSupplierQuery(e.target.value)}
                />
                <div style={{ display: 'grid', gap: 2, maxHeight: 160, overflow: 'auto' }}>
                  {supplierOptions.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      className="nav-item"
                      style={{ color: 'var(--fg)' }}
                      onClick={() => setSupplier(s)}
                    >
                      {s.name} <span className="mono">{s.code}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}
        <div>
          <div className="small muted" style={{ fontWeight: 500, marginBottom: 6 }}>
            역할
          </div>
          <div className="checks">
            {visibleRoles.map((r) => (
              <label key={r.id}>
                <input
                  type="checkbox"
                  checked={roleIds.has(r.id)}
                  onChange={(e) => {
                    const next = new Set(roleIds);
                    if (e.target.checked) next.add(r.id);
                    else next.delete(r.id);
                    setRoleIds(next);
                  }}
                />
                {r.name}
              </label>
            ))}
          </div>
        </div>
        <div className="row">
          {user && !isSelf && (
            <>
              {user.status === 'active' ? (
                <button
                  type="button"
                  className="btn danger"
                  disabled={busy}
                  onClick={() => void setStatus('disabled')}
                >
                  사용 중지
                </button>
              ) : (
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => void setStatus('active')}
                >
                  다시 사용
                </button>
              )}
              <button type="button" className="btn" disabled={busy} onClick={() => void resetPassword()}>
                임시 비밀번호
              </button>
            </>
          )}
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            취소
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy || !name || (!user && (!email || (userType === 'supplier' && !supplier)))}
            onClick={() => void (user ? update() : create())}
          >
            {user ? '저장' : '등록'}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
