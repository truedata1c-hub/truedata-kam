// Версии предложения (ТЗ §6.2–6.3): разбивка бренд × период, ROI, обоснование, сравнение с прошлым периодом и подсветки.

import { tt } from './i18n.js';
import { campaignPriceList, normalizePositions, type PositionCell } from './offer.js';
import { normalizeOfferProfile } from './settings.js';
import { randomUUID } from 'node:crypto';
import type { Tx } from './db.js';
import { ApiError, forbidden, invalid, malformed, notFound, required, tooLong } from './errors.js';
import { type Ctx, campaignVisibility, canEditFor } from './access.js';
import { type CommandResult, audit, bumpCampaign, campaignEtag, campaignEvent, isUuid, lockCampaign } from './commands.js';
import { type Period, type Split, periodsFor, quarterShare, quartersOf, relabel, yearBack } from './periods.js';
import { thresholds, type Thresholds } from './settings.js';
import { checkTolerance, newRequiredSteps, notifyVersionChanged, type ToleranceResult } from './approval.js';

const VERSION_STAGES = ['NEGOTIATION', 'APPROVED'];
const MAX_AMOUNT = 1e12;

export const roi = (inv: number, turn: number) => (inv > 0 ? Math.round((turn / inv) * 100) / 100 : null);
const money = (v: unknown) => Math.round(Number(v) * 100) / 100;

type Q = Pick<Tx, 'query'>;

interface CampaignRow { id: string; owner_id: string | null; last_owner_id: string | null; network_id: string; stage: string; period_from: string; period_to: string; period_split: Split }

async function campaignFor(q: Q, ctx: Ctx, id: string): Promise<CampaignRow> {
  if (!isUuid(id)) throw notFound();
  const vis = campaignVisibility(ctx, 3);
  const { rows } = await q.query<CampaignRow>(
    `select c.id, c.owner_id, c.last_owner_id, c.network_id, c.stage, c.period_from, c.period_to, t.period_split
       from kam.campaign_with_owner c join kam.campaign_type t on t.client_id = c.client_id and t.id = c.type_id
      where c.client_id=$1 and c.id=$2 and ${vis.sql}`, [ctx.clientId, id, ...vis.params]);
  if (!rows[0]) throw notFound();
  return rows[0];
}

export const campaignPeriods = (c: Pick<CampaignRow, 'period_split' | 'period_from' | 'period_to'>) => periodsFor(c.period_split, c.period_from, c.period_to);

/** Сумма упаковок или null, если объём вводился в деньгах. */
const qtySum = (xs: { qty?: number | null }[]) => (xs.some((x) => typeof x.qty === 'number') ? xs.reduce((a, x) => a + (x.qty ?? 0), 0) : null);

// Создание версии -----------------------------------------------------------

export interface CellInput { brand_id: string; period_key: string; investment: number; turnover: number }

/** Проверяет и дополняет разбивку: только известные периоды и действующие бренды; у бренда заполнены все периоды. */
export async function normalizeCells(q: Q, clientId: string, periods: Period[], raw: unknown): Promise<CellInput[]> {
  if (!Array.isArray(raw)) throw invalid('cells', tt('Заполните разбивку по брендам и периодам.'));
  const keys = new Set(periods.map((p) => p.key));
  const seen = new Set<string>();
  const byBrand = new Map<string, Map<string, { investment: number; turnover: number }>>();
  for (const [i, c] of raw.entries()) {
    const cell = c as Record<string, unknown>;
    if (!isUuid(cell?.brand_id)) throw invalid('cells', tt('Строка {p0}: не указан бренд.', { p0: i + 1 }));
    if (typeof cell.period_key !== 'string' || !keys.has(cell.period_key)) throw invalid('cells', tt('Строка {p0}: период не относится к кампании.', { p0: i + 1 }), 'UNKNOWN_PERIOD');
    const id = `${cell.brand_id}|${cell.period_key}`;
    if (seen.has(id)) throw invalid('cells', tt('В разбивке один и тот же бренд и период указаны дважды. Уберите повтор.'), 'DUPLICATE_CELL');
    seen.add(id);
    const vals = { investment: 0, turnover: 0 };
    for (const k of ['investment', 'turnover'] as const) {
      const v = cell[k] === undefined || cell[k] === null || cell[k] === '' ? 0 : Number(cell[k]);
      if (!Number.isFinite(v) || v < 0 || v > MAX_AMOUNT) throw invalid('cells', tt('Суммы — неотрицательные числа не больше триллиона.'), 'INVALID_AMOUNT');
      vals[k] = money(v);
    }
    if (!byBrand.has(cell.brand_id)) byBrand.set(cell.brand_id, new Map());
    byBrand.get(cell.brand_id)!.set(cell.period_key, vals);
  }
  // Бренд без сумм в разбивку не попадает.
  for (const [b, m] of byBrand) if ([...m.values()].every((v) => !v.investment && !v.turnover)) byBrand.delete(b);
  if (!byBrand.size) throw invalid('cells', tt('Заполните инвестиции или оборот хотя бы по одному бренду.'), 'EMPTY_BREAKDOWN');
  const ids = [...byBrand.keys()];
  const { rows } = await q.query<{ id: string }>('select id from kam.brand where client_id=$1 and not archived and id = any($2::uuid[])', [clientId, ids]);
  if (rows.length !== ids.length) throw invalid('cells', tt('Бренд из разбивки удалён или в архиве. Уберите его из разбивки.'), 'UNKNOWN_BRAND');
  const out: CellInput[] = [];
  for (const [brand_id, m] of byBrand) {
    for (const p of periods) {
      const v = m.get(p.key) ?? { investment: 0, turnover: 0 };
      out.push({ brand_id, period_key: p.key, ...v });
    }
  }
  return out;
}

export async function createVersion(tx: Tx, ctx: Ctx, campaignId: string, ifMatch: string | undefined, b: Record<string, unknown>): Promise<CommandResult> {
  await lockCampaign(tx, ctx, campaignId, ifMatch);
  const c = await campaignFor(tx, ctx, campaignId);
  if (!canEditFor(ctx, c.owner_id, c.last_owner_id)) throw forbidden();
  if (!VERSION_STAGES.includes(c.stage)) throw new ApiError(409, 'STAGE_LOCKED', tt('Новую версию можно добавить на этапах «Переговоры с сетью» и «Согласовано внутри». На согласовании сначала отзовите отправку.'));
  const periods = campaignPeriods(c);
  // Профиль, с которым создана кампания (ТЗ v0.3): бренд-в-деньгах — прежний путь без изменений,
  // иначе — позиции SKU, упаковки по цене справочника кампании, инвестиции в % от планового оборота.
  const prof = (await tx.query<{ offer_profile: unknown; price_list_id: string | null }>(
    'select offer_profile, price_list_id from kam.campaign where client_id=$1 and id=$2', [ctx.clientId, campaignId])).rows[0]!;
  const profile = normalizeOfferProfile(prof.offer_profile);
  const isDefault = profile.rows === 'BRAND' && profile.volume === 'MONEY' && profile.invest === 'MONEY';
  // Справочник цен меняется только новой версией (ТЗ v0.3): выбранный в редакторе становится справочником кампании.
  const versionPriceList = profile.volume === 'QTY'
    ? (b.price_list_id === undefined || b.price_list_id === prof.price_list_id ? prof.price_list_id : await campaignPriceList(tx, ctx.clientId, profile, b.price_list_id))
    : null;
  const priceListChanged = versionPriceList !== null && versionPriceList !== prof.price_list_id;
  const cells: PositionCell[] = isDefault
    ? (await normalizeCells(tx, ctx.clientId, periods, b.cells)).map((x) => ({ ...x, sku_id: null, qty: null, price: null, invest_pct: null, volume_input: 'MONEY' as const, invest_input: 'MONEY' as const }))
    : await normalizePositions(tx, ctx.clientId, periods, b.cells, profile, versionPriceList);
  // ТЗ v0.3: чьё предложение — наше (по умолчанию) или ответ сети; хранится в версии и не меняется.
  if (b.side !== undefined && b.side !== 'OUR' && b.side !== 'NETWORK') throw invalid('side', tt('Укажите, чьё это предложение: наше или ответ сети.'));
  const side = b.side === 'NETWORK' ? 'NETWORK' : 'OUR';
  const justification = typeof b.justification === 'string' ? b.justification.trim() : '';
  const comment = typeof b.comment === 'string' ? b.comment.trim() : '';
  // Обоснование обязательно в каждой версии: цифры версии менять нельзя, поэтому «почему такие цифры» пишется вместе с ними
  // (решение Сергея 09.12.2026). В новой версии поле пустое, прошлое обоснование показано справкой (решение Сергея 09.12.2026).
  if (!justification) throw required('justification', tt('Заполните обоснование: почему такие инвестиции и оборот. Без него версию не отправить на согласование.'));
  if (justification.length > 5000) throw tooLong('justification', tt('Обоснование'), 5000);
  if (comment.length > 2000) throw tooLong('comment', tt('Комментарий'), 2000);
  const notes: [string, string][] = [];
  if (b.brand_notes !== undefined) {
    if (!b.brand_notes || typeof b.brand_notes !== 'object' || Array.isArray(b.brand_notes)) throw malformed('brand_notes');
    const brands = new Set(cells.map((x) => x.brand_id));
    for (const [k, v] of Object.entries(b.brand_notes as Record<string, unknown>)) {
      const note = typeof v === 'string' ? v.trim() : '';
      if (!note) continue;
      if (!brands.has(k)) throw invalid('brand_notes', tt('Комментарий к бренду, которого нет в разбивке.'));
      if (note.length > 1000) throw invalid('brand_notes', tt('Комментарий к бренду — не длиннее 1000 символов.'));
      notes.push([k, note]);
    }
  }
  let docs: string[] = [];
  if (b.document_ids !== undefined) {
    if (!Array.isArray(b.document_ids) || !b.document_ids.every(isUuid)) throw malformed('document_ids');
    docs = [...new Set(b.document_ids as string[])];
    const ok = await tx.query('select 1 from kam.document where client_id=$1 and campaign_id=$2 and archived_at is null and id = any($3::uuid[])', [ctx.clientId, campaignId, docs]);
    if (ok.rowCount !== docs.length) throw invalid('document_ids', tt('Документ не относится к кампании или в архиве.'));
  }
  const totalInv = money(cells.reduce((a, x) => a + x.investment, 0));
  const totalTurn = money(cells.reduce((a, x) => a + x.turnover, 0));
  const number = ((await tx.query<{ n: number }>('select coalesce(max(number),0)::int n from kam.offer_version where client_id=$1 and campaign_id=$2', [ctx.clientId, campaignId])).rows[0]!.n) + 1;
  const id = randomUUID();
  await tx.query(
    `insert into kam.offer_version(client_id, id, campaign_id, number, periods, total_investment, total_turnover, justification, comment, created_by, price_list_id, side)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [ctx.clientId, id, campaignId, number, JSON.stringify(periods), totalInv, totalTurn, justification, comment, ctx.principal.userId, versionPriceList, side]);
  // Одной вставкой: разбивка 10 брендов × 12 месяцев — 120 строк.
  await tx.query(
    `insert into kam.offer_version_cell(client_id, version_id, brand_id, period_key, investment, turnover, sku_id, qty, price, invest_pct, volume_input, invest_input)
     select $1, $2, x.brand_id, x.period_key, x.investment, x.turnover, x.sku_id, x.qty, x.price, x.invest_pct, x.volume_input, x.invest_input
       from jsonb_to_recordset($3::jsonb) as x(brand_id uuid, period_key text, investment numeric, turnover numeric,
            sku_id uuid, qty numeric, price numeric, invest_pct numeric, volume_input text, invest_input text)`,
    [ctx.clientId, id, JSON.stringify(cells)]);
  for (const [brand, note] of notes) await tx.query('insert into kam.offer_version_brand_note(client_id, version_id, brand_id, note) values ($1,$2,$3,$4)', [ctx.clientId, id, brand, note]);
  for (const d of docs) await tx.query('insert into kam.offer_version_document(client_id, version_id, document_id) values ($1,$2,$3)', [ctx.clientId, id, d]);
  // После «Согласовано внутри»: в допусках и без новых шагов маршрута этап сохраняется, иначе кампания возвращается
  // в переговоры (ТЗ §4). Пороги маршрута важнее допусков (решение Сергея 10.12.2026): маршрут считается по уже
  // записанной версии, поэтому проверка — после вставки; отказ ниже откатывает транзакцию вместе с версией.
  let stage = c.stage;
  let tolerance: ToleranceResult | null = null;
  if (c.stage === 'APPROVED') {
    const newSteps = await newRequiredSteps(tx, ctx.clientId, campaignId, id, c.owner_id ?? ctx.principal.userId);
    tolerance = await checkTolerance(tx, ctx.clientId, campaignId, totalInv, totalTurn, cells, newSteps);
    // Сброс согласования — только после подтверждения КАМа (решение Сергея 09.12.2026).
    if (!tolerance.within && b.confirm_reset !== true) throw new ApiError(409, 'APPROVAL_RESET_CONFIRM',
      tt('Изменения требуют повторного согласования версии {approved_number}: {p0}. Если сохранить версию, согласование сбросится и кампанию нужно будет отправить на согласование заново.', { approved_number: tolerance.approved_number, p0: tolerance.issues.join('; ') }),
      { issues: tolerance.issues, changes: tolerance.changes, approved_number: tolerance.approved_number, new_steps: newSteps });
  }
  if (priceListChanged) {
    const names = new Map((await tx.query<{ id: string; name: string; is_main: boolean }>('select id, name, is_main from kam.price_list where client_id=$1 and id = any($2::uuid[])',
      [ctx.clientId, [prof.price_list_id, versionPriceList].filter(Boolean)])).rows.map((r) => [r.id, r]));
    await tx.query('update kam.campaign set price_list_id=$3 where client_id=$1 and id=$2', [ctx.clientId, campaignId, versionPriceList]);
    await campaignEvent(tx, ctx, campaignId, 'PRICE_LIST_CHANGED', { payload: { number, from: names.get(prof.price_list_id ?? '')?.name ?? null,
      to: names.get(versionPriceList!)?.name ?? null, to_main: names.get(versionPriceList!)?.is_main ?? false } });
  }
  await campaignEvent(tx, ctx, campaignId, 'VERSION_CREATED', { comment: comment || null, payload: { number, total_investment: totalInv, total_turnover: totalTurn, side } });
  if (c.stage === 'APPROVED' && tolerance) {
    if (tolerance.within) await campaignEvent(tx, ctx, campaignId, 'VERSION_WITHIN_TOLERANCE', { comment: tolerance.reason, payload: { number, changes: tolerance.changes } });
    else {
      await tx.query("update kam.approval set status='SUPERSEDED' where client_id=$1 and campaign_id=$2 and status='APPROVED'", [ctx.clientId, campaignId]);
      await tx.query("update kam.campaign set stage='NEGOTIATION', stage_changed_at=now() where client_id=$1 and id=$2", [ctx.clientId, campaignId]);
      await campaignEvent(tx, ctx, campaignId, 'STAGE', { from: 'APPROVED', to: 'NEGOTIATION', comment: tolerance.reason });
      stage = 'NEGOTIATION';
    }
    await notifyVersionChanged(tx, ctx, campaignId, number, tolerance);
  }
  const rev = await bumpCampaign(tx, ctx, campaignId);
  await audit(tx, ctx, { entityType: 'version', entityId: id, action: 'CREATE', after: { campaign_id: campaignId, number, total_investment: totalInv, total_turnover: totalTurn, brands: new Set(cells.map((x) => x.brand_id)).size } });
  return { status: 201, body: { id, number, total_investment: totalInv, total_turnover: totalTurn, stage, tolerance }, etag: campaignEtag(campaignId, rev, c.owner_id) };
}

// Чтение версии ------------------------------------------------------------

interface PriorAgg { plan_investment: number | null; fact_investment: number | null; plan_turnover: number | null; fact_turnover: number | null }

function priorView(p: PriorAgg | undefined) {
  if (!p) return null;
  const fact_roi = p.fact_investment && p.fact_turnover !== null ? roi(p.fact_investment, p.fact_turnover) : null;
  const plan_roi = p.plan_investment && p.plan_turnover !== null ? roi(p.plan_investment, p.plan_turnover) : null;
  const execution = p.plan_turnover && p.fact_turnover !== null ? Math.round((p.fact_turnover / p.plan_turnover) * 1000) / 10 : null;
  return { ...p, plan_roi, fact_roi, execution_pct: execution };
}

export function highlightsFor(t: Thresholds, cur: { investment: number; turnover: number }, prior: ReturnType<typeof priorView>): string[] {
  if (!prior) return ['NO_PRIOR'];
  const h: string[] = [];
  const r = roi(cur.investment, cur.turnover);
  if (t.investment_growth_on && prior.fact_investment && cur.investment > prior.fact_investment * (1 + t.investment_growth_pct / 100)) h.push('INVESTMENT_GROWTH');
  if (!prior.fact_investment && cur.investment > 0) h.push('INVESTMENT_NEW');
  // Без оборота ROI не считается: ноль оборота значит «не введён», а не «ROI упал».
  if (t.roi_below_prior && cur.turnover > 0 && r !== null && prior.fact_roi !== null && r < prior.fact_roi * (1 - t.roi_drop_pct / 100)) h.push('ROI_BELOW_PRIOR');
  if (t.execution_below_on && prior.execution_pct !== null && prior.execution_pct < t.execution_below_pct) h.push('PRIOR_UNDERPERFORMED');
  return h;
}

/**
 * Прошлый период сети по брендам: тот же отрезок календаря годом раньше. Прошлый год хранится по кварталам; квартал,
 * который период покрывает не целиком, берётся долей по дням (v0.10.2 — циклы по четыре месяца и помесячные кампании).
 * По периодам версии (`periods`) — та же доля для каждого периода: ключ `бренд|ключ периода`.
 */
async function priorFor(q: Q, clientId: string, networkId: string, from: string, to: string, periods: Period[] = []) {
  const qs = quartersOf(yearBack(from), yearBack(to));
  if (!qs.length) return { byBrand: new Map<string, PriorAgg>(), byBrandPeriod: new Map<string, PriorAgg>(), label: '' };
  const { rows } = await q.query<{ brand_id: string; year: number; quarter: number } & Record<keyof PriorAgg, string | null>>(
    `select brand_id, year, quarter, plan_investment, fact_investment, plan_turnover, fact_turnover from kam.prior_period
      where client_id=$1 and network_id=$2 and (year, quarter) in (select * from unnest($3::int[], $4::int[]))`,
    [clientId, networkId, qs.map((x) => x.year), qs.map((x) => x.quarter)]);
  const add = (m: Map<string, PriorAgg>, k: string, r: (typeof rows)[number], w: number) => {
    if (w <= 0) return;
    const cur = m.get(k) ?? { plan_investment: null, fact_investment: null, plan_turnover: null, fact_turnover: null };
    for (const f of ['plan_investment', 'fact_investment', 'plan_turnover', 'fact_turnover'] as const) {
      if (r[f] !== null) cur[f] = money((cur[f] ?? 0) + Number(r[f]) * w);
    }
    m.set(k, cur);
  };
  const byBrand = new Map<string, PriorAgg>();
  const byBrandPeriod = new Map<string, PriorAgg>();
  const back = periods.map((p) => ({ key: p.key, from: yearBack(p.from), to: yearBack(p.to) }));
  for (const r of rows) {
    const w = quarterShare(r.year, r.quarter, yearBack(from), yearBack(to));
    add(byBrand, r.brand_id, r, w);
    add(byBrand, '*', r, w);
    for (const p of back) add(byBrandPeriod, `${r.brand_id}|${p.key}`, r, quarterShare(r.year, r.quarter, p.from, p.to));
  }
  const years = [...new Set(qs.map((x) => x.year))];
  return { byBrand, byBrandPeriod, label: years.length === 1 ? `${years[0]}` : `${years[0]}–${years[years.length - 1]}` };
}

/** Прошлый год по SKU (ТЗ v0.3): деньги и упаковки за тот же отрезок годом раньше; выполнение — в упаковках, если есть план и факт в упаковках. */
type PriorSkuView = ReturnType<typeof priorView> & { plan_qty: number | null; fact_qty: number | null; execution_qty_pct: number | null; brand_id?: string; name?: string };
type PriorSkuRow = { sku_id: string; brand_id: string; name: string; year: number; quarter: number; plan_qty: number | null; fact_qty: number | null } & PriorAgg;
async function priorSkuRows(q: Q, clientId: string, networkId: string, from: string, to: string): Promise<PriorSkuRow[]> {
  const qs = quartersOf(yearBack(from), yearBack(to));
  if (!qs.length) return [];
  return (await q.query<PriorSkuRow>(
    `select p.sku_id, p.brand_id, s.name, p.year, p.quarter, sum(p.plan_qty)::float8 plan_qty, sum(p.fact_qty)::float8 fact_qty,
            sum(p.plan_investment)::float8 plan_investment, sum(p.fact_investment)::float8 fact_investment,
            sum(p.plan_turnover)::float8 plan_turnover, sum(p.fact_turnover)::float8 fact_turnover
       from kam.prior_period_sku p join kam.sku s on s.client_id = p.client_id and s.id = p.sku_id
      where p.client_id=$1 and p.network_id=$2 and (p.year, p.quarter) in (select * from unnest($3::int[], $4::int[]))
      group by p.sku_id, p.brand_id, s.name, p.year, p.quarter`, [clientId, networkId, qs.map((x) => x.year), qs.map((x) => x.quarter)])).rows;
}
/** Сумма кварталов SKU с долей покрытия отрезка [from, to] прошлого года. Упаковки — целые. */
function skuShare(rows: PriorSkuRow[], from: string, to: string): Map<string, PriorSkuView> {
  type Acc = { brand_id: string; name: string; v: Record<'plan_qty' | 'fact_qty' | keyof PriorAgg, number | null> };
  const acc = new Map<string, Acc>();
  for (const r of rows) {
    const w = quarterShare(r.year, r.quarter, from, to);
    if (w <= 0) continue;
    const a = acc.get(r.sku_id) ?? { brand_id: r.brand_id, name: r.name, v: { plan_qty: null, fact_qty: null, plan_investment: null, fact_investment: null, plan_turnover: null, fact_turnover: null } };
    for (const f of ['plan_qty', 'fact_qty', 'plan_investment', 'fact_investment', 'plan_turnover', 'fact_turnover'] as const) {
      if (r[f] !== null) a.v[f] = (a.v[f] ?? 0) + Number(r[f]) * w;
    }
    acc.set(r.sku_id, a);
  }
  const out = new Map<string, PriorSkuView>();
  for (const [id, a] of acc) {
    const m = (x: number | null) => (x === null ? null : money(x));
    const qty = (x: number | null) => (x === null ? null : Math.round(x));
    const agg = { plan_investment: m(a.v.plan_investment), fact_investment: m(a.v.fact_investment), plan_turnover: m(a.v.plan_turnover), fact_turnover: m(a.v.fact_turnover) };
    const plan_qty = qty(a.v.plan_qty), fact_qty = qty(a.v.fact_qty);
    out.set(id, { ...priorView(agg)!, brand_id: a.brand_id, name: a.name, plan_qty, fact_qty,
      // Выполнение — по долям до округления упаковок: доля не меняет процент квартала.
      execution_qty_pct: a.v.plan_qty && a.v.fact_qty !== null ? Math.round((a.v.fact_qty / a.v.plan_qty) * 1000) / 10 : null });
  }
  return out;
}
async function priorSkuFor(q: Q, clientId: string, networkId: string, from: string, to: string): Promise<Map<string, PriorSkuView>> {
  return skuShare(await priorSkuRows(q, clientId, networkId, from, to), yearBack(from), yearBack(to));
}

/** Прошлый год по SKU по периодам версии (v0.9.3, v0.10.2 — любые периоды): факт периода под каждой ячейкой SKU при «Сравнить с: факт».
 *  Ключ — ключ периода версии. */
async function priorSkuPeriods(q: Q, clientId: string, networkId: string, from: string, to: string, periods: Period[]): Promise<Map<string, Map<string, PriorSkuView>>> {
  const rows = await priorSkuRows(q, clientId, networkId, from, to);
  return new Map(periods.map((p) => [p.key, skuShare(rows, yearBack(p.from), yearBack(p.to))]));
}

function missingSkus(priorSku: Map<string, PriorSkuView>, brandId: string, shown: Map<string, unknown>) {
  if (!shown.size) return null;
  const list = [...priorSku.entries()].filter(([id, p]) => p.brand_id === brandId && !shown.has(id)).map(([, p]) => p);
  if (!list.length) return null;
  const sum = (f: (p: PriorSkuView) => number | null) => {
    const v = list.map(f).filter((x): x is number => x !== null);
    return v.length ? Math.round(v.reduce((a, x) => a + x, 0) * 100) / 100 : null;
  };
  const agg = { plan_investment: sum((p) => p.plan_investment), fact_investment: sum((p) => p.fact_investment),
    plan_turnover: sum((p) => p.plan_turnover), fact_turnover: sum((p) => p.fact_turnover) };
  const plan_qty = sum((p) => p.plan_qty), fact_qty = sum((p) => p.fact_qty);
  return { count: list.length, names: list.map((p) => p.name ?? '').sort((a, b) => a.localeCompare(b, 'ru')),
    prior: { ...priorView(agg)!, plan_qty, fact_qty, execution_qty_pct: plan_qty && fact_qty !== null ? Math.round((fact_qty / plan_qty) * 1000) / 10 : null } };
}

/** Бренд-менеджер (область «свои бренды», без права вести кампанию) видит свои бренды подробно, остальные — итогом. */
async function brandLimit(q: Q, ctx: Ctx, ownerId: string | null): Promise<Set<string> | null> {
  const s = ctx.access.scopes;
  if (!s.has('BRANDS') || s.has('ALL') || s.has('SUBORDINATES') || canEditFor(ctx, ownerId)) return null;
  const { rows } = await q.query<{ brand_id: string }>('select brand_id from kam.user_brand where client_id=$1 and user_id=$2', [ctx.clientId, ctx.principal.userId]);
  return new Set(rows.map((r) => r.brand_id));
}

export async function listVersions(ctx: Ctx, campaignId: string) {
  const c = await campaignFor(ctx.db, ctx, campaignId);
  const { rows } = await ctx.db.query<{ number: number; investment: number; turnover: number; brand_ids: string[] } & Record<string, unknown>>(
    `select v.number, v.created_at, u.display_name author, v.total_investment::float8 investment, v.total_turnover::float8 turnover, v.comment, v.side,
            (select count(*)::int from kam.offer_version_document d where d.client_id = v.client_id and d.version_id = v.id) documents,
            array(select distinct x.brand_id from kam.offer_version_cell x where x.client_id = v.client_id and x.version_id = v.id) brand_ids
       from kam.offer_version v join kam.employee_profile u on u.client_id = v.client_id and u.id = v.created_by
      where v.client_id=$1 and v.campaign_id=$2 order by v.number desc`, [ctx.clientId, campaignId]);
  const ids = [...new Set(rows.flatMap((r) => r.brand_ids))];
  const names = new Map((await ctx.db.query<{ id: string; name: string }>('select id, name from kam.brand where client_id=$1 and id = any($2::uuid[])', [ctx.clientId, ids])).rows.map((b) => [b.id, b.name]));
  const limit = await brandLimit(ctx.db, ctx, c.owner_id);
  const pct = (a: number, b: number) => (b > 0 ? Math.round(((a - b) / b) * 1000) / 10 : null);
  // «Что изменилось» считается относительно предыдущей версии: суммы, ROI, добавленные и убранные бренды
  // (чужие для бренд-менеджера — числом, без названий). Комментарий КАМа — отдельно (решение Сергея 09.12.2026).
  return rows.map((r, i) => {
    const prev = rows[i + 1];
    let changes = null;
    if (prev) {
      const was = new Set(prev.brand_ids), now = new Set(r.brand_ids);
      const added = r.brand_ids.filter((b) => !was.has(b)), removed = prev.brand_ids.filter((b) => !now.has(b));
      const named = (list: string[]) => list.filter((b) => !limit || limit.has(b)).map((b) => names.get(b) ?? '—').sort((a, b) => a.localeCompare(b, 'ru'));
      changes = {
        investment_pct: pct(r.investment, prev.investment), turnover_pct: pct(r.turnover, prev.turnover),
        // Без оборота ROI не считается (как в карточке).
        roi_from: prev.turnover > 0 ? roi(prev.investment, prev.turnover) : null, roi_to: r.turnover > 0 ? roi(r.investment, r.turnover) : null,
        added: named(added), removed: named(removed),
        hidden_added: added.length - named(added).length, hidden_removed: removed.length - named(removed).length,
      };
    }
    const { brand_ids, ...rest } = r;
    return { ...rest, brands: brand_ids.length, roi: roi(r.investment, r.turnover), first: !prev, changes };
  });
}

export async function getVersion(ctx: Ctx, campaignId: string, numberParam: string) {
  const c = await campaignFor(ctx.db, ctx, campaignId);
  const latest = (await ctx.db.query<{ n: number | null }>('select max(number) n from kam.offer_version where client_id=$1 and campaign_id=$2', [ctx.clientId, campaignId])).rows[0]!.n;
  if (!latest) throw notFound();
  const number = numberParam === 'current' ? latest : Number(numberParam);
  if (!Number.isInteger(number) || number < 1) throw notFound();
  const v = (await ctx.db.query<{ id: string; number: number; periods: Period[]; justification: string; comment: string; created_at: string; author: string; side: string }>(
    `select v.id, v.number, v.periods, v.justification, v.comment, v.created_at, u.display_name author, v.side
       from kam.offer_version v join kam.employee_profile u on u.client_id = v.client_id and u.id = v.created_by where v.client_id=$1 and v.campaign_id=$2 and v.number=$3`,
    [ctx.clientId, campaignId, number])).rows[0];
  if (!v) throw notFound();
  v.periods = relabel(v.periods);
  type CellRow = { brand_id: string; name: string; period_key: string; investment: number; turnover: number;
    sku_id: string | null; sku_name: string | null; sku_code: string | null; qty: number | null; price: number | null; invest_pct: number | null };
  const cellsOf = async (versionId: string) => (await ctx.db.query<CellRow>(
    `select x.brand_id, b.name, x.period_key, x.investment::float8 investment, x.turnover::float8 turnover,
            x.sku_id, s.name sku_name, s.code sku_code, x.qty::float8 qty, x.price::float8 price, x.invest_pct::float8 invest_pct
       from kam.offer_version_cell x join kam.brand b on b.client_id = x.client_id and b.id = x.brand_id
       left join kam.sku s on s.client_id = x.client_id and s.id = x.sku_id
      where x.client_id=$1 and x.version_id=$2 order by b.name, s.name`, [ctx.clientId, versionId])).rows;
  const cells = await cellsOf(v.id);
  const prev = number > 1 ? (await ctx.db.query<{ id: string }>('select id from kam.offer_version where client_id=$1 and campaign_id=$2 and number=$3', [ctx.clientId, campaignId, number - 1])).rows[0] : undefined;
  const prevCells = prev ? await cellsOf(prev.id) : [];
  const notes = new Map((await ctx.db.query<{ brand_id: string; note: string }>('select brand_id, note from kam.offer_version_brand_note where client_id=$1 and version_id=$2', [ctx.clientId, v.id])).rows.map((r) => [r.brand_id, r.note]));
  const { rows: documents } = await ctx.db.query(
    `select d.id, d.kind, d.file_name, d.archived_at from kam.offer_version_document vd join kam.document d on d.client_id = vd.client_id and d.id = vd.document_id
      where vd.client_id=$1 and vd.version_id=$2 order by d.file_name`, [ctx.clientId, v.id]);
  // Дополнение (ТЗ v0.3, этап 4; решение Сергея 11.12.2026): с прошлым годом сравнивается базовая вместе с дополнением —
  // за период базовой. Строки показывают цифры дополнения, сравнение и предупреждения — по сумме.
  const addsTo = (await ctx.db.query<{ id: string; number: number; period_from: string; period_to: string }>(
    `select b.id, b.number, b.period_from::text period_from, b.period_to::text period_to from kam.campaign x
       join kam.campaign_type t on t.client_id = x.client_id and t.id = x.type_id and t.link_mode = 'ADDS'
       join kam.campaign b on b.client_id = x.client_id and b.id = x.base_campaign_id
      where x.client_id=$1 and x.id=$2`, [ctx.clientId, campaignId])).rows[0] ?? null;
  const baseCells = addsTo ? await (async () => {
    const bv = (await ctx.db.query<{ id: string }>('select id from kam.offer_version where client_id=$1 and campaign_id=$2 order by number desc limit 1', [ctx.clientId, addsTo.id])).rows[0];
    return bv ? cellsOf(bv.id) : [];
  })() : [];
  const priorFrom = addsTo && addsTo.period_from < c.period_from ? addsTo.period_from : c.period_from;
  const priorTo = addsTo && addsTo.period_to > c.period_to ? addsTo.period_to : c.period_to;
  const prior = await priorFor(ctx.db, ctx.clientId, c.network_id, priorFrom, priorTo, v.periods);
  const priorSku = cells.some((x) => x.sku_id) && !addsTo ? await priorSkuFor(ctx.db, ctx.clientId, c.network_id, c.period_from, c.period_to) : new Map<string, PriorSkuView>();
  const t = await thresholds(ctx.db, ctx.clientId);
  const limit = await brandLimit(ctx.db, ctx, c.owner_id);
  // Факт прошлого года под ячейками периодов — у любой разбивки (v0.10.2); у дополнения сравнение идёт по сумме с базовой.
  const quarterly = !addsTo;
  const priorSkuQ = quarterly && priorSku.size ? await priorSkuPeriods(ctx.db, ctx.clientId, c.network_id, c.period_from, c.period_to, v.periods) : new Map<string, Map<string, PriorSkuView>>();

  // Строки брендов; при ограничении по брендам чужие бренды сворачиваются в одну строку «Прочие бренды».
  type SkuRow = { sku_id: string; name: string; code: string | null; price: number | null; cells: Record<string, { investment: number; turnover: number; qty: number | null; invest_pct: number | null }> };
  type Row = { brand_id: string | null; name: string; cells: Record<string, { investment: number; turnover: number; qty?: number }>; note: string | null; prior: PriorAgg | undefined; previous: { investment: number; turnover: number } | null; skus: Map<string, SkuRow> };
  const rows = new Map<string, Row>();
  const keyOf = (brandId: string) => (limit && !limit.has(brandId) ? '__other' : brandId);
  for (const x of cells) {
    const k = keyOf(x.brand_id);
    if (!rows.has(k)) rows.set(k, { brand_id: k === '__other' ? null : x.brand_id, name: k === '__other' ? tt('Прочие бренды') : x.name, cells: {}, note: k === '__other' ? null : notes.get(x.brand_id) ?? null, prior: undefined, previous: null, skus: new Map() });
    const r = rows.get(k)!;
    const cell = r.cells[x.period_key] ?? { investment: 0, turnover: 0 };
    cell.investment = money(cell.investment + x.investment);
    cell.turnover = money(cell.turnover + x.turnover);
    if (x.qty !== null) cell.qty = (cell.qty ?? 0) + x.qty;
    r.cells[x.period_key] = cell;
    // Разбивка бренда по SKU (ТЗ v0.3): строки SKU внутри бренда; у «Прочих брендов» не раскрываем.
    if (x.sku_id && k !== '__other') {
      if (!r.skus.has(x.sku_id)) r.skus.set(x.sku_id, { sku_id: x.sku_id, name: x.sku_name ?? '', code: x.sku_code, price: x.price, cells: {} });
      r.skus.get(x.sku_id)!.cells[x.period_key] = { investment: x.investment, turnover: x.turnover, qty: x.qty, invest_pct: x.invest_pct };
    }
  }
  const priorByKey = new Map<string, PriorAgg>();
  for (const [brandId, agg] of prior.byBrand) {
    if (brandId === '*') continue;
    const k = keyOf(brandId);
    const cur = priorByKey.get(k) ?? { plan_investment: null, fact_investment: null, plan_turnover: null, fact_turnover: null };
    for (const f of ['plan_investment', 'fact_investment', 'plan_turnover', 'fact_turnover'] as const) if (agg[f] !== null) cur[f] = money((cur[f] ?? 0) + agg[f]!);
    priorByKey.set(k, cur);
  }
  const prevByKey = new Map<string, { investment: number; turnover: number }>();
  for (const x of prevCells) {
    const k = keyOf(x.brand_id);
    const cur = prevByKey.get(k) ?? { investment: 0, turnover: 0 };
    prevByKey.set(k, { investment: money(cur.investment + x.investment), turnover: money(cur.turnover + x.turnover) });
  }
  const baseByKey = new Map<string, { investment: number; turnover: number }>();
  for (const x of baseCells) {
    const k = keyOf(x.brand_id);
    const a = baseByKey.get(k) ?? { investment: 0, turnover: 0 };
    baseByKey.set(k, { investment: money(a.investment + x.investment), turnover: money(a.turnover + x.turnover) });
  }
  const brandRows = [...rows.entries()].map(([k, r]) => {
    const inv = money(Object.values(r.cells).reduce((a, x) => a + x.investment, 0));
    const turn = money(Object.values(r.cells).reduce((a, x) => a + x.turnover, 0));
    const pv = priorView(priorByKey.get(k));
    const periodPrior = quarterly && k !== '__other'
      ? Object.fromEntries(v.periods.map((p) => [p.key, priorView(prior.byBrandPeriod.get(`${k}|${p.key}`))]))
      : null;
    const baseAmt = addsTo ? baseByKey.get(k) ?? { investment: 0, turnover: 0 } : null;
    const cmp = baseAmt ? { investment: money(inv + baseAmt.investment), turnover: money(turn + baseAmt.turnover) } : null;
    return {
      brand_id: r.brand_id, name: r.name, note: r.note, cells: r.cells, compare: cmp,
      total: { investment: inv, turnover: turn, roi: roi(inv, turn), qty: qtySum(Object.values(r.cells)) },
      skus: [...r.skus.values()].map((x) => {
        const si = money(Object.values(x.cells).reduce((a, c) => a + c.investment, 0)), st = money(Object.values(x.cells).reduce((a, c) => a + c.turnover, 0));
        return { ...x, prior: priorSku.get(x.sku_id) ?? null,
          period_prior: quarterly ? Object.fromEntries(v.periods.map((p) => [p.key, priorSkuQ.get(p.key)?.get(x.sku_id) ?? null])) : null,
          total: { investment: si, turnover: st, roi: roi(si, st), qty: qtySum(Object.values(x.cells)), invest_pct: st ? Math.round(si / st * 10000) / 100 : null } };
      }),
      // SKU бренда с фактом прошлого года, которых нет в версии (v0.8.10): без этой строки факт бренда (сумма всех его SKU)
      // не сходится со строками SKU — как «Нет в предложении» для брендов.
      missing_skus: (() => {
        const m = missingSkus(priorSku, k, r.skus);
        return m && quarterly ? { ...m, period_prior: Object.fromEntries(v.periods.map((p) => [p.key, missingSkus(priorSkuQ.get(p.key) ?? new Map(), k, r.skus)?.prior ?? null])) } : m;
      })(),
      previous: prevByKey.get(k) ?? null,
      prior: pv, period_prior: periodPrior,
      highlights: k === '__other' ? [] : highlightsFor(t, cmp ?? { investment: inv, turnover: turn }, pv),
    };
  }).sort((a, b) => (a.brand_id === null ? 1 : b.brand_id === null ? -1 : b.total.investment - a.total.investment));
  const inv = money(cells.reduce((a, x) => a + x.investment, 0));
  const turn = money(cells.reduce((a, x) => a + x.turnover, 0));
  const totalPrior = priorView(prior.byBrand.get('*'));
  // Бренды с фактом прошлого года, которых нет в версии: без этой строки итог факта не сходится со строками таблицы
  // (итог — по всем брендам сети, строки — только по брендам предложения).
  // Считаем по брендам, а не по строкам: у бренд-менеджера чужие бренды свёрнуты в «Прочие», их имена не раскрываем.
  const missingIds = [...prior.byBrand.keys()].filter((id) => id !== '*' && !rows.has(keyOf(id)));
  let missing: { count: number; names: string[]; prior: ReturnType<typeof priorView>; period_prior: Record<string, ReturnType<typeof priorView>> | null } | null = null;
  if (missingIds.length) {
    const sum = (aggs: (PriorAgg | undefined)[]) => {
      const out: PriorAgg = { plan_investment: null, fact_investment: null, plan_turnover: null, fact_turnover: null };
      for (const a of aggs) if (a) for (const f of ['plan_investment', 'fact_investment', 'plan_turnover', 'fact_turnover'] as const) if (a[f] !== null) out[f] = money((out[f] ?? 0) + a[f]!);
      return out;
    };
    const named = missingIds.filter((id) => keyOf(id) !== '__other');
    const { rows: names } = named.length ? await ctx.db.query<{ name: string }>('select name from kam.brand where client_id=$1 and id = any($2::uuid[]) order by name', [ctx.clientId, named]) : { rows: [] as { name: string }[] };
    if (named.length < missingIds.length) names.push({ name: tt('прочие ({p0})', { p0: missingIds.length - named.length }) });
    missing = {
      count: missingIds.length, names: names.map((n) => n.name),
      prior: priorView(sum(missingIds.map((k) => prior.byBrand.get(k)))),
      period_prior: quarterly ? Object.fromEntries(v.periods.map((p) => [p.key, priorView(sum(missingIds.map((k) => prior.byBrandPeriod.get(`${k}|${p.key}`))))])) : null,
    };
  }
  const totalCmp = addsTo ? { investment: money(inv + baseCells.reduce((a, x) => a + x.investment, 0)), turnover: money(turn + baseCells.reduce((a, x) => a + x.turnover, 0)) } : null;
  if (missing && addsTo) {
    const ids = new Set(missingIds);
    const m = baseCells.filter((x) => ids.has(x.brand_id));
    (missing as Record<string, unknown>).compare = { investment: money(m.reduce((a, x) => a + x.investment, 0)), turnover: money(m.reduce((a, x) => a + x.turnover, 0)) };
  }
  const prevTotal = prev ? { investment: money(prevCells.reduce((a, x) => a + x.investment, 0)), turnover: money(prevCells.reduce((a, x) => a + x.turnover, 0)) } : null;
  // Профиль кампании и справочник цен версии (ТЗ v0.3): что вводилось и по каким ценам посчитано.
  const meta = (await ctx.db.query<{ offer_profile: unknown; price_list_id: string | null; price_list: string | null; is_main: boolean | null }>(
    `select c.offer_profile, v.price_list_id, p.name price_list, p.is_main from kam.campaign c
       join kam.offer_version v on v.client_id = c.client_id and v.campaign_id = c.id and v.id = $3
       left join kam.price_list p on p.client_id = v.client_id and p.id = v.price_list_id
      where c.client_id=$1 and c.id=$2`, [ctx.clientId, campaignId, v.id])).rows[0];
  return {
    profile: normalizeOfferProfile(meta?.offer_profile),
    price_list: meta?.price_list_id ? { id: meta.price_list_id, name: meta.price_list, is_main: Boolean(meta.is_main) } : null,
    number: v.number, latest, created_at: v.created_at, author: v.author, periods: v.periods, side: v.side,
    justification: v.justification, comment: v.comment, documents,
    brands: brandRows,
    totals: { investment: inv, turnover: turn, roi: roi(inv, turn), qty: qtySum(cells), previous: prevTotal, prior: totalPrior, compare: totalCmp,
      highlights: highlightsFor(t, totalCmp ?? { investment: inv, turnover: turn }, totalPrior) },
    compare_with: addsTo ? { number: addsTo.number } : null,
    prior_missing: missing,
    prior_label: prior.label, thresholds: t, brand_limited: Boolean(limit),
  };
}

/** Текущие периоды кампании и данные для редактора новой версии: последняя версия как основа. */
export async function versionDraft(ctx: Ctx, campaignId: string, priceListId?: string) {
  const c = await campaignFor(ctx.db, ctx, campaignId);
  const periods = campaignPeriods(c);
  const latest = (await ctx.db.query<{ id: string; number: number; justification: string }>('select id, number, justification from kam.offer_version where client_id=$1 and campaign_id=$2 order by number desc limit 1', [ctx.clientId, campaignId])).rows[0];
  const cells = latest ? (await ctx.db.query<{ brand_id: string; period_key: string; investment: number; turnover: number; sku_id: string | null; qty: number | null; invest_pct: number | null }>(
    'select brand_id, period_key, investment::float8 investment, turnover::float8 turnover, sku_id, qty::float8 qty, invest_pct::float8 invest_pct from kam.offer_version_cell where client_id=$1 and version_id=$2', [ctx.clientId, latest.id])).rows
    .filter((x) => periods.some((p) => p.key === x.period_key)) : [];
  const prior = await priorFor(ctx.db, ctx.clientId, c.network_id, c.period_from, c.period_to, periods);
  const priorBrands = Object.fromEntries([...prior.byBrand.entries()].filter(([k]) => k !== '*').map(([k, v]) => [k, priorView(v)]));
  // Бренды в архиве не подставляются ни из текущей версии, ни из данных прошлого года: сохранить версию с ними нельзя.
  // Их имена отдаём отдельно — редактор показывает, что именно не подставлено и почему.
  const candidates = [...new Set([...cells.map((x) => x.brand_id), ...Object.keys(priorBrands)])];
  const { rows: archived } = candidates.length ? await ctx.db.query<{ id: string; name: string; from_version: boolean }>(
    'select id, name, id = any($3::uuid[]) from_version from kam.brand where client_id=$1 and archived and id = any($2::uuid[]) order by name',
    [ctx.clientId, candidates, cells.map((x) => x.brand_id)]) : { rows: [] };
  const skip = new Set(archived.map((b) => b.id));
  // Профиль кампании, справочник цен и цены SKU (ТЗ v0.3): редактор показывает оборот и инвестиции, посчитанные так же, как на сервере.
  const meta = (await ctx.db.query<{ offer_profile: unknown; price_list_id: string | null; price_list: string | null; is_main: boolean | null }>(
    `select c.offer_profile, c.price_list_id, p.name price_list, p.is_main from kam.campaign c
       left join kam.price_list p on p.client_id = c.client_id and p.id = c.price_list_id where c.client_id=$1 and c.id=$2`, [ctx.clientId, campaignId])).rows[0];
  const profile = normalizeOfferProfile(meta?.offer_profile);
  // Предпросмотр другого справочника цен в редакторе: цены SKU по нему; сохранится он только новой версией.
  let list = meta?.price_list_id ? { id: meta.price_list_id, name: meta.price_list, is_main: Boolean(meta.is_main) } : null;
  if (profile.volume === 'QTY' && priceListId && priceListId !== list?.id) {
    if (!isUuid(priceListId)) throw invalid('price_list_id', tt('Выберите справочник цен.'));
    const other = (await ctx.db.query<{ id: string; name: string; is_main: boolean }>('select id, name, is_main from kam.price_list where client_id=$1 and id=$2 and not archived', [ctx.clientId, priceListId])).rows[0];
    if (!other) throw invalid('price_list_id', tt('Справочник цен удалён или в архиве. Выберите другой.'));
    list = other;
  }
  const priceLists = profile.volume === 'QTY'
    ? (await ctx.db.query<{ id: string; name: string; is_main: boolean }>('select id, name, is_main from kam.price_list where client_id=$1 and not archived order by not is_main, name', [ctx.clientId])).rows
    : [];
  const skus = profile.rows === 'SKU' ? (await ctx.db.query<{ id: string; brand_id: string; brand: string; code: string | null; name: string; price: number | null }>(
    `select s.id, s.brand_id, b.name brand, s.code, s.name, i.price::float8 price
       from kam.sku s join kam.brand b on b.client_id = s.client_id and b.id = s.brand_id
       left join kam.price_list_item i on i.client_id = s.client_id and i.price_list_id = $2 and i.sku_id = s.id
      where s.client_id=$1 and not s.archived and not b.archived order by b.name, s.name`, [ctx.clientId, list?.id ?? null])).rows : [];
  const priorSku = profile.rows === 'SKU' ? Object.fromEntries(await priorSkuFor(ctx.db, ctx.clientId, c.network_id, c.period_from, c.period_to)) : {};
  return {
    profile, skus, price_list: list, price_lists: priceLists, campaign_price_list_id: meta?.price_list_id ?? null, prior_sku: priorSku,
    periods, base_number: latest?.number ?? null, cells: cells.filter((x) => !skip.has(x.brand_id)), justification: latest?.justification ?? '',
    prior: Object.fromEntries(Object.entries(priorBrands).filter(([k]) => !skip.has(k))), prior_label: prior.label,
    archived_brands: archived, thresholds: await thresholds(ctx.db, ctx.clientId),
    // Факт прошлого года по периодам — для «Распределить итог» (раскладка как в прошлом году); с v0.10.2 у любой разбивки.
    prior_periods: periods.length > 1
      ? Object.fromEntries(Object.keys(priorBrands).filter((k) => !skip.has(k)).map((k) => [k, Object.fromEntries(periods.map((p) => {
        const q = prior.byBrandPeriod.get(`${k}|${p.key}`);
        return [p.key, { investment: q?.fact_investment ?? 0, turnover: q?.fact_turnover ?? 0 }];
      }))]))
      : null,
  };
}

/** Итоги версии и прошлого периода для условий маршрута (ТЗ §5). */
export async function versionMetrics(q: Q, clientId: string, c: { network_id: string; period_from: string; period_to: string }, versionId: string) {
  const v = (await q.query<{ number: number; investment: number; turnover: number; justification: string }>(
    'select number, total_investment::float8 investment, total_turnover::float8 turnover, justification from kam.offer_version where client_id=$1 and id=$2', [clientId, versionId])).rows[0];
  if (!v) throw notFound();
  const { rows } = await q.query<{ brand_id: string }>(
    'select distinct brand_id from kam.offer_version_cell where client_id=$1 and version_id=$2 and (investment > 0 or turnover > 0)', [clientId, versionId]);
  const prior = priorView((await priorFor(q, clientId, c.network_id, c.period_from, c.period_to)).byBrand.get('*'));
  return {
    number: v.number, investment: v.investment, turnover: v.turnover, roi: roi(v.investment, v.turnover), justification: v.justification,
    brand_ids: rows.map((r) => r.brand_id),
    prior_fact_investment: prior?.fact_investment ?? null, prior_fact_roi: prior?.fact_roi ?? null,
  };
}
export type VersionMetrics = Awaited<ReturnType<typeof versionMetrics>>;

// Сравнение версий (ТЗ v0.3, этап 3) ------------------------------------------------

type Measure = { investment: number; turnover: number; qty: number | null; invest_pct: number | null };
const measureOf = (inv: number, turn: number, qty: number | null): Measure =>
  ({ investment: money(inv), turnover: money(turn), qty, invest_pct: turn > 0 ? Math.round((inv / turn) * 10000) / 100 : null });

/**
 * Одна таблица вместо переходов между версиями: строки — бренды (и SKU внутри), колонки — прошлый год и все версии по порядку.
 * Меры в каждой ячейке — деньги, упаковки (если вводились) и процент инвестиций; что показывать, решает интерфейс по профилю.
 */
export async function versionCompare(ctx: Ctx, campaignId: string) {
  const c = await campaignFor(ctx.db, ctx, campaignId);
  const { rows: versions } = await ctx.db.query<{ id: string; number: number; side: string; created_at: string; author: string; investment: number; turnover: number; price_list: string | null }>(
    `select v.id, v.number, v.side, v.created_at, u.display_name author, v.total_investment::float8 investment, v.total_turnover::float8 turnover, p.name price_list
       from kam.offer_version v join kam.employee_profile u on u.client_id = v.client_id and u.id = v.created_by
       left join kam.price_list p on p.client_id = v.client_id and p.id = v.price_list_id
      where v.client_id=$1 and v.campaign_id=$2 order by v.number`, [ctx.clientId, campaignId]);
  const { rows: cells } = await ctx.db.query<{ number: number; brand_id: string; brand: string; sku_id: string | null; sku: string | null; code: string | null; price: number | null; investment: number; turnover: number; qty: number | null }>(
    `select v.number, x.brand_id, b.name brand, x.sku_id, s.name sku, s.code, x.price::float8 price,
            sum(x.investment)::float8 investment, sum(x.turnover)::float8 turnover, sum(x.qty)::float8 qty
       from kam.offer_version_cell x join kam.offer_version v on v.client_id = x.client_id and v.id = x.version_id
       join kam.brand b on b.client_id = x.client_id and b.id = x.brand_id
       left join kam.sku s on s.client_id = x.client_id and s.id = x.sku_id
      where x.client_id=$1 and v.campaign_id=$2
      group by v.number, x.brand_id, b.name, x.sku_id, s.name, s.code, x.price`, [ctx.clientId, campaignId]);
  const limit = await brandLimit(ctx.db, ctx, c.owner_id);
  const prior = await priorFor(ctx.db, ctx.clientId, c.network_id, c.period_from, c.period_to);
  const priorSku = cells.some((x) => x.sku_id) ? await priorSkuFor(ctx.db, ctx.clientId, c.network_id, c.period_from, c.period_to) : new Map<string, PriorSkuView>();
  type Acc = { inv: number; turn: number; qty: number | null };
  type SkuRow = { sku_id: string; name: string; code: string | null; price: number | null; by: Map<number, Acc> };
  type BrandRow = { brand_id: string | null; name: string; by: Map<number, Acc>; skus: Map<string, SkuRow> };
  const add = (m: Map<number, Acc>, n: number, x: { investment: number; turnover: number; qty: number | null }) => {
    const a = m.get(n) ?? { inv: 0, turn: 0, qty: null };
    a.inv += x.investment; a.turn += x.turnover;
    if (x.qty !== null) a.qty = (a.qty ?? 0) + x.qty;
    m.set(n, a);
  };
  const brands = new Map<string, BrandRow>();
  for (const x of cells) {
    const other = !!limit && !limit.has(x.brand_id);
    const k = other ? '__other' : x.brand_id;
    if (!brands.has(k)) brands.set(k, { brand_id: other ? null : x.brand_id, name: other ? tt('Прочие бренды') : x.brand, by: new Map(), skus: new Map() });
    const b = brands.get(k)!;
    add(b.by, x.number, x);
    if (x.sku_id && !other) {
      if (!b.skus.has(x.sku_id)) b.skus.set(x.sku_id, { sku_id: x.sku_id, name: x.sku ?? '', code: x.code, price: x.price, by: new Map() });
      const s = b.skus.get(x.sku_id)!;
      if (x.price !== null) s.price = x.price; // цена последней версии, где SKU есть
      add(s.by, x.number, x);
    }
  }
  const byVersion = (m: Map<number, Acc>) => Object.fromEntries(versions.map((v) => {
    const a = m.get(v.number);
    return [v.number, a ? measureOf(a.inv, a.turn, a.qty) : null];
  }));
  const brandRows = [...brands.values()].map((b) => ({
    brand_id: b.brand_id, name: b.name,
    prior: b.brand_id ? priorView(prior.byBrand.get(b.brand_id)) : null,
    versions: byVersion(b.by),
    skus: [...b.skus.values()].sort((a, z) => a.name.localeCompare(z.name, 'ru')).map((s) => ({
      sku_id: s.sku_id, name: s.name, code: s.code, price: s.price, prior: priorSku.get(s.sku_id) ?? null, versions: byVersion(s.by),
    })),
  })).sort((a, z) => (a.brand_id === null ? 1 : z.brand_id === null ? -1 : a.name.localeCompare(z.name, 'ru')));
  const qtyTotal = (n: number) => { const q = cells.filter((x) => x.number === n && x.qty !== null); return q.length ? q.reduce((a, x) => a + (x.qty ?? 0), 0) : null; };
  return {
    profile: normalizeOfferProfile((await ctx.db.query<{ p: unknown }>('select offer_profile p from kam.campaign where client_id=$1 and id=$2', [ctx.clientId, campaignId])).rows[0]?.p),
    prior_label: prior.label,
    versions: versions.map((v) => ({ number: v.number, side: v.side, created_at: v.created_at, author: v.author, price_list: v.price_list,
      total: { ...measureOf(v.investment, v.turnover, qtyTotal(v.number)), roi: roi(v.investment, v.turnover) } })),
    prior_total: priorView(prior.byBrand.get('*')),
    brands: brandRows,
  };
}
