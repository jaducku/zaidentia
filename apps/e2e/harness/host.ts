// A minimal MCP Apps host: renders a view the way Claude/ChatGPT do (sandboxed iframe +
// postMessage bridge) and routes the view's tool calls back to the real server via the test.
import { AppBridge, PostMessageTransport } from '@modelcontextprotocol/ext-apps/app-bridge';

type ToolResult = Parameters<AppBridge['sendToolResult']>[0];

declare global {
  interface Window {
    callTool: (name: string, args: unknown) => Promise<ToolResult>;
    startView: (html: string, result: ToolResult, theme: 'light' | 'dark', width: number) => Promise<void>;
    modelContext: string[];
    openedLinks: string[];
    sentMessages: string[];
  }
}

window.modelContext = [];
window.openedLinks = [];
window.sentMessages = [];

window.startView = async (html, result, theme, width) => {
  const iframe = document.createElement('iframe');
  iframe.style.cssText = `width:${width}px;height:900px;border:0;background:transparent`;
  iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
  document.body.style.background = theme === 'dark' ? '#1a1a1a' : '#fff';
  document.body.appendChild(iframe);
  const bridge = new AppBridge(
    null,
    { name: 'e2e-host', version: '1' },
    { serverTools: {}, updateModelContext: { text: {} }, message: { text: {} } },
    { hostContext: { theme, displayMode: 'inline', locale: 'ko-KR' } },
  );
  bridge.oncalltool = async (params) => window.callTool(params.name, params.arguments ?? {}) as never;
  bridge.onupdatemodelcontext = async (params) => {
    window.modelContext.push(JSON.stringify(params.content));
    return {};
  };
  bridge.onopenlink = async (params) => {
    window.openedLinks.push(params.url);
    return {};
  };
  bridge.onmessage = async (params) => {
    window.sentMessages.push(params.content.map((c) => ('text' in c ? c.text : '')).join(''));
    return {};
  };
  // Real hosts (Claude, ChatGPT) size an inline view to the height it reports; the harness does the
  // same, so anything drawn outside the document's height (a popover) is clipped here as it is there.
  bridge.onsizechange = ({ height }) => {
    if (height) iframe.style.height = `${height}px`;
  };
  bridge.oninitialized = () => {
    void bridge.sendToolResult(result);
  };
  iframe.srcdoc = html;
  await new Promise((r) => iframe.addEventListener('load', r, { once: true }));
  await bridge.connect(new PostMessageTransport(iframe.contentWindow!, iframe.contentWindow!));
};
