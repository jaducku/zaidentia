import { Badge, PageHead, Switch, useLoad } from '@zaidentia/ui';
import { useState } from 'react';
import { errorText } from '../App';
import { api, type Me, type ToolRow } from '../api';

export function ToolsPage({ me }: { me: Me }) {
  const { data, error, reload, setData } = useLoad(() => api.get<ToolRow[]>('/mcp/tools'));
  const [notice, setNotice] = useState<string | null>(null);
  const canEdit = me.permissions.includes('admin:mcp');

  async function toggle(tool: ToolRow, enabled: boolean) {
    setData((rows) => rows?.map((r) => (r.name === tool.name ? { ...r, enabled } : r)) ?? rows);
    try {
      await api.put(`/mcp/tools/${encodeURIComponent(tool.name)}`, { enabled });
      setNotice(
        `${tool.name} 도구를 ${enabled ? '활성화' : '비활성화'}했습니다. 연결된 MCP 클라이언트에 30초 안에 반영됩니다.`,
      );
    } catch (err) {
      setNotice(errorText(err));
      void reload();
    }
  }

  const groups = [...new Set(data?.map((t) => t.group) ?? [])];
  return (
    <>
      <PageHead
        title="MCP 도구 카탈로그"
        description="Claude·ChatGPT에 노출되는 업무 도구입니다. 사용자는 자신의 권한에 해당하는 도구만 볼 수 있습니다."
      />
      {error && <div className="notice error">{error}</div>}
      {notice && <div className="notice info">{notice}</div>}
      {groups.map((g) => (
        <div className="card" key={g} style={{ marginBottom: 16, overflow: 'hidden' }}>
          <div className="card-pad" style={{ paddingBottom: 8 }}>
            <h2 style={{ margin: 0 }}>{g}</h2>
          </div>
          <table style={{ tableLayout: 'fixed' }}>
            <colgroup>
              <col style={{ width: '30%' }} />
              <col style={{ width: '18%' }} />
              <col style={{ width: '22%' }} />
              <col style={{ width: '9%' }} />
              <col style={{ width: '7%' }} />
              <col style={{ width: '7%' }} />
              <col style={{ width: '7%' }} />
            </colgroup>
            <thead>
              <tr>
                <th>도구</th>
                <th>필요 권한</th>
                <th>유형</th>
                <th className="num">호출(7일)</th>
                <th className="num">실패</th>
                <th className="num">p95</th>
                <th>사용</th>
              </tr>
            </thead>
            <tbody>
              {data!
                .filter((t) => t.group === g)
                .map((t) => (
                  <tr key={t.name}>
                    <td>
                      <div style={{ fontWeight: 550 }}>{t.title}</div>
                      <div className="mono">{t.name}</div>
                    </td>
                    <td className="small">{t.permissionLabel}</td>
                    <td>
                      <div className="row">
                        {t.readOnly ? <Badge tone="neutral">조회</Badge> : <Badge tone="warn">변경</Badge>}
                        {t.hasView && <Badge tone="info">화면</Badge>}
                        {t.appOnly && <Badge tone="neutral">앱 전용</Badge>}
                      </div>
                    </td>
                    <td className="num">{t.calls7d.toLocaleString()}</td>
                    <td className="num">
                      {t.errors7d ? <span style={{ color: 'var(--bad-fg)' }}>{t.errors7d}</span> : 0}
                    </td>
                    <td className="num">{t.p95Ms ? `${t.p95Ms}ms` : '-'}</td>
                    <td>
                      <Switch
                        checked={t.enabled}
                        disabled={!canEdit || t.name === 'srm_whoami'}
                        label={`${t.name} 사용`}
                        onChange={(v) => void toggle(t, v)}
                      />
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ))}
    </>
  );
}
