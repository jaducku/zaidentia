import { IMPORT_KINDS, type ImportKind } from '@zaidentia/shared';
import { t } from '@zaidentia/shared/i18n';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { AppContext } from '../platform/context.js';
import type { FileRow } from '../platform/files.js';
import { verifyFileLink, verifyPathLink } from '../platform/signed-link.js';
import type { Services } from '../services.js';

/** Sends stored file content with safe headers (inline for viewable types). */
export function sendStoredFile(reply: FastifyReply, file: FileRow, data: Buffer, download = false) {
  const ascii = file.originalName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const disposition = download ? 'attachment' : 'inline';
  return reply
    .header('content-type', file.contentType)
    .header('content-length', String(data.length))
    .header(
      'content-disposition',
      `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.originalName)}`,
    )
    .header('cache-control', 'private, no-store')
    .header('x-content-type-options', 'nosniff')
    .header('content-security-policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'")
    .send(data);
}

/**
 * `/files/:id?exp&sig`: short-lived signed links issued by MCP tools, so documents can be
 * opened from MCP App views (which cannot carry our session cookie).
 */
export async function registerSignedFiles(app: FastifyInstance, ctx: AppContext, services: Services) {
  app.get<{ Params: { id: string }; Querystring: { exp?: string; sig?: string; download?: string } }>(
    '/files/:id',
    async (request, reply) => {
      const { id } = request.params;
      const { exp, sig } = request.query;
      if (!/^[0-9a-f-]{36}$/i.test(id) || !exp || !sig || !verifyFileLink(ctx.keys.fileLink, id, exp, sig)) {
        return reply
          .code(403)
          .type('text/plain; charset=utf-8')
          .send(t`링크가 만료되었거나 올바르지 않습니다. 화면에서 다시 열어 주세요.`);
      }
      const { file, data } = await services.documents.readFile(id);
      return sendStoredFile(reply, file, data, request.query.download === '1');
    },
  );

  // Generated spreadsheets for bulk import: the blank template and a batch's validation report.
  app.get<{ Params: { kind: string }; Querystring: { exp?: string; sig?: string } }>(
    '/imports/template/:kind',
    async (request, reply) => {
      const { kind } = request.params;
      if (
        !IMPORT_KINDS.includes(kind as ImportKind) ||
        !verifyPathLink(ctx.keys.fileLink, `/imports/template/${kind}`, request.query.exp, request.query.sig)
      ) {
        return expired(reply);
      }
      const file = await services.imports.template(kind as ImportKind);
      return sendSpreadsheet(reply, file.fileName, file.data);
    },
  );
  app.get<{ Params: { id: string }; Querystring: { exp?: string; sig?: string } }>(
    '/imports/:id/report',
    async (request, reply) => {
      const { id } = request.params;
      if (
        !/^[0-9a-f-]{36}$/i.test(id) ||
        !verifyPathLink(ctx.keys.fileLink, `/imports/${id}/report`, request.query.exp, request.query.sig)
      ) {
        return expired(reply);
      }
      const file = await services.imports.reportFile(id);
      return sendSpreadsheet(reply, file.fileName, file.data);
    },
  );
}

function expired(reply: FastifyReply) {
  return reply
    .code(403)
    .type('text/plain; charset=utf-8')
    .send(t`링크가 만료되었거나 올바르지 않습니다. 화면에서 다시 열어 주세요.`);
}

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function sendSpreadsheet(reply: FastifyReply, fileName: string, data: Buffer) {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return reply
    .header('content-type', XLSX_TYPE)
    .header('content-length', String(data.length))
    .header(
      'content-disposition',
      `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    )
    .header('cache-control', 'private, no-store')
    .header('x-content-type-options', 'nosniff')
    .send(data);
}
