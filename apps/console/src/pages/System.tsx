import { PageHead, useLoad } from '@zaidentia/ui';
import { api } from '../api';

export function SystemPage() {
  const { data, error } = useLoad(() => api.get<Record<string, string>>('/system'));
  const LABELS: Record<string, string> = {
    version: '버전',
    role: '실행 역할',
    nodeVersion: 'Node.js',
    publicUrl: 'MCP 공개 주소',
    consoleUrl: '콘솔 주소',
    portalUrl: '포털 주소',
    issuer: 'OIDC Issuer',
  };
  return (
    <>
      <PageHead title="시스템 정보" />
      {error && <div className="notice error">{error}</div>}
      <div className="card" style={{ maxWidth: 720 }}>
        <table>
          <tbody>
            {data &&
              Object.entries(data).map(([k, v]) => (
                <tr key={k}>
                  <td className="muted small" style={{ width: 180 }}>
                    {LABELS[k] ?? k}
                  </td>
                  <td className="mono">{v}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
