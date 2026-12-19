// Данные прошлого года (ТЗ §6.3): план и факт по сети × бренду × кварталу. Этап 1 — загрузка администратором из Excel;
// этап 2 — автоматически из PharmaCheck по ИНН сети. Загрузка заменяет данные выбранного года целиком.

import { tt } from './i18n.js';
import { currencyOf } from './money.js';
import { dbToday } from './time.js';
import type { FastifyRequest } from 'fastify';
import type { Tx } from './db.js';
import { withTx } from './db.js';
import { ApiError, invalid, required } from './errors.js';
import { type Ctx, requirePermission } from './access.js';
import { type CommandResult, audit } from './commands.js';
import { hasPriorSkuSheet, parsePrior, parsePriorSku, priorSkuTemplate, priorTemplate, type ParseIssue } from './excel.js';
import { offerProfile } from './settings.js';

const yearOf = (v: unknown) => {
  const y = Number(v);
  if (!Number.isInteger(y) || y < 2000 || y > 2100) throw invalid('year', tt('Укажите год.'));
  return y;
};

const METRICS = ['plan_investment', 'fact_investment', 'plan_turnover', 'fact_turnover'] as const;
type Metric = (typeof METRICS)[number];
type Vals = (number | null)[];

/** Изменение одной ячейки при загрузке: было → стало. Строка, которой не было, — added; исчезнувшая — removed. */
export interface PriorChange {
  network_id: string; brand_id: string; network: string; brand: string; quarter: number;
  kind: 'changed' | 'added' | 'removed'; metric: Metric | null; before: number | null; after: number | null;
}
/** Отчёт о загрузке хранится в журнале (после загрузки) и показывается на странице до следующей загрузки. */
export interface ImportReport {
  year: number; rows: number; replaced: number; changed_rows: number; added: number; removed: number;
  changes: PriorChange[]; changes_total: number;
  /** Затронутые загрузкой ячейки «сеть · бренд · квартал»; в отчётах до v0.7.12 — только «сеть · бренд». */
  touched: [string, string, number][];
  at?: string; by?: string;
  /** Загрузка по SKU: сколько строк SKU сохранено (строки брендов — их сумма). */
  sku_rows?: number;
}
const CHANGES_SHOWN = 50;
const same = (a: number | null, b: number | null) => (a === null || b === null ? a === b : Math.abs(a - b) < 0.005);

function diff(year: number, before: Map<string, Vals>, after: Map<string, Vals>, names: (k: string) => { network: string; brand: string }): ImportReport {
  const changes: PriorChange[] = [];
  const touched = new Set<string>();
  let changedRows = 0, added = 0, removed = 0;
  const base = (k: string) => { const [network_id, brand_id, q] = k.split('|') as [string, string, string]; return { network_id, brand_id, quarter: Number(q), ...names(k) }; };
  for (const [k, v] of after) {
    const old = before.get(k);
    if (!old) { added++; touched.add(k); changes.push({ ...base(k), kind: 'added', metric: null, before: null, after: null }); continue; }
    let rowChanged = false;
    METRICS.forEach((m, i) => {
      if (same(old[i] ?? null, v[i] ?? null)) return;
      rowChanged = true;
      changes.push({ ...base(k), kind: 'changed', metric: m, before: old[i] ?? null, after: v[i] ?? null });
    });
    if (rowChanged) { changedRows++; touched.add(k); }
  }
  for (const k of before.keys()) if (!after.has(k)) { removed++; touched.add(k); changes.push({ ...base(k), kind: 'removed', metric: null, before: null, after: null }); }
  const order = { changed: 0, added: 1, removed: 2 } as const;
  changes.sort((a, b) => order[a.kind] - order[b.kind] || a.network.localeCompare(b.network, 'ru') || a.brand.localeCompare(b.brand, 'ru') || a.quarter - b.quarter);
  return {
    year, rows: after.size, replaced: before.size, changed_rows: changedRows, added, removed,
    changes: changes.slice(0, CHANGES_SHOWN), changes_total: changes.length,
    touched: [...touched].map((t) => { const [n, b, q] = t.split('|') as [string, string, string]; return [n, b, Number(q)] as [string, string, number]; }),
  };
}

/** Отчёт о последней загрузке года — из журнала. */
async function lastImport(ctx: Ctx, year: number): Promise<ImportReport | null> {
  const { rows } = await ctx.db.query<{ after: ImportReport; recorded_at: string; actor_name: string }>(
    `select e.after, e.recorded_at, u.display_name actor_name from kam.audit_event e left join kam.app_user u on u.id = e.actor
      where e.client_id=$1 and e.entity_type='prior_period' and e.action='IMPORT' and (e.after->>'year')::int = $2 and e.after ? 'changes'
      order by e.recorded_at desc limit 1`, [ctx.clientId, year]);
  const r = rows[0];
  return r ? { ...r.after, at: r.recorded_at, by: r.actor_name } : null;
}

export async function summary(ctx: Ctx, year: unknown) {
  requirePermission(ctx, 'ADMIN');
  const { rows: years } = await ctx.db.query<{ year: number; rows: number; loaded_at: string }>(
    'select year, count(*)::int rows, max(loaded_at) loaded_at from kam.prior_period where client_id=$1 group by year order by year desc', [ctx.clientId]);
  const y = year === undefined || year === '' ? years[0]?.year ?? Number((await dbToday(ctx.db)).slice(0, 4)) - 1 : yearOf(year);
  const { rows } = await ctx.db.query(
    `select n.id network_id, n.name network, count(distinct p.brand_id)::int brands,
            sum(p.plan_investment)::float8 plan_investment, sum(p.fact_investment)::float8 fact_investment,
            sum(p.plan_turnover)::float8 plan_turnover, sum(p.fact_turnover)::float8 fact_turnover
       from kam.prior_period p join kam.network n on n.client_id = p.client_id and n.id = p.network_id
      where p.client_id=$1 and p.year=$2 group by n.id, n.name order by n.name`, [ctx.clientId, y]);
  // Бренды сети — для разворота строки сети; суммы за год.
  const { rows: brands } = await ctx.db.query(
    `select p.network_id, b.id brand_id, b.name brand,
            sum(p.plan_investment)::float8 plan_investment, sum(p.fact_investment)::float8 fact_investment,
            sum(p.plan_turnover)::float8 plan_turnover, sum(p.fact_turnover)::float8 fact_turnover
       from kam.prior_period p join kam.brand b on b.client_id = p.client_id and b.id = p.brand_id
      where p.client_id=$1 and p.year=$2 group by p.network_id, b.id, b.name order by b.name`, [ctx.clientId, y]);
  // Кварталы бренда — третий уровень разворота; пропущенный квартал виден как «нет данных».
  const { rows: quarters } = await ctx.db.query(
    `select network_id, brand_id, quarter, plan_investment::float8 plan_investment, fact_investment::float8 fact_investment,
            plan_turnover::float8 plan_turnover, fact_turnover::float8 fact_turnover
       from kam.prior_period where client_id=$1 and year=$2 order by quarter`, [ctx.clientId, y]);
  // SKU бренда за год, если год загружен по SKU (v0.8.10): администратор видит, что загружено, с упаковками.
  const { rows: skus } = await ctx.db.query(
    `select p.network_id, p.brand_id, s.id sku_id, s.name sku, s.code,
            sum(p.plan_qty)::float8 plan_qty, sum(p.fact_qty)::float8 fact_qty,
            sum(p.plan_investment)::float8 plan_investment, sum(p.fact_investment)::float8 fact_investment,
            sum(p.plan_turnover)::float8 plan_turnover, sum(p.fact_turnover)::float8 fact_turnover, count(*)::int quarters
       from kam.prior_period_sku p join kam.sku s on s.client_id = p.client_id and s.id = p.sku_id
      where p.client_id=$1 and p.year=$2 group by p.network_id, p.brand_id, s.id, s.name, s.code order by s.name`, [ctx.clientId, y]);
  return { year: y, years, networks: rows, brands, quarters, skus, last_import: await lastImport(ctx, y) };
}

export async function template(ctx: Ctx, year: unknown): Promise<Buffer> {
  requirePermission(ctx, 'ADMIN');
  const y = yearOf(year);
  const { rows } = await ctx.db.query(
    `select n.name network, b.name brand, p.year, p.quarter, p.plan_investment::float8 plan_investment, p.fact_investment::float8 fact_investment,
            p.plan_turnover::float8 plan_turnover, p.fact_turnover::float8 fact_turnover
       from kam.prior_period p join kam.network n on n.client_id = p.client_id and n.id = p.network_id
       join kam.brand b on b.client_id = p.client_id and b.id = p.brand_id
      where p.client_id=$1 and p.year=$2 order by n.name, b.name, p.quarter`, [ctx.clientId, y]);
  const networks = (await ctx.db.query<{ name: string }>('select name from kam.network where client_id=$1 and not archived order by name', [ctx.clientId])).rows.map((r) => r.name);
  // ТЗ v0.3: модель «строки по SKU» — шаблон по SKU с упаковками; строки брендов посчитаются суммой.
  if ((await offerProfile(ctx.db, ctx.clientId)).rows === 'SKU') {
    const skuRows = (await ctx.db.query(
      `select n.name network, b.name brand, s.name sku, coalesce(s.code, '') code, p.year, p.quarter,
              p.plan_qty::float8 plan_qty, p.fact_qty::float8 fact_qty, p.plan_investment::float8 plan_investment, p.fact_investment::float8 fact_investment,
              p.plan_turnover::float8 plan_turnover, p.fact_turnover::float8 fact_turnover
         from kam.prior_period_sku p join kam.network n on n.client_id = p.client_id and n.id = p.network_id
         join kam.sku s on s.client_id = p.client_id and s.id = p.sku_id join kam.brand b on b.client_id = p.client_id and b.id = p.brand_id
        where p.client_id=$1 and p.year=$2 order by n.name, b.name, s.name, p.quarter`, [ctx.clientId, y])).rows;
    const skus = (await ctx.db.query<{ brand: string; name: string; code: string | null }>(
      `select b.name brand, s.name, s.code from kam.sku s join kam.brand b on b.client_id=s.client_id and b.id=s.brand_id
        where s.client_id=$1 and not s.archived and not b.archived order by b.name, s.name`, [ctx.clientId])).rows;
    return priorSkuTemplate({ year: y, rows: skuRows, networks, skus, currency: await currencyOf(ctx.db, ctx.clientId) });
  }
  const brands = (await ctx.db.query<{ name: string }>('select name from kam.brand where client_id=$1 and not archived order by name', [ctx.clientId])).rows.map((r) => r.name);
  return priorTemplate({ year: y, rows, networks, brands, currency: await currencyOf(ctx.db, ctx.clientId) });
}

/** Загрузка всё-или-ничего: при любой ошибке данные не меняются и возвращается список ошибок по строкам. */
export async function importFile(ctx: Ctx, req: FastifyRequest): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  if (!req.isMultipart()) throw new ApiError(415, 'MULTIPART_REQUIRED', tt('Не удалось загрузить файл. Выберите файл и повторите.'));
  const part = await req.file({ limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 3 } });
  if (!part) throw required('file', tt('Выберите файл.'));
  const year = yearOf((part.fields.year as { value?: unknown } | undefined)?.value);
  const buf = await part.toBuffer();
  if (part.file.truncated) throw new ApiError(413, 'FILE_TOO_LARGE', tt('Файл больше 10 МБ. Выберите файл меньшего размера.'), {}, 'file');
  const currency = await currencyOf(ctx.db, ctx.clientId);
  const bySku = await hasPriorSkuSheet(buf);
  const nets = new Map((await ctx.db.query<{ id: string; name: string }>('select id, name from kam.network where client_id=$1', [ctx.clientId])).rows.map((r) => [r.name.toLowerCase(), r.id]));
  if (bySku) return importSku(ctx, buf, year, currency, nets);
  const { rows, issues } = await parsePrior(buf, currency);
  const brands = new Map((await ctx.db.query<{ id: string; name: string }>('select id, name from kam.brand where client_id=$1', [ctx.clientId])).rows.map((r) => [r.name.toLowerCase(), r.id]));
  const seen = new Set<string>();
  const ready: { network_id: string; brand_id: string; quarter: number; vals: (number | null)[] }[] = [];
  for (const r of rows) {
    const n = nets.get(r.network.toLowerCase());
    const b = brands.get(r.brand.toLowerCase());
    if (r.network && !n) issues.push({ row: r.row, column: 'A', message: tt('Сеть «{network}» не найдена.', { network: r.network }) });
    if (r.brand && !b) issues.push({ row: r.row, column: 'B', message: tt('Бренд «{brand}» не найден.', { brand: r.brand }) });
    if (Number.isInteger(r.year) && r.year !== year) issues.push({ row: r.row, column: 'C', message: tt('Год {year} не совпадает с выбранным ({year2}).', { year: r.year, year2: year }) });
    if (!n || !b) continue;
    const k = `${n}|${b}|${r.quarter}`;
    if (seen.has(k)) issues.push({ row: r.row, column: '', message: tt('Повтор: эта сеть, бренд и квартал уже есть выше.') });
    seen.add(k);
    ready.push({ network_id: n, brand_id: b, quarter: r.quarter, vals: [r.plan_investment, r.fact_investment, r.plan_turnover, r.fact_turnover] });
  }
  if (issues.length) return importErrors(issues);
  if (!ready.length) throw invalid('file', tt('В файле нет строк с данными.'), 'EMPTY_IMPORT');
  return replaceYear(ctx, year, ready, null);
}

const importErrors = (issues: ParseIssue[]): CommandResult =>
  ({ status: 422, body: { error: { code: 'IMPORT_ERRORS', message: tt('Найдено ошибок: {issues}. Данные не изменены.', { issues: issues.length }), field: 'file', details: { issues: issues.slice(0, 200) } } } });

type SkuReady = { network_id: string; brand_id: string; sku_id: string; quarter: number; vals: (number | null)[] };

/** Загрузка по SKU (ТЗ v0.3): строки SKU сохраняются, строки брендов — их сумма; отчёт об изменениях — по брендам, как раньше. */
async function importSku(ctx: Ctx, buf: Buffer, year: number, currency: Parameters<typeof parsePriorSku>[1], nets: Map<string, string>): Promise<CommandResult> {
  const { rows, issues } = await parsePriorSku(buf, currency);
  const skus = (await ctx.db.query<{ id: string; brand_id: string; brand: string; name: string; code: string | null }>(
    'select s.id, s.brand_id, b.name brand, s.name, s.code from kam.sku s join kam.brand b on b.client_id=s.client_id and b.id=s.brand_id where s.client_id=$1', [ctx.clientId])).rows;
  const byCode = new Map(skus.filter((x) => x.code).map((x) => [x.code!.toLowerCase(), x]));
  const byName = new Map(skus.map((x) => [`${x.brand.toLowerCase()}|${x.name.toLowerCase()}`, x]));
  const seen = new Set<string>();
  const skuReady: SkuReady[] = [];
  for (const r of rows) {
    const n = nets.get(r.network.toLowerCase());
    const sku = (r.code ? byCode.get(r.code.toLowerCase()) : undefined) ?? byName.get(`${r.brand.toLowerCase()}|${r.sku.toLowerCase()}`);
    if (r.network && !n) issues.push({ row: r.row, column: 'A', message: tt('Сеть «{network}» не найдена.', { network: r.network }) });
    if ((r.sku || r.code) && !sku) issues.push({ row: r.row, column: r.code ? 'D' : 'C', message: tt('SKU «{p0}» не найден в справочнике SKU.', { p0: r.code || r.sku }) });
    if (Number.isInteger(r.year) && r.year !== year) issues.push({ row: r.row, column: 'E', message: tt('Год {year} не совпадает с выбранным ({year2}).', { year: r.year, year2: year }) });
    if (!n || !sku) continue;
    const k = `${n}|${sku.id}|${r.quarter}`;
    if (seen.has(k)) issues.push({ row: r.row, column: '', message: tt('Повтор: эта сеть, SKU и квартал уже есть выше.') });
    seen.add(k);
    skuReady.push({ network_id: n, brand_id: sku.brand_id, sku_id: sku.id, quarter: r.quarter,
      vals: [r.plan_qty, r.fact_qty, r.plan_investment, r.fact_investment, r.plan_turnover, r.fact_turnover] });
  }
  if (issues.length) return importErrors(issues);
  if (!skuReady.length) throw invalid('file', tt('В файле нет строк с данными.'), 'EMPTY_IMPORT');
  // Бренд = сумма SKU по сети и кварталу; пустое у всех SKU — пусто у бренда.
  const agg = new Map<string, { network_id: string; brand_id: string; quarter: number; vals: (number | null)[] }>();
  for (const r of skuReady) {
    const k = `${r.network_id}|${r.brand_id}|${r.quarter}`;
    const a = agg.get(k) ?? { network_id: r.network_id, brand_id: r.brand_id, quarter: r.quarter, vals: [null, null, null, null] };
    r.vals.slice(2).forEach((v, i) => { if (v !== null) a.vals[i] = Math.round(((a.vals[i] ?? 0) + v) * 100) / 100; });
    agg.set(k, a);
  }
  return replaceYear(ctx, year, [...agg.values()], skuReady);
}

async function replaceYear(ctx: Ctx, year: number, ready: { network_id: string; brand_id: string; quarter: number; vals: (number | null)[] }[], skuReady: SkuReady[] | null): Promise<CommandResult> {
  return withTx(ctx.db, async (tx: Tx) => {
    const old = (await tx.query<{ network_id: string; brand_id: string; quarter: number } & Record<Metric, string | null>>(
      `select network_id, brand_id, quarter, ${METRICS.join(', ')} from kam.prior_period where client_id=$1 and year=$2`, [ctx.clientId, year])).rows;
    const num = (v: string | number | null) => (v === null ? null : Number(v));
    const before = new Map(old.map((r) => [`${r.network_id}|${r.brand_id}|${r.quarter}`, METRICS.map((m) => num(r[m]))]));
    const after = new Map(ready.map((r) => [`${r.network_id}|${r.brand_id}|${r.quarter}`, r.vals.map((v) => num(v))]));
    const netNames = new Map((await tx.query<{ id: string; name: string }>('select id, name from kam.network where client_id=$1', [ctx.clientId])).rows.map((r) => [r.id, r.name]));
    const brandNames = new Map((await tx.query<{ id: string; name: string }>('select id, name from kam.brand where client_id=$1', [ctx.clientId])).rows.map((r) => [r.id, r.name]));
    const report = diff(year, before, after, (k) => { const [n, b] = k.split('|') as [string, string]; return { network: netNames.get(n) ?? '', brand: brandNames.get(b) ?? '' }; });
    // Первая загрузка года — сравнивать не с чем: отмечать строки и перечислять «добавленные» бессмысленно.
    if (!before.size) { report.changes = []; report.changes_total = 0; report.touched = []; }
    await tx.query('delete from kam.prior_period where client_id=$1 and year=$2', [ctx.clientId, year]);
    await tx.query(
      `insert into kam.prior_period(client_id, network_id, brand_id, year, quarter, plan_investment, fact_investment, plan_turnover, fact_turnover, loaded_by)
       select $1, x.network_id, x.brand_id, $2, x.quarter, x.v[1], x.v[2], x.v[3], x.v[4], $3
         from jsonb_to_recordset($4::jsonb) as x(network_id uuid, brand_id uuid, quarter int, v numeric[])`,
      [ctx.clientId, year, ctx.principal.userId, JSON.stringify(ready.map((r) => ({ network_id: r.network_id, brand_id: r.brand_id, quarter: r.quarter, v: r.vals })))]);
    // Загрузка по брендам заменяет и строки SKU года: иначе SKU расходились бы с брендами.
    await tx.query('delete from kam.prior_period_sku where client_id=$1 and year=$2', [ctx.clientId, year]);
    if (skuReady) {
      await tx.query(
        `insert into kam.prior_period_sku(client_id, network_id, brand_id, sku_id, year, quarter, plan_qty, fact_qty, plan_investment, fact_investment, plan_turnover, fact_turnover, loaded_by)
         select $1, x.network_id, x.brand_id, x.sku_id, $2, x.quarter, x.v[1], x.v[2], x.v[3], x.v[4], x.v[5], x.v[6], $3
           from jsonb_to_recordset($4::jsonb) as x(network_id uuid, brand_id uuid, sku_id uuid, quarter int, v numeric[])`,
        [ctx.clientId, year, ctx.principal.userId, JSON.stringify(skuReady.map((r) => ({ network_id: r.network_id, brand_id: r.brand_id, sku_id: r.sku_id, quarter: r.quarter, v: r.vals })))]);
      report.sku_rows = skuReady.length;
    }
    await audit(tx, ctx, { entityType: 'prior_period', action: 'IMPORT', before: { year, rows: before.size }, after: report });
    return { status: 200, body: report };
  });
}
