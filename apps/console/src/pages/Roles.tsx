import { Badge, Dialog, PageHead, useLoad } from '@zaidentia/ui';
import { useState } from 'react';
import { errorText } from '../App';
import { api, type Role } from '../api';

interface Perm {
  code: string;
  label: string;
}

export function RolesPage() {
  const roles = useLoad(() => api.get<Role[]>('/roles'));
  const perms = useLoad(() => api.get<Perm[]>('/permissions'));
  const [editing, setEditing] = useState<Role | 'new' | null>(null);
  return (
    <>
      <PageHead
        title="역할·권한"
        description="역할에 권한을 묶어 사용자에게 부여합니다. MCP 도구 노출도 이 권한으로 결정됩니다."
        actions={
          <button type="button" className="btn primary" onClick={() => setEditing('new')}>
            역할 추가
          </button>
        }
      />
      {roles.error && <div className="notice error">{roles.error}</div>}
      <div className="card" style={{ overflow: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>역할</th>
              <th>설명</th>
              <th className="num">권한 수</th>
              <th className="num">사용자</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {roles.data?.map((r) => (
              <tr key={r.id}>
                <td>
                  <div className="row">
                    <span style={{ fontWeight: 550 }}>{r.name}</span>
                    {r.isSystem && <Badge tone="info">기본</Badge>}
                  </div>
                  <div className="mono">{r.code}</div>
                </td>
                <td className="small muted">{r.description}</td>
                <td className="num">{r.permissions.length}</td>
                <td className="num">{r.userCount}</td>
                <td className="num">
                  <button type="button" className="btn sm" onClick={() => setEditing(r)}>
                    편집
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && perms.data && (
        <RoleDialog
          role={editing === 'new' ? null : editing}
          perms={perms.data}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void roles.reload();
          }}
        />
      )}
    </>
  );
}

function RoleDialog({
  role,
  perms,
  onClose,
  onSaved,
}: {
  role: Role | null;
  perms: Perm[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [code, setCode] = useState(role?.code ?? '');
  const [name, setName] = useState(role?.name ?? '');
  const [description, setDescription] = useState(role?.description ?? '');
  const [selected, setSelected] = useState(new Set(role?.permissions ?? []));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const groups = [...new Set(perms.map((p) => p.code.split(':')[0]!))];

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const body = { name, description: description || undefined, permissions: [...selected] };
      if (role) await api.patch(`/roles/${role.id}`, body);
      else await api.post('/roles', { ...body, code });
      onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title={role ? `역할 편집 · ${role.name}` : '역할 추가'} onClose={onClose}>
      <div className="form">
        {error && <div className="notice error">{error}</div>}
        {role?.isSystem && (
          <div className="notice info">
            기본 역할입니다. 권한을 바꾸면 이 역할을 가진 모든 사용자에게 즉시 적용됩니다.
          </div>
        )}
        {!role && (
          <label>
            코드
            <input
              className="input"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="예: sourcing_lead"
            />
          </label>
        )}
        <label>
          이름
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label>
          설명
          <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <div>
          <div className="small muted" style={{ fontWeight: 500, marginBottom: 6 }}>
            권한 ({selected.size})
          </div>
          {groups.map((g) => (
            <div key={g} style={{ marginBottom: 10 }}>
              <div className="mono" style={{ marginBottom: 4 }}>
                {g}
              </div>
              <div className="checks">
                {perms
                  .filter((p) => p.code.startsWith(`${g}:`))
                  .map((p) => (
                    <label key={p.code} title={p.code}>
                      <input
                        type="checkbox"
                        checked={selected.has(p.code)}
                        onChange={(e) => {
                          const next = new Set(selected);
                          if (e.target.checked) next.add(p.code);
                          else next.delete(p.code);
                          setSelected(next);
                        }}
                      />
                      {p.label}
                    </label>
                  ))}
              </div>
            </div>
          ))}
        </div>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>
            취소
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy || !name || (!role && !code)}
            onClick={() => void save()}
          >
            저장
          </button>
        </div>
      </div>
    </Dialog>
  );
}
