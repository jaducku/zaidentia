import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { type DbOrTx, fileContents, files } from '@zaidentia/db';
import { t } from '@zaidentia/shared/i18n';
import { eq } from 'drizzle-orm';
import { sha256Hex } from './crypto.js';
import { DomainError, notFound } from './errors.js';

export type FileRow = typeof files.$inferSelect;

export interface FileStoreOptions {
  /** `db` keeps content in PostgreSQL (backed up with the database); `fs` writes to a volume. */
  driver: 'db' | 'fs';
  dir?: string;
  maxBytes: number;
}

/** Accepted upload types, recognised by content (magic bytes), never by the client's claim. */
const SIGNATURES: Array<{ type: string; ext: string; test: (b: Buffer) => boolean }> = [
  { type: 'application/pdf', ext: 'pdf', test: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  {
    type: 'image/png',
    ext: 'png',
    test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  { type: 'image/jpeg', ext: 'jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ext: 'xlsx',
    test: (b) => b.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])),
  },
];

export function sniffContentType(data: Buffer, allowed?: readonly string[]) {
  const hit = SIGNATURES.find((s) => s.test(data) && (!allowed || allowed.includes(s.type)));
  return hit ? { contentType: hit.type, ext: hit.ext } : null;
}

export const DOCUMENT_TYPES = ['application/pdf', 'image/png', 'image/jpeg'] as const;

/** Keep only a safe display name: no path parts or control characters. */
export function safeFileName(name: string, ext: string): string {
  const base = (name.split(/[\\/]/).pop() ?? '')
    .replace(/[\p{Cc}"<>|*?:]/gu, '')
    .trim()
    .slice(0, 150);
  if (!base) return `file.${ext}`;
  return base.toLowerCase().endsWith(`.${ext}`) || (ext === 'jpg' && /\.jpe?g$/i.test(base))
    ? base
    : `${base}.${ext}`;
}

export class FileStore {
  constructor(private readonly options: FileStoreOptions) {
    if (options.driver === 'fs' && !options.dir)
      throw new Error('FILE_STORAGE_DIR is required for fs storage');
  }

  get maxBytes() {
    return this.options.maxBytes;
  }

  /** Validates and stores a file. Call inside the transaction that references it. */
  async put(
    tx: DbOrTx,
    input: { data: Buffer; name: string; uploadedBy: string | null; allowed?: readonly string[] },
  ): Promise<FileRow> {
    if (input.data.length === 0) throw new DomainError('VALIDATION', t`빈 파일입니다`);
    if (input.data.length > this.options.maxBytes) {
      throw new DomainError(
        'VALIDATION',
        t`파일이 너무 큽니다 (최대 ${Math.floor(this.options.maxBytes / 1024 / 1024)}MB)`,
      );
    }
    const sniffed = sniffContentType(input.data, input.allowed ?? DOCUMENT_TYPES);
    if (!sniffed) throw new DomainError('VALIDATION', t`PDF, PNG, JPEG 파일만 올릴 수 있습니다`);
    const [row] = await tx
      .insert(files)
      .values({
        originalName: safeFileName(input.name, sniffed.ext),
        contentType: sniffed.contentType,
        size: input.data.length,
        sha256: sha256Hex(input.data),
        storage: this.options.driver,
        uploadedBy: input.uploadedBy,
      })
      .returning();
    const file = row!;
    if (this.options.driver === 'db') {
      await tx.insert(fileContents).values({ fileId: file.id, data: input.data });
      return file;
    }
    const key = join(file.createdAt.toISOString().slice(0, 7), file.id);
    const path = this.pathOf(key);
    await mkdir(dirname(path), { recursive: true });
    // Write-then-rename so a crash never leaves a partial file under the final name.
    await writeFile(`${path}.part`, input.data, { mode: 0o640 });
    await rename(`${path}.part`, path);
    await tx.update(files).set({ storageKey: key }).where(eq(files.id, file.id));
    return { ...file, storageKey: key };
  }

  async read(db: DbOrTx, id: string): Promise<{ file: FileRow; data: Buffer }> {
    const [file] = await db.select().from(files).where(eq(files.id, id)).limit(1);
    if (!file) throw notFound(t`파일`, id);
    if (file.storage === 'db') {
      const [content] = await db.select().from(fileContents).where(eq(fileContents.fileId, id)).limit(1);
      if (!content) throw notFound(t`파일 내용`, id);
      return { file, data: content.data };
    }
    if (!file.storageKey) throw notFound(t`파일 내용`, id);
    return { file, data: await readFile(this.pathOf(file.storageKey)) };
  }

  private pathOf(key: string) {
    const root = resolve(this.options.dir!);
    const path = resolve(root, key);
    if (!path.startsWith(root + sep)) throw new Error('invalid storage key');
    return path;
  }
}
