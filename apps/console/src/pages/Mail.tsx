import { Badge, fmtDateTime, PageHead, useLoad } from '@zaidentia/ui';
import { useState } from 'react';
import { api } from '../api';

type MailStatus = 'queued' | 'sent' | 'failed' | 'not_configured';
interface MailRow {
  id: string;
  to: string;
  subject: string;
  status: MailStatus;
  attempts: number;
  lastError: string | null;
  relatedType: string | null;
  createdAt: string;
  sentAt: string | null;
}
interface MailPage {
  items: MailRow[];
  total: number;
  page: number;
  pageSize: number;
  counts: Partial<Record<MailStatus, number>>;
}

const STATUS: Record<MailStatus, { label: string; tone: 'ok' | 'warn' | 'bad' | 'info' | 'neutral' }> = {
  queued: { label: '대기', tone: 'info' },
  sent: { label: '발송', tone: 'ok' },
  failed: { label: '실패', tone: 'bad' },
  not_configured: { label: 'SMTP 미설정', tone: 'warn' },
};

export function MailPage() {
  const [status, setStatus] = useState<MailStatus | ''>('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const {
    data,
    error: loadError,
    loading,
    reload,
  } = useLoad(() => {
    const p = new URLSearchParams({ page: String(page), pageSize: '50' });
    if (status) p.set('status', status);
    if (q) p.set('q', q);
    return api.get<MailPage>(`/mail?${p}`);
  }, [status, q, page]);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <>
      <PageHead
        title="메일 발송함"
        description="SRM이 보낸 메일과 발송 상태입니다. SMTP를 고친 뒤 실패·미발송 메일을 다시 보낼 수 있습니다. 사용자가 받는 알림은 메일 설정과 관계없이 알림함에 남습니다."
      />
      {data && (
        <div className="stats">
          {(Object.keys(STATUS) as MailStatus[]).map((s) => (
            <div key={s} className="card stat">
              <div className="label">{STATUS[s].label}</div>
              <div className="value">{(data.counts[s] ?? 0).toLocaleString('ko-KR')}</div>
            </div>
          ))}
        </div>
      )}
      <div className="toolbar">
        <select
          className="input"
          style={{ width: 160 }}
          value={status}
          aria-label="상태"
          onChange={(e) => {
            setPage(1);
            setStatus(e.target.value as MailStatus | '');
          }}
        >
          <option value="">전체 상태</option>
          {(Object.keys(STATUS) as MailStatus[]).map((s) => (
            <option key={s} value={s}>
              {STATUS[s].label}
            </option>
          ))}
        </select>
        <input
          className="input"
          placeholder="받는 사람 또는 제목"
          value={q}
          onChange={(e) => {
            setPage(1);
            setQ(e.target.value.trim());
          }}
          style={{ width: 260 }}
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
              <th>생성</th>
              <th>받는 사람</th>
              <th>제목</th>
              <th>상태</th>
              <th className="num">시도</th>
              <th>발송</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data?.items.map((m) => (
              <tr key={m.id}>
                <td className="small">{fmtDateTime(m.createdAt)}</td>
                <td className="small">{m.to}</td>
                <td>{m.subject}</td>
                <td>
                  <span title={m.lastError ?? ''}>
                    <Badge tone={STATUS[m.status].tone}>{STATUS[m.status].label}</Badge>
                  </span>
                  {m.lastError && <div className="small muted">{m.lastError}</div>}
                </td>
                <td className="num">{m.attempts}</td>
                <td className="small">{fmtDateTime(m.sentAt)}</td>
                <td>
                  {(m.status === 'failed' || m.status === 'not_configured') && (
                    <button
                      type="button"
                      className="btn sm"
                      disabled={busy === m.id}
                      onClick={async () => {
                        setBusy(m.id);
                        setError(null);
                        try {
                          await api.post(`/mail/${m.id}/retry`);
                          await reload();
                        } catch (err) {
                          setError((err as Error).message);
                        } finally {
                          setBusy(null);
                        }
                      }}
                    >
                      다시 보내기
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && !data.items.length && <div className="empty">메일이 없습니다.</div>}
      </div>
      {data && data.total > data.pageSize && (
        <div className="row" style={{ marginTop: 12, justifyContent: 'flex-end' }}>
          <span className="small muted">
            총 {data.total.toLocaleString('ko-KR')}건 · {page}/{pages}
          </span>
          <button type="button" className="btn sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            이전
          </button>
          <button type="button" className="btn sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            다음
          </button>
        </div>
      )}
    </>
  );
}
