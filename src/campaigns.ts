// Кампании и портфель (ТЗ §4). Шаг 1: создание, правка реквизитов, юрлица, переход в переговоры, отмена, история.
// Версии, согласование и подтверждение сетью добавляются на шагах 2–4.

import { GOALS, type Goal } from './planning.js';
import { sqlText, trMap, tt } from './i18n.js';
import { normalizeOfferProfile, offerProfile } from './settings.js';
import { campaignPriceList } from './offer.js';
import { checkBase, linkInfo, networkTotals, type LinkMode } from './linked.js';
import { roiOf } from './money.js';
import { contractState } from './integration.js';
import { randomUUID } from 'node:crypto';
import type { Tx } from './db.js';
import { ApiError, forbidden, invalid, malformed, notFound, required, requiredLabel, tooLong } from './errors.js';
import { type Ctx, campaignVisibility, canEditFor, actsAsOwner } from './access.js';
import { relabel } from './periods.js';
import { type CommandResult, audit, bumpCampaign, campaignEtag, campaignEvent, isUuid, lockCampaign } from './commands.js';
import { closeApproval } from './approval.js';
import { notify } from './notify.js';

export const STAGES = ['NEGOTIATION', 'APPROVAL', 'APPROVED', 'CONFIRMED', 'FINAL', 'CANCELLED', 'CLOSED'] as const;
export type Stage = (typeof STAGES)[number];
export const OPEN_STAGES: Stage[] = ['NEGOTIATION', 'APPROVAL'];
const AGREED_STAGES: Stage[] = ['APPROVED', 'CONFIRMED', 'FINAL'];
const EDITABLE_STAGES: Stage[] = ['NEGOTIATION'];
const CANCELLABLE: Stage[] = ['NEGOTIATION', 'APPROVAL', 'APPROVED', 'CONFIRMED'];

const DATE = /^\d{4}-\d{2}-\d{2}$/;
function dateField(v: unknown, field: string, optional = false): string | null {
  if ((v === undefined || v === null || v === '') && optional) return null;
  if (typeof v !== 'string' || !DATE.test(v) || Number.isNaN(Date.parse(v + 'T00:00:00Z'))) throw invalid(field, tt('Укажите дату в формате ГГГГ-ММ-ДД.'));
  return v;
}
function textField(v: unknown, field: string, max: number, label: string): string {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (!s) throw requiredLabel(field, label);
  if (s.length > max) throw tooLong(field, label, max);
  return s;
}
const addDays = (iso: string, days: number) => new Date(Date.parse(iso + 'T00:00:00Z') + days * 86400_000).toISOString().slice(0, 10);

// Портфель ------------------------------------------------------------------

/**
 * «Не начата» — признак, а не этап (решение 08.12.2026): кампания на «Переговорах с сетью», по которой ещё ничего не сделано —
 * нет ни версии, ни документа, ни встречи (звонка, письма). Считается по данным, КАМ ничего не отмечает.
 */
const NOT_STARTED_SQL = `(c.stage = 'NEGOTIATION'
              and not exists (select 1 from kam.offer_version ov where ov.client_id = c.client_id and ov.campaign_id = c.id)
              and not exists (select 1 from kam.document d where d.client_id = c.client_id and d.campaign_id = c.id and d.archived_at is null)
              and not exists (select 1 from kam.activity a where a.client_id = c.client_id and a.campaign_id = c.id and a.status <> 'CANCELLED'))`;

export interface ListQuery {
  year?: string; stage?: string; type?: string; network?: string; owner?: string; q?: string; overdue?: string; group?: string; brand?: string;
}

type Facet = 'type' | 'network' | 'brand' | 'owner';
const FACETS: Facet[] = ['type', 'network', 'brand', 'owner'];
// Бренд — есть в разбивке текущей версии.
const brandSql = (p: string) => `exists (select 1 from kam.offer_version_cell x join kam.offer_version ov on ov.client_id = x.client_id and ov.id = x.version_id
                 where ov.client_id = c.client_id and ov.campaign_id = c.id and x.brand_id = ${p}
                   and ov.number = (select max(number) from kam.offer_version m where m.client_id = c.client_id and m.campaign_id = c.id))`;

/**
 * Условия отбора портфеля. omit — фильтр, который не учитывается: так считаются варианты для его списка
 * (каждый список показывает только значения, при которых с остальными фильтрами результат не пустой).
 * withStage — учитывать этап и «просрочены» (счётчики этапов считаются без них).
 */
function portfolioWhere(ctx: Ctx, q: ListQuery, opts: { omit?: Facet; withStage: boolean }) {
  const vis = campaignVisibility(ctx, 2);
  const where: string[] = ['c.client_id = $1', vis.sql];
  const params: unknown[] = [ctx.clientId, ...vis.params];
  const push = (v: unknown) => { params.push(v); return `$${params.length}`; };
  if (q.year && /^\d{4}$/.test(q.year)) {
    const y = push(Number(q.year));
    where.push(`daterange(c.period_from, c.period_to, '[]') && daterange(make_date(${y}::int,1,1), make_date(${y}::int,12,31), '[]')`);
  }
  if (opts.omit !== 'type' && q.type && isUuid(q.type)) where.push(`c.type_id = ${push(q.type)}`);
  if (opts.omit !== 'network' && q.network && isUuid(q.network)) where.push(`c.network_id = ${push(q.network)}`);
  if (opts.omit !== 'owner' && q.owner && isUuid(q.owner)) where.push(`c.owner_id = ${push(q.owner)}`);
  if (q.group && isUuid(q.group)) where.push(`n.group_id = ${push(q.group)}`);
  if (opts.omit !== 'brand' && q.brand && isUuid(q.brand)) where.push(brandSql(push(q.brand)));
  if (q.q && q.q.trim()) {
    const term = q.q.trim().slice(0, 100);
    const like = push(`%${term.replace(/[\\%_]/g, (m) => '\\' + m)}%`);
    const num = push(term.replace(/^К-?/i, ''));
    where.push(`(c.title ilike ${like} or n.name ilike ${like} or c.number::text = ${num})`);
  }
  if (opts.withStage) {
    if (q.overdue === '1') where.push(`c.control_date < current_date and c.stage = any(array['NEGOTIATION','APPROVAL'])`);
    if (q.stage && (STAGES as readonly string[]).includes(q.stage)) where.push(`c.stage = ${push(q.stage)}`);
    else if (q.stage === 'ACTIVE') where.push(`c.stage <> all(array['CANCELLED','CLOSED'])`);
    else if (q.stage === 'AGREED') where.push(`c.stage = any(${push(AGREED_STAGES)}::text[])`);
    else if (q.stage === 'NOT_STARTED') where.push(NOT_STARTED_SQL);
  }
  return { sql: where.join(' and '), params };
}

/** Варианты для списков фильтров: значение → число кампаний при остальных выбранных фильтрах. */
async function portfolioFacets(ctx: Ctx, q: ListQuery) {
  const out = {} as Record<Facet, Record<string, number>>;
  await Promise.all(FACETS.map(async (f) => {
    const w = portfolioWhere(ctx, q, { omit: f, withStage: true });
    const from = 'from kam.campaign_with_owner c join kam.network n on n.client_id = c.client_id and n.id = c.network_id';
    const sql = f === 'brand'
      ? `select x.brand_id::text id, count(distinct c.id)::int n ${from}
           join kam.offer_version ov on ov.client_id = c.client_id and ov.campaign_id = c.id
            and ov.number = (select max(number) from kam.offer_version m where m.client_id = c.client_id and m.campaign_id = c.id)
           join kam.offer_version_cell x on x.client_id = ov.client_id and x.version_id = ov.id
          where ${w.sql} group by 1`
      : `select ${f === 'type' ? 'c.type_id' : f === 'network' ? 'c.network_id' : 'c.owner_id'}::text id, count(*)::int n ${from}
          where ${w.sql} group by 1`;
    const { rows } = await ctx.db.query<{ id: string | null; n: number }>(sql, w.params);
    out[f] = Object.fromEntries(rows.filter((r) => r.id).map((r) => [r.id!, r.n]));
  }));
  return out;
}

export async function listCampaigns(ctx: Ctx, q: ListQuery) {
  // Счётчики кнопок относятся к одному портфелю до выбора этапа или просрочки.
  const base = portfolioWhere(ctx, q, { withStage: false });
  const baseWhere = base.sql;
  const stageParams = base.params;
  const full = portfolioWhere(ctx, q, { withStage: true });
  const where = [full.sql];
  const params = full.params;
  const { rows } = await ctx.db.query(
    `select c.id, c.number, c.title, c.stage, c.stage_changed_at, c.period_from, c.period_to, c.control_date, c.updated_at,
            (c.control_date < current_date and c.stage = any(array['NEGOTIATION','APPROVAL'])) overdue,
            ${NOT_STARTED_SQL} not_started,
            n.id network_id, n.name network_name, n.regions network_regions,
            t.id type_id, t.name type_name,
            u.id owner_id, coalesce(u.display_name, ${sqlText(tt('КАМ не назначен'))}) owner_name,
            (select count(*)::int from kam.campaign_legal_entity e where e.client_id = c.client_id and e.campaign_id = c.id) legal_entities,
            v.number version, v.total_investment::float8 investment, v.total_turnover::float8 turnover
       from kam.campaign_with_owner c
       left join lateral (select number, total_investment, total_turnover from kam.offer_version ov
                           where ov.client_id = c.client_id and ov.campaign_id = c.id order by number desc limit 1) v on true
       join kam.network n on n.client_id = c.client_id and n.id = c.network_id
       join kam.campaign_type t on t.client_id = c.client_id and t.id = c.type_id
       left join kam.employee_profile u on u.client_id = c.client_id and u.id = c.owner_id
      where ${where.join(' and ')}
      order by (c.stage = any(array['CANCELLED','CLOSED'])), c.control_date, n.name
      limit 1000`, params);
  const { rows: stageRows } = await ctx.db.query<{ stage: Stage; n: number; overdue: number; not_started: number }>(
    `select c.stage, count(*)::int n,
            count(*) filter (where c.control_date < current_date and c.stage = any(array['NEGOTIATION','APPROVAL']))::int overdue,
            count(*) filter (where ${NOT_STARTED_SQL})::int not_started
       from kam.campaign_with_owner c join kam.network n on n.client_id = c.client_id and n.id = c.network_id
      where ${baseWhere} group by c.stage`, stageParams);
  const byStage = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<Stage, number>;
  let overdue = 0, notStarted = 0;
  for (const r of stageRows) { byStage[r.stage] = r.n; overdue += r.overdue; notStarted += r.not_started; }
  const active = STAGES.filter((s) => s !== 'CANCELLED' && s !== 'CLOSED').reduce((a, s) => a + byStage[s], 0);
  // Суммы — по текущим версиям всей выборки (не только первых 1000 строк), без отменённых.
  const { rows: [sums] } = await ctx.db.query<{ n: number; total: number; investment: number; turnover: number }>(
    `select count(*)::int total, count(v.number) filter (where c.stage <> 'CANCELLED')::int n,
            coalesce(sum(v.total_investment) filter (where c.stage <> 'CANCELLED'), 0)::float8 investment,
            coalesce(sum(v.total_turnover) filter (where c.stage <> 'CANCELLED'), 0)::float8 turnover
       from kam.campaign_with_owner c
       left join lateral (select number, total_investment, total_turnover from kam.offer_version ov
                           where ov.client_id = c.client_id and ov.campaign_id = c.id order by number desc limit 1) v on true
       join kam.network n on n.client_id = c.client_id and n.id = c.network_id
      where ${where.join(' and ')}`, params);
  const investment = Math.round(sums!.investment * 100) / 100;
  const turnover = Math.round(sums!.turnover * 100) / 100;
  // Итоги по годам начала периода условий — для показа в евро по бюджетному курсу года (v0.10.0).
  const { rows: byYear } = await ctx.db.query<{ year: number; investment: number; turnover: number }>(
    `select extract(year from c.period_from)::int "year",
            coalesce(sum(v.total_investment), 0)::float8 investment, coalesce(sum(v.total_turnover), 0)::float8 turnover
       from kam.campaign_with_owner c
       join lateral (select total_investment, total_turnover from kam.offer_version ov
                      where ov.client_id = c.client_id and ov.campaign_id = c.id order by number desc limit 1) v on true
       join kam.network n on n.client_id = c.client_id and n.id = c.network_id
      where ${where.join(' and ')} and c.stage <> 'CANCELLED'
      group by 1 order by 1`, params);
  return {
    items: rows.map((r) => ({ ...r, roi: roiOf(r.investment, r.turnover) })),
    kpi: {
      active, overdue, investment, turnover, roi: roiOf(investment, turnover), with_versions: sums!.n,
      total: sums!.total, truncated: sums!.total > rows.length,
      awaiting_decision: byStage.APPROVAL,
      approved: AGREED_STAGES.reduce((sum, stage) => sum + byStage[stage], 0),
      by_stage: byStage,
      not_started: notStarted,
      by_year: byYear,
    },
    facets: await portfolioFacets(ctx, q),
  };
}

// Карточка ------------------------------------------------------------------

async function loadVisible(ctx: Ctx, id: string, q: Pick<Tx, 'query'> = ctx.db) {
  if (!isUuid(id)) throw notFound();
  const vis = campaignVisibility(ctx, 3);
  const { rows } = await q.query(
    `select c.*, n.name network_name, n.regions network_regions, t.name type_name, t.period_split, t.control_days,
            coalesce(u.display_name, ${sqlText(tt('КАМ не назначен'))}) owner_name, u.email owner_email, cb.display_name created_by_name,
            (c.control_date < current_date and c.stage = any(array['NEGOTIATION','APPROVAL'])) is_overdue,
            ${NOT_STARTED_SQL} not_started,
            cc.offer_profile, cc.price_list_id, pl.name price_list_name, pl.is_main price_list_main,
            cc.base_campaign_id, cc.revise_from::text revise_from, t.link_mode, cc.goal
       from kam.campaign_with_owner c
       join kam.campaign cc on cc.client_id = c.client_id and cc.id = c.id
       left join kam.price_list pl on pl.client_id = cc.client_id and pl.id = cc.price_list_id
       join kam.network n on n.client_id = c.client_id and n.id = c.network_id
       join kam.campaign_type t on t.client_id = c.client_id and t.id = c.type_id
       left join kam.employee_profile u on u.client_id = c.client_id and u.id = c.owner_id
       join kam.employee_profile cb on cb.client_id = c.client_id and cb.id = c.created_by
      where c.client_id = $1 and c.id = $2 and ${vis.sql}`, [ctx.clientId, id, ...vis.params]);
  if (!rows[0]) throw notFound();
  return rows[0] as Record<string, any> & { id: string; stage: Stage; owner_id: string | null; last_owner_id: string | null; network_id: string; revision: number };
}

/** Сеть и период кампании, если пользователь её видит (блок «О сети»). */
export async function visibleCampaign(ctx: Ctx, id: string) {
  const c = await loadVisible(ctx, id);
  return { network_id: c.network_id, period_from: String(c.period_from) };
}

/** Цель переговоров — необязательная (решение Сергея 24.12.2026). */
function goalField(v: unknown): Goal | null {
  if (v === undefined || v === null || v === '') return null;
  if (!GOALS.includes(v as Goal)) throw invalid('goal', tt('Выберите цель из списка.'));
  return v as Goal;
}

function actionsFor(ctx: Ctx, c: { stage: Stage; owner_id: string | null; last_owner_id: string | null }) {
  const edit = canEditFor(ctx, c.owner_id, c.last_owner_id);
  const a: string[] = [];
  if (edit && EDITABLE_STAGES.includes(c.stage)) a.push('EDIT');
  // Пока кампания на согласовании, отменяет её только ответственный КАМ (или ведущий её, пока сеть без КАМа):
  // у согласующего свои решения — согласовать или отклонить (решение Сергея 09.12.2026).
  const sender = actsAsOwner(ctx, c.owner_id, c.last_owner_id);
  if (edit && CANCELLABLE.includes(c.stage) && (c.stage !== 'APPROVAL' || sender)) a.push('CANCEL');
  if (edit && c.stage === 'FINAL') a.push('CLOSE');
  if (edit && (EDITABLE_STAGES.includes(c.stage) || c.stage === 'APPROVED')) a.push('NEW_VERSION');
  if (sender && c.stage === 'NEGOTIATION') a.push('SUBMIT');
  if (edit && c.stage === 'APPROVED') a.push('CONFIRM');
  if (edit && c.stage === 'CONFIRMED') a.push('FINALIZE');
  if (edit && c.stage !== 'CANCELLED' && c.stage !== 'CLOSED') a.push('UPLOAD');
  return a;
}

async function docRef(ctx: Ctx, id: string, at: string, versionId: string | null) {
  const d = (await ctx.db.query<{ id: string; file_name: string; kind: string; mime: string }>('select id, file_name, kind, mime from kam.document where client_id=$1 and id=$2', [ctx.clientId, id])).rows[0];
  const version = versionId
    ? (await ctx.db.query<{ number: number }>('select number from kam.offer_version where client_id=$1 and id=$2', [ctx.clientId, versionId])).rows[0]?.number ?? null
    : null;
  return d ? { ...d, at, version } : null;
}

export async function getCampaign(ctx: Ctx, id: string) {
  const c = await loadVisible(ctx, id);
  const { rows: entities } = await ctx.db.query(
    `select le.id, le.inn, le.name, le.active, (ce.legal_entity_id is not null) selected
       from kam.legal_entity le
       left join kam.campaign_legal_entity ce on ce.client_id = le.client_id and ce.campaign_id = $3 and ce.legal_entity_id = le.id
      where le.client_id = $1 and le.network_id = $2 and (le.active or ce.legal_entity_id is not null)
      order by le.name`, [ctx.clientId, c.network_id, c.id]);
  const { rows: events } = await ctx.db.query(
    `select e.id, e.kind, e.from_stage, e.to_stage, e.comment, e.payload, e.at,
            u.display_name || coalesce(${sqlText(tt(' за '))} || ob.display_name, '') || coalesce(${sqlText(tt(' (вошёл '))} || i.display_name || ')', '') actor_name
       from kam.campaign_event e left join kam.employee_profile u on u.client_id = e.client_id and u.id = e.actor
       left join kam.employee_profile i on i.client_id = e.client_id and i.id = e.impersonator
       left join kam.employee_profile ob on ob.client_id = e.client_id and ob.id = e.on_behalf_of
      where e.client_id = $1 and e.campaign_id = $2 order by e.at desc, e.id`, [ctx.clientId, c.id]);
  const overdue = Boolean(c.is_overdue);
  return {
    data: {
      id: c.id, number: c.number, title: c.title, stage: c.stage, stage_changed_at: c.stage_changed_at, cancel_reason: c.cancel_reason,
      period_from: c.period_from, period_to: c.period_to, control_date: c.control_date, overdue, not_started: c.not_started,
      network: { id: c.network_id, name: c.network_name, regions: c.network_regions },
      type: { id: c.type_id, name: c.type_name, period_split: c.period_split }, goal: c.goal ?? null,
      // ТЗ v0.3: профиль предложения кампании и справочник цен (не основной — виден согласующему).
      offer_profile: normalizeOfferProfile(c.offer_profile),
      price_list: c.price_list_id ? { id: c.price_list_id, name: c.price_list_name, is_main: Boolean(c.price_list_main) } : null,
      // ТЗ v0.3, этап 4: связь с базовой (дополнение, пересмотр) и итог по сети вместе с базовой.
      link: await linkInfo(ctx.db, ctx.clientId, { id: c.id, base_campaign_id: c.base_campaign_id, revise_from: c.revise_from, link_mode: c.link_mode }),
      network_totals: await networkTotals(ctx.db, ctx.clientId, { id: c.id, base_campaign_id: c.base_campaign_id, revise_from: c.revise_from, link_mode: c.link_mode }),
      owner: { id: c.owner_id, name: c.owner_name, email: c.owner_email },
      created_by: c.created_by_name, created_at: c.created_at, updated_at: c.updated_at, revision: c.revision,
      legal_entities: entities, events, actions: actionsFor(ctx, c),
      confirmation: c.confirmation_document_id ? await docRef(ctx, c.confirmation_document_id, c.confirmed_at, c.confirmed_version_id) : null,
      final_terms: c.final_document_id ? await docRef(ctx, c.final_document_id, c.finalized_at, c.final_version_id) : null,
      // Передача в «Договоры» (§6.5): ссылка на мастер — только ответственному КАМу; связь с договором видна всем.
      ...(await contractState(ctx.db, ctx.clientId, c as never, ctx.principal.userId, ctx.access.permissions)),
    },
    etag: campaignEtag(c.id, c.revision, c.owner_id),
  };
}

// Проверки реквизитов -------------------------------------------------------

/** Старые формы передают owner_id. Сверяем его с сетью, чтобы не принять устаревшее назначение. */
function checkSubmittedOwner(value: unknown, current: string | null) {
  if (value !== undefined && value !== current) {
    throw invalid('owner_id', tt('Ответственного определяет закрепление аптечной сети. Обновите карточку.'), 'OWNER_FROM_NETWORK');
  }
}

async function checkEntities(tx: Tx, ctx: Ctx, networkId: string, ids: unknown): Promise<string[]> {
  if (ids === undefined) {
    const { rows } = await tx.query<{ id: string }>('select id from kam.legal_entity where client_id=$1 and network_id=$2 and active order by name', [ctx.clientId, networkId]);
    if (!rows.length) throw invalid('legal_entity_ids', tt('У сети нет действующих юрлиц. Добавьте ИНН в справочнике сетей.'), 'NO_LEGAL_ENTITIES');
    return rows.map((r) => r.id);
  }
  if (!Array.isArray(ids) || !ids.every(isUuid)) throw malformed('legal_entity_ids');
  const uniq = [...new Set(ids)];
  if (!uniq.length) throw invalid('legal_entity_ids', tt('Выберите хотя бы одно юрлицо сети.'), 'NO_LEGAL_ENTITIES');
  const { rows } = await tx.query<{ id: string }>(
    'select id from kam.legal_entity where client_id=$1 and network_id=$2 and active and id = any($3::uuid[])', [ctx.clientId, networkId, uniq]);
  if (rows.length !== uniq.length) throw invalid('legal_entity_ids', tt('Выбранное юрлицо не относится к этой сети или отключено. Обновите список юрлиц.'));
  return uniq;
}

async function overlaps(tx: Tx, ctx: Ctx, c: { id: string | null; network_id: string; type_id: string; period_from: string; period_to: string }) {
  const { rows } = await tx.query<{ id: string; number: number; title: string }>(
    `select id, number, title from kam.campaign
      where client_id=$1 and network_id=$2 and type_id=$3 and ($4::uuid is null or id <> $4)
        and stage <> all(array['CANCELLED','CLOSED'])
        and daterange(period_from, period_to, '[]') && daterange($5::date, $6::date, '[]')
      order by number`, [ctx.clientId, c.network_id, c.type_id, c.id, c.period_from, c.period_to]);
  return rows.length ? [{ code: 'PERIOD_OVERLAP', message: tt('У сети уже есть кампания этого типа на пересекающийся период.'), campaigns: rows }] : [];
}

const STAGE_RU: Record<string, string> = trMap({ NEGOTIATION: 'переговоры с сетью', APPROVAL: 'внутреннее согласование', APPROVED: 'согласовано внутри', CONFIRMED: 'подтверждено сетью', FINAL: 'финальные условия' });
/**
 * Тип «одна кампания на сеть и период»: вторая открытая кампания этого типа у сети на пересекающийся период запрещена.
 * Сообщение называет имеющуюся кампанию и что делать (решение Сергея 09.12.2026).
 */
async function forbidDuplicate(tx: Tx, ctx: Ctx, c: { id: string | null; network_id: string; type_id: string; period_from: string; period_to: string }) {
  const one = (await tx.query<{ one_per_period: boolean; name: string }>('select one_per_period, name from kam.campaign_type where client_id=$1 and id=$2', [ctx.clientId, c.type_id])).rows[0];
  if (!one?.one_per_period) return;
  const { rows } = await tx.query<{ id: string; number: number; title: string; stage: string; owner: string | null; network: string; period_from: string; period_to: string }>(
    `select c.id, c.number, c.title, c.stage, u.display_name owner, n.name network, c.period_from::text period_from, c.period_to::text period_to
       from kam.campaign_with_owner c join kam.network n on n.client_id = c.client_id and n.id = c.network_id
       left join kam.employee_profile u on u.client_id = c.client_id and u.id = c.owner_id
      where c.client_id=$1 and c.network_id=$2 and c.type_id=$3 and ($4::uuid is null or c.id <> $4)
        and c.stage <> all(array['CANCELLED','CLOSED'])
        and daterange(c.period_from, c.period_to, '[]') && daterange($5::date, $6::date, '[]')
      order by c.number limit 1`, [ctx.clientId, c.network_id, c.type_id, c.id, c.period_from, c.period_to]);
  const d = rows[0];
  if (!d) return;
  const no = tt('К-{p0}', { p0: String(d.number).padStart(4, '0') });
  throw new ApiError(409, 'DUPLICATE_CAMPAIGN',
    tt('У сети «{network}» уже есть кампания «{title}» ({no}, {p0}{p1}) того же типа «{name}» на пересекающийся период. ', { network: d.network, title: d.title, no: no, p0: STAGE_RU[d.stage] ?? d.stage, p1: d.owner ? tt(', ведёт {owner}', { owner: d.owner }) : '', name: one.name })
    + tt('Продолжите работу в ней или отмените её, если нужно начать заново.'),
    { campaign: { id: d.id, number: d.number, title: d.title } }, 'type_id');
}

// Команды -------------------------------------------------------------------

export async function createCampaign(tx: Tx, ctx: Ctx, b: Record<string, unknown>): Promise<CommandResult> {
  if (!ctx.access.permissions.has('CAMPAIGN_EDIT') && !ctx.access.permissions.has('CAMPAIGN_EDIT_SUBORDINATES')) throw forbidden(tt('В вашей роли нельзя создавать кампании.'));
  if (!isUuid(b.network_id)) throw required('network_id', tt('Выберите аптечную сеть.'));
  if (!isUuid(b.type_id)) throw required('type_id', tt('Выберите тип кампании.'));
  const net = (await tx.query<{ archived: boolean }>('select archived from kam.network where client_id=$1 and id=$2 for share', [ctx.clientId, b.network_id])).rows[0];
  if (!net || net.archived) throw invalid('network_id', tt('Выбранная сеть удалена или в архиве. Обновите страницу.'));
  const type = (await tx.query<{ control_days: number; archived: boolean; link_mode: LinkMode }>('select control_days, archived, link_mode from kam.campaign_type where client_id=$1 and id=$2', [ctx.clientId, b.type_id])).rows[0];
  if (!type || type.archived) throw invalid('type_id', tt('Выбранный тип кампании удалён или в архиве. Обновите страницу и выберите другой.'));
  const title = textField(b.title, 'title', 200, tt('Название кампании'));
  const from = dateField(b.period_from, 'period_from')!;
  const to = dateField(b.period_to, 'period_to')!;
  if (to < from) throw invalid('period_to', tt('Дата окончания периода раньше даты начала.'));
  const control = dateField(b.control_date, 'control_date', true) ?? addDays(from, -type.control_days);
  if (control > to) throw invalid('control_date', tt('Контрольная дата должна быть не позже окончания периода.'));
  const ownerId = (await tx.query<{ user_id: string }>(
    'select user_id from kam.kam_assignment where client_id=$1 and network_id=$2 and valid @> current_date',
    [ctx.clientId, b.network_id])).rows[0]?.user_id;
  if (!ownerId || !canEditFor(ctx, ownerId)) {
    if (ownerId && ctx.access.permissions.has('CAMPAIGN_EDIT_SUBORDINATES')) {
      throw invalid('network_id', tt('Эта сеть не закреплена ни за вами, ни за вашими подчинёнными.'), 'OWNER_NOT_ALLOWED');
    }
    throw invalid('network_id', tt('Выберите сеть, закреплённую за вами или вашим подчинённым.'), 'NETWORK_NOT_ASSIGNED');
  }
  checkSubmittedOwner(b.owner_id, ownerId);
  const entities = await checkEntities(tx, ctx, b.network_id, b.legal_entity_ids);
  const id = randomUUID();
  // Связанная кампания (дополняет / пересматривает): базовая обязательна; правило «одна кампания типа на сеть и период» к ней не применяется.
  const link = await checkBase(tx, ctx.clientId, type.link_mode, b, b.network_id, from, to);
  if (type.link_mode === 'STANDALONE') await forbidDuplicate(tx, ctx, { id: null, network_id: b.network_id, type_id: b.type_id, period_from: from, period_to: to });
  const warnings = await overlaps(tx, ctx, { id: null, network_id: b.network_id, type_id: b.type_id, period_from: from, period_to: to });
  const counter = await tx.query<{ last_no: number }>(
    `insert into kam.campaign_counter(client_id, last_no) values ($1, 1)
     on conflict (client_id) do update set last_no = kam.campaign_counter.last_no + 1 returning last_no`, [ctx.clientId]);
  const last_no = counter.rows[0]!.last_no;
  const goal = goalField(b.goal);
  const profile = await offerProfile(tx, ctx.clientId);
  const priceListId = await campaignPriceList(tx, ctx.clientId, profile, b.price_list_id);
  await tx.query(
    `insert into kam.campaign(client_id, id, number, network_id, type_id, title, period_from, period_to, control_date, owner_id, stage, created_by, offer_profile, price_list_id, base_campaign_id, revise_from, goal)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'NEGOTIATION',$11,$12,$13,$14,$15,$16)`,
    // Профиль предложения компании на момент создания (ТЗ v0.3): смена профиля потом не меняет эту кампанию.
    // В упаковках — справочник цен: выбранный или основной.
    [ctx.clientId, id, last_no, b.network_id, b.type_id, title, from, to, control, ownerId, ctx.principal.userId, JSON.stringify(profile), priceListId, link.base, link.reviseFrom, goal]);
  for (const e of entities) {
    await tx.query('insert into kam.campaign_legal_entity(client_id, campaign_id, legal_entity_id) values ($1,$2,$3)', [ctx.clientId, id, e]);
  }
  // Этапа «Подготовка» нет (08.12.2026): созданная кампания сразу на «Переговорах с сетью».
  await campaignEvent(tx, ctx, id, 'CREATED', { to: 'NEGOTIATION', payload: link.base ? { base_campaign_id: link.base, mode: type.link_mode, revise_from: link.reviseFrom } : undefined });
  await audit(tx, ctx, { entityType: 'campaign', entityId: id, action: 'CREATE', after: { title, network_id: b.network_id, type_id: b.type_id, period_from: from, period_to: to, control_date: control, owner_id: ownerId, legal_entity_ids: entities, goal } });
  return { status: 201, body: { id, number: last_no, warnings }, etag: campaignEtag(id, 1, ownerId) };
}

export async function updateCampaign(tx: Tx, ctx: Ctx, id: string, ifMatch: string | undefined, b: Record<string, unknown>): Promise<CommandResult> {
  const locked = await lockCampaign(tx, ctx, id, ifMatch);
  const before = await loadVisible(ctx, id, tx);
  if (!canEditFor(ctx, before.owner_id, before.last_owner_id)) throw forbidden();
  checkSubmittedOwner(b.owner_id, before.owner_id);
  if (!EDITABLE_STAGES.includes(before.stage)) throw new ApiError(409, 'STAGE_LOCKED', tt('Реквизиты меняются только на этапе «Переговоры с сетью».'));
  const next = {
    title: b.title === undefined ? before.title : textField(b.title, 'title', 200, tt('Название кампании')),
    period_from: b.period_from === undefined ? before.period_from : dateField(b.period_from, 'period_from')!,
    period_to: b.period_to === undefined ? before.period_to : dateField(b.period_to, 'period_to')!,
    control_date: b.control_date === undefined ? before.control_date : dateField(b.control_date, 'control_date')!,
    goal: b.goal === undefined ? (before.goal as Goal | null) : goalField(b.goal),
  };
  if (next.period_to < next.period_from) throw invalid('period_to', tt('Дата окончания периода раньше даты начала.'));
  if (next.control_date > next.period_to) throw invalid('control_date', tt('Контрольная дата должна быть не позже окончания периода.'));
  await tx.query(
    // Перенос контрольной даты снова включает уведомление о её просрочке.
    `update kam.campaign set title=$3, period_from=$4, period_to=$5, control_date=$6, goal=$7,
            control_overdue_notified_at = case when control_date is distinct from $6::date then null else control_overdue_notified_at end
      where client_id=$1 and id=$2`,
    [ctx.clientId, id, next.title, next.period_from, next.period_to, next.control_date, next.goal]);
  let entities: string[] | undefined;
  if (b.legal_entity_ids !== undefined) {
    entities = await checkEntities(tx, ctx, locked.network_id, b.legal_entity_ids);
    await tx.query('delete from kam.campaign_legal_entity where client_id=$1 and campaign_id=$2', [ctx.clientId, id]);
    for (const e of entities) await tx.query('insert into kam.campaign_legal_entity(client_id, campaign_id, legal_entity_id) values ($1,$2,$3)', [ctx.clientId, id, e]);
  }
  const rev = await bumpCampaign(tx, ctx, id);
  const changes: string[] = [];
  if (next.title !== before.title) changes.push(tt('название'));
  if (next.period_from !== before.period_from || next.period_to !== before.period_to) changes.push(tt('период'));
  if (next.control_date !== before.control_date) changes.push(tt('контрольная дата'));
  if (next.goal !== before.goal) changes.push(tt('цель'));
  if (entities) changes.push(tt('юрлица'));
  if (changes.length) await campaignEvent(tx, ctx, id, 'UPDATED', { payload: { changes } });
  await audit(tx, ctx, { entityType: 'campaign', entityId: id, action: 'UPDATE',
    before: { title: before.title, period_from: before.period_from, period_to: before.period_to, control_date: before.control_date, goal: before.goal },
    after: { ...next, ...(entities ? { legal_entity_ids: entities } : {}) } });
  await forbidDuplicate(tx, ctx, { id, network_id: locked.network_id, type_id: before.type_id, period_from: next.period_from, period_to: next.period_to });
  const warnings = await overlaps(tx, ctx, { id, network_id: locked.network_id, type_id: before.type_id, period_from: next.period_from, period_to: next.period_to });
  return { status: 200, body: { id, revision: rev, warnings }, etag: campaignEtag(id, rev, before.owner_id) };
}

const STAGE_DOCS: Record<string, { kinds: string[]; code: string; message: string }> = {
  CONFIRM: { kinds: ['NETWORK_CONFIRMATION', 'SIGNED_CONTRACT'], code: 'CONFIRMATION_DOCUMENT_REQUIRED', get message() { return tt('Приложите подтверждение сети: документ типа «Подтверждение сети» или «Подписанный договор».'); } },
  FINALIZE: { kinds: ['FINAL_TERMS', 'SIGNED_CONTRACT'], code: 'FINAL_DOCUMENT_REQUIRED', get message() { return tt('Приложите финальный файл условий: документ типа «Финальные условия» или «Подписанный договор».'); } },
};

export async function transition(tx: Tx, ctx: Ctx, id: string, ifMatch: string | undefined, b: { action?: unknown; comment?: unknown; document_id?: unknown }): Promise<CommandResult> {
  const locked = await lockCampaign(tx, ctx, id, ifMatch);
  await loadVisible(ctx, id, tx);
  const action = b.action;
  const comment = typeof b.comment === 'string' ? b.comment.trim() : '';
  if (comment.length > 2000) throw tooLong('comment', tt('Комментарий'), 2000);
  const allowed = actionsFor(ctx, { stage: locked.stage as Stage, owner_id: locked.owner_id, last_owner_id: locked.last_owner_id });
  if (typeof action !== 'string' || !['CANCEL', 'CLOSE', 'CONFIRM', 'FINALIZE'].includes(action)) throw invalid('action', tt('Это действие недоступно. Обновите карточку.'));
  if (!allowed.includes(action)) {
    if (!canEditFor(ctx, locked.owner_id, locked.last_owner_id)) throw forbidden();
    throw new ApiError(409, 'TRANSITION_NOT_ALLOWED', tt('Это действие недоступно на текущем этапе кампании. Обновите карточку.'), { stage: locked.stage });
  }
  let to: Stage;
  let doc: { id: string; file_name: string } | undefined;
  if (action === 'CONFIRM' || action === 'FINALIZE') {
    const rule = STAGE_DOCS[action]!;
    if (!isUuid(b.document_id)) throw new ApiError(422, rule.code, rule.message, {}, 'document_id');
    doc = (await tx.query<{ id: string; file_name: string }>(
      'select id, file_name from kam.document where client_id=$1 and campaign_id=$2 and id=$3 and archived_at is null and kind = any($4::text[])',
      [ctx.clientId, id, b.document_id, rule.kinds])).rows[0];
    if (!doc) throw new ApiError(422, rule.code, rule.message, {}, 'document_id');
  }
  if (action === 'CONFIRM') to = 'CONFIRMED';
  else if (action === 'FINALIZE') to = 'FINAL';
  else if (action === 'CLOSE') to = 'CLOSED';
  else {
    if (!comment) throw required('comment', tt('Укажите причину отмены.'));
    to = 'CANCELLED';
  }
  // Исполнители шага, который сейчас ждёт решения: при отмене они узнают, что решать больше нечего.
  const activeApprovers = to === 'CANCELLED' ? (await tx.query<{ u: string }>(
    `select distinct unnest(s.candidates) u from kam.approval a join kam.approval_step s on s.client_id = a.client_id and s.approval_id = a.id
      where a.client_id=$1 and a.campaign_id=$2 and a.status='IN_PROGRESS' and s.status='ACTIVE'`, [ctx.clientId, id])).rows.map((r) => r.u) : [];
  if (to === 'CANCELLED') await closeApproval(tx, ctx.clientId, id, 'CANCELLED');
  await tx.query(
    'update kam.campaign set stage=$3, stage_changed_at=now(), cancel_reason=$4 where client_id=$1 and id=$2',
    [ctx.clientId, id, to, to === 'CANCELLED' ? comment : null]);
  // Версия фиксируется вместе с документом этапа: подтверждённые сетью и финальные условия — это конкретная версия разбивки.
  // Фиксируется последняя версия: после «Согласовано внутри» новая версия в пределах допусков и без новых шагов маршрута
  // сохраняет согласование (решения Сергея 09.12 и 10.12.2026), и сеть подтверждает именно её. Окно подтверждения показывает её номер.
  let version: { id: string; number: number } | undefined;
  if (action === 'CONFIRM' || action === 'FINALIZE') {
    version = (await tx.query<{ id: string; number: number }>(
      'select id, number from kam.offer_version where client_id=$1 and campaign_id=$2 order by number desc limit 1', [ctx.clientId, id])).rows[0];
    if (!version) throw new ApiError(422, 'VERSION_REQUIRED', tt('У кампании нет версии предложения.'));
  }
  if (action === 'CONFIRM') await tx.query('update kam.campaign set confirmation_document_id=$3, confirmed_at=now(), confirmed_version_id=$4 where client_id=$1 and id=$2', [ctx.clientId, id, doc!.id, version!.id]);
  if (action === 'FINALIZE') await tx.query('update kam.campaign set final_document_id=$3, finalized_at=now(), final_version_id=$4 where client_id=$1 and id=$2', [ctx.clientId, id, doc!.id, version!.id]);
  const rev = await bumpCampaign(tx, ctx, id);
  await campaignEvent(tx, ctx, id, 'STAGE', { from: locked.stage, to, comment: comment || null, payload: doc ? { document_id: doc.id, file_name: doc.file_name, version: version?.number } : undefined });
  if (action === 'CONFIRM') {
    // Сеть подтвердила условия: узнают согласовавшие и руководитель ответственного.
    const { rows } = await tx.query<{ u: string; title: string; network: string }>(
      `select distinct s.decided_by u, c.title, n.name network from kam.approval a join kam.approval_step s on s.client_id = a.client_id and s.approval_id = a.id and s.status = 'APPROVED'
         join kam.campaign c on c.client_id = a.client_id and c.id = a.campaign_id join kam.network n on n.client_id = c.client_id and n.id = c.network_id
        where a.client_id=$1 and a.campaign_id=$2 and a.status='APPROVED'`, [ctx.clientId, id]);
    const mgr = (await tx.query<{ m: string }>('select manager_id m from kam.user_manager where client_id=$1 and user_id=$2 and valid @> current_date', [ctx.clientId, locked.owner_id])).rows[0]?.m;
    const names = (await tx.query<{ title: string; network: string }>('select c.title, n.name network from kam.campaign c join kam.network n on n.client_id=c.client_id and n.id=c.network_id where c.client_id=$1 and c.id=$2', [ctx.clientId, id])).rows[0]!;
    await notify(tx, ctx.clientId, { kind: 'CONFIRMED', users: [...rows.map((r) => r.u), mgr], campaignId: id, actorId: ctx.principal.userId,
      title: tt('Сеть подтвердила условия: {network} — {title}', { network: names.network, title: names.title }), body: tt('Подтверждение: {p0}', { p0: doc!.file_name }) });
  }
  if (to === 'CANCELLED') {
    // Отмена — не молча: узнают ответственный КАМ, его руководитель и согласующие идущего раунда (кроме отменившего).
    const mgr = locked.owner_id ? (await tx.query<{ m: string }>('select manager_id m from kam.user_manager where client_id=$1 and user_id=$2 and valid @> current_date', [ctx.clientId, locked.owner_id])).rows[0]?.m : null;
    const names = (await tx.query<{ title: string; network: string; actor: string | null }>(
      `select c.title, n.name network, (select display_name from kam.employee_profile u where u.client_id = c.client_id and u.id = $3) actor
         from kam.campaign c join kam.network n on n.client_id=c.client_id and n.id=c.network_id where c.client_id=$1 and c.id=$2`, [ctx.clientId, id, ctx.principal.userId])).rows[0]!;
    await notify(tx, ctx.clientId, { kind: 'CANCELLED', users: [locked.owner_id, mgr, ...activeApprovers], campaignId: id, actorId: ctx.principal.userId,
      title: tt('Кампания отменена: {network} — {title}', { network: names.network, title: names.title }), body: `${names.actor ?? tt('Сотрудник')}: ${comment}` });
  }
  await audit(tx, ctx, { entityType: 'campaign', entityId: id, action, before: { stage: locked.stage }, after: { stage: to }, reason: comment || null });
  return { status: 200, body: { id, stage: to, revision: rev }, etag: campaignEtag(id, rev, locked.owner_id) };
}

// Снимок финальных условий ------------------------------------------------------

/**
 * Финальное состояние кампании для выгрузки в систему исполнения контрактов (PharmaCheck): сеть, юрлица по ИНН,
 * период, финальная версия с разбивкой позиция (бренд или SKU) × период и файл финальных условий. Доступно после этапа «Финальные условия».
 * Формат выгрузки в PharmaCheck ещё согласуется: это источник данных для неё, а не сам файл выгрузки.
 */
export async function finalSnapshot(ctx: Ctx, id: string) {
  const c = await loadVisible(ctx, id);
  if (!['FINAL', 'CLOSED'].includes(c.stage) || !c.final_version_id) {
    throw new ApiError(409, 'NOT_FINAL', tt('Финальные условия ещё не зафиксированы: кампания не на этапе «Финальные условия».'));
  }
  const { rows: entities } = await ctx.db.query<{ inn: string; name: string }>(
    `select le.inn, le.name from kam.campaign_legal_entity ce join kam.legal_entity le on le.client_id = ce.client_id and le.id = ce.legal_entity_id
      where ce.client_id=$1 and ce.campaign_id=$2 order by le.name`, [ctx.clientId, c.id]);
  const v = (await ctx.db.query<{ id: string; number: number; periods: { key: string; label: string; from: string; to: string }[]; investment: number; turnover: number; created_at: string; price_list: string | null }>(
    `select v.id, v.number, v.periods, v.total_investment::float8 investment, v.total_turnover::float8 turnover, v.created_at, pl.name price_list
       from kam.offer_version v left join kam.price_list pl on pl.client_id = v.client_id and pl.id = v.price_list_id
      where v.client_id=$1 and v.id=$2`, [ctx.clientId, c.final_version_id])).rows[0]!;
  // Строки по SKU (ТЗ v0.3, v0.8.10): у ячейки — SKU с кодом ERP, упаковки, цена и процент; мастер «Договоров»
  // сопоставляет условия по коду SKU. В профиле «бренды» поля SKU пустые, деньги есть всегда.
  const { rows: cells } = await ctx.db.query<{ brand_id: string; brand: string; sku_id: string | null; sku: string | null; sku_code: string | null;
    period_key: string; investment: number; turnover: number; qty: number | null; price: number | null; invest_pct: number | null }>(
    `select x.brand_id, b.name brand, x.sku_id, s.name sku, s.code sku_code, x.period_key, x.investment::float8 investment, x.turnover::float8 turnover,
            x.qty::float8 qty, x.price::float8 price, x.invest_pct::float8 invest_pct
       from kam.offer_version_cell x join kam.brand b on b.client_id = x.client_id and b.id = x.brand_id
       left join kam.sku s on s.client_id = x.client_id and s.id = x.sku_id
      where x.client_id=$1 and x.version_id=$2 order by b.name, s.name nulls first, x.period_key`, [ctx.clientId, v.id]);
  const doc = (await ctx.db.query<{ id: string; file_name: string; kind: string; sha256: string }>(
    'select id, file_name, kind, sha256 from kam.document where client_id=$1 and id=$2', [ctx.clientId, c.final_document_id])).rows[0] ?? null;
  return {
    campaign: { id: c.id, number: c.number, title: c.title, type: c.type_name, period_from: c.period_from, period_to: c.period_to, stage: c.stage, finalized_at: c.finalized_at },
    network: { id: c.network_id, name: c.network_name },
    legal_entities: entities,
    owner: { id: c.owner_id, name: c.owner_name, email: c.owner_email },
    version: { number: v.number, created_at: v.created_at, periods: relabel(v.periods), total_investment: v.investment, total_turnover: v.turnover,
      profile: normalizeOfferProfile(c.offer_profile), price_list: v.price_list, cells },
    final_document: doc,
    vat: 'NOT_SPECIFIED',
  };
}
