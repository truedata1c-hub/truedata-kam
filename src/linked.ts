// ТЗ v0.3, этап 4: связанные кампании. Дополнение складывается с базовой, пересмотр заменяет позиции базовой
// с даты начала периода. Связь задаёт тип кампании (link_mode); базовая — согласованная кампания той же сети.

import { trMap, tt } from './i18n.js';
import type { Tx } from './db.js';
import { invalid } from './errors.js';
import { type Ctx, campaignVisibility } from './access.js';
import { isUuid } from './commands.js';
import { periodsFor, relabel, type Period } from './periods.js';
import { roiOf } from './money.js';

type Q = Pick<Tx, 'query'>;
export type LinkMode = 'STANDALONE' | 'ADDS' | 'REVISES';
/** Базовой может быть только согласованная внутри кампания и дальше по этапам. */
const BASE_STAGES = ['APPROVED', 'CONFIRMED', 'FINAL'];

/** Кандидаты в базовые: согласованные самостоятельные кампании сети с пересекающимся периодом. */
export async function baseCandidates(ctx: Ctx, networkId: unknown, from: unknown, to: unknown) {
  if (!isUuid(networkId)) return { items: [] };
  const f = typeof from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : null;
  const t = typeof to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(to) ? to : null;
  const vis = campaignVisibility(ctx, 6);
  const { rows } = await ctx.db.query<{ id: string; number: number; title: string; stage: string; type: string; period_split: string; period_from: string; period_to: string }>(
    `select c.id, c.number, c.title, c.stage, t.name type, t.period_split, c.period_from::text period_from, c.period_to::text period_to
       from kam.campaign_with_owner c join kam.campaign_type t on t.client_id = c.client_id and t.id = c.type_id
      where c.client_id=$1 and c.network_id=$2 and c.stage = any($3::text[]) and t.link_mode = 'STANDALONE'
        and ($4::date is null or $5::date is null or daterange(c.period_from, c.period_to, '[]') && daterange($4::date, $5::date, '[]'))
        and ${vis.sql}
      order by c.period_from desc, c.number desc`, [ctx.clientId, networkId, BASE_STAGES, f, t, ...vis.params]);
  return { items: rows.map((r) => ({ ...r, periods: periodsFor(r.period_split as never, r.period_from, r.period_to).map((p) => ({ from: p.from, label: p.label })) })) };
}

/** Проверка связи при создании кампании: базовая обязательна для «дополняет» и «пересматривает»; дата пересмотра — начало периода базовой. */
export async function checkBase(q: Q, clientId: string, mode: LinkMode, b: Record<string, unknown>, networkId: string, from: string, to: string) {
  if (mode === 'STANDALONE') return { base: null, reviseFrom: null };
  if (!isUuid(b.base_campaign_id)) throw invalid('base_campaign_id', mode === 'ADDS' ? tt('Выберите кампанию, которую дополняют эти условия.') : tt('Выберите кампанию, условия которой пересматриваются.'), 'BASE_REQUIRED');
  const base = (await q.query<{ id: string; network_id: string; stage: string; link_mode: string; period_split: string; period_from: string; period_to: string }>(
    `select c.id, c.network_id, c.stage, t.link_mode, t.period_split, c.period_from::text period_from, c.period_to::text period_to
       from kam.campaign c join kam.campaign_type t on t.client_id = c.client_id and t.id = c.type_id where c.client_id=$1 and c.id=$2`, [clientId, b.base_campaign_id])).rows[0];
  if (!base || base.network_id !== networkId) throw invalid('base_campaign_id', tt('Базовая кампания — кампания той же сети.'), 'BASE_INVALID');
  if (!BASE_STAGES.includes(base.stage)) throw invalid('base_campaign_id', tt('Базовой может быть только кампания, согласованная внутри или дальше по этапам.'), 'BASE_INVALID');
  if (base.link_mode !== 'STANDALONE') throw invalid('base_campaign_id', tt('Базовой не может быть дополнение или пересмотр — выберите исходную кампанию.'), 'BASE_INVALID');
  if (base.period_to < from || base.period_from > to) throw invalid('base_campaign_id', tt('Период базовой кампании не пересекается с периодом новой.'), 'BASE_INVALID');
  if (mode === 'ADDS') return { base: base.id, reviseFrom: null };
  const starts = periodsFor(base.period_split as never, base.period_from, base.period_to).map((p) => p.from);
  const rf = typeof b.revise_from === 'string' ? b.revise_from : '';
  if (!starts.includes(rf)) throw invalid('revise_from', tt('Укажите, с какого периода базовой кампании действуют новые условия.'), 'REVISE_FROM_REQUIRED');
  if (rf < from || rf > to) throw invalid('revise_from', tt('Дата пересмотра должна попадать в период этой кампании.'), 'REVISE_FROM_INVALID');
  return { base: base.id, reviseFrom: rf };
}

const STAGE_RU: Record<string, string> = trMap({ NEGOTIATION: 'переговоры', APPROVAL: 'на согласовании', APPROVED: 'согласовано', CONFIRMED: 'подтверждено сетью', FINAL: 'финальные условия', CANCELLED: 'отменена', CLOSED: 'завершена' });

/** Связи для карточки: базовая (у дополнения и пересмотра) и связанные (у базовой). */
export async function linkInfo(q: Q, clientId: string, c: { id: string; base_campaign_id: string | null; revise_from: string | null; link_mode: string }) {
  const base = c.base_campaign_id ? (await q.query<{ id: string; number: number; title: string; stage: string; type: string }>(
    `select c.id, c.number, c.title, c.stage, t.name type from kam.campaign c join kam.campaign_type t on t.client_id = c.client_id and t.id = c.type_id
      where c.client_id=$1 and c.id=$2`, [clientId, c.base_campaign_id])).rows[0] ?? null : null;
  const { rows: linked } = await q.query<{ id: string; number: number; title: string; stage: string; mode: string; revise_from: string | null }>(
    `select c.id, c.number, c.title, c.stage, t.link_mode mode, c.revise_from::text revise_from
       from kam.campaign c join kam.campaign_type t on t.client_id = c.client_id and t.id = c.type_id
      where c.client_id=$1 and c.base_campaign_id=$2 and c.stage <> 'CANCELLED' order by c.number`, [clientId, c.id]);
  return {
    link_mode: c.link_mode, revise_from: c.revise_from,
    base: base && { ...base, stage_label: STAGE_RU[base.stage] ?? base.stage },
    linked: linked.map((l) => ({ ...l, stage_label: STAGE_RU[l.stage] ?? l.stage })),
  };
}

type Cell = { brand_id: string; sku_id: string | null; period_key: string; investment: number; turnover: number };
async function latestCells(q: Q, clientId: string, campaignId: string) {
  const v = (await q.query<{ id: string; periods: Period[] }>('select id, periods from kam.offer_version where client_id=$1 and campaign_id=$2 order by number desc limit 1', [clientId, campaignId])).rows[0];
  if (!v) return null;
  const { rows } = await q.query<Cell>('select brand_id, sku_id, period_key, investment::float8 investment, turnover::float8 turnover from kam.offer_version_cell where client_id=$1 and version_id=$2', [clientId, v.id]);
  return { periods: relabel(v.periods), cells: rows };
}
const sum = (cells: Cell[]) => {
  const investment = Math.round(cells.reduce((a, x) => a + x.investment, 0) * 100) / 100;
  const turnover = Math.round(cells.reduce((a, x) => a + x.turnover, 0) * 100) / 100;
  return { investment, turnover, roi: roiOf(investment, turnover) };
};
const posKey = (x: Cell) => `${x.brand_id}|${x.sku_id ?? ''}`;

/**
 * Итог по сети для связанной кампании (ТЗ v0.3): «вместе с годовыми». Дополнение — базовая + своя версия.
 * Пересмотр — в базовой с даты пересмотра позиции пересмотра заменяются его цифрами; остальные позиции не меняются.
 * Пороги маршрута по-прежнему считаются по цифрам самой кампании.
 */
export async function networkTotals(q: Q, clientId: string, c: { id: string; base_campaign_id: string | null; revise_from: string | null; link_mode: string }) {
  if (!c.base_campaign_id || c.link_mode === 'STANDALONE') return null;
  const base = await latestCells(q, clientId, c.base_campaign_id);
  const own = await latestCells(q, clientId, c.id);
  if (!base) return null;
  const before = sum(base.cells);
  if (!own) return { mode: c.link_mode, before, after: before, own: null, replaced: null };
  if (c.link_mode === 'ADDS') return { mode: c.link_mode, before, after: sum([...base.cells, ...own.cells]), own: sum(own.cells), replaced: null };
  const from = c.revise_from ?? '';
  const keys = new Set(own.cells.map(posKey));
  const periodFrom = new Map(base.periods.map((p) => [p.key, p.from]));
  const replaced = base.cells.filter((x) => (periodFrom.get(x.period_key) ?? '') >= from && keys.has(posKey(x)));
  const kept = base.cells.filter((x) => !replaced.includes(x));
  return { mode: c.link_mode, before, after: sum([...kept, ...own.cells]), own: sum(own.cells), replaced: sum(replaced) };
}
