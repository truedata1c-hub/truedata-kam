// Рынок сетей (паспорт сети, решение Сергея 24.12.2026): число аптек, доля сети на рынке страны и по категориям.
// Продажи отвечают, что сеть даёт компании; рынок — чего от неё можно ждать. Данные загружает администратор из Excel,
// источник обязателен к показу: доли из разных источников несопоставимы.

import type { FastifyRequest } from 'fastify';
import { type Ctx, requirePermission } from './access.js';
import { type CommandResult, audit } from './commands.js';
import { type Tx, withTx } from './db.js';
import { ApiError, invalid, required } from './errors.js';
import { marketTemplate, parseMarket } from './excel.js';
import { tt } from './i18n.js';
import { dbToday } from './time.js';

type Q = Pick<Tx, 'query'>;
const yearOf = (v: unknown) => {
  const y = Number(v);
  if (!Number.isInteger(y) || y < 2000 || y > 2100) throw invalid('year', tt('Укажите год.'));
  return y;
};

export interface NetMarket { year: number; pharmacies: number | null; share_pct: number | null; note: string | null; source: string | null; categories: { category: string; share_pct: number }[] }

/** Рынок последнего загруженного года не позже baseYear — один год на всю компанию, чтобы доли сетей были сопоставимы. */
export async function marketOf(q: Q, clientId: string, baseYear: number): Promise<{ year: number; source: string | null; nets: Map<string, NetMarket> } | null> {
  const { rows } = await q.query<{ network_id: string; year: number; pharmacies: number | null; share_pct: number | null; note: string | null; source: string | null }>(
    `select network_id, year, pharmacies, share_pct::float8 share_pct, note, source from kam.network_market
      where client_id=$1 and year = (select max(year) from kam.network_market where client_id=$1 and year <= $2)`, [clientId, baseYear]);
  if (!rows.length) return null;
  const year = rows[0]!.year;
  const { rows: cats } = await q.query<{ network_id: string; category: string; share_pct: number }>(
    'select network_id, category, share_pct::float8 share_pct from kam.network_market_category where client_id=$1 and year=$2 order by share_pct desc, category', [clientId, year]);
  return { year, source: rows[0]!.source, nets: new Map(rows.map(({ network_id, ...r }) => [network_id, { ...r, categories: cats.filter((c) => c.network_id === network_id).map(({ category, share_pct }) => ({ category, share_pct })) }])) };
}

/** Категория сильная, если доля сети в ней хотя бы на пятую часть выше её общей доли рынка. */
const STRONG = 1.2;
export const strongCategories = (m: Pick<NetMarket, 'share_pct' | 'categories'>) => (m.share_pct ? m.categories.filter((c) => c.share_pct >= m.share_pct! * STRONG) : []);

export async function brandCategories(q: Q, clientId: string): Promise<{ id: string; name: string; category: string }[]> {
  return (await q.query<{ id: string; name: string; category: string }>('select id, name, category from kam.brand where client_id=$1 and not archived and category is not null order by name', [clientId])).rows;
}

export async function summary(ctx: Ctx, year: unknown) {
  requirePermission(ctx, 'ADMIN');
  const { rows: years } = await ctx.db.query<{ year: number }>('select distinct year from kam.network_market where client_id=$1 order by year desc', [ctx.clientId]);
  const y = year === undefined || year === '' ? years[0]?.year ?? Number((await dbToday(ctx.db)).slice(0, 4)) : yearOf(year);
  const { rows } = await ctx.db.query<{ network_id: string; network: string; pharmacies: number | null; share_pct: number | null; note: string | null; source: string | null; loaded_at: string; by: string | null }>(
    `select n.id network_id, n.name network, m.pharmacies, m.share_pct::float8 share_pct, m.note, m.source, m.loaded_at, u.display_name by
       from kam.network_market m join kam.network n on n.client_id=m.client_id and n.id=m.network_id left join kam.app_user u on u.id=m.loaded_by
      where m.client_id=$1 and m.year=$2 order by m.share_pct desc nulls last, n.name`, [ctx.clientId, y]);
  const { rows: cats } = await ctx.db.query<{ network_id: string; category: string; share_pct: number }>(
    'select network_id, category, share_pct::float8 share_pct from kam.network_market_category where client_id=$1 and year=$2 order by share_pct desc, category', [ctx.clientId, y]);
  const { rows: brands } = await ctx.db.query('select id, name, category from kam.brand where client_id=$1 and not archived order by name', [ctx.clientId]);
  const total = (await ctx.db.query<{ n: number }>('select count(*)::int n from kam.network where client_id=$1 and not archived', [ctx.clientId])).rows[0]!.n;
  const networks = rows.map(({ source: _s, loaded_at: _l, by: _b, ...r }) => ({ ...r, categories: cats.filter((c) => c.network_id === r.network_id).map(({ category, share_pct }) => ({ category, share_pct })) }));
  return { year: y, years: years.map((r) => r.year), source: rows[0]?.source ?? null, loaded_at: rows[0]?.loaded_at ?? null, loaded_by: rows[0]?.by ?? null, networks_total: total, networks, brands };
}

export async function template(ctx: Ctx, year: unknown): Promise<Buffer> {
  requirePermission(ctx, 'ADMIN');
  const y = yearOf(year);
  // Все действующие сети — уже в файле: остаётся вписать цифры.
  const nets = (await ctx.db.query<{ network: string; pharmacies: number | null; share_pct: number | null; note: string | null }>(
    `select n.name network, m.pharmacies, m.share_pct::float8 share_pct, m.note from kam.network n
       left join kam.network_market m on m.client_id=n.client_id and m.network_id=n.id and m.year=$2
      where n.client_id=$1 and (not n.archived or m.year is not null) order by n.name`, [ctx.clientId, y])).rows;
  const cats = (await ctx.db.query<{ network: string; category: string; share_pct: number }>(
    `select n.name network, c.category, c.share_pct::float8 share_pct from kam.network_market_category c join kam.network n on n.client_id=c.client_id and n.id=c.network_id
      where c.client_id=$1 and c.year=$2 order by n.name, c.category`, [ctx.clientId, y])).rows;
  const brands = (await ctx.db.query<{ brand: string; category: string | null }>('select name brand, category from kam.brand where client_id=$1 and not archived order by name', [ctx.clientId])).rows;
  return marketTemplate({ year: y, nets, cats, brands });
}

/** Загрузка всё-или-ничего, как у данных прошлого года: год заменяется целиком. */
export async function importFile(ctx: Ctx, req: FastifyRequest): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  if (!req.isMultipart()) throw new ApiError(415, 'MULTIPART_REQUIRED', tt('Не удалось загрузить файл. Выберите файл и повторите.'));
  const part = await req.file({ limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 4 } });
  if (!part) throw required('file', tt('Выберите файл.'));
  const field = (k: string) => (part.fields[k] as { value?: unknown } | undefined)?.value;
  const year = yearOf(field('year')), source = String(field('source') ?? '').trim();
  const buf = await part.toBuffer();
  if (part.file.truncated) throw new ApiError(413, 'FILE_TOO_LARGE', tt('Файл больше 10 МБ. Выберите файл меньшего размера.'), {}, 'file');
  if (!source || source.length > 200) throw invalid('source', tt('Укажите источник данных — до 200 знаков.'));
  const f = await parseMarket(buf), { issues } = f;
  const at = (sheet: string) => tt('Лист «{p0}»: ', { p0: sheet });
  const ids = async (table: 'network' | 'brand') => new Map((await ctx.db.query<{ id: string; name: string }>(`select id, name from kam.${table} where client_id=$1 order by archived desc`, [ctx.clientId])).rows.map((r) => [r.name.toLowerCase(), r.id]));
  const nets = await ids('network'), brands = await ids('brand');
  const byNet = new Map<string, { pharmacies: number | null; share_pct: number | null; note: string | null }>();
  for (const r of f.nets) {
    const id = nets.get(r.network.toLowerCase());
    if (!id) { issues.push({ row: r.row, column: 'A', message: at(tt('Сети и рынок')) + tt('Сеть «{network}» не найдена.', { network: r.network }) }); continue; }
    if (byNet.has(id)) issues.push({ row: r.row, column: 'A', message: at(tt('Сети и рынок')) + tt('Повтор: эта сеть уже есть выше.') });
    byNet.set(id, r);
  }
  const cats = new Map<string, { network_id: string; category: string; share_pct: number }>(), label = new Map<string, string>(), totals = new Map<string, number>();
  for (const r of f.cats) {
    const id = nets.get(r.network.toLowerCase()), key = r.category.toLowerCase();
    if (!id) { if (r.network) issues.push({ row: r.row, column: 'A', message: at(tt('Доли по категориям')) + tt('Сеть «{network}» не найдена.', { network: r.network }) }); continue; }
    // «Кожа» и «кожа» — одна категория: берётся первое написание.
    if (!label.has(key)) label.set(key, r.category);
    if (cats.has(`${id}|${key}`)) issues.push({ row: r.row, column: 'B', message: at(tt('Доли по категориям')) + tt('Повтор: эта сеть и категория уже есть выше.') });
    cats.set(`${id}|${key}`, { network_id: id, category: label.get(key)!, share_pct: r.share_pct });
    totals.set(key, (totals.get(key) ?? 0) + r.share_pct);
  }
  const over = (sum: number) => sum > 100.5;
  const all = [...byNet.values()].reduce((a, n) => a + (n.share_pct ?? 0), 0);
  if (over(all)) issues.push({ row: 0, column: '', message: tt('Доли рынка всех сетей в сумме дают {p0} % — больше 100. Проверьте, что это доли рынка страны.', { p0: Math.round(all * 10) / 10 }) });
  for (const [k, sum] of totals) if (over(sum)) issues.push({ row: 0, column: '', message: tt('Категория «{p0}»: доли сетей в сумме дают {p1} % — больше 100. Нужна доля сети в категории, а не доля категории в сети.', { p0: label.get(k)!, p1: Math.round(sum * 10) / 10 }) });
  const brandCats: { id: string; category: string | null }[] = [];
  for (const r of f.brands ?? []) {
    const id = brands.get(r.brand.toLowerCase());
    if (!id) { issues.push({ row: r.row, column: 'A', message: at(tt('Категории брендов')) + tt('Бренд «{brand}» не найден.', { brand: r.brand }) }); continue; }
    brandCats.push({ id, category: r.category ? label.get(r.category.toLowerCase()) ?? r.category : null });
  }
  if (issues.length) return { status: 422, body: { error: { code: 'IMPORT_ERRORS', message: tt('Найдено ошибок: {issues}. Данные не изменены.', { issues: issues.length }), field: 'file', details: { issues: issues.slice(0, 200) } } } };
  const withCats = new Set([...cats.values()].map((c) => c.network_id));
  // Сети из шаблона, по которым ничего не вписали, не сохраняются: «нет данных» — не ноль.
  const ready = [...new Set([...byNet.keys(), ...withCats])].map((id) => ({ network_id: id, pharmacies: null, share_pct: null, note: null, ...byNet.get(id) }))
    .filter((n) => n.pharmacies !== null || n.share_pct !== null || n.note || withCats.has(n.network_id));
  if (!ready.length) throw invalid('file', tt('В файле нет строк с данными.'), 'EMPTY_IMPORT');
  return withTx(ctx.db, async (tx: Tx) => {
    const was = (await tx.query('delete from kam.network_market where client_id=$1 and year=$2', [ctx.clientId, year])).rowCount;
    await saveMarket(tx, ctx.clientId, year, source, ready, [...cats.values()], ctx.principal.userId);
    for (const b of brandCats) await tx.query('update kam.brand set category=$3 where client_id=$1 and id=$2 and category is distinct from $3', [ctx.clientId, b.id, b.category]);
    const report = { year, source, networks: ready.length, categories: label.size, replaced: was ?? 0 };
    await audit(tx, ctx, { entityType: 'network_market', action: 'IMPORT', before: { year, networks: was }, after: report });
    return { status: 200, body: report };
  });
}

export async function saveMarket(tx: Tx, clientId: string, year: number, source: string, nets: { network_id: string; pharmacies: number | null; share_pct: number | null; note: string | null }[], cats: { network_id: string; category: string; share_pct: number }[], by: string | null) {
  await tx.query(
    `insert into kam.network_market(client_id, network_id, year, pharmacies, share_pct, note, source, loaded_by)
     select $1, x.network_id, $2, x.pharmacies, x.share_pct, x.note, $3, $4 from jsonb_to_recordset($5::jsonb) as x(network_id uuid, pharmacies int, share_pct numeric, note text)`, [clientId, year, source, by, JSON.stringify(nets)]);
  await tx.query(
    `insert into kam.network_market_category(client_id, network_id, year, category, share_pct)
     select $1, x.network_id, $2, x.category, x.share_pct from jsonb_to_recordset($3::jsonb) as x(network_id uuid, category text, share_pct numeric)`, [clientId, year, JSON.stringify(cats)]);
}
