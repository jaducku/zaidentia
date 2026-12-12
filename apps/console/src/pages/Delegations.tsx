import { APPROVAL_SUBJECT_LABELS, DELEGATION_MAX_DAYS } from '@zaidentia/shared';
import { Badge, Dialog, fmtDateTime, PageHead, useLoad } from '@zaidentia/ui';
import { useEffect, useState } from 'react';
import { errorText } from '../App';
import { api } from '../api';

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

const STATUS: Record<Status, { label: string; tone: 'ok' | 'info' | 'neutral' }> = {
  scheduled: { label: '예정', tone: 'info' },
  active: { label: '위임 중', tone: 'ok' },
  ended: { label: '종료', tone: 'neutral' },
  revoked: { label: '취소', tone: 'neutral' },
};
const period = (d: { startsOn: string; endsOn: string }) =>
  d.startsOn === d.endsOn ? d.startsOn : `${d.startsOn} ~ ${d.endsOn}`;
const kstToday = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const plusDays = (day: string, n: number) => {
  const t = new Date(`${day}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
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
        `${d.delegator.name} → ${d.delegate.name} 위임을 ${d.status === 'scheduled' ? '취소' : '종료'}했습니다.`,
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
      <PageHead
        title="결재 위임"
        description="결재자가 자리를 비운 동안 다른 사람이 대신 결재(대결)하도록 맡긴 내역입니다. 결재자는 결재함에서 직접 위임하고, 급한 부재에는 관리자가 여기서 대신 등록할 수 있습니다."
        actions={
          <button type="button" className="btn primary" onClick={() => setCreating(true)}>
            위임 등록
          </button>
        }
      />
      {notice && <div className="notice success">{notice}</div>}
      <div className="toolbar">
        <select
          className="input"
          style={{ width: 140 }}
          value={status}
          aria-label="상태"
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value as Status | '');
          }}
        >
          <option value="">전체 상태</option>
          {(Object.keys(STATUS) as Status[]).map((s) => (
            <option key={s} value={s}>
              {STATUS[s].label}
            </option>
          ))}
        </select>
        <input
          className="input"
          placeholder="위임자 또는 대결자"
          value={q}
          onChange={(e) => {
            setPage(1);
            setQ(e.target.value.trim());
          }}
          style={{ width: 240 }}
        />
        <span className="spacer" />
        <button type="button" className="btn" onClick={() => void reload()} disabled={loading}>
          새로고침
        </button>
      </div>
      {(loadError || error) && <div className="notice error">{loadError ?? error}</div>}
      <div className="card" style={{ overflow: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>위임자 → 대결자</th>
              <th>기간</th>
              <th>범위</th>
              <th>상태</th>
              <th className="num">대결</th>
              <th>사유</th>
              <th>등록</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data?.items.map((d) => (
              <tr key={d.id}>
                <td>
                  <strong title={d.delegator.email}>{d.delegator.name}</strong> →{' '}
                  <strong title={d.delegate.email}>{d.delegate.name}</strong>
                  <div className="small muted">
                    {d.delegator.department ?? '-'} → {d.delegate.department ?? '-'}
                  </div>
                </td>
                <td className="small" style={{ whiteSpace: 'nowrap' }}>
                  {period(d)}
                  <div className="muted">{d.days}일</div>
                </td>
                <td className="small">{d.scopeLabel}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <Badge tone={STATUS[d.status].tone}>{d.statusLabel}</Badge>
                  {d.revokedBy && <div className="small muted">{d.revokedBy}</div>}
                </td>
                <td className="num">{d.decided}</td>
                <td className="small">{d.reason}</td>
                <td className="small" style={{ whiteSpace: 'nowrap' }}>
                  {d.createdBy ?? '-'}
                  <div className="muted">{fmtDateTime(d.createdAt)}</div>
                </td>
                <td>
                  {d.canRevoke &&
                    (revoking === d.id ? (
                      <div className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
                        <button
                          type="button"
                          className="btn sm danger"
                          disabled={busy}
                          onClick={() => void revoke(d)}
                        >
                          {d.status === 'scheduled' ? '취소' : '종료'} 확정
                        </button>
                        <button type="button" className="btn sm" onClick={() => setRevoking(null)}>
                          닫기
                        </button>
                      </div>
                    ) : (
                      <button type="button" className="btn sm" onClick={() => setRevoking(d.id)}>
                        {d.status === 'scheduled' ? '취소' : '종료'}
                      </button>
                    ))}
                </td>
              </tr>
            ))}
            {data && data.items.length === 0 && (
              <tr>
                <td colSpan={8} className="muted" style={{ textAlign: 'center', padding: 24 }}>
                  위임 내역이 없습니다.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {data && data.total > data.pageSize && (
        <div className="toolbar" style={{ marginTop: 12 }}>
          <span className="small muted">
            {data.total.toLocaleString('ko-KR')}건 · {page}/{pages}
          </span>
          <span className="spacer" />
          <button type="button" className="btn sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            이전
          </button>
          <button type="button" className="btn sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            다음
          </button>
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
    const t = setTimeout(() => {
      api
        .get<Options>(`/delegations/options?${new URLSearchParams({ q: query })}`)
        .then((o) => live && setOptions(o))
        .catch((err) => live && setError(errorText(err)));
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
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
        `${d.delegator.name}님의 결재를 ${d.delegate.name}님에게 위임했습니다 (${period(d)}). 두 사람에게 메일로 알렸습니다.`,
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog title="결재 위임 등록 (관리자)" onClose={onClose}>
      <div className="form">
        {error && <div className="notice error">{error}</div>}
        <label>
          위임자 (결재 권한이 있는 사용자)
          <select className="input" value={delegatorId} onChange={(e) => setDelegatorId(e.target.value)}>
            <option value="">선택하세요</option>
            {options?.approvers.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.roles.join(', ')} · {a.email}
              </option>
            ))}
          </select>
        </label>
        <div className="form-group">
          <span className="small muted" style={{ fontWeight: 500 }}>
            대결자 (결재 화면을 쓸 수 있는 사내 사용자)
          </span>
          {delegate ? (
            <div className="row">
              <span className="input" style={{ flex: 1, display: 'flex', alignItems: 'center' }}>
                {delegate.name} · {delegate.department ?? delegate.email}
              </span>
              <button type="button" className="btn sm" onClick={() => setDelegate(null)}>
                변경
              </button>
            </div>
          ) : (
            <>
              <input
                className="input"
                placeholder="이름·이메일·부서 검색"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <div style={{ display: 'grid', gap: 2, maxHeight: 160, overflow: 'auto' }}>
                {candidates.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="nav-item"
                    style={{ color: 'var(--fg)' }}
                    onClick={() => setDelegate(p)}
                  >
                    {p.name} <span className="small muted">{p.department ?? p.email}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <div className="row">
          <label style={{ flex: 1 }}>
            시작일
            <input
              className="input"
              type="date"
              min={today}
              value={startsOn}
              onChange={(e) => {
                setStartsOn(e.target.value);
                if (endsOn < e.target.value) setEndsOn(e.target.value);
              }}
            />
          </label>
          <label style={{ flex: 1 }}>
            종료일 (포함)
            <input
              className="input"
              type="date"
              min={startsOn}
              max={maxEnd}
              value={endsOn}
              onChange={(e) => setEndsOn(e.target.value)}
            />
          </label>
        </div>
        <div className="form-group">
          <span className="small muted" style={{ fontWeight: 500 }}>
            범위 (선택하지 않으면 모든 결재)
          </span>
          <div className="row">
            {Object.entries(APPROVAL_SUBJECT_LABELS).map(([value, label]) => (
              <label key={value} className="row" style={{ display: 'flex', gap: 4 }}>
                <input
                  type="checkbox"
                  checked={types.includes(value)}
                  onChange={(e) =>
                    setTypes((cur) => (e.target.checked ? [...cur, value] : cur.filter((t) => t !== value)))
                  }
                />
                {label}
              </label>
            ))}
          </div>
        </div>
        <label>
          사유
          <input
            className="input"
            value={reason}
            maxLength={500}
            placeholder="예: 병가로 인한 부재"
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        <div className="row">
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            닫기
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={!valid || busy}
            onClick={() => void submit()}
          >
            위임 등록
          </button>
        </div>
      </div>
    </Dialog>
  );
}
