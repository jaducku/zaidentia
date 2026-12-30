import type { ServerResponse } from 'node:http';
import { type Db, mcpRequests } from '@zaidentia/db';
import { lt } from 'drizzle-orm';
import type { Logger } from 'pino';

export type McpHost = 'claude' | 'chatgpt' | 'other' | 'unknown';
export type McpRequestStatus = 'ok' | 'rpc_error' | 'tool_error' | 'unauthorized' | 'http_error';
type McpRequestRow = typeof mcpRequests.$inferInsert;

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
    _meta?: { code?: unknown };
  };
}

/** The outcome of a response: JSON-RPC errors and tool results flagged `isError` count as failures. */
export function outcomeOf(
  httpStatus: number,
  contentType: string | undefined,
  body: string | null,
): { status: McpRequestStatus; errorCode: string | null; errorMessage: string | null } {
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
    return {
      status: 'rpc_error',
      errorCode: rpcError.code !== undefined ? String(rpcError.code) : null,
      errorMessage: typeof rpcError.message === 'string' ? rpcError.message.slice(0, 500) : null,
    };
  }
  if (httpStatus >= 400)
    return { status: 'http_error', errorCode: String(httpStatus), errorMessage: body?.slice(0, 300) ?? null };
  const toolError = replies.find((r) => r?.result?.isError === true)?.result;
  if (toolError) {
    // A text-only connection (ADR-0032) has no structured error; its code is in `_meta`.
    const code = toolError.structuredContent?.error?.code ?? toolError._meta?.code;
    const text = toolError.content?.[0]?.text;
    return {
      status: 'tool_error',
      errorCode: typeof code === 'string' ? code : 'TOOL_ERROR',
      errorMessage: typeof text === 'string' ? text.slice(0, 500) : null,
    };
  }
  return { status: 'ok', errorCode: null, errorMessage: null };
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

/**
 * Buffers request rows and writes them in batches, off the request path. A failed write is
 * logged and dropped: observability must never break the endpoint.
 */
export class McpTrafficRecorder {
  private buffer: McpRequestRow[] = [];
  private timer: NodeJS.Timeout | null = null;
  /** Client names learned from `initialize`, so later requests of the same client are labelled. */
  private readonly known = new Map<string, { host: McpHost; name: string | null; version: string | null }>();

  constructor(
    private readonly db: Db,
    private readonly logger: Pick<Logger, 'warn'>,
    private readonly opts: { flushMs?: number; maxBatch?: number } = {},
  ) {}

  record(row: Omit<McpRequestRow, 'host'> & { userAgent?: string | undefined }) {
    const { userAgent, ...rest } = row;
    const key = rest.clientId || userAgent || '';
    if (rest.clientName && key) {
      this.known.set(key, {
        host: hostOf(rest.clientName, userAgent),
        name: rest.clientName,
        version: rest.clientVersion ?? null,
      });
    }
    const learned = key ? this.known.get(key) : undefined;
    this.buffer.push(
      storable({
        ...rest,
        clientName: rest.clientName ?? learned?.name ?? null,
        clientVersion: rest.clientVersion ?? learned?.version ?? null,
        host: learned?.host ?? hostOf(rest.clientName, userAgent),
      }),
    );
    if (this.buffer.length >= (this.opts.maxBatch ?? 200)) void this.flush();
    else this.timer ??= setTimeout(() => void this.flush(), this.opts.flushMs ?? 2000);
  }

  async flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const rows = this.buffer;
    this.buffer = [];
    if (!rows.length) return;
    try {
      await this.db.insert(mcpRequests).values(rows);
    } catch (err) {
      this.logger.warn({ err, rows: rows.length }, 'failed to record MCP requests');
    }
  }
}

/**
 * PostgreSQL refuses U+0000 in text, and one refused row would lose its whole batch. What
 * is recorded comes from the request (method name, tool name, a value repeated in an error).
 */
function storable<T extends object>(row: T): T {
  const clean = { ...row } as Record<string, unknown>;
  for (const [key, value] of Object.entries(clean)) {
    if (typeof value === 'string' && value.includes('\u0000')) clean[key] = value.replaceAll('\u0000', '');
  }
  return clean as T;
}

/** Deletes traffic rows older than the retention period. */
export async function purgeMcpRequests(db: Db, retentionDays: number, now = new Date()) {
  const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);
  const rows = await db
    .delete(mcpRequests)
    .where(lt(mcpRequests.occurredAt, cutoff))
    .returning({ id: mcpRequests.id });
  return rows.length;
}
