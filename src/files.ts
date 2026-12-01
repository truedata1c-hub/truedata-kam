// Хранилище файлов документов: каталог вне веб-корня, файл по SHA-256 (одинаковое содержимое хранится один раз).

import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform, type Readable } from 'node:stream';

export const MAX_FILE_BYTES = 50 * 1024 * 1024;

export function filesDir(): string {
  return process.env.FILES_DIR ?? path.resolve('data', 'files');
}

export const blobPath = (dir: string, clientId: string, sha: string) => path.join(dir, clientId, sha.slice(0, 2), sha);

export interface Stored { sha256: string; size: number; head: Buffer }

/** Принятый, но ещё не перенесённый в хранилище файл: commit — перенос под именем хеша, discard — удаление остатка. */
export interface Staged extends Stored {
  truncated: boolean;
  rejected: boolean;
  /** true — commit() создал файл в хранилище (его не было); нужен для сверки, если транзакция затем не зафиксировалась. */
  created: boolean;
  /** Переносит файл под именем хеша; если файла в хранилище нет (например, после неполного восстановления) — создаёт. */
  commit(): Promise<void>;
  discard(): Promise<void>;
}

/**
 * Записывает поток во временный файл, считая SHA-256 и размер, но в хранилище не переносит.
 * accept проверяет файл до этого: отклонённый (пустой, исполняемый) удаляется сразу. Перенос — commit(): его делает
 * вызывающий, когда запись в базе прошла проверки. discard() удаляет временный файл, если он не перенесён; вызывается
 * всегда (в finally). Так файл, запись о котором в базе не состоялась, не остаётся в хранилище. Готовый файл с тем же
 * содержимым не трогается: его могут использовать другие документы компании.
 */
export async function stageStream(dir: string, clientId: string, input: Readable, limit = MAX_FILE_BYTES,
  accept: (s: { size: number; head: Buffer }) => boolean = () => true): Promise<Staged> {
  const tmpDir = path.join(dir, '.tmp');
  await mkdir(tmpDir, { recursive: true });
  const tmp = path.join(tmpDir, randomUUID());
  const hash = createHash('sha256');
  let size = 0;
  let head = Buffer.alloc(0);
  let truncated = false;
  const nothing = async () => {};
  const meter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      size += chunk.length;
      if (size > limit) { truncated = true; cb(new Error('FILE_TOO_LARGE')); return; }
      if (head.length < 16) head = Buffer.concat([head, chunk.subarray(0, 16 - head.length)]);
      hash.update(chunk);
      cb(null, chunk);
    },
  });
  try {
    await pipeline(input, meter, createWriteStream(tmp, { mode: 0o640 }));
  } catch (e) {
    await rm(tmp, { force: true });
    if (truncated || (e as Error).message === 'FILE_TOO_LARGE') return { sha256: '', size, head, truncated: true, rejected: false, created: false, commit: nothing, discard: nothing };
    throw e;
  }
  let ok: boolean;
  try {
    ok = accept({ size, head });
  } catch (e) {
    await rm(tmp, { force: true }); // проверка содержимого упала — временный файл не остаётся
    throw e;
  }
  if (!ok) {
    await rm(tmp, { force: true });
    return { sha256: '', size, head, truncated: false, rejected: true, created: false, commit: nothing, discard: nothing };
  }
  const sha256 = hash.digest('hex');
  const target = blobPath(dir, clientId, sha256);
  const staged: Staged = {
    sha256, size, head, truncated: false, rejected: false, created: false,
    async commit() {
      await mkdir(path.dirname(target), { recursive: true });
      try { await stat(target); await rm(tmp, { force: true }); } catch { await rename(tmp, target); staged.created = true; }
    },
    discard: () => rm(tmp, { force: true }),
  };
  return staged;
}

/** Записывает поток и сразу переносит его в хранилище (когда записи в базе не требуется подтверждать отдельно). */
export async function storeStream(dir: string, clientId: string, input: Readable, limit = MAX_FILE_BYTES,
  accept: (s: { size: number; head: Buffer }) => boolean = () => true): Promise<Stored & { truncated: boolean; rejected: boolean }> {
  const staged = await stageStream(dir, clientId, input, limit, accept);
  if (staged.truncated || staged.rejected) return { sha256: staged.sha256, size: staged.size, head: staged.head, truncated: staged.truncated, rejected: staged.rejected };
  await staged.commit();
  return { sha256: staged.sha256, size: staged.size, head: staged.head, truncated: false, rejected: false };
}

export async function storeBuffer(dir: string, clientId: string, buf: Buffer): Promise<Stored> {
  const sha256 = createHash('sha256').update(buf).digest('hex');
  const target = blobPath(dir, clientId, sha256);
  await mkdir(path.dirname(target), { recursive: true });
  try { await stat(target); } catch { await writeFile(target, buf, { mode: 0o640 }); }
  return { sha256, size: buf.length, head: buf.subarray(0, 16) };
}

const MIME: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel', xlsm: 'application/vnd.ms-excel.sheet.macroEnabled.12',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ppt: 'application/vnd.ms-powerpoint',
  csv: 'text/csv', txt: 'text/plain', rtf: 'application/rtf', odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet',
  msg: 'application/vnd.ms-outlook', eml: 'message/rfc822', zip: 'application/zip', '7z': 'application/x-7z-compressed', rar: 'application/vnd.rar',
};
/** Типы, которые браузер показывает сам: только их отдаём для просмотра; остальное — скачивание. */
export const PREVIEWABLE = new Set(['application/pdf', 'image/png', 'image/jpeg', 'image/gif', 'image/webp']);

const BLOCKED_EXT = new Set(['exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'ps1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'jar', 'sh', 'app', 'dmg', 'pkg', 'apk', 'dll', 'lnk', 'html', 'htm', 'svg', 'xhtml']);

export function extOf(name: string): string {
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(name);
  return m ? m[1]!.toLowerCase() : '';
}

/** Тип определяется по расширению, а не по заголовку браузера. */
export const mimeOf = (name: string) => MIME[extOf(name)] ?? 'application/octet-stream';

/** Исполняемые файлы и страницы со скриптами не принимаются: по расширению и по сигнатуре содержимого. */
export function blocked(name: string, head: Buffer): boolean {
  if (BLOCKED_EXT.has(extOf(name))) return true;
  if (head.subarray(0, 2).toString('latin1') === 'MZ') return true; // Windows PE
  if (head.subarray(0, 2).toString('latin1') === '#!') return true; // скрипт
  const elf = head.subarray(0, 4);
  if (elf.length === 4 && elf[0] === 0x7f && elf.toString('latin1', 1, 4) === 'ELF') return true;
  if (head.length < 4) return false; // короткий файл: четырёхбайтовой сигнатуры нет
  const macho = head.readUInt32BE(0);
  return macho === 0xfeedface || macho === 0xfeedfacf || macho === 0xcefaedfe || macho === 0xcffaedfe;
}

/** Имя файла без путей и управляющих символов. */
export function safeName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'file';
  return base.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 255) || 'file';
}
