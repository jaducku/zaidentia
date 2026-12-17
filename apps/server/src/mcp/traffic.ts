import type { ServerResponse } from 'node:http';
import { type Db, mcpAlerts, mcpRequests, mcpToolCalls } from '@zaidentia/db';
import { and, isNotNull, lt } from 'drizzle-orm';
import type { Logger } from 'pino';
import { TOOL_CATALOG } from './catalog.js';

export type McpHost = 'claude' | 'chatgpt' | 'other' | 'unknown';
export type McpRequestStatus = 'ok' | 'rpc_error' | 'tool_error' | 'unauthorized' | 'http_error';
type McpRequestRow = typeof mcpRequests.$inferInsert;
type McpToolCallRow = typeof mcpToolCalls.$inferInsert;
const CATALOG_TOOLS = new Set(TOOL_CATALOG.map((d) => d.name));

/** How a request's outcome was decided: by our tool handler, by the MCP SDK, or by HTTP alone. */
export type OutcomeSource = 'handler' | 'protocol' | 'http';

/** Which assistant product a client is, from its declared name or its user agent. */
export function hostOf(...hints: Array<string | null | undefined>): McpHost {
  const text = hints.filter(Boolean).join(' ').toLowerCase();
  if (!text) return 'unknown';
  if (/claude|anthropic/.test(text)) return 'claude';
  if (/openai|chatgpt/.test(text)) return 'chatgpt';
  return 'other';
}

interface RpcMessage {
  method?: unknown;
  params?: { name?: unknown; uri?: unknown; clientInfo?: { name?: unknown; version?: unknown } };
}

/** The JSON-RPC method and target of a request body (a message or a batch). */
export function describeRequest(httpMethod: string, body: unknown) {
  if (httpMethod !== 'POST')
    return { method: `http:${httpMethod}`, target: null, clientName: null, clientVersion: null };
  const messages = (Array.isArray(body) ? body : [body]).filter(
    (m): m is RpcMessage => !!m && typeof m === 'object',
  );
  if (messages.length !== 1) {
    return {
      method: messages.length ? 'batch' : 'invalid',
      target: null,
      clientName: null,
      clientVersion: null,
    };
  }
  const m = messages[0]!;
  const method = typeof m.method === 'string' ? m.method.slice(0, 80) : 'response';
  const p = m.params ?? {};
  const target =
    method === 'tools/call' || method === 'prompts/get'
      ? typeof p.name === 'string'
        ? p.name.slice(0, 200)
        : null
      : method === 'resources/read' && typeof p.uri === 'string'
        ? p.uri.slice(0, 300)
        : null;
  const info = method === 'initialize' ? p.clientInfo : undefined;
  return {
    method,
    target,
    clientName: typeof info?.name === 'string' ? info.name.slice(0, 100) : null,
    clientVersion: typeof info?.version === 'string' ? info.version.slice(0, 50) : null,
  };
}

interface RpcReply {
  error?: { code?: unknown; message?: unknown };
  result?: {
    isError?: unknown;
    structuredContent?: { error?: { code?: unknown } };
    content?: Array<{ text?: unknown }>;
  };
}

/**
 * The outcome of a response: JSON-RPC errors and tool results flagged `isError` count as failures.
 * Errors the MCP SDK raises before a tool handler runs get stable codes (ADR-0029):
 * `TOOL_UNAVAILABLE` (unknown, disabled or not permitted) and `VALIDATION` (input rejected by the
 * tool's schema). A `GET`/`DELETE` answered 405 is the stateless server saying it has no SSE
 * stream or session, which clients expect, so it is not an error.
 */
export function outcomeOf(
  httpStatus: number,
  contentType: string | undefined,
  body: string | null,
  method?: string,
): {
  status: McpRequestStatus;
  errorCode: string | null;
  errorMessage: string | null;
  source: OutcomeSource;
} {
  if ((method === 'http:GET' || method === 'http:DELETE') && httpStatus === 405) {
    return { status: 'ok', errorCode: null, errorMessage: null, source: 'http' };
  }
  const replies: RpcReply[] = [];
  if (body) {
    try {
      if (contentType?.includes('text/event-stream')) {
        for (const line of body.split('\n')) {
          if (line.startsWith('data:')) replies.push(...[JSON.parse(line.slice(5))].flat());
        }
      } else if (contentType?.includes('json')) {
        replies.push(...[JSON.parse(body)].flat());
      }
    } catch {
      // Truncated or not JSON: judge by the HTTP status alone.
    }
  }
  const rpcError = replies.find((r) => r?.error)?.error;
  if (rpcError) {
    const message = typeof rpcError.message === 'string' ? rpcError.message.slice(0, 500) : null;
    const unavailable =
      method === 'tools/call' &&
      rpcError.code === -32602 &&
      /^Tool .+ (not found|disabled)$/.test(message ?? '');
    return {
      status: 'rpc_error',
      errorCode: unavailable
        ? 'TOOL_UNAVAILABLE'
        : rpcError.code !== undefined
          ? String(rpcError.code)
          : null,
      errorMessage: message,
      source: 'protocol',
    };
  }
  if (httpStatus >= 400)
    return {
      status: 'http_error',
      errorCode: String(httpStatus),
      errorMessage: body?.slice(0, 300) ?? null,
      source: 'http',
    };
  const toolError = replies.find((r) => r?.result?.isError === true)?.result;
  if (toolError) {
    const code = toolError.structuredContent?.error?.code;
    const text = toolError.content?.[0]?.text;
    const message = typeof text === 'string' ? text.slice(0, 500) : null;
    // Our handlers always put a code in structuredContent; a result without one came from the SDK.
    if (typeof code === 'string')
      return { status: 'tool_error', errorCode: code, errorMessage: message, source: 'handler' };
    return {
      status: 'tool_error',
      errorCode: /^Input validation error/.test(message ?? '') ? 'VALIDATION' : 'TOOL_ERROR',
      errorMessage: message,
      source: 'protocol',
    };
  }
  return { status: 'ok', errorCode: null, errorMessage: null, source: 'handler' };
}

/** Error code of a request Fastify answered before the endpoint ran (body parsing, limits). */
export function preHandlerCode(httpStatus: number): string {
  switch (httpStatus) {
    case 429:
      return 'rate_limited';
    case 413:
      return 'payload_too_large';
    case 415:
      return 'unsupported_media_type';
    case 400:
      return 'bad_request';
    default:
      return String(httpStatus);
  }
}

const CAPTURE_LIMIT = 256 * 1024;

/**
 * Wraps a Node response so its size and (up to 256 KB of) body can be read when it finishes.
 * The body is only parsed for JSON-RPC errors; it is never stored.
 */
export function captureResponse(res: ServerResponse) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  let captured = 0;
  const take = (chunk: unknown, encoding?: unknown) => {
    if (chunk === undefined || chunk === null || typeof chunk === 'function') return;
    const buf = Buffer.isBuffer(chunk)
      ? chunk
      : Buffer.from(chunk as string, typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8');
    bytes += buf.length;
    if (captured < CAPTURE_LIMIT) {
      const part = buf.subarray(0, CAPTURE_LIMIT - captured);
      chunks.push(part);
      captured += part.length;
    }
  };
  const write = res.write.bind(res) as (...a: unknown[]) => boolean;
  const end = res.end.bind(res) as (...a: unknown[]) => ServerResponse;
  (res as unknown as { write: (...a: unknown[]) => boolean }).write = (...args: unknown[]) => {
    take(args[0], args[1]);
    return write(...args);
  };
  (res as unknown as { end: (...a: unknown[]) => ServerResponse }).end = (...args: unknown[]) => {
    take(args[0], args[1]);
    return end(...args);
  };
  return {
    bytes: () => bytes,
    /** null when the body was larger than the capture limit. */
    body: () => (bytes > CAPTURE_LIMIT ? null : Buffer.concat(chunks).toString('utf8')),
  };
}

export type McpRequestInput = Omit<McpRequestRow, 'host'> & {
  /** Where the outcome came from: a tool call the SDK refused never reached the handler's log. */
  source?: OutcomeSource;
};

/**
 * Buffers request rows and writes them in batches, off the request path. A failed write is
 * logged and dropped: observability must never break the endpoint.
 *
 * A `tools/call` that the SDK refused before our handler ran (unknown or unavailable tool,
 * input the schema rejects) is also written to `mcp_tool_calls`, so tool statistics count it.
 */
export class McpTrafficRecorder {
  private buffer: McpRequestRow[] = [];
  private toolCalls: McpToolCallRow[] = [];
  private timer: NodeJS.Timeout | null = null;
  /** Client names learned from `initialize`, so later requests of the same client are labelled. */
  private readonly known = new Map<string, { host: McpHost; name: string | null; version: string | null }>();

  constructor(
    private readonly db: Db,
    private readonly logger: Pick<Logger, 'warn'>,
    private readonly opts: { flushMs?: number; maxBatch?: number } = {},
  ) {}

  record(row: McpRequestInput) {
    const { source, ...rest } = row;
    const userAgent = rest.userAgent ?? undefined;
    const key = rest.clientId || userAgent || '';
    if (rest.clientName && key) {
      this.known.set(key, {
        host: hostOf(rest.clientName, userAgent),
        name: rest.clientName,
        version: rest.clientVersion ?? null,
      });
    }
    const learned = key ? this.known.get(key) : undefined;
    const occurredAt = rest.occurredAt ?? new Date();
    this.buffer.push({
      ...rest,
      occurredAt,
      userAgent: userAgent?.slice(0, 300) ?? null,
      ip: rest.ip?.slice(0, 64) ?? null,
      clientName: rest.clientName ?? learned?.name ?? null,
      clientVersion: rest.clientVersion ?? learned?.version ?? null,
      host: learned?.host ?? hostOf(rest.clientName, userAgent),
    });
    if (rest.method === 'tools/call' && rest.target && rest.userId && source === 'protocol') {
      const unavailable = rest.errorCode === 'TOOL_UNAVAILABLE';
      this.toolCalls.push({
        occurredAt,
        userId: rest.userId,
        clientId: rest.clientId ?? null,
        toolName: rest.target,
        outcome: unavailable && CATALOG_TOOLS.has(rest.target) ? 'denied' : 'error',
        durationMs: rest.durationMs,
        errorCode: rest.errorCode ?? null,
        errorMessage: rest.errorMessage ?? null,
        requestId: rest.requestId ?? null,
      });
    }
    if (this.buffer.length >= (this.opts.maxBatch ?? 200)) void this.flush();
    else this.timer ??= setTimeout(() => void this.flush(), this.opts.flushMs ?? 2000);
  }

  async flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const rows = this.buffer;
    const calls = this.toolCalls;
    this.buffer = [];
    this.toolCalls = [];
    try {
      if (rows.length) await this.db.insert(mcpRequests).values(rows);
      if (calls.length) await this.db.insert(mcpToolCalls).values(calls);
    } catch (err) {
      this.logger.warn({ err, rows: rows.length, toolCalls: calls.length }, 'failed to record MCP requests');
    }
  }
}

/**
 * Deletes MCP request and tool-call rows, and resolved alerts, older than the retention period
 * (`MCP_TRAFFIC_RETENTION_DAYS`).
 */
export async function purgeMcpTraffic(db: Db, retentionDays: number, now = new Date()) {
  const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);
  const [requests, toolCalls, alerts] = await Promise.all([
    db.delete(mcpRequests).where(lt(mcpRequests.occurredAt, cutoff)).returning({ id: mcpRequests.id }),
    db.delete(mcpToolCalls).where(lt(mcpToolCalls.occurredAt, cutoff)).returning({ id: mcpToolCalls.id }),
    db
      .delete(mcpAlerts)
      .where(and(isNotNull(mcpAlerts.resolvedAt), lt(mcpAlerts.resolvedAt, cutoff)))
      .returning({ id: mcpAlerts.id }),
  ]);
  return { requests: requests.length, toolCalls: toolCalls.length, alerts: alerts.length };
}
