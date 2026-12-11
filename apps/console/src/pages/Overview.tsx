import { PageHead, useLoad } from '@zaidentia/ui';
import { api, type Overview } from '../api';

export function OverviewPage() {
  const { data, error } = useLoad(() => api.get<Overview>('/overview'));
  const max = Math.max(1, ...(data?.hourly.map((h) => h.calls) ?? [1]));
  const failRate = data?.toolCalls24h ? (data.toolFailures24h / data.toolCalls24h) * 100 : 0;
  return (
    <>
      <PageHead title="대시보드" description="최근 24시간 MCP 사용 현황과 시스템 상태" />
      {error && <div className="notice error">{error}</div>}
      <div className="stats">
        <Stat label="활성 사용자" value={data?.activeUsers} />
        <Stat label="등록 협력사" value={data?.suppliers} />
        <Stat label="MCP 도구 호출 (24h)" value={data?.toolCalls24h} />
        <Stat label="실패율 (24h)" value={data ? `${failRate.toFixed(1)}%` : undefined} />
        <Stat label="감사 이벤트 (24h)" value={data?.auditEvents24h} />
      </div>
      <div className="grid-2">
        <div className="card card-pad">
          <h2>시간대별 호출</h2>
          {data?.hourly.length ? (
            <>
              <div className="bars" role="img" aria-label="시간대별 MCP 호출 수">
                {data.hourly.map((h) => (
                  <div
                    key={h.hour}
                    className={h.errors > 0 && h.errors === h.calls ? 'err' : ''}
                    style={{ height: `${(h.calls / max) * 100}%` }}
                    title={`${h.hour.slice(11)} · ${h.calls}건 (실패 ${h.errors})`}
                  />
                ))}
              </div>
              <div className="row small muted" style={{ marginTop: 6 }}>
                <span>{data.hourly[0]!.hour.slice(5).replace('T', ' ')}</span>
                <span className="spacer" />
                <span>{data.hourly.at(-1)!.hour.slice(5).replace('T', ' ')}</span>
              </div>
            </>
          ) : (
            <div className="empty">최근 24시간 호출이 없습니다.</div>
          )}
        </div>
        <div className="card card-pad">
          <h2>많이 쓰인 도구</h2>
          {data?.topTools.length ? (
            <table>
              <tbody>
                {data.topTools.map((t) => (
                  <tr key={t.tool}>
                    <td className="mono">{t.tool}</td>
                    <td className="num">{t.n.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="empty">데이터 없음</div>
          )}
        </div>
      </div>
    </>
  );
}

function Stat({ label, value }: { label: string; value: number | string | undefined }) {
  return (
    <div className="card stat">
      <div className="label">{label}</div>
      <div className="value">
        {value === undefined ? '–' : typeof value === 'number' ? value.toLocaleString() : value}
      </div>
    </div>
  );
}
