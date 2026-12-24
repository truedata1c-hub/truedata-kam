// Шаблоны Excel модуля со строгой структурой (ТЗ §6.2, §6.3): разбивка версии и данные прошлого года.
// Это не разбор произвольных документов: модуль читает только свои шаблоны и сообщает ошибки по ячейкам.

import { headerIs, sheetNames, tt } from './i18n.js';
import ExcelJS from 'exceljs';
import { CURRENCY_IN, CURRENCY_SIGN, type Currency } from './money.js';
import type { Period } from './periods.js';

const HEAD = { font: { bold: true, color: { argb: 'FF344054' } }, fill: { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFF2F4F7' } } };
const MONEY = '#,##0.00';

export interface CellOut { brand_id: string; period_key: string; investment: number; turnover: number }
export interface ParseIssue { row: number; column: string; message: string }

/**
 * Число из ячейки. 'formula' — формула без сохранённого результата (файл собран программой и не открывался в Excel):
 * такое значение нельзя молча считать нулём.
 */
function num(v: ExcelJS.CellValue): number | null | 'bad' | 'formula' {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'object' && v && ('formula' in v || 'sharedFormula' in v || 'result' in v)) {
    const result = (v as ExcelJS.CellFormulaValue).result;
    if (result === undefined || result === null) return 'formula';
    if (typeof result === 'object' && 'error' in (result as object)) return 'bad';
    return num(result as ExcelJS.CellValue);
  }
  if (typeof v === 'string') {
    const s = v.replace(/[\s ₽₸€$]/g, '').replace(',', '.');
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : 'bad';
  }
  return 'bad';
}

const formulaMessage = () => tt('Формула без вычисленного значения: откройте файл в Excel, сохраните и загрузите снова.');

const text = (v: ExcelJS.CellValue) => (v === null || v === undefined ? '' : typeof v === 'object' && 'text' in (v as object) ? String((v as { text: unknown }).text) : String(v)).trim();

// Разбивка версии ----------------------------------------------------------

/**
 * Лист «Разбивка»: строка 1 — служебные ключи (скрыта), строка 2 — заголовки. Столбец A — служебный id бренда (скрыт),
 * B — бренд, затем по каждому периоду два столбца: инвестиции и ожидаемый оборот.
 */
export async function versionTemplate(o: { title: string; periods: Period[]; brands: { id: string; name: string }[]; cells: CellOut[]; currency?: Currency }): Promise<Buffer> {
  const cur = o.currency ?? 'RUB';
  const sign = CURRENCY_SIGN[cur];
  const wb = new ExcelJS.Workbook();
  wb.creator = tt('Переговоры');
  const ws = wb.addWorksheet(tt('Разбивка'), { views: [{ state: 'frozen', xSplit: 2, ySplit: 2 }] });
  const keys = ['brand_id', 'brand', ...o.periods.flatMap((p) => [`inv:${p.key}`, `turn:${p.key}`])];
  ws.addRow(keys);
  ws.addRow(['', tt('Бренд'), ...o.periods.flatMap((p) => [tt('{label} · инвестиции, {sign}', { label: p.label, sign: sign }), tt('{label} · оборот, {sign}', { label: p.label, sign: sign })])]);
  ws.getRow(1).hidden = true;
  ws.getRow(2).eachCell((c) => { c.font = HEAD.font; c.fill = HEAD.fill; c.alignment = { wrapText: true, vertical: 'middle' }; });
  ws.getRow(2).height = 32;
  ws.getColumn(1).hidden = true;
  ws.getColumn(2).width = 28;
  for (let i = 3; i <= keys.length; i++) { ws.getColumn(i).width = 18; ws.getColumn(i).numFmt = MONEY; }
  const byKey = new Map(o.cells.map((c) => [`${c.brand_id}|${c.period_key}`, c]));
  for (const b of o.brands) {
    ws.addRow([b.id, b.name, ...o.periods.flatMap((p) => {
      const c = byKey.get(`${b.id}|${p.key}`);
      return [c?.investment || null, c?.turnover || null];
    })]);
  }
  const info = wb.addWorksheet(tt('Как заполнять'));
  info.getColumn(1).width = 100;
  for (const line of [
    o.title,
    '',
    tt('Заполните суммы инвестиций и ожидаемого оборота {p0} на листе «Разбивка». Пустая ячейка — ноль.', { p0: CURRENCY_IN[cur] }),
    tt('Бренды без сумм в версию не попадут. Не меняйте скрытые строку 1 и столбец A, не переименовывайте и не переставляйте столбцы.'),
    tt('Загрузите файл в окне новой версии кнопкой «Загрузить из Excel» — проверьте значения и сохраните версию.'),
  ]) info.addRow([line]);
  info.getRow(1).font = { bold: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/**
 * Файл другой валюты (§13.3): шаблоны подписывают суммы знаком валюты компании. Если в заголовках другой знак,
 * файл отклоняется до записи — суммы не пересчитываются. Файл без знака валюты принимается.
 */
// Признаки валюты в тексте и в формате ячейки: знак, код ISO, слово.
const CURRENCY_MARKS: Record<Currency, RegExp> = {
  RUB: /₽|\bRUB\b|\bRUR\b|руб/i,
  KZT: /₸|\bKZT\b|тенге/i,
  UAH: /₴|\bUAH\b|грн|гривн/i,
  EUR: /€|\bEUR\b|евро/i,
  USD: /\$|\bUSD\b|доллар/i,
};
function foreignCurrencies(s: string, currency: Currency): Currency[] {
  return (Object.keys(CURRENCY_MARKS) as Currency[]).filter((c) => c !== currency && CURRENCY_MARKS[c].test(s));
}
/** Текст ячейки вместе с форматом числа: в формате тоже бывает знак валюты (например, «# ##0 €»). */
function cellCurrencyText(c: ExcelJS.Cell): string {
  // Знак «$» в формате Excel служит и служебным символом ([$-419]): учитываются только знаки и коды валют.
  const fmt = (c.numFmt ?? '').replace(/\[\$-[0-9A-F]+\]/gi, '').replace(/\[\$([^\]-]*)-?[^\]]*\]/g, '$1');
  return `${valueText(c.value)} ${fmt}`;
}

/** Текст значения ячейки: для формулы — её сохранённый результат, для форматированного текста — его части. */
function valueText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return '';
  if (typeof v !== 'object' || v instanceof Date) return String(v);
  if ('formula' in v || 'sharedFormula' in v || 'result' in v) {
    const r = (v as ExcelJS.CellFormulaValue).result;
    return r === undefined || r === null || typeof r === 'object' ? '' : String(r);
  }
  if ('richText' in v) return (v as ExcelJS.CellRichTextValue).richText.map((x) => x.text).join('');
  if ('text' in v) return String((v as { text: unknown }).text);
  return '';
}

/**
 * Файл другой валюты (§13.3): суммы не пересчитываются, поэтому файл, где в заголовках или денежных ячейках есть
 * знак, код или название другой валюты, отклоняется целиком до записи. Файл без обозначения валюты принимается.
 */
function currencyIssue(ws: ExcelJS.Worksheet, currency: Currency, moneyCols: number[], firstDataRow: number): ParseIssue | null {
  const hits: { row: number; column: string; found: Currency[] }[] = [];
  ws.eachRow((row, r) => {
    const cols = r < firstDataRow ? Array.from({ length: row.cellCount }, (_, i) => i + 1) : moneyCols;
    for (const col of cols) {
      const cell = row.getCell(col);
      const found = foreignCurrencies(cellCurrencyText(cell), currency);
      if (found.length) hits.push({ row: r, column: cell.address.replace(/\d+$/, ''), found });
    }
  });
  if (!hits.length) return null;
  const all = [...new Set(hits.flatMap((h) => h.found))].join(', ');
  const where = hits.slice(0, 3).map((h) => `${h.column}${h.row}`).join(', ');
  return { row: hits[0]!.row, column: hits[0]!.column,
    message: tt('В файле суммы в другой валюте ({all}; ячейки {cells}{more}): компания ведёт суммы {currency}. Суммы не пересчитываются — файл не загружен, данные не изменены.',
      { all, cells: where, more: hits.length > 3 ? tt(' и другие') : '', currency: CURRENCY_IN[currency] }) };
}

export async function parseVersion(buf: Buffer, periods: Period[], brands: { id: string; name: string }[], currency: Currency = 'RUB'): Promise<{ cells: CellOut[]; issues: ParseIssue[] }> {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf as unknown as ArrayBuffer); } catch { return { cells: [], issues: [{ row: 0, column: '', message: tt('Файл не читается как Excel (.xlsx).') }] }; }
  const ws = wb.getWorksheet(tt('Разбивка')) ?? wb.worksheets[0];
  if (!ws) return { cells: [], issues: [{ row: 0, column: '', message: tt('В файле нет листа «Разбивка».') }] };
  const issues: ParseIssue[] = [];
  const keyRow = ws.getRow(1);
  const cols = new Map<number, { kind: 'investment' | 'turnover'; period: string }>();
  const known = new Set(periods.map((p) => p.key));
  keyRow.eachCell((c, col) => {
    const m = /^(inv|turn):(.+)$/.exec(text(c.value));
    if (m && known.has(m[2]!)) cols.set(col, { kind: m[1] === 'inv' ? 'investment' : 'turnover', period: m[2]! });
  });
  if (!cols.size) return { cells: [], issues: [{ row: 1, column: '', message: tt('Это не шаблон этой кампании: не найдены служебные ключи периодов. Скачайте шаблон заново.') }] };
  const wrong = currencyIssue(ws, currency, [...cols.keys()], 3);
  if (wrong) return { cells: [], issues: [wrong] };
  const missing = periods.filter((p) => ![...cols.values()].some((c) => c.period === p.key));
  if (missing.length) issues.push({ row: 1, column: '', message: tt('В файле нет периодов: {p0}. Шаблон устарел — скачайте его заново.', { p0: missing.map((p) => p.label).join(', ') }) });
  const byId = new Map(brands.map((b) => [b.id, b]));
  const byName = new Map(brands.map((b) => [b.name.toLowerCase(), b]));
  const cells = new Map<string, CellOut>();
  const brandRow = new Map<string, number>();
  ws.eachRow((row, r) => {
    if (r < 3) return;
    const id = text(row.getCell(1).value);
    const name = text(row.getCell(2).value);
    if (!id && !name) return;
    const brand = byId.get(id) ?? byName.get(name.toLowerCase());
    let any = false;
    const vals: { kind: 'investment' | 'turnover'; period: string; v: number }[] = [];
    for (const [col, meta] of cols) {
      const cell = row.getCell(col);
      const v = num(cell.value);
      if (v === 'formula') {
        issues.push({ row: r, column: cell.address.replace(/\d+$/, ''), message: formulaMessage() });
        continue;
      }
      if (v === 'bad' || (typeof v === 'number' && (v < 0 || v > 1e12))) {
        issues.push({ row: r, column: cell.address.replace(/\d+$/, ''), message: tt('Не число или отрицательное значение: «{p0}».', { p0: text(cell.value) }) });
        continue;
      }
      if (v) { any = true; vals.push({ ...meta, v }); }
    }
    if (!any) return;
    if (!brand) { issues.push({ row: r, column: 'B', message: tt('Бренд «{name}» не найден в справочнике.', { name: name }) }); return; }
    // Повтор бренда — ошибка, а не тихая перезапись первой строки.
    const first = brandRow.get(brand.id);
    if (first !== undefined) { issues.push({ row: r, column: 'B', message: tt('Бренд «{name}» уже указан в строке {first} — оставьте одну строку.', { name: brand.name, first: first }) }); return; }
    brandRow.set(brand.id, r);
    for (const x of vals) {
      const k = `${brand.id}|${x.period}`;
      const c = cells.get(k) ?? { brand_id: brand.id, period_key: x.period, investment: 0, turnover: 0 };
      c[x.kind] = Math.round(x.v * 100) / 100;
      cells.set(k, c);
    }
  });
  return { cells: [...cells.values()], issues };
}

// Позиции версии по профилю (ТЗ v0.3) ----------------------------------------

export interface PositionProfile { rows: 'BRAND' | 'SKU'; volume: 'MONEY' | 'QTY'; invest: 'MONEY' | 'PCT' }
export interface PositionRowIn { id: string; brand: string; name?: string; code?: string | null; price?: number | null }
export interface PositionCellOut { row_id: string; period_key: string; volume: number; investment: number | null; invest_pct: number | null }
const POS_SHEET = 'Позиции';

/**
 * Лист «Позиции»: строка 1 — служебные ключи (скрыта), строка 2 — заголовки; столбец A — служебный id строки (скрыт).
 * Строки — SKU (бренд, SKU, код, цена справочника только для сведения) или бренды. По периоду — объём (упаковки или оборот)
 * и, если инвестиции в деньгах, инвестиции; если в процентах — один столбец процента на строку.
 */
export async function positionTemplate(o: { title: string; periods: Period[]; profile: PositionProfile; rows: PositionRowIn[]; cells: PositionCellOut[]; priceList?: string | null; currency?: Currency }): Promise<Buffer> {
  const cur = o.currency ?? 'RUB';
  const sign = CURRENCY_SIGN[cur];
  const sku = o.profile.rows === 'SKU', qty = o.profile.volume === 'QTY', pct = o.profile.invest === 'PCT';
  const wb = new ExcelJS.Workbook();
  wb.creator = tt('Переговоры');
  const lead = sku ? ['', tt('Бренд'), 'SKU', tt('Код'), ...(qty ? [tt('Цена, {sign}', { sign: sign })] : [])] : ['', tt('Бренд')];
  const ws = wb.addWorksheet(tt(POS_SHEET), { views: [{ state: 'frozen', xSplit: lead.length, ySplit: 2 }] });
  const leadKeys = [`profile:${o.profile.rows}:${o.profile.volume}:${o.profile.invest}`, 'brand', ...(sku ? ['sku', 'code', ...(qty ? ['price'] : [])] : [])];
  const perKeys = o.periods.flatMap((p) => [`vol:${p.key}`, ...(pct ? [] : [`inv:${p.key}`])]);
  const keys = [...leadKeys, ...perKeys, ...(pct ? ['pct'] : [])];
  ws.addRow(keys);
  const volHead = qty ? tt('упаковки') : tt('оборот, {sign}', { sign: sign });
  ws.addRow([...lead, ...o.periods.flatMap((p) => [`${p.label} · ${volHead}`, ...(pct ? [] : [tt('{label} · инвестиции, {sign}', { label: p.label, sign: sign })])]), ...(pct ? [tt('Инвестиции, % от оборота')] : [])]);
  ws.getRow(1).hidden = true;
  ws.getRow(2).eachCell((c) => { c.font = HEAD.font; c.fill = HEAD.fill; c.alignment = { wrapText: true, vertical: 'middle' }; });
  ws.getRow(2).height = 32;
  ws.getColumn(1).hidden = true;
  ws.getColumn(2).width = 22;
  if (sku) { ws.getColumn(3).width = 36; ws.getColumn(4).width = 14; if (qty) { ws.getColumn(5).width = 14; ws.getColumn(5).numFmt = MONEY; } }
  for (let i = lead.length + 1; i <= keys.length; i++) {
    ws.getColumn(i).width = 16;
    const k = keys[i - 1]!;
    ws.getColumn(i).numFmt = k === 'pct' ? '0.00' : k.startsWith('vol:') && qty ? '#,##0' : MONEY;
  }
  const byKey = new Map(o.cells.map((c) => [`${c.row_id}|${c.period_key}`, c]));
  for (const r of o.rows) {
    const cells = o.periods.map((p) => byKey.get(`${r.id}|${p.key}`));
    const rowPct = cells.find((c) => c?.invest_pct !== null && c?.invest_pct !== undefined)?.invest_pct ?? null;
    ws.addRow([r.id, r.brand, ...(sku ? [r.name ?? '', r.code ?? '', ...(qty ? [r.price ?? null] : [])] : []),
      ...cells.flatMap((c) => [c?.volume || null, ...(pct ? [] : [c?.investment || null])]), ...(pct ? [rowPct] : [])]);
  }
  const info = wb.addWorksheet(tt('Как заполнять'));
  info.getColumn(1).width = 100;
  for (const line of [
    o.title,
    '',
    qty ? tt('Укажите упаковки по периодам — целые числа. Оборот посчитает система: упаковки × цена справочника{p0}. Столбец цены — для сведения, его изменение не учитывается.', { p0: o.priceList ? ` «${o.priceList}»` : '' })
      : tt('Укажите ожидаемый оборот {p0} по периодам.', { p0: CURRENCY_IN[cur] }),
    pct ? tt('Инвестиции — процент от оборота строки, от 0 до 100; сумму посчитает система.') : tt('Инвестиции — суммы {p0} по периодам.', { p0: CURRENCY_IN[cur] }),
    tt('Пустая ячейка — ноль. Строки без значений в версию не попадут. Не меняйте скрытые строку 1 и столбец A, не переставляйте столбцы.'),
    tt('Загрузите файл в окне новой версии кнопкой «Загрузить из Excel» — проверьте значения и сохраните версию.'),
  ]) info.addRow([line]);
  info.getRow(1).font = { bold: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function parsePositions(buf: Buffer, periods: Period[], profile: PositionProfile, rows: PositionRowIn[], currency: Currency = 'RUB'): Promise<{ cells: PositionCellOut[]; issues: ParseIssue[] }> {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf as unknown as ArrayBuffer); } catch { return { cells: [], issues: [{ row: 0, column: '', message: tt('Файл не читается как Excel (.xlsx).') }] }; }
  const ws = sheetNames(POS_SHEET).map((n) => wb.getWorksheet(n)).find(Boolean) ?? wb.worksheets[0];
  if (!ws) return { cells: [], issues: [{ row: 0, column: '', message: tt('В файле нет листа «{POS_SHEET}».', { POS_SHEET: tt(POS_SHEET) }) }] };
  const sku = profile.rows === 'SKU', qty = profile.volume === 'QTY', pct = profile.invest === 'PCT';
  const marker = text(ws.getRow(1).getCell(1).value);
  if (marker !== `profile:${profile.rows}:${profile.volume}:${profile.invest}`) {
    return { cells: [], issues: [{ row: 1, column: '', message: marker.startsWith('profile:') ? tt('Шаблон скачан при другой структуре условий. Скачайте шаблон этой кампании заново.') : tt('Это не шаблон позиций этой кампании. Скачайте шаблон заново.') }] };
  }
  const known = new Set(periods.map((p) => p.key));
  const cols = new Map<number, { kind: 'volume' | 'investment' | 'pct'; period: string | null }>();
  ws.getRow(1).eachCell((c, col) => {
    const k = text(c.value);
    if (k === 'pct' && pct) { cols.set(col, { kind: 'pct', period: null }); return; }
    const m = /^(vol|inv):(.+)$/.exec(k);
    if (m && known.has(m[2]!) && (m[1] === 'vol' || !pct)) cols.set(col, { kind: m[1] === 'vol' ? 'volume' : 'investment', period: m[2]! });
  });
  const missing = periods.filter((p) => ![...cols.values()].some((c) => c.period === p.key));
  const issues: ParseIssue[] = [];
  if (missing.length) issues.push({ row: 1, column: '', message: tt('В файле нет периодов: {p0}. Шаблон устарел — скачайте его заново.', { p0: missing.map((p) => p.label).join(', ') }) });
  const moneyCols = [...cols].filter(([, m]) => m.kind === 'investment' || (m.kind === 'volume' && !qty)).map(([c]) => c);
  const wrong = currencyIssue(ws, currency, moneyCols, 3);
  if (wrong) return { cells: [], issues: [wrong] };
  const byId = new Map(rows.map((r) => [r.id, r]));
  const byName = new Map(rows.map((r) => [(sku ? `${r.brand}|${r.name}` : r.brand).toLowerCase(), r]));
  const byCode = new Map(rows.filter((r) => r.code).map((r) => [r.code!.toLowerCase(), r]));
  const out = new Map<string, PositionCellOut>();
  const seen = new Map<string, number>();
  ws.eachRow((row, r) => {
    if (r < 3) return;
    const id = text(row.getCell(1).value), brand = text(row.getCell(2).value);
    const name = sku ? text(row.getCell(3).value) : '', code = sku ? text(row.getCell(4).value) : '';
    if (!id && !brand && !name) return;
    const vals: { kind: 'volume' | 'investment' | 'pct'; period: string | null; v: number }[] = [];
    for (const [col, meta] of cols) {
      const cell = row.getCell(col);
      const v = num(cell.value);
      const at = cell.address.replace(/\d+$/, '');
      if (v === 'formula') { issues.push({ row: r, column: at, message: formulaMessage() }); continue; }
      const max = meta.kind === 'pct' ? 100 : 1e12;
      if (v === 'bad' || (typeof v === 'number' && (v < 0 || v > max))) {
        issues.push({ row: r, column: at, message: meta.kind === 'pct' ? tt('Процент — число от 0 до 100: «{p0}».', { p0: text(cell.value) }) : tt('Не число или отрицательное значение: «{p0}».', { p0: text(cell.value) }) });
        continue;
      }
      if (typeof v === 'number' && meta.kind === 'volume' && qty && !Number.isInteger(v)) { issues.push({ row: r, column: at, message: tt('Упаковки — целое число: «{p0}».', { p0: text(cell.value) }) }); continue; }
      if (v) vals.push({ ...meta, v });
    }
    if (!vals.some((x) => x.kind !== 'pct')) return;
    const hit = byId.get(id) ?? (code ? byCode.get(code.toLowerCase()) : undefined) ?? byName.get((sku ? `${brand}|${name}` : brand).toLowerCase());
    if (!hit) { issues.push({ row: r, column: sku ? 'C' : 'B', message: sku ? tt('SKU «{p0}» не найден в справочнике SKU.', { p0: name || code }) : tt('Бренд «{brand}» не найден в справочнике.', { brand: brand }) }); return; }
    const first = seen.get(hit.id);
    if (first !== undefined) { issues.push({ row: r, column: sku ? 'C' : 'B', message: tt('«{p0}» уже указан в строке {first} — оставьте одну строку.', { p0: sku ? hit.name : hit.brand, first: first }) }); return; }
    seen.set(hit.id, r);
    const rowPct = vals.find((x) => x.kind === 'pct')?.v ?? 0;
    for (const p of periods) {
      const vol = vals.find((x) => x.kind === 'volume' && x.period === p.key)?.v ?? 0;
      const inv = vals.find((x) => x.kind === 'investment' && x.period === p.key)?.v ?? 0;
      if (!vol && !inv) continue;
      out.set(`${hit.id}|${p.key}`, { row_id: hit.id, period_key: p.key, volume: qty ? vol : Math.round(vol * 100) / 100,
        investment: pct ? null : Math.round(inv * 100) / 100, invest_pct: pct ? Math.round(rowPct * 10000) / 10000 : null });
    }
  });
  return { cells: [...out.values()], issues };
}

// Данные прошлого года ------------------------------------------------------
export const PRIOR_SHEET = 'Данные прошлого года';

export const priorColumns = (sign = '₽') => [tt('Сеть'), tt('Бренд'), tt('Год'), tt('Квартал'), tt('План инвестиций, {sign}', { sign: sign }), tt('Факт инвестиций, {sign}', { sign: sign }), tt('План оборота, {sign}', { sign: sign }), tt('Факт оборота, {sign}', { sign: sign })];
export const PRIOR_COLUMNS = priorColumns();

export interface PriorRowOut { network: string; brand: string; year: number; quarter: number; plan_investment: number | null; fact_investment: number | null; plan_turnover: number | null; fact_turnover: number | null; row: number }

export async function priorTemplate(o: { year: number; rows: Omit<PriorRowOut, 'row'>[]; networks: string[]; brands: string[]; currency?: Currency }): Promise<Buffer> {
  const cur = o.currency ?? 'RUB';
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(tt(PRIOR_SHEET), { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.addRow(priorColumns(CURRENCY_SIGN[cur]));
  ws.getRow(1).eachCell((c) => { c.font = HEAD.font; c.fill = HEAD.fill; });
  [26, 22, 8, 10, 20, 20, 20, 20].forEach((w, i) => { ws.getColumn(i + 1).width = w; if (i >= 4) ws.getColumn(i + 1).numFmt = MONEY; });
  for (const r of o.rows) ws.addRow([r.network, r.brand, r.year, r.quarter, r.plan_investment, r.fact_investment, r.plan_turnover, r.fact_turnover]);
  const ref = wb.addWorksheet(tt('Справочники'));
  ref.addRow([tt('Сети'), tt('Бренды')]);
  ref.getRow(1).font = { bold: true };
  for (let i = 0; i < Math.max(o.networks.length, o.brands.length); i++) ref.addRow([o.networks[i] ?? null, o.brands[i] ?? null]);
  ref.getColumn(1).width = 30;
  ref.getColumn(2).width = 30;
  const info = wb.addWorksheet(tt('Как заполнять'));
  info.getColumn(1).width = 100;
  for (const line of [
    tt('План и факт {year} года по сети, бренду и кварталу', { year: o.year }),
    '',
    tt('Одна строка — сеть × бренд × квартал. Названия сетей и брендов — как на листе «Справочники».'),
    tt('Суммы {p0}; пустая ячейка — данных нет. Загрузка заменяет все данные выбранного года.', { p0: CURRENCY_IN[cur] }),
  ]) info.addRow([line]);
  info.getRow(1).font = { bold: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function parsePrior(buf: Buffer, currency: Currency = 'RUB'): Promise<{ rows: PriorRowOut[]; issues: ParseIssue[] }> {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf as unknown as ArrayBuffer); } catch { return { rows: [], issues: [{ row: 0, column: '', message: tt('Файл не читается как Excel (.xlsx).') }] }; }
  // Шаблоны до v0.7.14 назывались «Прошлый период» — принимаем оба названия листа.
  const ws = [...sheetNames(PRIOR_SHEET), 'Прошлый период'].map((n) => wb.getWorksheet(n)).find(Boolean) ?? wb.worksheets[0];
  if (!ws) return { rows: [], issues: [{ row: 0, column: '', message: tt('В файле нет листа «{PRIOR_SHEET}».', { PRIOR_SHEET: tt(PRIOR_SHEET) }) }] };
  const head = PRIOR_COLUMNS.map((_, i) => text(ws.getRow(1).getCell(i + 1).value).toLowerCase());
  if (!headerIs(head[0]!, 'Сеть') || !headerIs(head[1]!, 'Бренд') || !headerIs(head[2]!, 'Год') || !headerIs(head[3]!, 'Квартал')) {
    return { rows: [], issues: [{ row: 1, column: '', message: tt('Первая строка должна содержать столбцы: ') + priorColumns(CURRENCY_SIGN[currency]).join(', ') + '.' }] };
  }
  const wrong = currencyIssue(ws, currency, [5, 6, 7, 8], 2);
  if (wrong) return { rows: [], issues: [wrong] };
  const rows: PriorRowOut[] = [];
  const issues: ParseIssue[] = [];
  ws.eachRow((row, r) => {
    if (r < 2) return;
    const network = text(row.getCell(1).value);
    const brand = text(row.getCell(2).value);
    if (!network && !brand) return;
    const year = num(row.getCell(3).value);
    const quarter = num(row.getCell(4).value);
    if (!network) issues.push({ row: r, column: 'A', message: tt('Не указана сеть.') });
    if (!brand) issues.push({ row: r, column: 'B', message: tt('Не указан бренд.') });
    if (typeof year !== 'number' || !Number.isInteger(year)) issues.push({ row: r, column: 'C', message: tt('Год — целое число.') });
    if (typeof quarter !== 'number' || ![1, 2, 3, 4].includes(quarter)) issues.push({ row: r, column: 'D', message: tt('Квартал — 1, 2, 3 или 4.') });
    const vals: (number | null)[] = [];
    for (let i = 0; i < 4; i++) {
      const v = num(row.getCell(5 + i).value);
      if (v === 'formula') { issues.push({ row: r, column: String.fromCharCode(69 + i), message: formulaMessage() }); vals.push(null); }
      else if (v === 'bad' || (typeof v === 'number' && (v < 0 || v > 1e12))) { issues.push({ row: r, column: String.fromCharCode(69 + i), message: tt('Сумма — неотрицательное число не больше триллиона.') }); vals.push(null); }
      else vals.push(v === null ? null : Math.round(v * 100) / 100);
    }
    rows.push({ network, brand, year: Number(year), quarter: Number(quarter), plan_investment: vals[0]!, fact_investment: vals[1]!, plan_turnover: vals[2]!, fact_turnover: vals[3]!, row: r });
  });
  return { rows, issues };
}

// Рынок сетей (24.12.2026) ---------------------------------------------------
const MARKET_NETS = 'Сети и рынок', MARKET_CATS = 'Доли по категориям', MARKET_BRANDS = 'Категории брендов';
export interface MarketNetRow { network: string; pharmacies: number | null; share_pct: number | null; note: string | null; row: number }
export interface MarketCatRow { network: string; category: string; share_pct: number; row: number }
export interface MarketBrandRow { brand: string; category: string | null; row: number }
const marketNetColumns = () => [tt('Сеть'), tt('Аптек'), tt('Доля рынка, %'), tt('Особенности')];
const marketCatColumns = () => [tt('Сеть'), tt('Категория'), tt('Доля сети в категории, %')];
const marketBrandColumns = () => [tt('Бренд'), tt('Категория')];

export async function marketTemplate(o: { year: number; nets: Omit<MarketNetRow, 'row'>[]; cats: Omit<MarketCatRow, 'row'>[]; brands: Omit<MarketBrandRow, 'row'>[] }): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const sheet = (name: string, head: string[], widths: number[], rows: (string | number | null)[][]) => {
    const ws = wb.addWorksheet(tt(name), { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.addRow(head);
    ws.getRow(1).eachCell((c) => { c.font = HEAD.font; c.fill = HEAD.fill; });
    widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
    for (const r of rows) ws.addRow(r);
  };
  sheet(MARKET_NETS, marketNetColumns(), [30, 12, 16, 60], o.nets.map((n) => [n.network, n.pharmacies, n.share_pct, n.note]));
  sheet(MARKET_CATS, marketCatColumns(), [30, 30, 26], o.cats.map((c) => [c.network, c.category, c.share_pct]));
  sheet(MARKET_BRANDS, marketBrandColumns(), [30, 30], o.brands.map((b) => [b.brand, b.category]));
  const info = wb.addWorksheet(tt('Как заполнять'));
  info.getColumn(1).width = 110;
  for (const line of [
    tt('Рынок сетей, {year} год', { year: o.year }), '',
    tt('«{p0}»: одна строка — одна сеть. Доля рынка — доля сети в продажах всех аптек страны.', { p0: tt(MARKET_NETS) }),
    tt('«{p0}»: одна строка — сеть и категория. Доля — сколько процентов продаж категории в стране приходится на сеть.', { p0: tt(MARKET_CATS) }),
    tt('«{p0}»: к какой категории относится ваш бренд. Название категории — такое же, как на листе «{p1}».', { p0: tt(MARKET_BRANDS), p1: tt(MARKET_CATS) }),
    tt('Проценты — числом: 11,4 — это 11,4 %. Пустая ячейка — данных нет. Все доли считайте по одному источнику и в одних единицах.'),
    tt('Загрузка заменяет данные рынка за выбранный год. Продажи, планы и кампании не меняются.'),
  ]) info.addRow([line]);
  info.getRow(1).font = { bold: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function parseMarket(buf: Buffer): Promise<{ nets: MarketNetRow[]; cats: MarketCatRow[]; brands: MarketBrandRow[] | null; issues: ParseIssue[] }> {
  const out = { nets: [] as MarketNetRow[], cats: [] as MarketCatRow[], brands: null as MarketBrandRow[] | null, issues: [] as ParseIssue[] };
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf as unknown as ArrayBuffer); } catch { out.issues.push({ row: 0, column: '', message: tt('Файл не читается как Excel (.xlsx).') }); return out; }
  const open = (name: string, keys: string[], columns: string[]) => {
    const ws = sheetNames(name).map((n) => wb.getWorksheet(n)).find(Boolean);
    if (!ws) return null;
    const at = tt('Лист «{p0}»: ', { p0: tt(name) });
    if (keys.some((k, i) => !headerIs(text(ws.getRow(1).getCell(i + 1).value).toLowerCase(), k))) { out.issues.push({ row: 1, column: '', message: at + tt('Первая строка должна содержать столбцы: ') + columns.join(', ') + '.' }); return null; }
    return { ws, at };
  };
  // Процент: число 11,4 или ячейка Excel в формате «0 %», где хранится 0,114.
  const pct = (c: ExcelJS.Cell, r: number, col: string, at: string): number | null => {
    const raw = typeof c.value === 'string' ? c.value.replace('%', '') : c.value;
    const v = num(raw);
    if (v === 'formula') { out.issues.push({ row: r, column: col, message: at + formulaMessage() }); return null; }
    const x = typeof v === 'number' && typeof c.value !== 'string' && /%/.test(c.numFmt ?? '') ? v * 100 : v;
    if (x === 'bad' || (x !== null && (x < 0 || x > 100))) { out.issues.push({ row: r, column: col, message: at + tt('Доля — число от 0 до 100.') }); return null; }
    return x === null ? null : Math.round(x * 100) / 100;
  };
  const nets = open(MARKET_NETS, ['Сеть', 'Аптек', 'Доля рынка, %'], marketNetColumns());
  if (!nets) { if (!out.issues.length) out.issues.push({ row: 0, column: '', message: tt('В файле нет листа «{PRIOR_SHEET}».', { PRIOR_SHEET: tt(MARKET_NETS) }) }); return out; }
  nets.ws.eachRow((row, r) => {
    if (r < 2) return;
    const network = text(row.getCell(1).value), ph = num(row.getCell(2).value), share = pct(row.getCell(3), r, 'C', nets.at), note = text(row.getCell(4).value) || null;
    if (!network) { if (ph !== null || share !== null || note) out.issues.push({ row: r, column: 'A', message: nets.at + tt('Не указана сеть.') }); return; }
    if (ph !== null && (typeof ph !== 'number' || !Number.isInteger(ph) || ph < 0 || ph > 1e6)) out.issues.push({ row: r, column: 'B', message: nets.at + (ph === 'formula' ? formulaMessage() : tt('Число аптек — целое число.')) });
    if (note && note.length > 500) out.issues.push({ row: r, column: 'D', message: nets.at + tt('Особенности — не длиннее 500 знаков.') });
    out.nets.push({ network, pharmacies: typeof ph === 'number' ? ph : null, share_pct: share, note, row: r });
  });
  const cats = open(MARKET_CATS, ['Сеть', 'Категория', 'Доля сети в категории, %'], marketCatColumns());
  cats?.ws.eachRow((row, r) => {
    if (r < 2) return;
    const network = text(row.getCell(1).value), category = text(row.getCell(2).value), share = pct(row.getCell(3), r, 'C', cats.at);
    if (!network && !category) return;
    if (!network) out.issues.push({ row: r, column: 'A', message: cats.at + tt('Не указана сеть.') });
    if (!category || category.length > 120) out.issues.push({ row: r, column: 'B', message: cats.at + tt('Укажите категорию — до 120 знаков.') });
    if (share !== null) out.cats.push({ network, category, share_pct: share, row: r });
  });
  const brands = open(MARKET_BRANDS, ['Бренд', 'Категория'], marketBrandColumns());
  if (brands) {
    out.brands = [];
    brands.ws.eachRow((row, r) => {
      if (r < 2) return;
      const brand = text(row.getCell(1).value), category = text(row.getCell(2).value) || null;
      if (!brand) return;
      if (category && category.length > 120) out.issues.push({ row: r, column: 'B', message: brands.at + tt('Укажите категорию — до 120 знаков.') });
      out.brands!.push({ brand, category, row: r });
    });
  }
  return out;
}

// Прошлый год по SKU (ТЗ v0.3) ------------------------------------------------
export const PRIOR_SKU_SHEET = 'Прошлый год по SKU';
export const priorSkuColumns = (sign = '₽') => [tt('Сеть'), tt('Бренд'), 'SKU', tt('Код'), tt('Год'), tt('Квартал'), tt('План, уп.'), tt('Факт, уп.'),
  tt('План инвестиций, {sign}', { sign: sign }), tt('Факт инвестиций, {sign}', { sign: sign }), tt('План оборота, {sign}', { sign: sign }), tt('Факт оборота, {sign}', { sign: sign })];
const SKU_VALS = ['plan_qty', 'fact_qty', 'plan_investment', 'fact_investment', 'plan_turnover', 'fact_turnover'] as const;
export interface PriorSkuRowOut {
  network: string; brand: string; sku: string; code: string; year: number; quarter: number; row: number;
  plan_qty: number | null; fact_qty: number | null; plan_investment: number | null; fact_investment: number | null; plan_turnover: number | null; fact_turnover: number | null;
}

export async function priorSkuTemplate(o: { year: number; rows: Omit<PriorSkuRowOut, 'row'>[]; networks: string[]; skus: { brand: string; name: string; code: string | null }[]; currency?: Currency }): Promise<Buffer> {
  const cur = o.currency ?? 'RUB';
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(tt(PRIOR_SKU_SHEET), { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.addRow(priorSkuColumns(CURRENCY_SIGN[cur]));
  ws.getRow(1).eachCell((c) => { c.font = HEAD.font; c.fill = HEAD.fill; c.alignment = { wrapText: true, vertical: 'middle' }; });
  ws.getRow(1).height = 32;
  [24, 20, 34, 12, 8, 9, 12, 12, 18, 18, 18, 18].forEach((w, i) => { ws.getColumn(i + 1).width = w; if (i >= 6) ws.getColumn(i + 1).numFmt = i < 8 ? '#,##0' : MONEY; });
  for (const r of o.rows) ws.addRow([r.network, r.brand, r.sku, r.code || null, r.year, r.quarter, ...SKU_VALS.map((k) => r[k])]);
  const ref = wb.addWorksheet(tt('Справочники'));
  ref.addRow([tt('Сети'), tt('Бренд'), 'SKU', tt('Код')]);
  ref.getRow(1).font = { bold: true };
  for (let i = 0; i < Math.max(o.networks.length, o.skus.length); i++) ref.addRow([o.networks[i] ?? null, o.skus[i]?.brand ?? null, o.skus[i]?.name ?? null, o.skus[i]?.code ?? null]);
  [30, 22, 36, 14].forEach((w, i) => { ref.getColumn(i + 1).width = w; });
  const info = wb.addWorksheet(tt('Как заполнять'));
  info.getColumn(1).width = 100;
  for (const line of [
    tt('План и факт {year} года по сети, SKU и кварталу', { year: o.year }),
    '',
    tt('Одна строка — сеть × SKU × квартал. SKU ищется по коду, если он указан, иначе по бренду и названию — как на листе «Справочники».'),
    tt('Упаковки — целые числа; суммы {p0}; пустая ячейка — данных нет.', { p0: CURRENCY_IN[cur] }),
    tt('Строки по брендам система посчитает суммой SKU. Загрузка заменяет все данные выбранного года.'),
  ]) info.addRow([line]);
  info.getRow(1).font = { bold: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** Есть ли в книге лист прошлого года по SKU — тогда загрузка идёт по SKU. */
export async function hasPriorSkuSheet(buf: Buffer): Promise<boolean> {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf as unknown as ArrayBuffer); } catch { return false; }
  return sheetNames(PRIOR_SKU_SHEET).some((n) => wb.getWorksheet(n));
}

export async function parsePriorSku(buf: Buffer, currency: Currency = 'RUB'): Promise<{ rows: PriorSkuRowOut[]; issues: ParseIssue[] }> {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf as unknown as ArrayBuffer); } catch { return { rows: [], issues: [{ row: 0, column: '', message: tt('Файл не читается как Excel (.xlsx).') }] }; }
  const ws = sheetNames(PRIOR_SKU_SHEET).map((n) => wb.getWorksheet(n)).find(Boolean);
  if (!ws) return { rows: [], issues: [{ row: 0, column: '', message: tt('В файле нет листа «{PRIOR_SKU_SHEET}».', { PRIOR_SKU_SHEET: tt(PRIOR_SKU_SHEET) }) }] };
  const head = [1, 2, 3, 5, 6].map((i) => text(ws.getRow(1).getCell(i).value).toLowerCase());
  if (!headerIs(head[0]!, 'Сеть') || !headerIs(head[1]!, 'Бренд') || head[2] !== 'sku' || !headerIs(head[3]!, 'Год') || !headerIs(head[4]!, 'Квартал')) {
    return { rows: [], issues: [{ row: 1, column: '', message: tt('Первая строка должна содержать столбцы: ') + priorSkuColumns(CURRENCY_SIGN[currency]).join(', ') + '.' }] };
  }
  const wrong = currencyIssue(ws, currency, [9, 10, 11, 12], 2);
  if (wrong) return { rows: [], issues: [wrong] };
  const rows: PriorSkuRowOut[] = [];
  const issues: ParseIssue[] = [];
  ws.eachRow((row, r) => {
    if (r < 2) return;
    const network = text(row.getCell(1).value), brand = text(row.getCell(2).value), sku = text(row.getCell(3).value), code = text(row.getCell(4).value);
    if (!network && !brand && !sku && !code) return;
    const year = num(row.getCell(5).value), quarter = num(row.getCell(6).value);
    if (!network) issues.push({ row: r, column: 'A', message: tt('Не указана сеть.') });
    if (!sku && !code) issues.push({ row: r, column: 'C', message: tt('Не указан SKU или код.') });
    if (typeof year !== 'number' || !Number.isInteger(year)) issues.push({ row: r, column: 'E', message: tt('Год — целое число.') });
    if (typeof quarter !== 'number' || ![1, 2, 3, 4].includes(quarter)) issues.push({ row: r, column: 'F', message: tt('Квартал — 1, 2, 3 или 4.') });
    const vals: (number | null)[] = [];
    SKU_VALS.forEach((k, i) => {
      const col = String.fromCharCode(71 + i);
      const v = num(row.getCell(7 + i).value);
      const isQty = k.endsWith('_qty');
      if (v === 'formula') { issues.push({ row: r, column: col, message: formulaMessage() }); vals.push(null); }
      else if (v === 'bad' || (typeof v === 'number' && (v < 0 || v > 1e12))) { issues.push({ row: r, column: col, message: isQty ? tt('Упаковки — неотрицательное целое число.') : tt('Сумма — неотрицательное число не больше триллиона.') }); vals.push(null); }
      else if (typeof v === 'number' && isQty && !Number.isInteger(v)) { issues.push({ row: r, column: col, message: tt('Упаковки — целое число.') }); vals.push(null); }
      else vals.push(v === null ? null : isQty ? v : Math.round(v * 100) / 100);
    });
    rows.push({ network, brand, sku, code, year: Number(year), quarter: Number(quarter), row: r,
      plan_qty: vals[0]!, fact_qty: vals[1]!, plan_investment: vals[2]!, fact_investment: vals[3]!, plan_turnover: vals[4]!, fact_turnover: vals[5]! });
  });
  return { rows, issues };
}

// Сравнение версий (ТЗ v0.3, этап 3) — тем же макетом, что вкладка в карточке ----------------
type CmpMeasure = { investment: number; turnover: number; qty: number | null; invest_pct: number | null } | null;
type CmpPrior = { fact_investment: number | null; fact_turnover: number | null; plan_turnover?: number | null; fact_qty?: number | null; plan_qty?: number | null } | null;
export interface CompareData {
  prior_label: string;
  versions: { number: number; side: string; author: string; created_at: string; total: { investment: number; turnover: number; qty: number | null; invest_pct: number | null; roi: number | null } }[];
  prior_total: CmpPrior;
  brands: { name: string; prior: CmpPrior; versions: Record<string, CmpMeasure>; skus: { name: string; code: string | null; price: number | null; prior: CmpPrior; versions: Record<string, CmpMeasure> }[] }[];
}
export async function compareWorkbook(title: string, d: CompareData, currency: Currency = 'RUB'): Promise<Buffer> {
  const sign = CURRENCY_SIGN[currency];
  const qty = d.versions.some((v) => v.total.qty !== null);
  const wb = new ExcelJS.Workbook();
  wb.creator = tt('Переговоры');
  const ws = wb.addWorksheet(tt('Сравнение версий'), { views: [{ state: 'frozen', xSplit: 2, ySplit: 2 }] });
  const per = qty ? [tt('Упаковки'), tt('Оборот, {sign}', { sign: sign }), tt('Инвестиции, {sign}', { sign: sign }), tt('Инвестиции, %')] : [tt('Оборот, {sign}', { sign: sign }), tt('Инвестиции, {sign}', { sign: sign }), tt('Инвестиции, %')];
  const priorCols = qty ? [tt('План, уп.'), tt('Факт, уп.'), tt('Факт оборота, {sign}', { sign: sign }), tt('Факт инвестиций, {sign}', { sign: sign })] : [tt('Факт оборота, {sign}', { sign: sign }), tt('Факт инвестиций, {sign}', { sign: sign })];
  const top = ['', '', ...priorCols.map((_, i) => (i ? '' : tt('Прошлый год {prior_label}', { prior_label: d.prior_label }))),
    ...d.versions.flatMap((v) => per.map((_, i) => (i ? '' : `v${v.number} · ${v.side === 'NETWORK' ? tt('ответ сети') : tt('наше')}`)))];
  ws.addRow(top);
  ws.addRow([tt('Бренд / SKU'), tt('Цена, {sign}', { sign: sign }), ...priorCols, ...d.versions.flatMap(() => per)]);
  for (const r of [1, 2]) ws.getRow(r).eachCell((c) => { c.font = HEAD.font; c.fill = HEAD.fill; c.alignment = { wrapText: true, vertical: 'middle' }; });
  let col = 3 + priorCols.length;
  if (priorCols.length > 1) ws.mergeCells(1, 3, 1, 2 + priorCols.length);
  for (const _ of d.versions) { ws.mergeCells(1, col, 1, col + per.length - 1); col += per.length; }
  ws.getColumn(1).width = 36; ws.getColumn(2).width = 12; ws.getColumn(2).numFmt = MONEY;
  for (let i = 3; i < col; i++) ws.getColumn(i).width = 14;
  const priorVals = (p: CmpPrior) => (qty ? [p?.plan_qty ?? null, p?.fact_qty ?? null, p?.fact_turnover ?? null, p?.fact_investment ?? null] : [p?.fact_turnover ?? null, p?.fact_investment ?? null]);
  const vals = (m: CmpMeasure) => (qty ? [m?.qty ?? null, m?.turnover ?? null, m?.investment ?? null, m?.invest_pct ?? null] : [m?.turnover ?? null, m?.investment ?? null, m?.invest_pct ?? null]);
  const line = (name: string, price: number | null, p: CmpPrior, vs: Record<string, CmpMeasure>, bold = false, indent = false) => {
    const row = ws.addRow([indent ? `   ${name}` : name, price, ...priorVals(p), ...d.versions.flatMap((v) => vals(vs[String(v.number)] ?? null))]);
    if (bold) row.font = { bold: true };
    row.eachCell((c, n) => {
      if (n < 3) return;
      const h = String(ws.getRow(2).getCell(n).value ?? '');
      c.numFmt = h.endsWith('%') ? '0.00' : h.includes('уп') || h === tt('Упаковки') || /packs/i.test(h) ? '#,##0' : MONEY;
    });
  };
  for (const b of d.brands) {
    line(b.name, null, b.prior, b.versions, true);
    for (const s of b.skus) line(s.code ? `${s.name} (${s.code})` : s.name, s.price, s.prior, s.versions, false, true);
  }
  line(tt('Итого'), null, d.prior_total, Object.fromEntries(d.versions.map((v) => [String(v.number), v.total])), true);
  ws.addRow([tt('ROI (оборот на 1 инвестиций)'), null, ...priorCols.map(() => null), ...d.versions.flatMap((v) => per.map((_, i) => (i === per.length - 1 ? v.total.roi : null)))]).font = { italic: true };
  const info = wb.addWorksheet(tt('О выгрузке'));
  info.getColumn(1).width = 100;
  for (const l of [title, '', tt('Сравнение всех версий предложения кампании: прошлый год и версии по порядку. «наше» — наше предложение, «ответ сети» — цифры сети, внесённые КАМом.'),
    ...d.versions.map((v) => `v${v.number}: ${v.side === 'NETWORK' ? tt('ответ сети') : tt('наше')}, ${v.author}, ${new Date(v.created_at).toLocaleDateString('ru-RU')}`)]) info.addRow([l]);
  info.getRow(1).font = { bold: true };
  return Buffer.from(await wb.xlsx.writeBuffer());
}
