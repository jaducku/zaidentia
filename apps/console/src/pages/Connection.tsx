import { PageHead, useLoad } from '@zaidentia/ui';
import { useState } from 'react';
import { api } from '../api';

interface Connection {
  mcpUrl: string;
  issuer: string;
  audience: string;
  requiredScope: string | null;
  idpAdmin: string;
}

export function ConnectionPage() {
  const { data, error } = useLoad(() => api.get<Connection>('/mcp/connection'));
  const [copied, setCopied] = useState(false);
  return (
    <>
      <PageHead
        title="MCP 연결 안내"
        description="사용자에게 전달할 연결 방법입니다. 로그인은 사내 IdP(SSO)로 진행됩니다."
      />
      {error && <div className="notice error">{error}</div>}
      {data && (
        <div className="grid-2">
          <div className="card card-pad">
            <h2>MCP 서버 주소</h2>
            <div className="row">
              <div className="code" style={{ flex: 1 }}>
                {data.mcpUrl}
              </div>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  void navigator.clipboard.writeText(data.mcpUrl);
                  setCopied(true);
                }}
              >
                {copied ? '복사됨' : '복사'}
              </button>
            </div>
            <h2 style={{ marginTop: 20 }}>Claude</h2>
            <ol className="small" style={{ paddingLeft: 18, margin: 0 }}>
              <li>조직 관리자: 설정 → 커넥터 → 사용자 지정 커넥터 추가에 위 주소를 등록합니다.</li>
              <li>사용자: 커넥터 목록에서 연결을 누르면 SSO 로그인 창이 열립니다.</li>
              <li>최초 로그인 시 OTP(MFA) 등록이 필요합니다.</li>
            </ol>
            <h2 style={{ marginTop: 20 }}>ChatGPT</h2>
            <ol className="small" style={{ paddingLeft: 18, margin: 0 }}>
              <li>워크스페이스 관리자: 설정 → 커넥터(앱) → 개발자 모드에서 위 주소로 앱을 만듭니다.</li>
              <li>인증 방식은 OAuth를 선택합니다. 클라이언트는 동적 등록(DCR)으로 자동 생성됩니다.</li>
            </ol>
          </div>
          <div className="card card-pad">
            <h2>인증 설정</h2>
            <table>
              <tbody>
                <tr>
                  <td className="muted small">인가 서버 (Issuer)</td>
                  <td className="mono">{data.issuer}</td>
                </tr>
                <tr>
                  <td className="muted small">토큰 Audience</td>
                  <td className="mono">{data.audience}</td>
                </tr>
                <tr>
                  <td className="muted small">필수 Scope</td>
                  <td className="mono">{data.requiredScope ?? '(없음)'}</td>
                </tr>
                <tr>
                  <td className="muted small">IdP 계정 연동</td>
                  <td className="mono">{data.idpAdmin}</td>
                </tr>
              </tbody>
            </table>
            <p className="small muted">
              SRM에 등록된 사용자만 접속할 수 있습니다. IdP 계정은 이메일(검증됨)로 SRM 사용자와 연결되며,
              권한은 SRM 역할로 관리됩니다.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
