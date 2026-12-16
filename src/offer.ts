// ТЗ v0.3 «Настраиваемая модель предложения», этап 2 (решения Сергея 11.12.2026):
// справочник SKU, справочники цен, профиль предложения компании и расчёт позиций версии в упаковках и процентах.
// Деньги (оборот, инвестиции) считаются всегда — маршруты, допуски, ROI и аналитика от профиля не зависят.

import { headerIs, tt } from './i18n.js';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import type { FastifyRequest } from 'fastify';
import type { Tx } from './db.js';
import { withTx } from './db.js';
import { ApiError, invalid, notFound, required, requiredLabel, tooLong } from './errors.js';
import { type Ctx, requirePermission } from './access.js';
import { type CommandResult, audit, isUuid } from './commands.js';
import { requireOwnCatalog } from './admin.js';
import { type OfferProfile, normalizeOfferProfile, offerProfile, writeSetting } from './settings.js';
import type { Period } from './periods.js';
import type { PositionCellOut, PositionRowIn } from './excel.js';

type Q = Pick<Tx, 'query'>;
const MAX_QTY = 1e11;
const money = (v: number) => Math.round(v * 100) / 100;

const text = (v: unknown, field: string, max: number, label: string, opt = false): string => {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (!s && !opt) throw requiredLabel(field, label);
  if (s.length > max) throw tooLong(field, label, max);
  return s;
};

// Профиль предложения -----------------------------------------------------------

/**
 * Сохраняет профиль компании. Упаковки требуют строк SKU: цены в справочниках заданы по SKU,
 * у бренда с разными упаковками одной цены нет (решение 11.12: группы SKU и средневзвешенные цены не делаем).
 */
export async function saveOfferProfile(tx: Tx, ctx: Ctx, b: Record<string, unknown>): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  const p = normalizeOfferProfile(b);
  if (p.volume === 'QTY' && p.rows !== 'SKU') throw invalid('volume', tt('Оборот в упаковках возможен только при детализации по SKU: цены заданы для SKU, а не для бренда.'), 'QTY_NEEDS_SKU');
  if (p.volume === 'QTY') {
    const main = (await tx.query('select 1 from kam.price_list where client_id=$1 and is_main', [ctx.clientId])).rowCount;
    if (!main) throw invalid('volume', tt('Для объёма в упаковках нужен основной справочник цен. Загрузите справочник и отметьте его основным.'), 'NO_MAIN_PRICE_LIST');
  }
  const before = await offerProfile(tx, ctx.clientId);
  await writeSetting(tx, ctx.clientId, 'offer_profile', p);
  await audit(tx, ctx, { entityType: 'settings', action: 'UPDATE', before: { offer_profile: before }, after: { offer_profile: p } });
  return { status: 200, body: p };
}

// SKU -----------------------------------------------------------------------------

export async function listSkus(ctx: Ctx) {
  requirePermission(ctx, 'ADMIN');
  const { rows } = await ctx.db.query(
    `select s.id, s.brand_id, b.name brand, s.code, s.name, s.archived
       from kam.sku s join kam.brand b on b.client_id = s.client_id and b.id = s.brand_id
      where s.client_id=$1 order by s.archived, b.name, s.name`, [ctx.clientId]);
  return { items: rows };
}

export async function saveSku(tx: Tx, ctx: Ctx, id: string | null, b: Record<string, unknown>): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  await requireOwnCatalog(tx, ctx.clientId);
  const name = text(b.name, 'name', 200, tt('Название SKU'));
  const code = text(b.code, 'code', 64, tt('Код'), true) || null;
  if (!isUuid(b.brand_id)) throw requiredLabel('brand_id', tt('Бренд'));
  const brand = (await tx.query('select 1 from kam.brand where client_id=$1 and id=$2 and not archived', [ctx.clientId, b.brand_id])).rowCount;
  if (!brand) throw invalid('brand_id', tt('Бренд удалён или в архиве. Выберите другой.'));
  try {
    if (id === null) {
      const sid = randomUUID();
      await tx.query('insert into kam.sku(client_id, id, brand_id, code, name) values ($1,$2,$3,$4,$5)', [ctx.clientId, sid, b.brand_id, code, name]);
      await audit(tx, ctx, { entityType: 'sku', entityId: sid, action: 'CREATE', after: { brand_id: b.brand_id, code, name } });
      return { status: 201, body: { id: sid } };
    }
    if (!isUuid(id)) throw notFound();
    const before = (await tx.query('select brand_id, code, name, archived from kam.sku where client_id=$1 and id=$2 for update', [ctx.clientId, id])).rows[0];
    if (!before) throw notFound();
    const archived = b.archived === undefined ? before.archived : Boolean(b.archived);
    // Бренд SKU не меняется, если SKU уже есть в версиях: версии неизменяемы, а итоги по бренду считаются по ним.
    if (b.brand_id !== before.brand_id) {
      const used = (await tx.query('select 1 from kam.offer_version_cell where client_id=$1 and sku_id=$2 limit 1', [ctx.clientId, id])).rowCount;
      if (used) throw invalid('brand_id', tt('SKU уже есть в версиях предложений — бренд изменить нельзя. Заведите новый SKU и перенесите старый в архив.'), 'SKU_IN_USE');
    }
    await tx.query('update kam.sku set brand_id=$3, code=$4, name=$5, archived=$6 where client_id=$1 and id=$2', [ctx.clientId, id, b.brand_id, code, name, archived]);
    await audit(tx, ctx, { entityType: 'sku', entityId: id, action: 'UPDATE', before, after: { brand_id: b.brand_id, code, name, archived } });
    return { status: 200, body: { id } };
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw invalid(code ? 'code' : 'name', code ? tt('SKU с кодом «{code}» уже есть.', { code: code }) : tt('У бренда уже есть SKU «{name}».', { name: name }), 'SKU_DUPLICATE');
    throw e;
  }
}

// Excel ---------------------------------------------------------------------------

interface Issue { row: number; column: string; message: string }
const cellText = (v: ExcelJS.CellValue): string => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object' && 'richText' in v) return v.richText.map((t) => t.text).join('').trim();
  if (typeof v === 'object' && 'result' in v) return String(v.result ?? '').trim();
  return String(v).trim();
};
const cellNum = (v: ExcelJS.CellValue): number | null | 'bad' => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'object' && 'result' in v) return typeof v.result === 'number' ? v.result : 'bad';
  const n = Number(String(v).replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 'bad';
};

async function readSheet(req: FastifyRequest): Promise<{ ws: ExcelJS.Worksheet; fields: Record<string, unknown> }> {
  if (!req.isMultipart()) throw new ApiError(415, 'MULTIPART_REQUIRED', tt('Не удалось загрузить файл. Выберите файл и повторите.'));
  const part = await req.file({ limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 3 } });
  if (!part) throw required('file', tt('Выберите файл.'));
  const buf = await part.toBuffer();
  if (part.file.truncated) throw new ApiError(413, 'FILE_TOO_LARGE', tt('Файл больше 10 МБ. Выберите файл меньшего размера.'), {}, 'file');
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf as unknown as ArrayBuffer); } catch { throw invalid('file', tt('Файл не читается как Excel (.xlsx).'), 'BAD_FILE'); }
  const ws = wb.worksheets[0];
  if (!ws) throw invalid('file', tt('В файле нет листов.'), 'BAD_FILE');
  const fields: Record<string, unknown> = {};
  for (const [k, f] of Object.entries(part.fields)) fields[k] = (f as { value?: unknown } | undefined)?.value;
  return { ws, fields };
}

const importErrors = (issues: Issue[]): CommandResult => ({
  status: 422, body: { error: { code: 'IMPORT_ERRORS', message: tt('Найдено ошибок: {issues}. Данные не изменены.', { issues: issues.length }), field: 'file', details: { issues: issues.slice(0, 200) } } },
});

/** Импорт SKU: столбцы «Бренд», «SKU», «Код». Новые добавляются, найденные по коду (или бренду и названию) обновляются. */
export async function importSkus(ctx: Ctx, req: FastifyRequest): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  await requireOwnCatalog(ctx.db, ctx.clientId);
  const { ws } = await readSheet(req);
  const head = [1, 2, 3].map((i) => cellText(ws.getRow(1).getCell(i).value).toLowerCase());
  if (!headerIs(head[0]!, 'Бренд') || head[1] !== 'sku') return importErrors([{ row: 1, column: '', message: tt('Первая строка должна содержать столбцы: Бренд, SKU, Код.') }]);
  const brands = new Map((await ctx.db.query<{ id: string; name: string }>('select id, name from kam.brand where client_id=$1 and not archived', [ctx.clientId])).rows.map((r) => [r.name.toLowerCase(), r.id]));
  const issues: Issue[] = [];
  const rows: { brand_id: string; name: string; code: string | null; row: number }[] = [];
  const seenCode = new Set<string>(), seenName = new Set<string>();
  ws.eachRow((row, r) => {
    if (r < 2) return;
    const brand = cellText(row.getCell(1).value), name = cellText(row.getCell(2).value).replace(/\s+/g, ' '), code = cellText(row.getCell(3).value) || null;
    if (!brand && !name && !code) return;
    const bid = brands.get(brand.toLowerCase());
    if (!brand) issues.push({ row: r, column: 'A', message: tt('Не указан бренд.') });
    else if (!bid) issues.push({ row: r, column: 'A', message: tt('Бренд «{brand}» не найден. Сначала добавьте его в «Бренды».', { brand: brand }) });
    if (!name) issues.push({ row: r, column: 'B', message: tt('Не указано название SKU.') });
    if (name.length > 200) issues.push({ row: r, column: 'B', message: tt('Название длиннее 200 символов.') });
    if (code && code.length > 64) issues.push({ row: r, column: 'C', message: tt('Код длиннее 64 символов.') });
    if (code && seenCode.has(code.toLowerCase())) issues.push({ row: r, column: 'C', message: tt('Код «{code}» уже есть выше.', { code: code }) });
    if (bid && name && seenName.has(`${bid}|${name.toLowerCase()}`)) issues.push({ row: r, column: 'B', message: tt('Этот SKU бренда уже есть выше.') });
    if (code) seenCode.add(code.toLowerCase());
    if (bid && name) { seenName.add(`${bid}|${name.toLowerCase()}`); rows.push({ brand_id: bid, name, code, row: r }); }
  });
  if (issues.length) return importErrors(issues);
  if (!rows.length) throw invalid('file', tt('В файле нет строк с SKU.'), 'EMPTY_IMPORT');
  return withTx(ctx.db, async (tx) => {
    const cur = (await tx.query<{ id: string; brand_id: string; code: string | null; name: string }>('select id, brand_id, code, name from kam.sku where client_id=$1 and not archived', [ctx.clientId])).rows;
    const byCode = new Map(cur.filter((s) => s.code).map((s) => [s.code!.toLowerCase(), s]));
    const byName = new Map(cur.map((s) => [`${s.brand_id}|${s.name.toLowerCase()}`, s]));
    let added = 0, updated = 0;
    for (const r of rows) {
      const hit = (r.code && byCode.get(r.code.toLowerCase())) || byName.get(`${r.brand_id}|${r.name.toLowerCase()}`);
      if (!hit) {
        await tx.query('insert into kam.sku(client_id, id, brand_id, code, name) values ($1,$2,$3,$4,$5)', [ctx.clientId, randomUUID(), r.brand_id, r.code, r.name]);
        added++;
      } else if (hit.name !== r.name || (hit.code ?? null) !== r.code) {
        if (hit.brand_id !== r.brand_id) return importErrors([{ row: r.row, column: 'A', message: tt('SKU с кодом «{code}» относится к другому бренду.', { code: r.code }) }]);
        await tx.query('update kam.sku set name=$3, code=$4 where client_id=$1 and id=$2', [ctx.clientId, hit.id, r.name, r.code]);
        updated++;
      }
    }
    await audit(tx, ctx, { entityType: 'sku', action: 'IMPORT', after: { added, updated, rows: rows.length } });
    return { status: 200, body: { added, updated, rows: rows.length } };
  });
}

// Справочники цен ----------------------------------------------------------------

export async function listPriceLists(ctx: Ctx) {
  requirePermission(ctx, 'ADMIN');
  const { rows } = await ctx.db.query(
    `select p.id, p.name, p.is_main, p.archived,
            (select count(*)::int from kam.price_list_item i where i.client_id=p.client_id and i.price_list_id=p.id) items,
            (select count(*)::int from kam.campaign c where c.client_id=p.client_id and c.price_list_id=p.id) campaigns
       from kam.price_list p where p.client_id=$1 order by p.archived, not p.is_main, p.name`, [ctx.clientId]);
  return { items: rows };
}

export async function priceListItems(ctx: Ctx, id: string) {
  requirePermission(ctx, 'ADMIN');
  if (!isUuid(id)) throw notFound();
  const { rows } = await ctx.db.query(
    `select i.sku_id, s.code, s.name, b.name brand, i.price::float8 price
       from kam.price_list_item i join kam.sku s on s.client_id=i.client_id and s.id=i.sku_id
       join kam.brand b on b.client_id=s.client_id and b.id=s.brand_id
      where i.client_id=$1 and i.price_list_id=$2 order by b.name, s.name`, [ctx.clientId, id]);
  return { items: rows };
}

export async function savePriceList(tx: Tx, ctx: Ctx, id: string | null, b: Record<string, unknown>): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  const name = text(b.name, 'name', 120, tt('Название справочника'));
  try {
    if (id === null) {
      const pid = randomUUID();
      const first = !(await tx.query('select 1 from kam.price_list where client_id=$1 and not archived', [ctx.clientId])).rowCount;
      await tx.query('insert into kam.price_list(client_id, id, name, is_main) values ($1,$2,$3,$4)', [ctx.clientId, pid, name, first]);
      await audit(tx, ctx, { entityType: 'price_list', entityId: pid, action: 'CREATE', after: { name, is_main: first } });
      return { status: 201, body: { id: pid } };
    }
    if (!isUuid(id)) throw notFound();
    const before = (await tx.query('select name, is_main, archived from kam.price_list where client_id=$1 and id=$2 for update', [ctx.clientId, id])).rows[0];
    if (!before) throw notFound();
    const archived = b.archived === undefined ? before.archived : Boolean(b.archived);
    const isMain = b.is_main === true ? true : before.is_main && !archived;
    if (archived && before.is_main) throw invalid('archived', tt('Основной справочник нельзя перенести в архив. Сначала отметьте основным другой.'), 'MAIN_PRICE_LIST');
    if (isMain && !before.is_main) await tx.query('update kam.price_list set is_main=false where client_id=$1 and is_main', [ctx.clientId]);
    await tx.query('update kam.price_list set name=$3, is_main=$4, archived=$5 where client_id=$1 and id=$2', [ctx.clientId, id, name, isMain, archived]);
    await audit(tx, ctx, { entityType: 'price_list', entityId: id, action: 'UPDATE', before, after: { name, is_main: isMain, archived } });
    return { status: 200, body: { id } };
  } catch (e) {
    if ((e as { code?: string }).code === '23505') throw invalid('name', tt('Справочник «{name}» уже есть.', { name: name }), 'PRICE_LIST_DUPLICATE');
    throw e;
  }
}

/** Загрузка цен в справочник: столбцы «Код» (или «SKU»), «Цена». Заменяет содержимое справочника целиком. */
export async function importPriceList(ctx: Ctx, req: FastifyRequest, id: string): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  if (!isUuid(id)) throw notFound();
  const exists = (await ctx.db.query('select 1 from kam.price_list where client_id=$1 and id=$2 and not archived', [ctx.clientId, id])).rowCount;
  if (!exists) throw notFound();
  const { ws } = await readSheet(req);
  const head = [1, 2].map((i) => cellText(ws.getRow(1).getCell(i).value).toLowerCase());
  const byCode = headerIs(head[0]!, 'Код');
  if ((!byCode && head[0] !== 'sku') || !['цена', 'price'].some((p) => head[1]!.startsWith(p))) return importErrors([{ row: 1, column: '', message: tt('Первая строка должна содержать столбцы: Код (или SKU), Цена.') }]);
  const skus = (await ctx.db.query<{ id: string; code: string | null; name: string }>('select id, code, name from kam.sku where client_id=$1 and not archived', [ctx.clientId])).rows;
  const byKey = new Map<string, string>();
  for (const s of skus) {
    if (byCode && s.code) byKey.set(s.code.toLowerCase(), s.id);
    if (head[0] === 'sku') byKey.set(s.name.toLowerCase(), s.id);
  }
  const issues: Issue[] = [];
  const items = new Map<string, number>();
  ws.eachRow((row, r) => {
    if (r < 2) return;
    const key = cellText(row.getCell(1).value);
    const p = cellNum(row.getCell(2).value);
    if (!key && p === null) return;
    const sku = byKey.get(key.toLowerCase());
    if (!key) issues.push({ row: r, column: 'A', message: byCode ? tt('Не указан код SKU.') : tt('Не указан SKU.') });
    else if (!sku) issues.push({ row: r, column: 'A', message: tt('SKU «{key}» не найден в справочнике SKU.', { key: key }) });
    else if (items.has(sku)) issues.push({ row: r, column: 'A', message: tt('Этот SKU уже есть выше.') });
    if (p === null || p === 'bad' || p <= 0 || p >= 1e12) issues.push({ row: r, column: 'B', message: tt('Цена — положительное число.') });
    else if (sku) items.set(sku, money(p));
  });
  if (issues.length) return importErrors(issues);
  if (!items.size) throw invalid('file', tt('В файле нет строк с ценами.'), 'EMPTY_IMPORT');
  return withTx(ctx.db, async (tx) => {
    const before = (await tx.query('select count(*)::int n from kam.price_list_item where client_id=$1 and price_list_id=$2', [ctx.clientId, id])).rows[0].n;
    await tx.query('delete from kam.price_list_item where client_id=$1 and price_list_id=$2', [ctx.clientId, id]);
    await tx.query(
      `insert into kam.price_list_item(client_id, price_list_id, sku_id, price)
       select $1, $2, x.sku_id, x.price from jsonb_to_recordset($3::jsonb) as x(sku_id uuid, price numeric)`,
      [ctx.clientId, id, JSON.stringify([...items].map(([sku_id, price]) => ({ sku_id, price })))]);
    await audit(tx, ctx, { entityType: 'price_list', entityId: id, action: 'IMPORT', before: { items: before }, after: { items: items.size } });
    return { status: 200, body: { items: items.size } };
  });
}

/** Справочник цен для новой кампании: выбранный (действующий) или основной, если профиль — упаковки. */
export async function campaignPriceList(q: Q, clientId: string, profile: OfferProfile, raw: unknown): Promise<string | null> {
  if (profile.volume !== 'QTY') return null;
  if (raw !== undefined && raw !== null && raw !== '') {
    if (!isUuid(raw)) throw invalid('price_list_id', tt('Выберите справочник цен.'));
    const ok = (await q.query('select 1 from kam.price_list where client_id=$1 and id=$2 and not archived', [clientId, raw])).rowCount;
    if (!ok) throw invalid('price_list_id', tt('Справочник цен удалён или в архиве. Выберите другой.'));
    return raw;
  }
  const main = (await q.query<{ id: string }>('select id from kam.price_list where client_id=$1 and is_main', [clientId])).rows[0];
  if (!main) throw invalid('price_list_id', tt('Нет основного справочника цен. Администратор отмечает его в «Справочниках цен».'), 'NO_MAIN_PRICE_LIST');
  return main.id;
}

// Позиции версии ------------------------------------------------------------------

export interface PositionCell {
  brand_id: string; sku_id: string | null; period_key: string; investment: number; turnover: number;
  qty: number | null; price: number | null; invest_pct: number | null; volume_input: 'MONEY' | 'QTY'; invest_input: 'MONEY' | 'PCT';
}

const numIn = (v: unknown): number | null => (v === undefined || v === null || v === '' ? null : Number(v));

/**
 * Разбивка версии по профилю кампании (не бренд-в-деньгах — тот путь остаётся прежним):
 * строки SKU; объём в упаковках (оборот = упаковки × цена справочника кампании) или в деньгах;
 * инвестиции в деньгах или в % от планового оборота. Цена берётся из справочника на сервере, не из запроса.
 */
export async function normalizePositions(q: Q, clientId: string, periods: Period[], raw: unknown, profile: OfferProfile, priceListId: string | null): Promise<PositionCell[]> {
  const bySkuRows = profile.rows === 'SKU';
  const unit = bySkuRows ? 'SKU' : tt('бренду');
  if (!Array.isArray(raw)) throw invalid('cells', bySkuRows ? tt('Заполните разбивку по SKU и периодам.') : tt('Заполните разбивку по брендам и периодам.'));
  const keys = new Set(periods.map((p) => p.key));
  // Строка позиции — SKU (строки по SKU) или бренд (строки по брендам, инвестиции в %).
  const byRow = new Map<string, Map<string, Record<string, unknown>>>();
  for (const [i, c] of raw.entries()) {
    const cell = (c ?? {}) as Record<string, unknown>;
    const id = bySkuRows ? cell.sku_id : cell.brand_id;
    if (!isUuid(id)) throw invalid('cells', tt('Строка {p0}: не указан {p1}.', { p0: i + 1, p1: bySkuRows ? 'SKU' : tt('бренд') }));
    if (typeof cell.period_key !== 'string' || !keys.has(cell.period_key)) throw invalid('cells', tt('Строка {p0}: период не относится к кампании.', { p0: i + 1 }), 'UNKNOWN_PERIOD');
    if (!byRow.has(id)) byRow.set(id, new Map());
    const m = byRow.get(id)!;
    if (m.has(cell.period_key)) throw invalid('cells', tt('В разбивке один и тот же {p0} и период указаны дважды. Уберите повтор.', { p0: bySkuRows ? 'SKU' : tt('бренд') }), 'DUPLICATE_CELL');
    m.set(cell.period_key, cell);
  }
  const ids = [...byRow.keys()];
  if (!ids.length) throw invalid('cells', tt('Заполните разбивку хотя бы по одному {unit}.', { unit: unit }), 'EMPTY_BREAKDOWN');
  const known = new Map((bySkuRows
    ? await q.query<{ id: string; brand_id: string; name: string }>(
      `select s.id, s.brand_id, s.name from kam.sku s join kam.brand b on b.client_id=s.client_id and b.id=s.brand_id
        where s.client_id=$1 and s.id = any($2::uuid[]) and not s.archived and not b.archived`, [clientId, ids])
    : await q.query<{ id: string; brand_id: string; name: string }>(
      'select id, id brand_id, name from kam.brand where client_id=$1 and id = any($2::uuid[]) and not archived', [clientId, ids])).rows.map((r) => [r.id, r]));
  if (known.size !== ids.length) throw invalid('cells', bySkuRows ? tt('SKU из разбивки удалён или в архиве. Уберите его из разбивки.') : tt('Бренд из разбивки удалён или в архиве. Уберите его из разбивки.'), bySkuRows ? 'UNKNOWN_SKU' : 'UNKNOWN_BRAND');
  const prices = new Map<string, number>();
  if (profile.volume === 'QTY') {
    if (!priceListId) throw invalid('price_list_id', tt('У кампании не выбран справочник цен.'), 'NO_PRICE_LIST');
    for (const r of (await q.query<{ sku_id: string; price: number }>('select sku_id, price::float8 price from kam.price_list_item where client_id=$1 and price_list_id=$2 and sku_id = any($3::uuid[])', [clientId, priceListId, ids])).rows) prices.set(r.sku_id, r.price);
  }
  const out: PositionCell[] = [];
  const noPrice: string[] = [];
  for (const [rowId, m] of byRow) {
    const row = known.get(rowId)!;
    const rows: PositionCell[] = [];
    for (const p of periods) {
      const cell = m.get(p.key) ?? {};
      let qty: number | null = null, price: number | null = null, pct: number | null = null, turnover: number, investment: number;
      if (profile.volume === 'QTY') {
        qty = numIn(cell.qty) ?? 0;
        if (!Number.isInteger(qty) || qty < 0 || qty > MAX_QTY) throw invalid('cells', tt('«{name}»: упаковки — целое неотрицательное число.', { name: row.name }), 'INVALID_QTY');
        price = prices.get(rowId) ?? null;
        turnover = price === null ? 0 : money(qty * price);
      } else {
        turnover = numIn(cell.turnover) ?? 0;
        if (!Number.isFinite(turnover) || turnover < 0 || turnover > 1e12) throw invalid('cells', tt('Суммы — неотрицательные числа не больше триллиона.'), 'INVALID_AMOUNT');
        turnover = money(turnover);
      }
      if (profile.invest === 'PCT') {
        pct = numIn(cell.invest_pct) ?? 0;
        if (!Number.isFinite(pct) || pct < 0 || pct > 100) throw invalid('cells', tt('«{name}»: процент инвестиций — от 0 до 100.', { name: row.name }), 'INVALID_PCT');
        pct = Math.round(pct * 10000) / 10000;
        investment = money(turnover * pct / 100);
      } else {
        investment = numIn(cell.investment) ?? 0;
        if (!Number.isFinite(investment) || investment < 0 || investment > 1e12) throw invalid('cells', tt('Суммы — неотрицательные числа не больше триллиона.'), 'INVALID_AMOUNT');
        investment = money(investment);
      }
      rows.push({ brand_id: row.brand_id, sku_id: bySkuRows ? rowId : null, period_key: p.key, investment, turnover, qty, price, invest_pct: pct,
        volume_input: profile.volume, invest_input: profile.invest });
    }
    // Строка без упаковок и сумм в разбивку не попадает.
    if (rows.every((r) => !r.investment && !r.turnover && !r.qty)) continue;
    if (profile.volume === 'QTY' && !prices.has(rowId)) { noPrice.push(row.name); continue; }
    out.push(...rows);
  }
  // Нет цены — версия не сохраняется: молча считать оборот нулём нельзя (ТЗ v0.3, правило 4 справочников цен).
  if (noPrice.length) throw invalid('cells', tt('Нет цены в справочнике цен кампании: {p0}{p1}. Попросите администратора добавить цены или выберите другой справочник.', { p0: noPrice.slice(0, 5).join(', '), p1: noPrice.length > 5 ? tt(' и ещё {p0}', { p0: noPrice.length - 5 }) : '' }), 'PRICE_MISSING');
  if (!out.length) throw invalid('cells', bySkuRows ? tt('Заполните упаковки или суммы хотя бы по одному SKU.') : tt('Заполните суммы хотя бы по одному бренду.'), 'EMPTY_BREAKDOWN');
  return out;
}

/** Что нужно форме кампании и редактору версии: профиль компании, справочники цен, SKU. */
export async function offerSetup(ctx: Ctx) {
  const profile = await offerProfile(ctx.db, ctx.clientId);
  const priceLists = (await ctx.db.query('select id, name, is_main from kam.price_list where client_id=$1 and not archived order by not is_main, name', [ctx.clientId])).rows;
  const skus = profile.rows === 'SKU'
    ? (await ctx.db.query(`select s.id, s.brand_id, b.name brand, s.code, s.name from kam.sku s join kam.brand b on b.client_id=s.client_id and b.id=s.brand_id
                            where s.client_id=$1 and not s.archived and not b.archived order by b.name, s.name`, [ctx.clientId])).rows
    : [];
  return { profile, price_lists: priceLists, skus };
}

// Шаблон Excel позиций ------------------------------------------------------------

type DraftLike = {
  profile: OfferProfile;
  skus: { id: string; brand_id: string; brand: string; code: string | null; name: string; price: number | null }[];
  cells: { brand_id: string; period_key: string; investment: number; turnover: number; sku_id: string | null; qty: number | null; invest_pct: number | null }[];
};
/** Строки шаблона: все действующие SKU (строки по SKU) или бренды. */
export function positionRows(d: DraftLike, brands: { id: string; name: string }[]): PositionRowIn[] {
  return d.profile.rows === 'SKU'
    ? d.skus.map((x) => ({ id: x.id, brand: x.brand, name: x.name, code: x.code, price: x.price }))
    : brands.map((b) => ({ id: b.id, brand: b.name }));
}
/** Значения прошлой версии для шаблона: объём в единицах ввода профиля. */
export function positionCells(d: DraftLike): PositionCellOut[] {
  const sku = d.profile.rows === 'SKU';
  return d.cells.filter((c) => (sku ? c.sku_id : c.brand_id)).map((c) => ({
    row_id: (sku ? c.sku_id : c.brand_id)!, period_key: c.period_key,
    volume: d.profile.volume === 'QTY' ? c.qty ?? 0 : c.turnover,
    investment: d.profile.invest === 'PCT' ? null : c.investment, invest_pct: d.profile.invest === 'PCT' ? c.invest_pct : null,
  }));
}
