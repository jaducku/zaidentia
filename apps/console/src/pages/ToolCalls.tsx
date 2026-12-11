import { Badge, fmtDateTime, PageHead, useLoad } from '@zaidentia/ui';
import { useState } from 'react';
import { api, type ToolCall } from '../api';

export function ToolCallsPage() {
  const [tool, setTool] = useState('');
  const [errorsOnly, setErrorsOnly] = useState(false);
  const { data, error, loading, reload } = useLoad(() => {
    const q = new URLSearchParams();
    if (tool) q.set('tool', tool);
    if (errorsOnly) q.set('outcome', 'error');
    return api.get<ToolCall[]>(`/mcp/calls?${q}`);
  }, [tool, errorsOnly]);
  return (
    <>
      <PageHead
        title="MCP 호출 로그"
        description="최근 200건. 인자 원문은 저장하지 않고 결과·소요시간만 기록합니다."
      />
      <div className="toolbar">
        <input
          className="input"
          placeholder="도구 이름 (예: supplier_search)"
          value={tool}
          onChange={(e) => setTool(e.target.value.trim())}
          style={{ width: 260 }}
        />
        <label className="row small">
          <input type="checkbox" checked={errorsOnly} onChange={(e) => setErrorsOnly(e.target.checked)} />{' '}
          실패만
        </label>
        <span className="spacer" />
        <button type="button" className="btn" onClick={() => void reload()} disabled={loading}>
          새로고침
        </button>
      </div>
      {error && <div className="notice error">{error}</div>}
      <div className="card" style={{ overflow: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>시각</th>
              <th>도구</th>
              <th>사용자</th>
              <th>클라이언트</th>
              <th>결과</th>
              <th className="num">소요</th>
            </tr>
          </thead>
          <tbody>
            {data?.map((c) => (
              <tr key={c.id}>
                <td className="small">{fmtDateTime(c.occurredAt)}</td>
                <td className="mono">{c.toolName}</td>
                <td className="small">{c.userName ?? '-'}</td>
                <td className="mono">{c.clientId ? c.clientId.slice(0, 12) : '-'}</td>
                <td>
                  {c.outcome === 'success' ? (
                    <Badge tone="ok">성공</Badge>
                  ) : (
                    <span title={c.errorMessage ?? ''}>
                      <Badge tone={c.outcome === 'denied' ? 'warn' : 'bad'}>{c.errorCode ?? c.outcome}</Badge>
                    </span>
                  )}
                </td>
                <td className="num">{c.durationMs}ms</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && !data.length && <div className="empty">호출 기록이 없습니다.</div>}
      </div>
    </>
  );
}
