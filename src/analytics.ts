// Аналитика (ТЗ §8): воронка этапов, сроки и узкие места согласования, инвестиции/оборот/ROI по брендам, сетям,
// кварталам и КАМ с прошлым периодом, «пульс переговоров». Всё — в пределах видимости пользователя;
// бренд-менеджер видит детально только свои бренды, остальные — одной строкой «Прочие бренды».

import { sqlText, tt } from './i18n.js';
import { roiOf } from './money.js';
import { dbToday } from './time.js';
import type { Tx } from './db.js';
import { type Ctx, brandLimited, campaignVisibility, requirePermission } from './access.js';
import { isUuid } from './commands.js';
import { STAGES } from './campaigns.js';
import { increment } from './planning.js';

type Q = Pick<Tx, 'query'>;

export interface AnalyticsQuery { year?: string; type?: string; group?: string; network?: string; owner?: string; status?: string }

/** Фильтр «Статус» (вопрос клиента 11.12.2026: что входит в суммы): согласованные — от «Согласовано внутри» и дальше, в работе — переговоры и согласование. */
export const STATUS_STAGES: Record<string, string[]> = {
  APPROVED: ['APPROVED', 'CONFIRMED', 'FINAL', 'CLOSED'],
  IN_WORK: ['NEGOTIATION', 'APPROVAL'],
};

const r2 = (x: number) => Math.round(x * 100) / 100;
const roi = roiOf;
const growth = (now: number, prior: number) => (prior > 0 ? Math.round((now / prior - 1) * 1000) / 10 : null);
const QUARTERS = () => [tt('I кв.'), tt('II кв.'), tt('III кв.'), tt('IV кв.')];
// Циклы по четыре месяца (Украина, решение Сергея 21.12.2026): подписи — месяцы цикла.
const CYCLES = () => [tt('янв–апр'), tt('май–авг'), tt('сен–дек')];

/** Месяцы (1–12) года, которые покрывает ключ периода разбивки. */
function monthsOf(key: string, year: number, from: string, to: string): number[] {
  const all = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  let m = /^(\d{4})-Q([1-4])$/.exec(key);
  if (m) return Number(m[1]) === year ? all((Number(m[2]) - 1) * 3 + 1, Number(m[2]) * 3) : [];
  m = /^(\d{4})-M(\d{2})$/.exec(key);
  if (m) return Number(m[1]) === year ? [Number(m[2])] : [];
  m = /^(\d{4})-T([1-3])$/.exec(key);
  if (m) return Number(m[1]) === year ? all((Number(m[2]) - 1) * 4 + 1, Number(m[2]) * 4) : [];
  m = /^(\d{4})-H([12])$/.exec(key);
  if (m) return Number(m[1]) === year ? all((Number(m[2]) - 1) * 6 + 1, Number(m[2]) * 6) : [];
  // Весь срок кампании: месяцы пересечения с годом.
  const fy = Number(from.slice(0, 4)), ty = Number(to.slice(0, 4));
  const a = fy < year ? 1 : fy > year ? 13 : Number(from.slice(5, 7));
  const b = ty > year ? 12 : ty < year ? 0 : Number(to.slice(5, 7));
  return a <= b ? all(a, b) : [];
}

/** Дата начала периода разбивки по ключу (не раньше начала кампании) — для сравнения с датой пересмотра. */
function periodStart(key: string, from: string): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  let m = /^(\d{4})-Q([1-4])$/.exec(key), start: string | null = null;
  if (m) start = `${m[1]}-${pad((Number(m[2]) - 1) * 3 + 1)}-01`;
  if (!start && (m = /^(\d{4})-M(\d{2})$/.exec(key))) start = `${m[1]}-${m[2]}-01`;
  if (!start && (m = /^(\d{4})-T([1-3])$/.exec(key))) start = `${m[1]}-${pad((Number(m[2]) - 1) * 4 + 1)}-01`;
  if (!start && (m = /^(\d{4})-H([12])$/.exec(key))) start = `${m[1]}-${pad((Number(m[2]) - 1) * 6 + 1)}-01`;
  return !start || start < from ? from : start;
}

/** Сколько месяцев ключа периода всего (для равномерного распределения по кварталам). */
function spanOf(key: string, from: string, to: string): number {
  if (/-Q[1-4]$/.test(key)) return 3;
  if (/-M\d{2}$/.test(key)) return 1;
  if (/-T[1-3]$/.test(key)) return 4;
  if (/-H[12]$/.test(key)) return 6;
  return (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
}

async function brandScope(q: Q, ctx: Ctx): Promise<Set<string> | null> {
  if (!brandLimited(ctx)) return null;
  const { rows } = await q.query<{ brand_id: string }>('select brand_id from kam.user_brand where client_id=$1 and user_id=$2', [ctx.clientId, ctx.principal.userId]);
  return new Set(rows.map((r) => r.brand_id));
}

export async function analytics(ctx: Ctx, q: AnalyticsQuery) {
  requirePermission(ctx, 'ANALYTICS');
  const year = q.year && /^\d{4}$/.test(q.year) ? Number(q.year) : Number((await dbToday(ctx.db)).slice(0, 4)) + 1;
  const vis = campaignVisibility(ctx, 3);
  const params: unknown[] = [ctx.clientId, year, ...vis.params];
  const push = (v: unknown) => { params.push(v); return `$${params.length}`; };
  const where = ['c.client_id = $1', vis.sql, `daterange(c.period_from, c.period_to, '[]') && daterange(make_date($2::int,1,1), make_date($2::int,12,31), '[]')`];
  if (q.type && isUuid(q.type)) where.push(`c.type_id = ${push(q.type)}`);
  if (q.network && isUuid(q.network)) where.push(`c.network_id = ${push(q.network)}`);
  if (q.owner && isUuid(q.owner)) where.push(`c.owner_id = ${push(q.owner)}`);
  if (q.group && isUuid(q.group)) where.push(`n.group_id = ${push(q.group)}`);
  if (q.status && STATUS_STAGES[q.status]) where.push(`c.stage = any(${push(STATUS_STAGES[q.status])}::text[])`);
  const W = where.join(' and ');

  const { rows: camps } = await ctx.db.query<{
    id: string; stage: string; network_id: string; network: string; owner_id: string | null; owner: string; period_from: string; period_to: string;
    overdue: boolean; version_id: string | null; investment: number; turnover: number; stage_changed_at: string;
    link_mode: string; base_campaign_id: string | null; revise_from: string | null; goal: string | null;
  }>(
    `select c.id, c.stage, c.network_id, n.name network, c.owner_id, coalesce(u.display_name, ${sqlText(tt('КАМ не назначен'))}) owner, c.period_from::text period_from, c.period_to::text period_to,
            (c.control_date < current_date and c.stage = any(array['NEGOTIATION','APPROVAL'])) overdue,
            v.id version_id, coalesce(v.total_investment, 0)::float8 investment, coalesce(v.total_turnover, 0)::float8 turnover, c.stage_changed_at,
            ct.link_mode, cc.base_campaign_id, cc.revise_from::text revise_from, cc.goal
       from kam.campaign_with_owner c join kam.network n on n.client_id = c.client_id and n.id = c.network_id left join kam.employee_profile u on u.client_id = c.client_id and u.id = c.owner_id
       join kam.campaign cc on cc.client_id = c.client_id and cc.id = c.id join kam.campaign_type ct on ct.client_id = c.client_id and ct.id = c.type_id
       left join lateral (select id, total_investment, total_turnover from kam.offer_version ov where ov.client_id = c.client_id and ov.campaign_id = c.id
                          order by number desc limit 1) v on true
      where ${W}`, params);
  const ids = camps.map((c) => c.id);
  const counted = camps.filter((c) => c.stage !== 'CANCELLED' && c.version_id);
  const versionIds = camps.filter((c) => c.version_id).map((c) => c.version_id!);
  const byCamp = new Map(camps.map((c) => [c.id, c]));

  // Единая методика: все суммы аналитики — доля текущей версии, приходящаяся на выбранный год.
  // У годовых кампаний это вся сумма; у переходящих — только месяцы этого года. Прошлый период — те же кварталы годом раньше.
  const { rows: allCells } = versionIds.length ? await ctx.db.query<{ campaign_id: string; brand_id: string; sku_id: string | null; brand: string; period_key: string; investment: number; turnover: number }>(
    `select v.campaign_id, x.brand_id, x.sku_id, b.name brand, x.period_key, x.investment::float8 investment, x.turnover::float8 turnover
       from kam.offer_version_cell x join kam.offer_version v on v.client_id = x.client_id and v.id = x.version_id
       join kam.brand b on b.client_id = x.client_id and b.id = x.brand_id
      where x.client_id=$1 and x.version_id = any($2::uuid[])`, [ctx.clientId, versionIds]) : { rows: [] };
  // ТЗ v0.3, этап 4: пересмотр. Пока он не согласован, в итогах стоят условия базовой; согласованный пересмотр
  // заменяет позиции базовой с даты пересмотра. Дополнения складываются с базовой как обычные кампании.
  const APPROVED_STAGES = ['APPROVED', 'CONFIRMED', 'FINAL', 'CLOSED'];
  const replacedBy = new Map<string, { from: string; keys: Set<string> }[]>();
  for (const c of camps) {
    if (c.link_mode !== 'REVISES' || !c.base_campaign_id || !APPROVED_STAGES.includes(c.stage)) continue;
    const keys = new Set(allCells.filter((x) => x.campaign_id === c.id).map((x) => `${x.brand_id}|${x.sku_id ?? ''}`));
    replacedBy.set(c.base_campaign_id, [...(replacedBy.get(c.base_campaign_id) ?? []), { from: c.revise_from ?? '', keys }]);
  }
  const cells = allCells.filter((x) => {
    const c = byCamp.get(x.campaign_id)!;
    if (c.link_mode === 'REVISES' && !APPROVED_STAGES.includes(c.stage)) return false;
    const rs = replacedBy.get(c.id);
    if (!rs) return true;
    const start = periodStart(x.period_key, c.period_from);
    return !rs.some((r) => start >= r.from && r.keys.has(`${x.brand_id}|${x.sku_id ?? ''}`));
  });
  const inYear = new Map<string, { investment: number; turnover: number }>();
  for (const x of cells) {
    const c = byCamp.get(x.campaign_id)!;
    const share = monthsOf(x.period_key, year, c.period_from, c.period_to).length / spanOf(x.period_key, c.period_from, c.period_to);
    const a = inYear.get(c.id) ?? { investment: 0, turnover: 0 };
    a.investment += x.investment * share;
    a.turnover += x.turnover * share;
    inYear.set(c.id, a);
  }
  const amt = (c: { id: string }) => inYear.get(c.id) ?? { investment: 0, turnover: 0 };
  for (const c of camps) { c.investment = amt(c).investment; c.turnover = amt(c).turnover; }

  // Воронка ---------------------------------------------------------------
  const funnel = STAGES.map((s) => {
    const list = camps.filter((c) => c.stage === s);
    return { stage: s, count: list.length, investment: r2(list.reduce((a, c) => a + c.investment, 0)), turnover: r2(list.reduce((a, c) => a + c.turnover, 0)) };
  });

  // Разбивка версий: бренд × месяц года (без отменённых кампаний) ---------------------
  const limit = await brandScope(ctx.db, ctx);
  const OTHER = 'other';
  const brandKey = (id: string) => (limit && !limit.has(id) ? OTHER : id);
  const brands = new Map<string, { brand_id: string | null; name: string; investment: number; turnover: number; prior_fact_investment: number; prior_fact_turnover: number; prior_plan_turnover: number }>();
  const brandRow = (id: string, name: string) => {
    const k = brandKey(id);
    if (!brands.has(k)) brands.set(k, { brand_id: k === OTHER ? null : id, name: k === OTHER ? tt('Прочие бренды') : name, investment: 0, turnover: 0, prior_fact_investment: 0, prior_fact_turnover: 0, prior_plan_turnover: 0 });
    return brands.get(k)!;
  };
  // Месяцы года: из них складываются кварталы и циклы по четыре месяца (v0.10.2).
  const months = Array.from({ length: 12 }, () => ({ investment: 0, turnover: 0, prior_fact_investment: 0, prior_fact_turnover: 0 }));
  for (const x of cells) {
    const c = byCamp.get(x.campaign_id)!;
    if (c.stage === 'CANCELLED') continue;
    const b = brandRow(x.brand_id, x.brand);
    const inYearMonths = monthsOf(x.period_key, year, c.period_from, c.period_to);
    const share = inYearMonths.length / spanOf(x.period_key, c.period_from, c.period_to);
    b.investment += x.investment * share;
    b.turnover += x.turnover * share;
    for (const m of inYearMonths) {
      const mm = months[m - 1]!;
      mm.investment += x.investment / spanOf(x.period_key, c.period_from, c.period_to);
      mm.turnover += x.turnover / spanOf(x.period_key, c.period_from, c.period_to);
    }
  }

  // Прошлый период: факт тех же сетей в тех же месяцах годом раньше ---------------------
  // Кампания по сети на II квартал сравнивается со II кварталом прошлого года, а не со всем годом. Прошлый год хранится
  // по кварталам: квартал делится на месяцы поровну, и цикл январь–апрель берёт I квартал и треть II (v0.10.2).
  const covered = new Set<string>();
  for (const c of counted) {
    for (const m of monthsOf('ALL', year, c.period_from, c.period_to)) covered.add(`${c.network_id}|${m}`);
  }
  const networkIds = [...new Set(counted.map((c) => c.network_id))];
  const { rows: prior } = networkIds.length ? await ctx.db.query<{ network_id: string; brand_id: string; brand: string; quarter: number; fi: number; ft: number; pt: number }>(
    `select p.network_id, p.brand_id, b.name brand, p.quarter, coalesce(p.fact_investment,0)::float8 fi, coalesce(p.fact_turnover,0)::float8 ft, coalesce(p.plan_turnover,0)::float8 pt
       from kam.prior_period p join kam.brand b on b.client_id = p.client_id and b.id = p.brand_id
      where p.client_id=$1 and p.year=$2 and p.network_id = any($3::uuid[])`, [ctx.clientId, year - 1, networkIds]) : { rows: [] };
  const priorByNet = new Map<string, { fi: number; ft: number }>();
  for (const p of prior) {
    for (let m = (p.quarter - 1) * 3 + 1; m <= p.quarter * 3; m++) {
      if (!covered.has(`${p.network_id}|${m}`)) continue;
      const b = brandRow(p.brand_id, p.brand);
      b.prior_fact_investment += p.fi / 3; b.prior_fact_turnover += p.ft / 3; b.prior_plan_turnover += p.pt / 3;
      const mm = months[m - 1]!;
      mm.prior_fact_investment += p.fi / 3; mm.prior_fact_turnover += p.ft / 3;
      const n = priorByNet.get(p.network_id) ?? { fi: 0, ft: 0 };
      n.fi += p.fi / 3; n.ft += p.ft / 3;
      priorByNet.set(p.network_id, n);
    }
  }
  const bucket = (from: number, size: number) => months.slice(from, from + size).reduce((a, x) => ({
    investment: a.investment + x.investment, turnover: a.turnover + x.turnover,
    prior_fact_investment: a.prior_fact_investment + x.prior_fact_investment, prior_fact_turnover: a.prior_fact_turnover + x.prior_fact_turnover,
  }), { investment: 0, turnover: 0, prior_fact_investment: 0, prior_fact_turnover: 0 });
  const quarters = QUARTERS().map((label, i) => ({ quarter: i + 1, label, ...bucket(i * 3, 3) }));
  const keysOf = new Map<string, Set<string>>();
  for (const x of cells) (keysOf.get(x.campaign_id) ?? keysOf.set(x.campaign_id, new Set()).get(x.campaign_id)!).add(x.period_key);
  const isCycle = (from: string, to: string) => {
    const fm = Number(from.slice(5, 7)), tm = Number(to.slice(5, 7));
    return from.slice(8) === '01' && [1, 5, 9].includes(fm) && tm === fm + 3 && from.slice(0, 4) === to.slice(0, 4);
  };
  let cycleVotes = 0, quarterVotes = 0;
  for (const c of counted) {
    const keys = [...(keysOf.get(c.id) ?? [])];
    if (keys.some((k) => /-T[1-3]$/.test(k)) || isCycle(c.period_from, c.period_to)) cycleVotes++;
    else if (keys.some((k) => /-Q[1-4]$/.test(k))) quarterVotes++;
  }
  const periodView: 'CYCLE' | 'QUARTER' = cycleVotes > quarterVotes ? 'CYCLE' : 'QUARTER';
  const cycles = CYCLES().map((label, i) => ({ cycle: i + 1, label, ...bucket(i * 4, 4) }));
  const byBrand = [...brands.values()]
    .map((b) => ({
      ...b, investment: r2(b.investment), turnover: r2(b.turnover), roi: roi(b.investment, b.turnover),
      prior_fact_investment: r2(b.prior_fact_investment), prior_fact_turnover: r2(b.prior_fact_turnover), prior_roi: roi(b.prior_fact_investment, b.prior_fact_turnover),
      prior_execution_pct: b.prior_plan_turnover > 0 ? Math.round((b.prior_fact_turnover / b.prior_plan_turnover) * 1000) / 10 : null,
      growth_pct: growth(b.investment, b.prior_fact_investment),
    }))
    .filter((b) => b.investment > 0 || b.prior_fact_investment > 0)
    .sort((a, b) => (a.brand_id === null ? 1 : b.brand_id === null ? -1 : b.investment - a.investment));

  // Сети и КАМ -------------------------------------------------------------------
  const nets = new Map<string, { network_id: string; name: string; owner_id: string | null; campaigns: number; investment: number; turnover: number; overdue: number }>();
  const owners = new Map<string | null, { owner_id: string | null; name: string; campaigns: number; active: number; approved: number; investment: number; turnover: number; overdue: number }>();
  for (const c of camps) {
    if (c.stage === 'CANCELLED') continue;
    const n = nets.get(c.network_id) ?? { network_id: c.network_id, name: c.network, owner_id: c.owner_id, campaigns: 0, investment: 0, turnover: 0, overdue: 0 };
    n.campaigns += 1; n.investment += c.investment; n.turnover += c.turnover; n.overdue += c.overdue ? 1 : 0;
    nets.set(c.network_id, n);
    const o = owners.get(c.owner_id) ?? { owner_id: c.owner_id, name: c.owner, campaigns: 0, active: 0, approved: 0, investment: 0, turnover: 0, overdue: 0 };
    o.campaigns += 1; o.investment += c.investment; o.turnover += c.turnover; o.overdue += c.overdue ? 1 : 0;
    if (c.stage !== 'CLOSED') o.active += 1;
    if (['APPROVED', 'CONFIRMED', 'FINAL', 'CLOSED'].includes(c.stage)) o.approved += 1;
    owners.set(c.owner_id, o);
  }
  // Доли в плане и отдача прироста (решение Сергея 24.12.2026): куда идут деньги против того, откуда ждём оборот.
  const planI = [...nets.values()].reduce((a, n) => a + n.investment, 0), planT = [...nets.values()].reduce((a, n) => a + n.turnover, 0);
  const shares = (x: { investment: number; turnover: number }, p: { fi: number; ft: number }) => ({
    share_investment_pct: planI > 0 ? Math.round((x.investment / planI) * 1000) / 10 : null, share_turnover_pct: planT > 0 ? Math.round((x.turnover / planT) * 1000) / 10 : null,
    increment: increment(x.investment, x.turnover, p.fi, p.ft),
  });
  const byNetwork = [...nets.values()].map((n) => {
    const p = priorByNet.get(n.network_id) ?? { fi: 0, ft: 0 };
    return { ...n, ...shares(n, p), investment: r2(n.investment), turnover: r2(n.turnover), roi: roi(n.investment, n.turnover), prior_fact_investment: r2(p.fi), prior_roi: roi(p.fi, p.ft), growth_pct: growth(n.investment, p.fi) };
  }).sort((a, b) => b.investment - a.investment);
  // Факт прошлого года по КАМу — по сетям, закреплённым за ним сейчас (решение Сергея 11.12.2026): база, которую он
  // унаследовал; при передаче сети её факт уходит вместе с ней. Ответственный кампании — текущий КАМ сети, поэтому
  // сумма по КАМ сходится с суммой по сетям.
  const priorByOwner = new Map<string | null, { fi: number; ft: number }>();
  for (const n of nets.values()) {
    const p = priorByNet.get(n.network_id); if (!p) continue;
    const o = priorByOwner.get(n.owner_id) ?? { fi: 0, ft: 0 };
    o.fi += p.fi; o.ft += p.ft; priorByOwner.set(n.owner_id, o);
  }
  const byOwner = [...owners.values()].map((o) => {
    const p = priorByOwner.get(o.owner_id) ?? { fi: 0, ft: 0 };
    return { ...o, ...shares(o, p), investment: r2(o.investment), turnover: r2(o.turnover), roi: roi(o.investment, o.turnover), prior_fact_investment: r2(p.fi), prior_roi: roi(p.fi, p.ft), growth_pct: growth(o.investment, p.fi) };
  }).sort((a, b) => b.investment - a.investment);

  // Сроки этапов: от входа в этап до выхода (для текущего — до сегодня) ------------------------
  const { rows: stageRows } = ids.length ? await ctx.db.query<{ stage: string; days: number; open: boolean }>(
    `with st as (
       -- Переход «Подготовка → Переговоры» из истории до 08.12.2026 не считаем: оба этапа — одни переговоры с сетью.
       select e.campaign_id, e.to_stage, e.at, e.id from kam.campaign_event e
        where e.client_id=$1 and e.campaign_id = any($2::uuid[]) and e.kind = 'STAGE'
          and not (e.from_stage = 'PREPARATION' and e.to_stage = 'NEGOTIATION')),
     ev as (
       select st.campaign_id, st.to_stage stage, st.at, lead(st.at) over (partition by st.campaign_id order by st.at, st.id) next_at from st
       union all
       select c.id, 'NEGOTIATION', c.created_at, (select min(st.at) from st where st.campaign_id = c.id)
         from kam.campaign c where c.client_id=$1 and c.id = any($2::uuid[]))
     select stage, (extract(epoch from (coalesce(next_at, now()) - at)) / 86400)::float8 days, next_at is null open from ev
      where stage not in ('CANCELLED','CLOSED')`, [ctx.clientId, ids]) : { rows: [] };
  const timing = STAGES.filter((s) => !['CANCELLED', 'CLOSED'].includes(s)).map((s) => {
    const d = stageRows.filter((r) => r.stage === s).map((r) => r.days).sort((a, b) => a - b);
    const done = stageRows.filter((r) => r.stage === s && !r.open).length;
    return { stage: s, n: d.length, finished: done, avg_days: d.length ? Math.round((d.reduce((a, x) => a + x, 0) / d.length) * 10) / 10 : null, median_days: d.length ? Math.round(d[Math.floor(d.length / 2)]! * 10) / 10 : null };
  });

  // Узкие места согласования: шаги ---------------------------------------------------------
  const { rows: steps } = ids.length ? await ctx.db.query<{ title: string; decided: number; avg_days: number | null; rejected: number; active: number; overdue: number; late: number }>(
    `select s.title, count(*) filter (where s.decided_at is not null)::int decided,
            avg(extract(epoch from (s.decided_at - s.activated_at)) / 86400) filter (where s.decided_at is not null)::float8 avg_days,
            count(*) filter (where s.status='REJECTED')::int rejected,
            count(*) filter (where s.status='ACTIVE')::int active,
            count(*) filter (where s.status='ACTIVE' and s.due_date < current_date)::int overdue,
            count(*) filter (where s.decided_at is not null and s.due_date < s.decided_at::date)::int late
       from kam.approval_step s where s.client_id=$1 and s.campaign_id = any($2::uuid[]) and s.status <> 'SKIPPED' and not s.at_submit
      group by s.title order by avg_days desc nulls last`, [ctx.clientId, ids]) : { rows: [] };
  const { rows: rounds } = ids.length ? await ctx.db.query<{ campaigns: number; first_pass: number; rounds: number; rejected: number }>(
    `select count(distinct a.campaign_id) filter (where a.status in ('APPROVED','SUPERSEDED'))::int campaigns,
            count(*) filter (where a.status in ('APPROVED','SUPERSEDED') and not exists (
              select 1 from kam.approval p where p.client_id = a.client_id and p.campaign_id = a.campaign_id and p.round < a.round and p.status = 'REJECTED'))::int first_pass,
            count(*)::int rounds, count(*) filter (where a.status='REJECTED')::int rejected
       from kam.approval a where a.client_id=$1 and a.campaign_id = any($2::uuid[])`, [ctx.clientId, ids]) : { rows: [{ campaigns: 0, first_pass: 0, rounds: 0, rejected: 0 }] };
  const rr = rounds[0]!;

  // Пульс переговоров -----------------------------------------------------------------------
  const { rows: pulse } = ids.length ? await ctx.db.query(
    `select a.id, a.campaign_id, a.kind, a.at, a.status, a.purpose, a.outcome, nc.name contact, c.title, n.name network, u.display_name owner
       from kam.activity a join kam.campaign c on c.client_id = a.client_id and c.id = a.campaign_id join kam.network n on n.client_id = c.client_id and n.id = c.network_id
       join kam.employee_profile u on u.client_id = a.client_id and u.id = a.created_by left join kam.network_contact nc on nc.client_id = a.client_id and nc.id = a.contact_id
      where a.client_id=$1 and a.campaign_id = any($2::uuid[]) and a.status = 'DONE' order by a.at desc limit 15`, [ctx.clientId, ids]) : { rows: [] };
  const { rows: upcoming } = ids.length ? await ctx.db.query(
    `select a.id, a.campaign_id, a.kind, a.at, a.purpose, nc.name contact, c.title, n.name network, u.display_name owner
       from kam.activity a join kam.campaign c on c.client_id = a.client_id and c.id = a.campaign_id join kam.network n on n.client_id = c.client_id and n.id = c.network_id
       join kam.employee_profile u on u.client_id = a.client_id and u.id = a.created_by left join kam.network_contact nc on nc.client_id = a.client_id and nc.id = a.contact_id
      where a.client_id=$1 and a.campaign_id = any($2::uuid[]) and a.status = 'PLANNED' and a.at >= now() - interval '1 day' order by a.at limit 10`, [ctx.clientId, ids]) : { rows: [] };

  // ТЗ v0.3, этап 3: сколько уступили сети — первое наше предложение против согласованной версии.
  // Суммы — по кампании целиком (уступка — свойство переговоров, а не года). Только кампании с согласованной версией.
  const { rows: sideRounds } = ids.length ? await ctx.db.query<{ campaign_id: string; first_inv: number; first_turn: number; first_qty: number | null; ok_inv: number; ok_turn: number; ok_qty: number | null }>(
    `select f.campaign_id, f.total_investment::float8 first_inv, f.total_turnover::float8 first_turn,
            (select sum(x.qty)::float8 from kam.offer_version_cell x where x.client_id = f.client_id and x.version_id = f.id) first_qty,
            ok.total_investment::float8 ok_inv, ok.total_turnover::float8 ok_turn,
            (select sum(x.qty)::float8 from kam.offer_version_cell x where x.client_id = ok.client_id and x.version_id = ok.id) ok_qty
       from (select distinct on (campaign_id) * from kam.offer_version where client_id=$1 and campaign_id = any($2::uuid[]) and side = 'OUR' order by campaign_id, number) f
       join lateral (select v.* from kam.approval a join kam.offer_version v on v.client_id = a.client_id and v.id = a.version_id
                      where a.client_id = f.client_id and a.campaign_id = f.campaign_id and a.status = 'APPROVED' order by a.round desc limit 1) ok on true`,
    [ctx.clientId, ids]) : { rows: [] };
  type Cons = { key: string | null; name: string; campaigns: number; first_investment: number; approved_investment: number; first_turnover: number; approved_turnover: number; first_qty: number | null; approved_qty: number | null };
  const consOf = (keyOf: (c: (typeof camps)[number]) => [string | null, string]) => {
    const m = new Map<string | null, Cons>();
    for (const r of sideRounds) {
      const c = byCamp.get(r.campaign_id);
      if (!c || c.stage === 'CANCELLED') continue;
      const [k, name] = keyOf(c);
      const a = m.get(k) ?? { key: k, name, campaigns: 0, first_investment: 0, approved_investment: 0, first_turnover: 0, approved_turnover: 0, first_qty: null, approved_qty: null };
      a.campaigns++; a.first_investment += r.first_inv; a.approved_investment += r.ok_inv; a.first_turnover += r.first_turn; a.approved_turnover += r.ok_turn;
      if (r.first_qty !== null) a.first_qty = (a.first_qty ?? 0) + r.first_qty;
      if (r.ok_qty !== null) a.approved_qty = (a.approved_qty ?? 0) + r.ok_qty;
      m.set(k, a);
    }
    const pctOf = (i: number, t: number) => (t > 0 ? Math.round((i / t) * 10000) / 100 : null);
    return [...m.values()].map((a) => ({
      ...a, first_investment: r2(a.first_investment), approved_investment: r2(a.approved_investment), first_turnover: r2(a.first_turnover), approved_turnover: r2(a.approved_turnover),
      first_invest_pct: pctOf(a.first_investment, a.first_turnover), approved_invest_pct: pctOf(a.approved_investment, a.approved_turnover),
      investment_change_pct: growth(a.approved_investment, a.first_investment), turnover_change_pct: growth(a.approved_turnover, a.first_turnover),
    })).sort((x, y) => (y.approved_investment - y.first_investment) - (x.approved_investment - x.first_investment));
  };
  const concessions = { by_network: consOf((c) => [c.network_id, c.network]), by_owner: consOf((c) => [c.owner_id, c.owner]) };

  const inv = counted.reduce((a, c) => a + c.investment, 0);
  const turn = counted.reduce((a, c) => a + c.turnover, 0);
  const pfi = byBrand.reduce((a, b) => a + b.prior_fact_investment, 0);
  const pft = byBrand.reduce((a, b) => a + b.prior_fact_turnover, 0);
  const active = camps.filter((c) => !['CANCELLED', 'CLOSED'].includes(c.stage));
  return {
    year, brand_limited: Boolean(limit),
    kpi: {
      campaigns: camps.length, active: active.length, cancelled: camps.filter((c) => c.stage === 'CANCELLED').length,
      approved: camps.filter((c) => ['APPROVED', 'CONFIRMED', 'FINAL', 'CLOSED'].includes(c.stage)).length,
      approved_investment: r2(counted.filter((c) => ['APPROVED', 'CONFIRMED', 'FINAL', 'CLOSED'].includes(c.stage)).reduce((a, c) => a + c.investment, 0)),
      approved_share_pct: inv > 0 ? Math.round((counted.filter((c) => ['APPROVED', 'CONFIRMED', 'FINAL', 'CLOSED'].includes(c.stage)).reduce((a, c) => a + c.investment, 0) / inv) * 100) : null,
      investment: r2(inv), turnover: r2(turn), roi: roi(inv, turn),
      prior_fact_investment: r2(pfi), prior_fact_turnover: r2(pft), prior_roi: roi(pfi, pft), growth_pct: growth(inv, pfi),
      overdue_control: camps.filter((c) => c.overdue).length, overdue_steps: steps.reduce((a, s) => a + s.overdue, 0),
      with_goal: camps.filter((c) => c.stage !== 'CANCELLED' && c.goal).length,
      first_pass_pct: rr.campaigns ? Math.round((rr.first_pass / rr.campaigns) * 100) : null, rounds: rr.rounds, rejected_rounds: rr.rejected,
    },
    funnel, timing,
    steps: steps.map((s) => ({ ...s, avg_days: s.avg_days === null ? null : Math.round(s.avg_days * 10) / 10 })),
    by_brand: byBrand,
    by_quarter: quarters.map((qq) => ({ ...qq, investment: r2(qq.investment), turnover: r2(qq.turnover), roi: roi(qq.investment, qq.turnover), prior_fact_investment: r2(qq.prior_fact_investment), prior_fact_turnover: r2(qq.prior_fact_turnover), prior_roi: roi(qq.prior_fact_investment, qq.prior_fact_turnover) })),
    by_cycle: cycles.map((cc) => ({ ...cc, investment: r2(cc.investment), turnover: r2(cc.turnover), roi: roi(cc.investment, cc.turnover), prior_fact_investment: r2(cc.prior_fact_investment), prior_fact_turnover: r2(cc.prior_fact_turnover), prior_roi: roi(cc.prior_fact_investment, cc.prior_fact_turnover) })),
    // Каким разрезом открывать (v0.10.2): циклами, если в году больше кампаний с разбивкой по четыре месяца или по циклу, чем поквартальных.
    period_view: periodView,
    by_network: byNetwork, by_owner: byOwner, concessions,
    pulse, upcoming,
  };
}
