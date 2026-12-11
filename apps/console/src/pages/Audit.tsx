import { Badge, fmtDateTime, PageHead, useLoad } from '@zaidentia/ui';
import { Fragment, useState } from 'react';
import { errorText } from '../App';
import { type AuditRow, api } from '../api';

const CHANNELS: Record<string, string> = {
  mcp: 'MCP',
  console: '콘솔',
  portal: '포털',
  system: '시스템',
  worker: '워커',
};

export function AuditPage() {
  const [action, setAction] = useState('');
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [verify, setVerify] = useState<{ ok: boolean; text: string } | null>(null);
  const { error, loading } = useLoad(async () => {
    const q = new URLSearchParams();
    if (action) q.set('action', action);
    const data = await api.get<AuditRow[]>(`/audit?${q}`);
    setRows(data);
    return data;
  }, [action]);

  async function more() {
    const last = rows.at(-1);
    if (!last) return;
    const q = new URLSearchParams({ before: String(last.id) });
    if (action) q.set('action', action);
    const data = await api.get<AuditRow[]>(`/audit?${q}`);
    setRows((r) => [...r, ...data]);
  }

  async function runVerify() {
    setVerify(null);
    try {
      const r = await api.post<{ ok: boolean; checked: number; brokenAtId?: number }>('/audit/verify');
      setVerify(
        r.ok
          ? { ok: true, text: `무결성 확인 완료: ${r.checked.toLocaleString()}건의 해시 체인이 정상입니다.` }
          : { ok: false, text: `해시 체인 불일치: 이벤트 #${r.brokenAtId}에서 변조가 의심됩니다.` },
      );
    } catch (err) {
      setVerify({ ok: false, text: errorText(err) });
    }
  }

  return (
    <>
      <PageHead
        title="감사 로그"
        description="모든 변경과 로그인 이벤트가 해시 체인으로 기록됩니다 (수정·삭제 불가)."
        actions={
          <button type="button" className="btn" onClick={() => void runVerify()}>
            무결성 검증
          </button>
        }
      />
      {verify && <div className={`notice ${verify.ok ? 'success' : 'error'}`}>{verify.text}</div>}
      <div className="toolbar">
        <input
          className="input"
          placeholder="액션 접두어 (예: supplier., admin., auth.)"
          value={action}
          onChange={(e) => setAction(e.target.value.trim())}
          style={{ width: 300 }}
        />
      </div>
      {error && <div className="notice error">{error}</div>}
      <div className="card" style={{ overflow: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>시각</th>
              <th>채널</th>
              <th>사용자</th>
              <th>액션</th>
              <th>내용</th>
              <th>결과</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <Fragment key={r.id}>
                <tr
                  onClick={() => setExpanded(expanded === r.id ? null : r.id)}
                  style={{ cursor: 'pointer' }}
                >
                  <td className="mono">{r.id}</td>
                  <td className="small">{fmtDateTime(r.occurredAt)}</td>
                  <td>
                    <Badge>{CHANNELS[r.channel] ?? r.channel}</Badge>
                  </td>
                  <td className="small">{r.actorName ?? (r.actorType === 'system' ? '시스템' : '-')}</td>
                  <td className="mono">{r.action}</td>
                  <td className="small">{r.summary}</td>
                  <td>
                    {r.outcome === 'success' ? (
                      <Badge tone="ok">성공</Badge>
                    ) : (
                      <Badge tone={r.outcome === 'denied' ? 'warn' : 'bad'}>{r.outcome}</Badge>
                    )}
                  </td>
                </tr>
                {expanded === r.id && (
                  <tr>
                    <td colSpan={7} style={{ background: 'var(--panel-2)' }}>
                      <div className="small muted">
                        대상: {r.entityType ?? '-'} {r.entityId ?? ''} · IP {r.ip ?? '-'}
                        {r.clientId ? ` · 클라이언트 ${r.clientId}` : ''}
                      </div>
                      {r.data != null && (
                        <pre className="code" style={{ marginTop: 8, whiteSpace: 'pre-wrap' }}>
                          {JSON.stringify(r.data, null, 2)}
                        </pre>
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
        {!loading && !rows.length && <div className="empty">이벤트가 없습니다.</div>}
      </div>
      {rows.length >= 100 && rows.length % 100 === 0 && (
        <div className="row" style={{ justifyContent: 'center', marginTop: 12 }}>
          <button type="button" className="btn" onClick={() => void more()}>
            이전 이벤트 더 보기
          </button>
        </div>
      )}
    </>
  );
}
