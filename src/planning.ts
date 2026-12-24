// Планирование (решение Сергея 24.12.2026, по встрече с Софармой): в какую сеть идти и с чем — до создания кампании.
// Это страница, а не этап: воронка кампании не меняется, кампанию по-прежнему можно завести сразу. Включается в настройках.
// Модуль не решает за КАМа, сколько вкладывать: показывает факты и причину, по которой на сеть стоит посмотреть.

import type { Tx } from './db.js';
import { type Ctx, brandLimited, requirePlanning, visibleNetworkIds } from './access.js';
import { isUuid } from './commands.js';
import { notFound } from './errors.js';
import { brandCategories, marketOf, strongCategories } from './market.js';
import { roiOf } from './money.js';
import { planningSettings, thresholds } from './settings.js';
import { dbToday } from './time.js';

type Q = Pick<Tx, 'query'>;
const r2 = (x: number) => Math.round(x * 100) / 100;
const pct1 = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);
const growth = (now: number, was: number) => (was > 0 ? Math.round((now / was - 1) * 1000) / 10 : null);

/**
 * Отдача прироста: сколько дополнительного оборота пришлось на каждую дополнительную единицу инвестиций.
 * Считается, только если инвестиции выросли заметно (от 1 %): иначе деление на почти ноль даёт бессмысленное число.
 * Это сопоставление двух лет, а не доказательство, что оборот вырос из-за инвестиций.
 */
export function increment(inv: number, turn: number, invWas: number, turnWas: number): number | null {
  const di = inv - invWas;
  if (invWas <= 0 || turnWas <= 0 || di < invWas * 0.01) return null;
  return Math.round(((turn - turnWas) / di) * 10) / 10;
}

export type Signal = 'NO_DATA' | 'EXECUTION' | 'OVERPAID' | 'NO_RETURN' | 'UNDERWEIGHT' | 'GAPS' | 'EFFICIENT' | 'BALANCED';
export type Goal = 'GROW' | 'RETAIN' | 'NEW_BRAND' | 'RECOVER';
export const GOALS: Goal[] = ['GROW', 'RETAIN', 'NEW_BRAND', 'RECOVER'];

interface Cell { network_id: string; brand_id: string; year: number; quarter: number; pi: number | null; fi: number | null; pt: number | null; ft: number | null }

async function cellsOf(q: Q, clientId: string, before: number): Promise<Cell[]> {
  return (await q.query<Cell>(
    `select network_id, brand_id, year, quarter, plan_investment::float8 pi, fact_investment::float8 fi, plan_turnover::float8 pt, fact_turnover::float8 ft
       from kam.prior_period where client_id=$1 and year < $2`, [clientId, before])).rows;
}

/** Кварталы года, за которые по компании загружен факт оборота: годы сравниваются только по общим кварталам. */
function loadedQuarters(cells: Cell[], year: number): number[] {
  return [...new Set(cells.filter((c) => c.year === year && c.ft !== null).map((c) => c.quarter))].sort();
}
const sum = (xs: Cell[], f: 'pi' | 'fi' | 'pt' | 'ft') => xs.reduce((a, x) => a + (x[f] ?? 0), 0);
/** Выполнение плана — только по строкам, где есть и план, и факт. */
const execution = (xs: Cell[]) => { const both = xs.filter((x) => x.pt !== null && x.ft !== null); return pct1(sum(both, 'ft'), sum(both, 'pt')); };

function compare(xs: Cell[], year: number, common: number[]) {
  if (!common.length) return { growth_pct: null, invest_growth_pct: null, increment: null, no_return: false };
  const now = xs.filter((x) => x.year === year && common.includes(x.quarter)), was = xs.filter((x) => x.year === year - 1 && common.includes(x.quarter));
  const fi = sum(now, 'fi'), ft = sum(now, 'ft'), wi = sum(was, 'fi'), wt = sum(was, 'ft');
  const inc = increment(fi, ft, wi, wt);
  return { growth_pct: growth(ft, wt), invest_growth_pct: growth(fi, wi), increment: inc, no_return: inc !== null && inc <= 0 };
}

interface Net { id: string; name: string; group_id: string | null; group_name: string | null; archived: boolean }
async function networksOf(q: Q, clientId: string): Promise<Net[]> {
  return (await q.query<Net>(
    `select n.id, n.name, n.group_id, g.name group_name, n.archived from kam.network n
       left join kam.network_group g on g.client_id = n.client_id and g.id = n.group_id where n.client_id=$1`, [clientId])).rows;
}

/**
 * Во сколько раз наша доля в сети должна отставать от её доли рынка, чтобы это стало поводом («Потенциал роста»): на четверть.
 * Меньшее расхождение обычно даёт сам способ оценки рынка.
 */
export const UNDERWEIGHT = 0.75;

/** Меньше стольких сетей сравнение «у похожих» не показывается: по нему можно было бы угадать цифры чужой сети. */
const PEERS_MIN = 5;
/** Бренд считается обычным для похожих сетей, если он продаётся хотя бы в двух третях из них: при половине пробел находился почти у каждой сети. */
const CARRIERS_MIN = 2 / 3;

export interface Gap { brand_id: string; brand: string; kind: 'ABSENT' | 'LOW'; mix_pct: number; peer_mix_pct: number; carriers_pct: number }

/**
 * Пробелы портфеля: активные бренды, которые продают не меньше двух третей похожих сетей, а в этой их нет или доля вдвое ниже.
 * Похожие — сети той же группы; если их меньше пяти, — все сети компании. Наружу — только проценты, без чужих сумм.
 */
function gapsOf(net: Net, nets: Net[], base: Cell[], brands: Map<string, string>): { gaps: Gap[]; peers: 'GROUP' | 'ALL' | null; peer_mix: Map<string, number> } {
  const total = new Map<string, number>(), byBrand = new Map<string, Map<string, number>>();
  for (const c of base) {
    if (!c.ft) continue;
    total.set(c.network_id, (total.get(c.network_id) ?? 0) + c.ft);
    const m = byBrand.get(c.network_id) ?? new Map<string, number>();
    m.set(c.brand_id, (m.get(c.brand_id) ?? 0) + c.ft);
    byBrand.set(c.network_id, m);
  }
  const own = byBrand.get(net.id);
  const active = nets.filter((n) => n.id !== net.id && total.has(n.id));
  const group = net.group_id ? active.filter((n) => n.group_id === net.group_id) : [];
  const peers = group.length >= PEERS_MIN ? group : active.length >= PEERS_MIN ? active : [];
  const peerMix = new Map<string, number>();
  if (!own || !peers.length) return { gaps: [], peers: null, peer_mix: peerMix };
  const gaps: Gap[] = [];
  for (const [id, name] of brands) {
    const shares = peers.map((p) => (byBrand.get(p.id)?.get(id) ?? 0) / total.get(p.id)!).filter((x) => x > 0);
    if (!shares.length) continue;
    const avg = shares.reduce((a, x) => a + x, 0) / shares.length, mine = (own.get(id) ?? 0) / total.get(net.id)!;
    peerMix.set(id, avg);
    if (shares.length / peers.length < CARRIERS_MIN || mine >= avg / 2) continue;
    gaps.push({ brand_id: id, brand: name, kind: mine > 0 ? 'LOW' : 'ABSENT', mix_pct: Math.round(mine * 1000) / 10, peer_mix_pct: Math.round(avg * 1000) / 10, carriers_pct: Math.round((shares.length / peers.length) * 100) });
  }
  gaps.sort((a, b) => b.peer_mix_pct - a.peer_mix_pct);
  return { gaps, peers: peers === group ? 'GROUP' : 'ALL', peer_mix: peerMix };
}

async function brandsOf(q: Q, clientId: string, onlyActive: boolean): Promise<Map<string, string>> {
  return new Map((await q.query<{ id: string; name: string }>('select id, name from kam.brand where client_id=$1 and (not $2 or not archived) order by name', [clientId, onlyActive])).rows.map((b) => [b.id, b.name]));
}

const yearFrom = async (q: Q, v: unknown) => (typeof v === 'string' && /^20\d{2}$/.test(v) ? Number(v) : Number((await dbToday(q as never)).slice(0, 4)) + 1);

/** Таблица «куда идти»: все видимые сети с фактом последнего года. Доли — среди видимых сетей, а не по компании: КАМ не должен узнать общие суммы. */
export async function planning(ctx: Ctx, query: { year?: string }) {
  requirePlanning(ctx);
  const s = await planningSettings(ctx.db, ctx.clientId);
  if (!s.enabled) throw notFound();
  const year = await yearFrom(ctx.db, query.year), baseYear = year - 1;
  const visible = await visibleNetworkIds(ctx);
  const allNets = await networksOf(ctx.db, ctx.clientId);
  const nets = allNets.filter((n) => !n.archived && (!visible || visible.includes(n.id)));
  const cells = await cellsOf(ctx.db, ctx.clientId, year);
  const base = cells.filter((c) => c.year === baseYear);
  const loaded = loadedQuarters(cells, baseYear), was = loadedQuarters(cells, baseYear - 1), common = loaded.filter((x) => was.includes(x));
  const brands = await brandsOf(ctx.db, ctx.clientId, true);
  const t = await thresholds(ctx.db, ctx.clientId);
  const ids = nets.map((n) => n.id);
  const { rows: camps } = await ctx.db.query<{ id: string; number: number; title: string; stage: string; network_id: string; goal: Goal | null; investment: number | null }>(
    `select c.id, c.number, c.title, c.stage, c.network_id, c.goal, v.total_investment::float8 investment from kam.campaign c
       left join lateral (select total_investment from kam.offer_version ov where ov.client_id=c.client_id and ov.campaign_id=c.id order by number desc limit 1) v on true
      where c.client_id=$1 and c.network_id = any($2::uuid[]) and c.stage <> 'CANCELLED' and extract(year from c.period_from) = $3 order by c.period_from, c.number`, [ctx.clientId, ids, year]);
  const { rows: owners } = await ctx.db.query<{ network_id: string; id: string; name: string }>(
    `select ka.network_id, u.id, u.display_name name from kam.kam_assignment ka join kam.employee_profile u on u.client_id=ka.client_id and u.id=ka.user_id
      where ka.client_id=$1 and ka.network_id = any($2::uuid[]) and ka.valid @> current_date`, [ctx.clientId, ids]);
  const ownerOf = new Map(owners.map((o) => [o.network_id, { id: o.id, name: o.name }]));
  const own = new Set(ids), scope = base.filter((c) => own.has(c.network_id));
  const totalI = sum(scope, 'fi'), totalT = sum(scope, 'ft');
  // Рынок сравнивается с оборотом среди видимых сетей с известной долей рынка — тоже чтобы не раскрыть общий оборот компании.
  const market = await marketOf(ctx.db, ctx.clientId, baseYear);
  const known = nets.filter((n) => market?.nets.get(n.id)?.share_pct);
  const knownShare = known.reduce((a, n) => a + market!.nets.get(n.id)!.share_pct!, 0), knownTurn = sum(scope.filter((c) => known.some((n) => n.id === c.network_id)), 'ft');

  const items = nets.map((n) => {
    const all = cells.filter((c) => c.network_id === n.id), xs = all.filter((c) => c.year === baseYear);
    const fi = sum(xs, 'fi'), ft = sum(xs, 'ft'), exec = execution(xs), cmp = compare(all, baseYear, common);
    const shareT = pct1(ft, totalT), shareI = pct1(fi, totalI);
    // Перекос — отношение долей, а не разница в пунктах: у небольшой сети разница в пунктах всегда мала.
    const ratio = ft > 0 && fi > 0 && totalT > 0 && totalI > 0 ? fi / totalI / (ft / totalT) : null;
    const { gaps } = gapsOf(n, allNets, base, brands);
    const mk = market?.nets.get(n.id) ?? null;
    const fair = mk?.share_pct && known.length > 1 ? mk.share_pct / knownShare : null, ours = knownTurn > 0 ? ft / knownTurn : null;
    const underweight = fair !== null && ours !== null && ours <= fair * UNDERWEIGHT;
    const signals: Signal[] = [];
    if (!ft) signals.push('NO_DATA');
    else {
      if (t.execution_below_on && exec !== null && exec < t.execution_below_pct) signals.push('EXECUTION');
      if (ratio !== null && ratio >= 1 + s.imbalance_pct / 100) signals.push('OVERPAID');
      if (cmp.no_return) signals.push('NO_RETURN');
      if (underweight) signals.push('UNDERWEIGHT');
      if (gaps.some((g) => g.kind === 'ABSENT')) signals.push('GAPS');
      // «Высокая отдача» — только если нет тревожных поводов: рядом с «оборот не вырос» она сбивала бы с толку.
      if (ratio !== null && ratio <= 1 - s.imbalance_pct / 100 && !signals.some((x) => x === 'EXECUTION' || x === 'NO_RETURN')) signals.push('EFFICIENT');
      if (!signals.length) signals.push('BALANCED');
    }
    return {
      network_id: n.id, name: n.name, group_name: n.group_name, owner: ownerOf.get(n.id) ?? null,
      investment: r2(fi), turnover: r2(ft), roi: roiOf(fi, ft), execution_pct: exec, share_turnover_pct: shareT, share_investment_pct: shareI,
      growth_pct: cmp.growth_pct, invest_growth_pct: cmp.invest_growth_pct, increment: cmp.increment,
      market_share_pct: mk?.share_pct ?? null, pharmacies: mk?.pharmacies ?? null, strong: mk ? strongCategories(mk).slice(0, 2).map((c) => c.category) : [],
      market_scope_pct: fair !== null ? Math.round(fair * 1000) / 10 : null, turnover_scope_pct: fair !== null && ours !== null ? Math.round(ours * 1000) / 10 : null,
      signals, gaps: gaps.filter((g) => g.kind === 'ABSENT').slice(0, 3).map((g) => g.brand),
      campaigns: camps.filter((c) => c.network_id === n.id).map(({ network_id: _n, ...c }) => c),
    };
  }).sort((a, b) => b.turnover - a.turnover || a.name.localeCompare(b.name));
  return { year, base_year: baseYear, quarters: loaded, compare_quarters: common, imbalance_pct: s.imbalance_pct, execution_pct: t.execution_below_on ? t.execution_below_pct : null, market: market ? { year: market.year, source: market.source } : null, items,
    totals: { networks: items.length, turnover: r2(totalT), investment: r2(totalI), roi: roiOf(totalI, totalT), without_campaign: items.filter((i) => !i.campaigns.length).length, attention: items.filter((i) => i.signals.some((x) => ['EXECUTION', 'OVERPAID', 'NO_RETURN'].includes(x))).length } };
}

/** «О сети»: динамика по загруженным годам, портфель последнего года и пробелы. Видимость проверяет вызывающий. */
async function profile(ctx: Ctx, networkId: string, year: number) {
  const nets = await networksOf(ctx.db, ctx.clientId), net = nets.find((n) => n.id === networkId);
  if (!net) throw notFound();
  const cells = await cellsOf(ctx.db, ctx.clientId, year), mine = cells.filter((c) => c.network_id === networkId);
  const baseYear = year - 1, base = cells.filter((c) => c.year === baseYear), xs = mine.filter((c) => c.year === baseYear);
  const years = [...new Set(mine.map((c) => c.year))].sort().map((y) => {
    const ys = mine.filter((c) => c.year === y), q = loadedQuarters(cells, y), common = q.filter((x) => loadedQuarters(cells, y - 1).includes(x)), cmp = compare(mine, y, common);
    return { year: y, quarters: q, compare_quarters: common, investment: r2(sum(ys, 'fi')), turnover: r2(sum(ys, 'ft')), roi: roiOf(sum(ys, 'fi'), sum(ys, 'ft')), execution_pct: execution(ys), growth_pct: cmp.growth_pct, invest_growth_pct: cmp.invest_growth_pct, increment: cmp.increment };
  });
  const names = await brandsOf(ctx.db, ctx.clientId, false), active = await brandsOf(ctx.db, ctx.clientId, true);
  const { gaps, peers, peer_mix } = gapsOf(net, nets, base, active);
  const total = sum(xs, 'ft'), byBrand = new Map<string, Cell[]>();
  for (const c of xs) byBrand.set(c.brand_id, [...(byBrand.get(c.brand_id) ?? []), c]);
  const portfolio = [...byBrand].map(([id, bs]) => ({
    brand_id: id, brand: names.get(id) ?? '—', investment: r2(sum(bs, 'fi')), turnover: r2(sum(bs, 'ft')), roi: roiOf(sum(bs, 'fi'), sum(bs, 'ft')), execution_pct: execution(bs),
    mix_pct: pct1(sum(bs, 'ft'), total), peer_mix_pct: peer_mix.has(id) ? Math.round(peer_mix.get(id)! * 1000) / 10 : null, low: gaps.some((g) => g.brand_id === id),
  })).sort((a, b) => b.turnover - a.turnover);
  // Паспорт: рынок сети и наши бренды в каждой категории — по ним видно, где сеть сильна, а нас нет.
  const mk = (await marketOf(ctx.db, ctx.clientId, baseYear))?.nets.get(networkId) ?? null;
  const cats = mk ? await brandCategories(ctx.db, ctx.clientId) : [];
  const market = mk ? { year: mk.year, source: mk.source, pharmacies: mk.pharmacies, share_pct: mk.share_pct, note: mk.note,
    categories: mk.categories.map((c) => ({ ...c, strong: strongCategories(mk).some((x) => x.category === c.category),
      brands: cats.filter((b) => b.category.toLowerCase() === c.category.toLowerCase()).map((b) => ({ brand_id: b.id, brand: b.name, mix_pct: portfolio.find((p) => p.brand_id === b.id && p.turnover > 0)?.mix_pct ?? null })) })) } : null;
  return { market, network: { id: net.id, name: net.name, group_name: net.group_name }, year, base_year: baseYear, years, portfolio, gaps, peers };
}

export async function networkProfile(ctx: Ctx, networkId: string, query: { year?: string }) {
  requirePlanning(ctx);
  if (!isUuid(networkId)) throw notFound();
  const visible = await visibleNetworkIds(ctx);
  if (visible && !visible.includes(networkId)) throw notFound();
  return profile(ctx, networkId, await yearFrom(ctx.db, query.year));
}

/** Тот же блок в карточке кампании: кампанию видит и согласующий вне своей области, поэтому проверяется видимость кампании. */
export async function campaignNetworkProfile(ctx: Ctx, c: { network_id: string; period_from: string }) {
  if (brandLimited(ctx)) return { limited: true };
  return profile(ctx, c.network_id, Number(c.period_from.slice(0, 4)));
}
