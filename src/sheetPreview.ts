// Просмотр Excel-книги документа без скачивания: листы и строки только для чтения.
// Показываются значения, посчитанные Excel при сохранении, а не формулы. Ссылка на другую книгу помечается.

import { tt } from './i18n.js';
import { readFile } from 'node:fs/promises';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { ApiError } from './errors.js';

/** Книги больше этого размера не разбираются — только скачивание. */
export const PREVIEW_MAX_BYTES = 15 * 1024 * 1024;
/** Защита от «zip-бомбы»: суммарный размер распакованных частей книги. */
const MAX_UNPACKED = 250 * 1024 * 1024;
const MAX_ENTRIES = 5000;
export const PAGE_ROWS = 500;
const MAX_COLS = 200;
const CACHE_SIZE = 6;

export const SHEET_EXT = new Set(['xlsx', 'xlsm']);

/** Ячейка: v — значение (число, текст или дата ISO), t — тип, f — формат числа Excel, x — ссылка на другую книгу, e — ошибка. */
export interface PCell { v: string | number | boolean | null; t?: 'n' | 's' | 'd' | 'b' | 'e'; f?: string; x?: true }
export interface PSheet {
  name: string;
  /** Номера видимых столбцов (1 — A) и строк. */
  cols: number[];
  rows: { n: number; cells: PCell[] }[];
  /** Строки, закреплённые в Excel (показываются шапкой). */
  frozen: number;
  hidden_cols: number;
  hidden_rows: number;
  cut_cols: boolean;
  widths: (number | null)[];
}
export interface PBook { sheets: PSheet[]; external_links: boolean }

const cache = new Map<string, PBook>();

function remember(key: string, book: PBook) {
  cache.delete(key);
  cache.set(key, book);
  while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value as string);
}

function unreadable(): never {
  throw new ApiError(422, 'SHEET_UNREADABLE', tt('Файл не открывается как книга Excel (.xlsx). Скачайте его и откройте в Excel.'));
}

async function guardZip(buf: Buffer) {
  let zip: JSZip;
  try { zip = await JSZip.loadAsync(buf); } catch { unreadable(); }
  const files = Object.values(zip.files);
  if (files.length > MAX_ENTRIES) unreadable();
  let total = 0;
  for (const f of files) total += (f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0;
  if (total > MAX_UNPACKED) throw new ApiError(413, 'SHEET_TOO_LARGE', tt('Книга слишком большая для просмотра. Скачайте её и откройте в Excel.'));
  return files.some((f) => f.name.startsWith('xl/externalLinks/'));
}

const isExternal = (formula: string | undefined) => !!formula && /\[\d+\]|'?\[[^\]]+\.xls[xmb]?\]/i.test(formula);

function cellOf(c: ExcelJS.Cell): PCell | null {
  const raw = c.value as unknown;
  const fmt = c.numFmt && c.numFmt !== 'General' ? c.numFmt : undefined;
  const conv = (v: unknown): PCell | null => {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return Number.isFinite(v) ? { v, t: 'n', ...(fmt ? { f: fmt } : {}) } : null;
    if (typeof v === 'boolean') return { v, t: 'b' };
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : { v: v.toISOString(), t: 'd' };
    if (typeof v === 'string') return { v, t: 's' };
    if (typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if ('error' in o) return { v: String(o.error), t: 'e' };
      if (Array.isArray(o.richText)) return conv((o.richText as { text: string }[]).map((r) => r.text).join(''));
      if ('text' in o && 'hyperlink' in o) return conv(o.text);
    }
    return { v: String(v), t: 's' };
  };
  if (raw && typeof raw === 'object' && ('formula' in raw || 'sharedFormula' in raw)) {
    const o = raw as { formula?: string; sharedFormula?: string; result?: unknown };
    const out = conv(o.result) ?? { v: null };
    if (isExternal(o.formula ?? o.sharedFormula)) out.x = true;
    return out.v === null && !out.x ? null : out;
  }
  return conv(raw);
}

function readSheet(ws: ExcelJS.Worksheet): PSheet {
  // Границы по фактическим значениям: оформленные пустые ячейки не расширяют таблицу.
  let lastRow = 0;
  let lastCol = 0;
  const grid = new Map<number, Map<number, PCell>>();
  ws.eachRow({ includeEmpty: false }, (row, r) => {
    row.eachCell({ includeEmpty: false }, (cell, c) => {
      if (cell.isMerged && cell.master !== cell) return;
      const v = cellOf(cell);
      if (!v) return;
      if (!grid.has(r)) grid.set(r, new Map());
      grid.get(r)!.set(c, v);
      lastRow = Math.max(lastRow, r);
      lastCol = Math.max(lastCol, c);
    });
  });
  const cols: number[] = [];
  let hiddenCols = 0;
  for (let c = 1; c <= lastCol; c++) {
    if (ws.getColumn(c).hidden) { hiddenCols++; continue; }
    cols.push(c);
  }
  const cut = cols.length > MAX_COLS;
  const shownCols = cut ? cols.slice(0, MAX_COLS) : cols;
  const rows: PSheet['rows'] = [];
  let hiddenRows = 0;
  for (let r = 1; r <= lastRow; r++) {
    if (ws.getRow(r).hidden) { if (grid.has(r)) hiddenRows++; continue; }
    const line = grid.get(r);
    rows.push({ n: r, cells: shownCols.map((c) => line?.get(c) ?? { v: null }) });
  }
  // Хвост пустых строк после последней видимой строки со значением не показываем.
  while (rows.length && rows[rows.length - 1]!.cells.every((x) => x.v === null && !x.x)) rows.pop();
  const view = (ws.views ?? [])[0] as { state?: string; ySplit?: number } | undefined;
  const frozen = view?.state === 'frozen' && view.ySplit ? Math.min(view.ySplit, 20) : 0;
  return {
    name: ws.name, cols: shownCols, rows, frozen, hidden_cols: hiddenCols, hidden_rows: hiddenRows, cut_cols: cut,
    widths: shownCols.map((c) => ws.getColumn(c).width ?? null),
  };
}

/** Разбор книги по содержимому (ключ кэша — компания и SHA-256 файла). */
export async function loadBook(key: string, file: string, size: number): Promise<PBook> {
  const hit = cache.get(key);
  if (hit) { remember(key, hit); return hit; }
  if (size > PREVIEW_MAX_BYTES) throw new ApiError(413, 'SHEET_TOO_LARGE', tt('Книга больше 15 МБ — просмотр недоступен. Скачайте её и откройте в Excel.'));
  const buf = await readFile(file);
  const external = await guardZip(buf);
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf as unknown as ArrayBuffer); } catch { unreadable(); }
  const sheets = wb.worksheets.filter((ws) => ws.state !== 'hidden' && ws.state !== 'veryHidden').map(readSheet);
  if (!sheets.length) unreadable();
  const book = { sheets, external_links: external };
  remember(key, book);
  return book;
}

/** Ответ клиенту: список листов и строки выбранного листа частями по PAGE_ROWS. */
export function page(book: PBook, sheetIdx: number, offset: number) {
  const i = Number.isInteger(sheetIdx) && sheetIdx >= 0 && sheetIdx < book.sheets.length ? sheetIdx : 0;
  const s = book.sheets[i]!;
  const frozen = s.rows.filter((r) => r.n <= s.frozen);
  const body = s.rows.filter((r) => r.n > s.frozen);
  const from = Math.max(0, Math.min(Number.isInteger(offset) ? offset : 0, body.length));
  return {
    sheets: book.sheets.map((x) => ({ name: x.name, rows: x.rows.length })),
    external_links: book.external_links,
    sheet: i,
    cols: s.cols, widths: s.widths,
    hidden_cols: s.hidden_cols, hidden_rows: s.hidden_rows, cut_cols: s.cut_cols,
    header: from === 0 ? frozen : [],
    rows: body.slice(from, from + PAGE_ROWS),
    offset: from,
    total: body.length,
  };
}
