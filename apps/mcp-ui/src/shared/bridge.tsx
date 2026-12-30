import type { App } from '@modelcontextprotocol/ext-apps';
import { useApp, useHostStyles } from '@modelcontextprotocol/ext-apps/react';
import { t } from '@zaidentia/shared/i18n';
import { type SetStateAction, useCallback, useEffect, useState } from 'react';
import { setViewLocale } from '../i18n/index';
import { appendPage, cancelAppend, takeAppend } from './paging';
import { watchTables } from './responsive';

export interface ToolResultLike {
  isError?: boolean;
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
}

export class ToolCallError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
  }
}

let readOnly = false;

/**
 * Whether the connection is read-only (ADR-0032): the server has none of the tools that change
 * data, so a view offers nothing that would call one. Known from the first result on.
 */
export function readOnlyConnection(): boolean {
  return readOnly;
}

function noteConnection(meta: { readOnly?: boolean } | undefined) {
  if (meta?.readOnly) readOnly = true;
}

/**
 * The server's answer for a tool the connection does not have: one that changes data on a
 * read-only connection, or one the account may not use. It names the tool, in English.
 */
function unavailable(message: string | undefined): ToolCallError | null {
  if (!message || !/\bTool \S+ not found\b/i.test(message)) return null;
  return new ToolCallError(
    readOnly ? t`조회 전용 연결이라 변경할 수 없습니다.` : t`이 계정이나 연결에서는 할 수 없는 작업입니다.`,
    'UNAVAILABLE',
  );
}

function unwrap<T>(result: ToolResultLike): T {
  if (result.isError) {
    const err = (result.structuredContent?.error ?? {}) as { code?: string; message?: string };
    const text = result.content?.find((c) => c.type === 'text')?.text;
    throw (
      unavailable(err.message ?? text) ??
      new ToolCallError(err.message ?? text ?? t`요청을 처리하지 못했습니다.`, err.code ?? 'ERROR')
    );
  }
  return (result.structuredContent ?? {}) as T;
}

type CallResult<M> = ToolResultLike & { _meta?: { viewOnly?: M; locale?: string; readOnly?: boolean } };

async function callTool<M>(app: App, name: string, args: Record<string, unknown>): Promise<CallResult<M>> {
  try {
    const result = (await app.callServerTool({ name, arguments: args })) as CallResult<M>;
    noteConnection(result._meta);
    return result;
  } catch (err) {
    // A host may pass the server's refusal on as a failed call instead of a result.
    throw unavailable(err instanceof Error ? err.message : undefined) ?? err;
  }
}

/**
 * Connects the view to the MCP host. `data` holds the structured content of the tool
 * call that opened the view; `call` invokes server tools (including app-only tools).
 */
export function useSrmView<T extends Record<string, unknown>>(name: string) {
  const [data, setDataState] = useState<T | null>(null);
  /** Stores a result. After the pager's "more" (phones), the next page is added to the list on screen. */
  const setData = useCallback((next: SetStateAction<T | null>) => {
    const append = takeAppend();
    setDataState((prev) => {
      const value = typeof next === 'function' ? next(prev) : next;
      return append && prev && value ? appendPage(prev, value) : value;
    });
  }, []);
  const [error, setError] = useState<string | null>(null);
  /** `_meta.viewOnly` of the tool call that opened the view (hosts that strip `_meta` leave it null). */
  const [viewOnly, setViewOnly] = useState<Record<string, unknown> | null>(null);
  /** The account's language; changing it re-renders the view (ADR-0027). */
  const [locale, setLocale] = useState(() => document.documentElement.lang);

  const {
    app,
    isConnected,
    error: connectError,
  } = useApp({
    appInfo: { name: `zaidentia-${name}`, version: '0.1.0' },
    capabilities: {},
    onAppCreated: (created: App) => {
      created.ontoolresult = (result) => {
        try {
          const meta = (
            result as { _meta?: { viewOnly?: Record<string, unknown>; locale?: string; readOnly?: boolean } }
          )._meta;
          noteConnection(meta);
          if (setViewLocale(meta?.locale)) setLocale(meta!.locale!);
          setViewOnly(meta?.viewOnly ?? null);
          // A result the host pushes always replaces what is on screen.
          cancelAppend();
          setDataState(unwrap<T>(result as ToolResultLike));
          setError(null);
        } catch (err) {
          setError((err as Error).message);
        }
      };
      created.ontoolcancelled = () => setError(t`요청이 취소되었습니다.`);
    },
  });
  useHostStyles(app, app?.getHostContext());

  // Narrow hosts (phones) show wide tables as cards; see responsive.ts.
  useEffect(() => watchTables(), []);

  useEffect(() => {
    // Without a host theme, the platform's decides; data-theme drives Tailwind's dark: variant.
    const theme =
      app?.getHostContext()?.theme ??
      (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.dataset.theme = theme;
  }, [app]);

  const call = useCallback(
    async <R = Record<string, unknown>>(tool: string, args: Record<string, unknown>): Promise<R> => {
      if (!app) throw new ToolCallError(t`호스트와 연결되지 않았습니다.`, 'DISCONNECTED');
      const result = await callTool(app, tool, args);
      if (setViewLocale(result._meta?.locale)) setLocale(result._meta!.locale!);
      return unwrap<R>(result);
    },
    [app],
  );

  /** Tell the model what the user just did in the view, so the conversation stays in sync. */
  const informModel = useCallback(
    async (text: string) => {
      try {
        await app?.updateModelContext({ content: [{ type: 'text', text }] });
      } catch {
        // Host may not support model-context updates; the action itself already succeeded.
      }
    },
    [app],
  );

  /**
   * Asks the assistant something on the user's behalf (a new user turn), e.g. to open a
   * document in its own view. Returns false when the host does not support it.
   */
  const ask = useCallback(
    async (text: string): Promise<boolean> => {
      try {
        const res = await app?.sendMessage({ role: 'user', content: [{ type: 'text', text }] });
        return !!res && !(res as { isError?: boolean }).isError;
      } catch {
        return false;
      }
    },
    [app],
  );

  /** Like `call`, but also returns the view-only `_meta.viewOnly` payload (never shown to the model). */
  const callWithMeta = useCallback(
    async <R = Record<string, unknown>, M = Record<string, unknown>>(
      tool: string,
      args: Record<string, unknown>,
    ): Promise<{ data: R; viewOnly: M; text: string }> => {
      if (!app) throw new ToolCallError(t`호스트와 연결되지 않았습니다.`, 'DISCONNECTED');
      const result = await callTool<M>(app, tool, args);
      if (setViewLocale(result._meta?.locale)) setLocale(result._meta!.locale!);
      return {
        data: unwrap<R>(result),
        viewOnly: (result._meta?.viewOnly ?? {}) as M,
        text: result.content?.find((c) => c.type === 'text')?.text ?? '',
      };
    },
    [app],
  );

  /** Opens a URL through the host (views run sandboxed and cannot navigate themselves). */
  const openLink = useCallback(
    async (url: string) => {
      try {
        const res = await app?.openLink({ url });
        if (res && (res as { isError?: boolean }).isError) throw new Error('denied');
      } catch {
        window.open(url, '_blank', 'noopener');
      }
    },
    [app],
  );

  return {
    app,
    locale,
    isConnected,
    connectError,
    data,
    setData,
    viewOnly,
    error,
    setError,
    call,
    callWithMeta,
    informModel,
    openLink,
    ask,
  };
}
