import { useLoad } from '@zaidentia/ui';
import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { api } from '../api';
import { Mono, Notice, PageHeader } from '../components/app';
import { PatUsage } from '../components/pat';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '../components/ui/card';
import { Separator } from '../components/ui/misc';

interface Connection {
  mcpUrl: string;
  issuer: string;
  audience: string;
  requiredScope: string | null;
  idpAdmin: string;
}

function Steps({ items }: { items: string[] }) {
  return (
    <ol className="grid gap-2.5">
      {items.map((t, i) => (
        <li key={t} className="flex gap-3 text-sm">
          <span className="bg-muted text-muted-foreground grid size-5 shrink-0 place-items-center rounded-full text-xs font-medium">
            {i + 1}
          </span>
          <span>{t}</span>
        </li>
      ))}
    </ol>
  );
}

export function ConnectionPage() {
  const { data, error } = useLoad(() => api.get<Connection>('/mcp/connection'));
  const [copied, setCopied] = useState(false);
  return (
    <>
      <PageHeader
        title="MCP 연결 안내"
        description="사용자에게 전달할 연결 방법입니다. 로그인은 사내 IdP(SSO)로 진행됩니다."
      />
      {error && <Notice tone="error">{error}</Notice>}
      {data && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>MCP 서버 주소</CardTitle>
              <CardDescription>Claude·ChatGPT 커넥터에 등록할 주소입니다.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-6">
              <div className="flex items-center gap-2">
                <code className="bg-muted flex-1 truncate rounded-md border px-3 py-2 font-mono text-sm">
                  {data.mcpUrl}
                </code>
                <Button
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard.writeText(data.mcpUrl);
                    setCopied(true);
                  }}
                >
                  {copied ? <Check /> : <Copy />}
                  {copied ? '복사됨' : '복사'}
                </Button>
              </div>
              <div className="grid gap-3">
                <h3 className="text-sm font-semibold">Claude</h3>
                <Steps
                  items={[
                    '조직 관리자: 설정 → 커넥터 → 사용자 지정 커넥터 추가에 위 주소를 등록합니다.',
                    '사용자: 커넥터 목록에서 연결을 누르면 SSO 로그인 창이 열립니다.',
                    '최초 로그인 시 OTP(MFA) 등록이 필요합니다.',
                  ]}
                />
              </div>
              <Separator />
              <div className="grid gap-3">
                <h3 className="text-sm font-semibold">ChatGPT</h3>
                <Steps
                  items={[
                    '워크스페이스 관리자: 설정 → 커넥터(앱) → 개발자 모드에서 위 주소로 앱을 만듭니다.',
                    '인증 방식은 OAuth를 선택합니다. 클라이언트는 동적 등록(DCR)으로 자동 생성됩니다.',
                  ]}
                />
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>인증 설정</CardTitle>
              <CardDescription>MCP 토큰 검증에 쓰이는 값입니다.</CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-4 text-sm">
                {[
                  ['인가 서버 (Issuer)', data.issuer],
                  ['토큰 Audience', data.audience],
                  ['필수 Scope', data.requiredScope ?? '(없음)'],
                  ['IdP 계정 연동', data.idpAdmin],
                ].map(([k, v]) => (
                  <div key={k} className="grid gap-1">
                    <dt className="text-muted-foreground text-xs">{k}</dt>
                    <dd>
                      <Mono className="break-all">{v}</Mono>
                    </dd>
                  </div>
                ))}
              </dl>
            </CardContent>
            <CardFooter>
              <p className="text-muted-foreground text-xs">
                SRM에 등록된 사용자만 접속할 수 있습니다. IdP 계정은 이메일(검증됨)로 SRM 사용자와 연결되며,
                권한은 SRM 역할로 관리됩니다.
              </p>
            </CardFooter>
          </Card>
          <Card className="xl:col-span-2">
            <CardHeader>
              <CardTitle>개인 액세스 토큰(PAT)으로 연결</CardTitle>
              <CardDescription>
                OAuth 로그인 창을 띄울 수 없는 도구(Claude Code, Claude API, 자동화 스크립트)용입니다.
                사용자는 이 콘솔의 '내 MCP 토큰'에서 직접 발급하고, 관리자는 'MCP → 개인 액세스 토큰'에서
                정책과 폐기를 관리합니다. Claude·ChatGPT 앱의 커넥터는 위의 SSO(OAuth) 방식을 쓰세요.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <PatUsage mcpUrl={data.mcpUrl} />
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}
