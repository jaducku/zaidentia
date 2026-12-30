import { msg, t } from '@zaidentia/shared/i18n';
import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/misc';
import { cn } from '@/lib/utils';
import type { PatStatus } from '../api';
import { type Tone, withCode } from './app';

/** `label` is a message id: show it with `tr()`. */
export const PAT_STATUS: Record<PatStatus, { label: string; tone: Tone }> = {
  active: { label: msg('사용 중'), tone: 'ok' },
  expired: { label: msg('만료'), tone: 'neutral' },
  revoked: { label: msg('폐기'), tone: 'bad' },
};

export function CopyButton({
  value,
  label = t`복사`,
  className,
  size = 'sm',
}: {
  value: string;
  label?: string;
  className?: string;
  size?: 'sm' | 'xs' | 'default';
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <Button
      type="button"
      variant="outline"
      size={size}
      className={className}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => setCopied(true));
      }}
    >
      {copied ? <Check /> : <Copy />}
      {copied ? t`복사됨` : label}
    </Button>
  );
}

export function CodeBlock({ code, className }: { code: string; className?: string }) {
  return (
    <div className={cn('bg-muted relative min-w-0 rounded-md border', className)}>
      <pre className="overflow-x-auto p-3 pr-24 font-mono text-xs leading-relaxed whitespace-pre">{code}</pre>
      <CopyButton value={code} size="xs" className="bg-background absolute top-2 right-2" />
    </div>
  );
}

/** Where a PAT goes in each client. `token` defaults to a placeholder. */
export function PatUsage({ mcpUrl, token }: { mcpUrl: string; token?: string }) {
  const tok = token ?? t`<발급받은 토큰>`;
  const claudeCode = `claude mcp add --transport http zaidentia-srm ${mcpUrl} \\\n  --header "Authorization: Bearer ${tok}"`;
  const mcpJson = JSON.stringify(
    {
      mcpServers: {
        'zaidentia-srm': {
          type: 'http',
          url: mcpUrl,
          // biome-ignore lint/suspicious/noTemplateCurlyInString: literal env-var reference for .mcp.json
          headers: { Authorization: 'Bearer ${ZSRM_PAT}' },
        },
      },
    },
    null,
    2,
  );
  const api = JSON.stringify(
    {
      mcp_servers: [{ type: 'url', url: mcpUrl, name: 'zaidentia-srm', authorization_token: tok }],
    },
    null,
    2,
  );
  const http = `POST ${mcpUrl}\nAuthorization: Bearer ${tok}\nContent-Type: application/json\nAccept: application/json, text/event-stream`;
  // For a model with a small context window (ADR-0032): the real window, tool definitions on
  // demand, and the compact profile of this server.
  const goose = [
    '# ~/.config/goose/config.yaml (Windows: %APPDATA%\\Block\\goose\\config\\config.yaml)',
    'GOOSE_CONTEXT_LIMIT: 16384',
    'GOOSE_TOOL_DEFERRAL: lookup',
    'extensions:',
    '  srm:',
    '    enabled: true',
    '    type: streamable_http',
    '    name: srm',
    '    description: Zaidentia SRM',
    `    uri: "${mcpUrl}?profile=compact"`,
    '    headers:',
    `      Authorization: "Bearer ${tok}"`,
    '    timeout: 300',
  ].join('\n');
  return (
    <Tabs defaultValue="claude-code" className="min-w-0 gap-3">
      <TabsList>
        <TabsTrigger value="claude-code">Claude Code</TabsTrigger>
        <TabsTrigger value="mcp-json">.mcp.json</TabsTrigger>
        <TabsTrigger value="api">API</TabsTrigger>
        <TabsTrigger value="http">HTTP</TabsTrigger>
        <TabsTrigger value="goose">Goose</TabsTrigger>
      </TabsList>
      <TabsContent value="claude-code" className="grid min-w-0 grid-cols-1 gap-2">
        <CodeBlock code={claudeCode} />
        <p className="text-muted-foreground text-xs">{t`터미널에서 실행하면 Claude Code에 SRM 서버가 등록됩니다.`}</p>
      </TabsContent>
      <TabsContent value="mcp-json" className="grid min-w-0 grid-cols-1 gap-2">
        <CodeBlock code={mcpJson} />
        <p className="text-muted-foreground text-xs">
          {withCode(
            t`프로젝트의 ${'.mcp.json'}에 넣고 토큰은 환경변수 ${'ZSRM_PAT'}로 전달하세요. 토큰을 파일에 직접 적어 저장소에 올리지 마세요.`,
            ['.mcp.json', 'ZSRM_PAT'],
          )}
        </p>
      </TabsContent>
      <TabsContent value="api" className="grid min-w-0 grid-cols-1 gap-2">
        <CodeBlock code={api} />
        <p className="text-muted-foreground text-xs">{t`Messages API 요청 본문의 MCP 커넥터 설정입니다.`}</p>
      </TabsContent>
      <TabsContent value="http" className="grid min-w-0 grid-cols-1 gap-2">
        <CodeBlock code={http} />
        <p className="text-muted-foreground text-xs">{t`MCP Streamable HTTP 규격의 클라이언트·스크립트에서 사용합니다.`}</p>
      </TabsContent>
      <TabsContent value="goose" className="grid min-w-0 grid-cols-1 gap-2">
        <CodeBlock code={goose} />
        <p className="text-muted-foreground text-xs">
          {withCode(
            t`로컬 LLM처럼 컨텍스트 창이 작은 모델을 쓸 때의 Goose 설정입니다. ${'GOOSE_CONTEXT_LIMIT'}는 모델 서버에 설정한 컨텍스트 길이와 같게 맞추세요. 화면을 보여 주지 못하는 Goose 명령줄에서는 주소 끝에 ${'&ui=off'}를 붙이세요. 창이 큰 모델이면 ${'GOOSE_CONTEXT_LIMIT'}, ${'GOOSE_TOOL_DEFERRAL'} 줄과 ${'?profile=compact'}는 빼도 됩니다.`,
            ['GOOSE_CONTEXT_LIMIT', 'GOOSE_TOOL_DEFERRAL', '&ui=off', '?profile=compact'],
          )}
        </p>
      </TabsContent>
    </Tabs>
  );
}
