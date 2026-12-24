import { t } from '@zaidentia/shared/i18n';
import { useLoad } from '@zaidentia/ui';
import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { api } from '../api';
import { Mono, Notice, PageHeader } from '../components/app';
import { CodeBlock, PatUsage } from '../components/pat';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '../components/ui/card';
import { Separator } from '../components/ui/misc';

interface Connection {
  mcpUrl: string;
  issuer: string;
  audience: string;
  requiredScope: string | null;
  idpAdmin: string;
  toolsets: string[];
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
        title={t`MCP 연결 안내`}
        description={t`사용자에게 전달할 연결 방법입니다. 로그인은 사내 IdP(SSO)로 진행됩니다.`}
      />
      {error && <Notice tone="error">{error}</Notice>}
      {data && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>{t`MCP 서버 주소`}</CardTitle>
              <CardDescription>{t`Claude·ChatGPT 커넥터에 등록할 주소입니다.`}</CardDescription>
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
                  {copied ? t`복사됨` : t`복사`}
                </Button>
              </div>
              <div className="grid gap-3">
                <h3 className="text-sm font-semibold">Claude</h3>
                <Steps
                  items={[
                    t`조직 관리자: 설정 → 커넥터 → 사용자 지정 커넥터 추가에 위 주소를 등록합니다.`,
                    t`사용자: 커넥터 목록에서 연결을 누르면 SSO 로그인 창이 열립니다.`,
                    t`최초 로그인 시 OTP(MFA) 등록이 필요합니다.`,
                  ]}
                />
              </div>
              <Separator />
              <div className="grid gap-3">
                <h3 className="text-sm font-semibold">ChatGPT</h3>
                <Steps
                  items={[
                    t`워크스페이스 관리자: 설정 → 커넥터(앱) → 개발자 모드에서 위 주소로 앱을 만듭니다.`,
                    t`인증 방식은 OAuth를 선택합니다. 클라이언트는 동적 등록(DCR)으로 자동 생성됩니다.`,
                  ]}
                />
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t`인증 설정`}</CardTitle>
              <CardDescription>{t`MCP 토큰 검증에 쓰이는 값입니다.`}</CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-4 text-sm">
                {[
                  [t`인가 서버 (Issuer)`, data.issuer],
                  [t`토큰 Audience`, data.audience],
                  [t`필수 Scope`, data.requiredScope ?? t`(없음)`],
                  [t`IdP 계정 연동`, data.idpAdmin],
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
              <p className="text-muted-foreground text-xs">{t`SRM에 등록된 사용자만 접속할 수 있습니다. IdP 계정은 이메일(검증됨)로 SRM 사용자와 연결되며, 권한은 SRM 역할로 관리됩니다.`}</p>
            </CardFooter>
          </Card>
          <Card className="xl:col-span-2">
            <CardHeader>
              <CardTitle>{t`주소 옵션`}</CardTitle>
              <CardDescription>{t`MCP 서버 주소 뒤에 옵션을 붙이면 그 연결이 받는 도구 목록과 결과가 줄어듭니다. 로컬 LLM처럼 컨텍스트 창이 작은 모델을 쓰는 호스트(Goose 등)에서 씁니다. 사용자의 권한은 넓어지지 않습니다.`}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4">
              <CodeBlock code={`${data.mcpUrl}?profile=compact&toolsets=orders,suppliers,items`} />
              <dl className="grid gap-4 text-sm md:grid-cols-2">
                {[
                  [
                    'profile=compact',
                    t`컨텍스트 창이 작은 모델용입니다. 도구의 입력 형식과 안내문을 줄입니다. 긴 목록은 몇 건씩 나누어 보내고, 긴 단건 결과는 가운데를 줄여 보냅니다.`,
                  ],
                  [
                    'toolsets=orders,quality',
                    t`고른 업무 영역의 도구만 모델에 제공합니다. 쓸 수 있는 값: ${data.toolsets.join(', ')}`,
                  ],
                  ['readonly=1', t`조회 도구만 제공합니다. 이 연결로는 데이터를 바꿀 수 없습니다.`],
                  [
                    'ui=off',
                    t`화면(MCP App)을 표시하지 못하는 호스트(Goose 명령줄 등)용입니다. 화면과 화면 전용 도구를 목록에서 빼고, 결과를 글로 전하라고 모델에 알립니다.`,
                  ],
                ].map(([k, v]) => (
                  <div key={k} className="grid content-start gap-1">
                    <dt>
                      <Mono>{k}</Mono>
                    </dt>
                    <dd className="text-muted-foreground">{v}</dd>
                  </div>
                ))}
              </dl>
            </CardContent>
            <CardFooter>
              <p className="text-muted-foreground text-xs">{t`주소를 바꾼 뒤에는 호스트에서 연결을 새로 고쳐야 도구 목록이 바뀝니다. 모르는 옵션이나 값이 있으면 서버가 무시하지 않고 오류(HTTP 400)로 알려줍니다.`}</p>
            </CardFooter>
          </Card>
          <Card className="xl:col-span-2">
            <CardHeader>
              <CardTitle>{t`개인 액세스 토큰(PAT)으로 연결`}</CardTitle>
              <CardDescription>{t`OAuth 로그인 창을 띄울 수 없는 도구(Claude Code, Claude API, 자동화 스크립트)용입니다. 사용자는 이 콘솔의 '내 MCP 토큰'에서 직접 발급하고, 관리자는 'MCP → 개인 액세스 토큰'에서 정책과 폐기를 관리합니다. Claude·ChatGPT 앱의 커넥터는 위의 SSO(OAuth) 방식을 쓰세요.`}</CardDescription>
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
