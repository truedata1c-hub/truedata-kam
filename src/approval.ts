// Согласование кампании (ТЗ §4–5): отправка с заморозкой маршрута, отзыв, решения, «Согласование», замещения.

import { sqlText, tt } from './i18n.js';
import { randomUUID } from 'node:crypto';
import type { Tx } from './db.js';
import { ApiError, forbidden, invalid, notFound, required, tooLong } from './errors.js';
import { type Ctx, campaignVisibility, canEditFor, actsAsOwner, requirePermission } from './access.js';
import { type CommandResult, audit, bumpCampaign, campaignEtag, campaignEvent, isUuid, lockCampaign } from './commands.js';
import { canSee, computeRoute, directory } from './routes.js';
import { roiOf, CURRENCY_SIGN, currencyOf, fmtMoney } from './money.js';
import { notify } from './notify.js';

type Q = Pick<Tx, 'query'>;

/** Срок решения: N рабочих дней (пн–пт) от даты начала шага. */
export function addWorkdays(iso: string, n: number): string {
  let t = Date.parse(iso + 'T00:00:00Z');
  let left = n;
  while (left > 0) {
    t += 86400_000;
    const wd = new Date(t).getUTCDay();
    if (wd !== 0 && wd !== 6) left -= 1;
  }
  return new Date(t).toISOString().slice(0, 10);
}

const today = async (q: Q) => (await q.query<{ d: string }>('select current_date::text d')).rows[0]!.d;

async function visibleCampaign(q: Q, ctx: Ctx, id: string) {
  if (!isUuid(id)) throw notFound();
  const vis = campaignVisibility(ctx, 3);
  const c = (await q.query<{ id: string; stage: string; owner_id: string | null; last_owner_id: string | null; revision: number; owner_name: string | null }>(
    `select c.id, c.stage, c.owner_id, c.last_owner_id, c.revision,
            (select u.display_name from kam.employee_profile u where u.client_id = c.client_id and u.id = c.owner_id) owner_name
       from kam.campaign_with_owner c where c.client_id=$1 and c.id=$2 and ${vis.sql}`,
    [ctx.clientId, id, ...vis.params])).rows[0];
  if (!c) throw notFound();
  return c;
}

async function latestVersion(q: Q, clientId: string, campaignId: string) {
  return (await q.query<{ id: string; number: number; justification: string; investment: number; turnover: number }>(
    `select id, number, justification, total_investment::float8 investment, total_turnover::float8 turnover
       from kam.offer_version where client_id=$1 and campaign_id=$2 order by number desc limit 1`, [clientId, campaignId])).rows[0];
}

async function versionRejected(q: Q, clientId: string, versionId: string) {
  return Boolean((await q.query("select 1 from kam.approval where client_id=$1 and version_id=$2 and status='REJECTED'", [clientId, versionId])).rowCount);
}

async function activeApproval(q: Q, clientId: string, campaignId: string) {
  return (await q.query<{ id: string; round: number; submitted_by: string; version_id: string }>(
    "select id, round, submitted_by, version_id from kam.approval where client_id=$1 and campaign_id=$2 and status='IN_PROGRESS' for update",
    [clientId, campaignId])).rows[0];
}

async function setStage(tx: Tx, ctx: Ctx, id: string, from: string, to: string, comment: string | null) {
  await tx.query('update kam.campaign set stage=$3, stage_changed_at=now() where client_id=$1 and id=$2', [ctx.clientId, id, to]);
  await campaignEvent(tx, ctx, id, 'STAGE', { from, to, comment });
}

/** Закрывает идущее согласование (отмена кампании, новая версия вне допусков). */
export async function closeApproval(tx: Tx, clientId: string, campaignId: string, status: 'CANCELLED' | 'SUPERSEDED' | 'WITHDRAWN') {
  const a = await activeApproval(tx, clientId, campaignId);
  if (!a) return null;
  await tx.query("update kam.approval set status=$3, finished_at=now() where client_id=$1 and id=$2", [clientId, a.id, status]);
  await tx.query("update kam.approval_step set status='CANCELLED' where client_id=$1 and approval_id=$2 and status in ('ACTIVE','WAITING')", [clientId, a.id]);
  await retireStepNotifications(tx, clientId, campaignId);
  return a;
}

/**
 * Шаг больше не ждёт решения (решён, отклонён, отозван, кампания отменена или отправлена заново): прежние
 * «Нужно ваше решение», напоминания и просрочки по кампании отмечаются прочитанными — иначе в колокольчике
 * висят призывы, по которым решать уже нечего (замечание Сергея 09.12.2026). Сами уведомления остаются в списке.
 */
export async function retireStepNotifications(q: Q, clientId: string, campaignId: string) {
  await q.query(
    `update kam.notification set read_at = now()
      where client_id=$1 and campaign_id=$2 and read_at is null and kind = any(array['STEP_ASSIGNED','STEP_REMINDER','STEP_OVERDUE'])`,
    [clientId, campaignId]);
}

// Уведомления ----------------------------------------------------------------------

async function campaignLabel(q: Q, clientId: string, id: string) {
  const r = (await q.query<{ title: string; network: string; owner_id: string | null; last_owner_id: string | null }>(
    'select c.title, n.name network, c.owner_id, c.last_owner_id from kam.campaign_with_owner c join kam.network n on n.client_id = c.client_id and n.id = c.network_id where c.client_id=$1 and c.id=$2', [clientId, id])).rows[0]!;
  return { ...r, label: `${r.network} — ${r.title}` };
}

/** Исполнители шага и их заместители на сегодня. */
async function withDeputies(q: Q, clientId: string, users: string[]) {
  const { rows } = await q.query<{ d: string }>('select deputy_id d from kam.substitution where client_id=$1 and user_id = any($2::uuid[]) and valid @> current_date', [clientId, users]);
  return [...users, ...rows.map((r) => r.d)];
}

export async function notifyStep(q: Q, ctx: Ctx, campaignId: string, step: { title: string; candidates: string[]; due: string | null }) {
  const c = await campaignLabel(q, ctx.clientId, campaignId);
  await notify(q, ctx.clientId, { kind: 'STEP_ASSIGNED', users: await withDeputies(q, ctx.clientId, step.candidates), campaignId, actorId: ctx.principal.userId,
    title: tt('Нужно ваше решение: {label}', { label: c.label }), body: tt('Шаг «{title}»{p0}.{p1}', { title: step.title, p0: step.due ? tt(', срок — {p0}', { p0: step.due.split('-').reverse().join('.') }) : '', p1: await priceListNote(q, ctx.clientId, campaignId) }) });
}

/** ТЗ v0.3: согласующий видит в уведомлении, что утверждается ответ сети и что цены не из основного справочника. */
async function priceListNote(q: Q, clientId: string, campaignId: string) {
  const r = (await q.query<{ name: string }>(
    `select p.name from kam.campaign c join kam.price_list p on p.client_id=c.client_id and p.id=c.price_list_id
      where c.client_id=$1 and c.id=$2 and not p.is_main`, [clientId, campaignId])).rows[0];
  const side = (await q.query<{ side: string }>(
    `select v.side from kam.approval a join kam.offer_version v on v.client_id=a.client_id and v.id=a.version_id
      where a.client_id=$1 and a.campaign_id=$2 order by a.round desc limit 1`, [clientId, campaignId])).rows[0]?.side;
  return `${side === 'NETWORK' ? tt(' Согласуется ответ сети.') : ''}${r ? tt(' Цены — из справочника «{name}», не основного.', { name: r.name }) : ''}`;
}

/** Новая версия согласованной кампании: уведомить согласовавших. */
export async function notifyVersionChanged(q: Q, ctx: Ctx, campaignId: string, number: number, t: ToleranceResult) {
  const { rows } = await q.query<{ u: string }>(
    `select distinct s.decided_by u from kam.approval a join kam.approval_step s on s.client_id = a.client_id and s.approval_id = a.id and s.status='APPROVED'
      where a.client_id=$1 and a.campaign_id=$2 and a.round = (select max(round) from kam.approval where client_id=$1 and campaign_id=$2 and status in ('APPROVED','SUPERSEDED'))`,
    [ctx.clientId, campaignId]);
  const c = await campaignLabel(q, ctx.clientId, campaignId);
  const what = tt('Что изменилось в версии {number} ({displayName}) по сравнению с согласованной версией {approved_number}: {changes}.', { number: number, displayName: ctx.principal.displayName, approved_number: t.approved_number, changes: t.changes });
  await notify(q, ctx.clientId, t.within
    ? { kind: 'VERSION_CHANGED', users: rows.map((r) => r.u), campaignId, actorId: ctx.principal.userId,
        title: tt('Изменения после согласования: {label}', { label: c.label }),
        body: tt('{what} Это в пределах допусков маршрута — кампания осталась согласованной. Если вы не согласны, напишите КАМу в переписке кампании.', { what: what }) }
    : { kind: 'VERSION_CHANGED', users: rows.map((r) => r.u), campaignId, actorId: ctx.principal.userId,
        title: tt('Согласование сброшено: {label}', { label: c.label }),
        body: tt('{what} Это больше допусков маршрута: {p0}. Кампания вернулась в переговоры — КАМ отправит её на согласование заново.', { what: what, p0: t.issues.join('; ') }) });
}

// Отправка --------------------------------------------------------------------

/** Одна строка о шагах без согласующего: что случилось и кто исправляет. Причина — у самого шага. */
function brokenSummary(steps: { position: number; included: boolean; error: string | null }[]): string[] {
  const nums = steps.filter((s) => s.included && s.error).map((s) => s.position);
  if (!nums.length) return [];
  return [tt('Отправить нельзя: {p0} некому согласовать. Исправить может администратор — в оргструктуре или маршруте.', { p0: nums.length === 1 ? tt('на шаге {p0}', { p0: nums[0] }) : tt('на шагах {p0}', { p0: nums.join(', ') }) })];
}

export async function submit(tx: Tx, ctx: Ctx, campaignId: string, ifMatch: string | undefined, b: Record<string, unknown>): Promise<CommandResult> {
  const locked = await lockCampaign(tx, ctx, campaignId, ifMatch);
  await visibleCampaign(tx, ctx, campaignId);
  if (!canEditFor(ctx, locked.owner_id, locked.last_owner_id)) throw forbidden();
  // Отправляет ответственный КАМ или его заместитель; руководитель — только пока сеть без КАМа (решение Сергея 10.12.2026).
  if (!actsAsOwner(ctx, locked.owner_id, locked.last_owner_id)) throw forbidden(tt('Отправляет на согласование ответственный КАМ кампании или его заместитель.'));
  if (locked.stage !== 'NEGOTIATION') throw new ApiError(409, 'TRANSITION_NOT_ALLOWED', tt('Отправить на согласование можно с этапа «Переговоры с сетью».'), { stage: locked.stage });
  const comment = typeof b.comment === 'string' ? b.comment.trim() : '';
  if (comment.length > 2000) throw tooLong('comment', tt('Комментарий для согласующих'), 2000);
  const v = await latestVersion(tx, ctx.clientId, campaignId);
  if (!v) throw new ApiError(422, 'VERSION_REQUIRED', tt('Сначала добавьте версию предложения с разбивкой по брендам.'));
  if (!v.justification.trim()) throw new ApiError(422, 'JUSTIFICATION_REQUIRED', tt('В версии {number} нет обоснования. Создайте новую версию — цифры подставятся, останется дописать обоснование.', { number: v.number }));
  if (!(v.investment > 0 || v.turnover > 0)) throw new ApiError(422, 'EMPTY_BREAKDOWN', tt('В версии {number} нет сумм по брендам. Создайте новую версию с разбивкой.', { number: v.number }));
  if (await versionRejected(tx, ctx.clientId, v.id)) throw new ApiError(422, 'VERSION_REJECTED', tt('Версию {number} уже отклонили. Повторная отправка — только с новой версией.', { number: v.number }));
  const route = await computeRoute(tx, ctx.clientId, campaignId, v.id, ctx.principal.userId);
  const broken = route.steps.filter((s) => s.included && s.error);
  if (broken.length) {
    throw new ApiError(422, 'NO_ASSIGNEE', `${brokenSummary(route.steps)[0]} ${broken.map((s) => tt('Шаг {position}: {error}', { position: s.position, error: s.error })).join(' ')}`, { steps: broken });
  }
  const round = (await tx.query<{ n: number }>('select coalesce(max(round),0)::int + 1 n from kam.approval where client_id=$1 and campaign_id=$2', [ctx.clientId, campaignId])).rows[0]!.n;
  const approvalId = randomUUID();
  const included = route.steps.filter((s) => s.included);
  // Шаги, засчитанные отправкой (11.12.2026), решены сразу; ждут решения остальные.
  const toDecide = included.filter((s) => !s.at_submit);
  const done = toDecide.length === 0;
  await tx.query(
    `insert into kam.approval(client_id, id, campaign_id, version_id, round, template_id, template_name, status, submitted_by, submit_comment,
                              total_investment, total_turnover, tolerance_investment_pct, tolerance_turnover_pct, finished_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, case when $8 = 'APPROVED' then now() end)`,
    [ctx.clientId, approvalId, campaignId, v.id, round, route.template.id, route.template.name, done ? 'APPROVED' : 'IN_PROGRESS', ctx.principal.userId, comment,
      v.investment, v.turnover, route.template.tolerance_investment_pct, route.template.tolerance_turnover_pct]);
  const day = await today(tx);
  const firstActive = toDecide[0]?.position;
  for (const s of route.steps) {
    const status = !s.included ? 'SKIPPED' : s.at_submit ? 'APPROVED' : s.position === firstActive ? 'ACTIVE' : 'WAITING';
    await tx.query(
      `insert into kam.approval_step(client_id, id, approval_id, campaign_id, position, title, assignee_rule, condition_text, status, skip_reason,
                                     candidates, assign_note, deadline_days, activated_at, due_date, at_submit, decided_by, decided_at, decision_comment)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13, case when $9 in ('ACTIVE','APPROVED') then now() end, $14, $15,
               case when $15 then $16::uuid end, case when $15 then now() end, case when $15 then ${sqlText(tt('Согласовано при отправке'))} end)`,
      [ctx.clientId, randomUUID(), approvalId, campaignId, s.position, s.title, s.assignee_rule, s.condition_text, status, s.skip_reason,
        s.candidates.map((x) => x.id), s.assign_note, s.deadline_days, status === 'ACTIVE' ? addWorkdays(day, s.deadline_days) : null,
        s.at_submit, ctx.principal.userId]);
  }
  const first = toDecide[0];
  await retireStepNotifications(tx, ctx.clientId, campaignId);
  if (first) await notifyStep(tx, ctx, campaignId, { title: first.title, candidates: first.candidates.map((x) => x.id), due: addWorkdays(day, first.deadline_days) });
  const to = done ? 'APPROVED' : 'APPROVAL';
  await tx.query('update kam.campaign set stage=$3, stage_changed_at=now() where client_id=$1 and id=$2', [ctx.clientId, campaignId, to]);
  await campaignEvent(tx, ctx, campaignId, 'APPROVAL_SUBMITTED', { comment: comment || null, payload: { round, version: v.number, template: route.template.name, steps: included.length, skipped: route.steps.length - included.length } });
  await campaignEvent(tx, ctx, campaignId, 'STAGE', { from: 'NEGOTIATION', to: 'APPROVAL' });
  for (const s of included.filter((x) => x.at_submit)) {
    await campaignEvent(tx, ctx, campaignId, 'APPROVAL_DECISION', { comment: null, payload: { round, step: s.position, title: s.title, decision: 'APPROVE', at_submit: true } });
  }
  if (done) await campaignEvent(tx, ctx, campaignId, 'STAGE', { from: 'APPROVAL', to: 'APPROVED', comment: tt('Все шаги маршрута пропущены по условиям.') });
  const rev = await bumpCampaign(tx, ctx, campaignId);
  await audit(tx, ctx, { entityType: 'approval', entityId: approvalId, action: 'SUBMIT', after: { campaign_id: campaignId, round, version: v.number, template: route.template.name, steps: route.steps.map((s) => ({ title: s.title, included: s.included, candidates: s.candidates.map((x) => x.name) })) } });
  return { status: 201, body: { id: approvalId, round, stage: to, revision: rev }, etag: campaignEtag(campaignId, rev, locked.owner_id) };
}

export async function withdraw(tx: Tx, ctx: Ctx, campaignId: string, ifMatch: string | undefined, b: Record<string, unknown>): Promise<CommandResult> {
  const locked = await lockCampaign(tx, ctx, campaignId, ifMatch);
  await visibleCampaign(tx, ctx, campaignId);
  if (!canEditFor(ctx, locked.owner_id, locked.last_owner_id)) throw forbidden();
  const comment = typeof b.comment === 'string' ? b.comment.trim() : '';
  if (comment.length > 2000) throw tooLong('comment', tt('Причина'), 2000);
  const a = locked.stage === 'APPROVAL' ? await activeApproval(tx, ctx.clientId, campaignId) : undefined;
  if (!a) throw new ApiError(409, 'TRANSITION_NOT_ALLOWED', tt('Кампания уже не на согласовании. Обновите карточку.'));
  // Шаг, засчитанный отправкой, — не решение согласующего: отзыву не мешает.
  const decided = (await tx.query("select 1 from kam.approval_step where client_id=$1 and approval_id=$2 and status='APPROVED' and not at_submit", [ctx.clientId, a.id])).rowCount;
  if (decided) throw new ApiError(409, 'ALREADY_DECIDED', tt('Отозвать можно только до первого решения согласующих.'));
  // Отзывает тот, кто отправлял: КАМ (или его заместитель) либо сам отправитель. Согласующий не отзывает — он отклоняет с причиной.
  if (!actsAsOwner(ctx, locked.owner_id, locked.last_owner_id) && a.submitted_by !== ctx.principal.userId)
    throw forbidden(tt('Отозвать отправку может только тот, кто отправлял кампанию. Согласующий может отклонить её с причиной.'));
  // Исполнители текущего шага (и их заместители) узнают, что решать больше нечего.
  const active = (await tx.query<{ title: string; candidates: string[] }>(
    "select title, candidates from kam.approval_step where client_id=$1 and approval_id=$2 and status='ACTIVE'", [ctx.clientId, a.id])).rows[0];
  await closeApproval(tx, ctx.clientId, campaignId, 'WITHDRAWN');
  if (active) {
    const c = await campaignLabel(tx, ctx.clientId, campaignId);
    await notify(tx, ctx.clientId, { kind: 'WITHDRAWN', users: await withDeputies(tx, ctx.clientId, active.candidates), campaignId, actorId: ctx.principal.userId,
      title: tt('Отправка отозвана: {label}', { label: c.label }), body: tt('Шаг «{title}» больше не ждёт решения. Отозвано: {displayName}.{p0}', { title: active.title, displayName: ctx.principal.displayName, p0: comment ? tt(' Причина: {comment}', { comment: comment }) : '' }) });
  }
  await campaignEvent(tx, ctx, campaignId, 'APPROVAL_WITHDRAWN', { comment: comment || null, payload: { round: a.round } });
  await setStage(tx, ctx, campaignId, 'APPROVAL', 'NEGOTIATION', null);
  const rev = await bumpCampaign(tx, ctx, campaignId);
  await audit(tx, ctx, { entityType: 'approval', entityId: a.id, action: 'WITHDRAW', reason: comment || null });
  return { status: 200, body: { stage: 'NEGOTIATION', revision: rev }, etag: campaignEtag(campaignId, rev, locked.owner_id) };
}

// Решения ----------------------------------------------------------------------

/** SQL-условие: у сотрудника (выражение `user`) сейчас есть действующая роль с правом «Согласовывать» в клиенте `client`. */
const hasApprove = (user: string, client: string) =>
  `exists (select 1 from kam.user_business_role ur join kam.business_role r on r.client_id = ur.client_id and r.id = ur.role_id and not r.archived
            join kam.membership m on m.client_id = ur.client_id and m.user_id = ur.user_id and m.active
           where ur.client_id = ${client} and ur.user_id = ${user} and 'APPROVE' = any(r.permissions))`;

/**
 * За кого пользователь может решить шаг: сам или как заместитель кандидата на сегодня.
 * Исполнители шага замораживаются при отправке, но право «Согласовывать» проверяется в момент решения:
 * у исполнителя — его собственное, у заместителя — право того, кого он замещает (замещение передаёт право
 * на свои даты, заместителем может быть любой сотрудник). Снятая у исполнителя роль снимает право и с его заместителя.
 * Действующий КАМ сети (`owner`) не решает шаги своей кампании, даже если стал им после отправки, и не передаёт это право заместителю.
 */
async function decisionRight(q: Q, ctx: Ctx, candidates: string[], owner: string | null, approvalId?: string): Promise<{ ok: boolean; forUser: string | null; noRight?: boolean; decidedStep?: number }> {
  // Один человек — один шаг маршрута (решение Сергея 10.12.2026): кто уже решал шаг этого раунда, сам или за другого,
  // другой шаг не решает — даже если стал согласующим по замещению.
  if (approvalId) {
    const done = (await q.query<{ position: number }>(
      "select position from kam.approval_step where client_id=$1 and approval_id=$2 and decided_by=$3 and status='APPROVED' order by position limit 1",
      [ctx.clientId, approvalId, ctx.principal.userId])).rows[0];
    if (done) return { ok: false, forUser: null, decidedStep: done.position };
  }
  const eligible = candidates.filter((id) => id !== owner);
  const self = eligible.includes(ctx.principal.userId);
  if (self && ctx.access.permissions.has('APPROVE')) return { ok: true, forUser: null };
  const { rows } = await q.query<{ user_id: string }>(
    `select sb.user_id from kam.substitution sb where sb.client_id=$1 and sb.deputy_id=$2 and sb.valid @> current_date and sb.user_id = any($3::uuid[])
        and ${hasApprove('sb.user_id', 'sb.client_id')} order by sb.user_id limit 1`,
    [ctx.clientId, ctx.principal.userId, eligible]);
  if (rows[0]) return { ok: true, forUser: rows[0].user_id };
  return { ok: false, forUser: null, noRight: self };
}

export async function decide(tx: Tx, ctx: Ctx, campaignId: string, ifMatch: string | undefined, b: Record<string, unknown>): Promise<CommandResult> {
  const locked = await lockCampaign(tx, ctx, campaignId, ifMatch);
  await visibleCampaign(tx, ctx, campaignId);
  const decision = b.decision;
  if (decision !== 'APPROVE' && decision !== 'REJECT') throw invalid('decision', tt('Выберите «Согласовать» или «Отклонить».'));
  const comment = typeof b.comment === 'string' ? b.comment.trim() : '';
  if (comment.length > 2000) throw tooLong('comment', tt('Комментарий'), 2000);
  if (decision === 'REJECT' && !comment) throw required('comment', tt('Напишите, что нужно изменить: без комментария отклонить нельзя.'));
  const a = locked.stage === 'APPROVAL' ? await activeApproval(tx, ctx.clientId, campaignId) : undefined;
  if (!a) throw new ApiError(409, 'NOT_IN_APPROVAL', tt('Кампания уже не на согласовании. Обновите карточку.'));
  const step = (await tx.query<{ id: string; position: number; title: string; candidates: string[] }>(
    "select id, position, title, candidates from kam.approval_step where client_id=$1 and approval_id=$2 and status='ACTIVE' for update", [ctx.clientId, a.id])).rows[0];
  if (!step || (b.step_id !== undefined && b.step_id !== step.id)) throw new ApiError(409, 'STEP_NOT_ACTIVE', tt('Этот шаг уже решён. Обновите карточку.'));
  if (ctx.principal.userId === a.submitted_by || ctx.principal.userId === locked.owner_id) throw new ApiError(403, 'SELF_APPROVAL', tt('Нельзя согласовывать собственную кампанию.'));
  const right = await decisionRight(tx, ctx, step.candidates, locked.owner_id, a.id);
  if (right.decidedStep) throw new ApiError(403, 'ALREADY_DECIDED_IN_ROUND', tt('Вы уже согласовали эту кампанию на шаге {decidedStep}. Решение по этому шагу принимает другой согласующий.', { decidedStep: right.decidedStep }));
  if (!right.ok && right.noRight) throw forbidden(tt('В вашей роли нет права «Согласовывать».'));
  if (!right.ok) throw forbidden(tt('Вы не согласующий на этом шаге и не замещаете согласующего.'));
  await tx.query(
    `update kam.approval_step set status=$3, decided_by=$4, decided_for=$5, decision_comment=$6, decided_at=now() where client_id=$1 and id=$2`,
    [ctx.clientId, step.id, decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', ctx.principal.userId, right.forUser, comment || null]);
  const forName = right.forUser ? (await tx.query<{ n: string }>('select display_name n from kam.employee_profile where client_id=$1 and id=$2', [ctx.clientId, right.forUser])).rows[0]?.n ?? null : null;
  await campaignEvent(tx, ctx, campaignId, 'APPROVAL_DECISION', { comment: comment || null, payload: { round: a.round, step: step.position, title: step.title, decision, for_user: right.forUser, for_user_name: forName } });
  const c = await campaignLabel(tx, ctx.clientId, campaignId);
  const recipients = [c.owner_id];
  if (a.submitted_by !== c.owner_id) {
    const d = await directory(tx, ctx.clientId);
    const sender = d.users.get(a.submitted_by);
    if (sender && canSee(sender, c, d)) recipients.push(sender.id);
  }
  await retireStepNotifications(tx, ctx.clientId, campaignId);
  let stage = 'APPROVAL';
  if (decision === 'REJECT') {
    await tx.query("update kam.approval set status='REJECTED', finished_at=now() where client_id=$1 and id=$2", [ctx.clientId, a.id]);
    await tx.query("update kam.approval_step set status='CANCELLED' where client_id=$1 and approval_id=$2 and status='WAITING'", [ctx.clientId, a.id]);
    stage = 'NEGOTIATION';
    await setStage(tx, ctx, campaignId, 'APPROVAL', stage, tt('Отклонено на шаге «{title}»: {comment}', { title: step.title, comment: comment }));
    await notify(tx, ctx.clientId, { kind: 'RETURNED', users: recipients, campaignId, actorId: ctx.principal.userId,
      title: tt('Возвращено на доработку: {label}', { label: c.label }), body: tt('{displayName}, шаг «{title}»: {comment}', { displayName: ctx.principal.displayName, title: step.title, comment: comment }) });
  } else {
    const next = (await tx.query<{ id: string; deadline_days: number; title: string; candidates: string[] }>(
      "select id, deadline_days, title, candidates from kam.approval_step where client_id=$1 and approval_id=$2 and status='WAITING' order by position limit 1", [ctx.clientId, a.id])).rows[0];
    if (next) {
      const due = addWorkdays(await today(tx), next.deadline_days);
      await tx.query("update kam.approval_step set status='ACTIVE', activated_at=now(), due_date=$3 where client_id=$1 and id=$2", [ctx.clientId, next.id, due]);
      await notifyStep(tx, ctx, campaignId, { title: next.title, candidates: next.candidates, due });
      await notify(tx, ctx.clientId, { kind: 'DECISION', users: recipients, campaignId, actorId: ctx.principal.userId,
        title: tt('Шаг «{title}» согласован: {label}', { title: step.title, label: c.label }), body: tt('{displayName}{p0}{p1}. Следующий шаг — «{title}».', { displayName: ctx.principal.displayName, p0: forName ? tt(' за {forName}', { forName: forName }) : '', p1: comment ? `: ${comment}` : '', title: next.title }) });
    } else {
      await tx.query("update kam.approval set status='APPROVED', finished_at=now() where client_id=$1 and id=$2", [ctx.clientId, a.id]);
      stage = 'APPROVED';
      await setStage(tx, ctx, campaignId, 'APPROVAL', stage, tt('Все шаги маршрута согласованы.'));
      await notify(tx, ctx.clientId, { kind: 'APPROVED', users: recipients, campaignId, actorId: ctx.principal.userId,
        title: tt('Согласовано внутри: {label}', { label: c.label }), body: tt('Все шаги маршрута пройдены. Следующий этап — подтверждение сетью.') });
    }
  }
  const rev = await bumpCampaign(tx, ctx, campaignId);
  await audit(tx, ctx, { entityType: 'approval', entityId: a.id, action: decision, reason: comment || null, after: { step: step.position, title: step.title, for_user: right.forUser } });
  return { status: 200, body: { stage, revision: rev }, etag: campaignEtag(campaignId, rev, locked.owner_id) };
}

// Отмена своего согласования ------------------------------------------------------

/**
 * Согласующий передумал после «Согласовать»: пока следующий шаг ещё не решил, он отменяет своё согласование
 * с причиной — его шаг снова ждёт его решения, следующий шаг возвращается в ожидание (решение Сергея 09.12.2026).
 * Отозвать всю отправку может только отправитель; согласующий откатывает только свой шаг.
 */
async function revocableStep(q: Q, ctx: Ctx, approvalId: string) {
  const { rows } = await q.query<{ id: string; position: number; title: string; status: string; decided_by: string | null; deadline_days: number; candidates: string[]; at_submit: boolean }>(
    "select id, position, title, status, decided_by, deadline_days, candidates, at_submit from kam.approval_step where client_id=$1 and approval_id=$2 order by position", [ctx.clientId, approvalId]);
  const active = rows.find((r) => r.status === 'ACTIVE');
  if (!active) return null;
  // Ближайший решённый шаг перед активным (пропущенные не в счёт) — его и можно откатить.
  const prev = rows.filter((r) => r.position < active.position && r.status !== 'SKIPPED').pop();
  // Шаг, засчитанный отправкой, «отменить своё согласование» нельзя — отправитель отзывает отправку целиком.
  if (!prev || prev.status !== 'APPROVED' || prev.at_submit || prev.decided_by !== ctx.principal.userId) return null;
  return { mine: prev, next: active };
}

export async function revoke(tx: Tx, ctx: Ctx, campaignId: string, ifMatch: string | undefined, b: Record<string, unknown>): Promise<CommandResult> {
  const locked = await lockCampaign(tx, ctx, campaignId, ifMatch);
  await visibleCampaign(tx, ctx, campaignId);
  const comment = typeof b.comment === 'string' ? b.comment.trim() : '';
  if (!comment) throw required('comment', tt('Напишите, почему вы отменяете согласование: это увидят КАМ и следующий согласующий.'));
  if (comment.length > 2000) throw tooLong('comment', tt('Причина'), 2000);
  const a = locked.stage === 'APPROVAL' ? await activeApproval(tx, ctx.clientId, campaignId) : undefined;
  if (!a) throw new ApiError(409, 'NOT_IN_APPROVAL', tt('Кампания уже не на согласовании: следующий шаг решён или маршрут завершён. Напишите КАМу в переписке.'));
  const r = await revocableStep(tx, ctx, a.id);
  if (!r) throw new ApiError(409, 'CANNOT_REVOKE', tt('Отменить согласование можно, только пока следующий шаг не принял решение и только своё.'));
  const due = addWorkdays(await today(tx), r.mine.deadline_days);
  await tx.query("update kam.approval_step set status='WAITING', activated_at=null, due_date=null where client_id=$1 and id=$2", [ctx.clientId, r.next.id]);
  await tx.query(
    `update kam.approval_step set status='ACTIVE', decided_by=null, decided_for=null, decision_comment=null, decided_at=null, activated_at=now(), due_date=$3
      where client_id=$1 and id=$2`, [ctx.clientId, r.mine.id, due]);
  await retireStepNotifications(tx, ctx.clientId, campaignId);
  await campaignEvent(tx, ctx, campaignId, 'DECISION_REVOKED', { comment, payload: { step: r.mine.title, next: r.next.title } });
  const c = await campaignLabel(tx, ctx.clientId, campaignId);
  const owner = (await tx.query<{ owner_id: string | null }>('select owner_id from kam.campaign_with_owner where client_id=$1 and id=$2', [ctx.clientId, campaignId])).rows[0]?.owner_id ?? null;
  const users = [...await withDeputies(tx, ctx.clientId, r.next.candidates), owner, a.submitted_by];
  await notify(tx, ctx.clientId, { kind: 'DECISION_REVOKED', users, campaignId, actorId: ctx.principal.userId,
    title: tt('Согласование шага отменено: {label}', { label: c.label }),
    body: tt('{displayName} отменяет своё согласование шага «{title}» и снова рассматривает кампанию. Шаг «{title2}» пока не ждёт решения. Причина: {comment}', { displayName: ctx.principal.displayName, title: r.mine.title, title2: r.next.title, comment: comment }) });
  const rev = await bumpCampaign(tx, ctx, campaignId);
  await audit(tx, ctx, { entityType: 'approval', entityId: a.id, action: 'REVOKE', reason: comment, after: { step: r.mine.position, title: r.mine.title } });
  return { status: 200, body: { stage: 'APPROVAL', revision: rev }, etag: campaignEtag(campaignId, rev, locked.owner_id) };
}

// Новая версия после «Согласовано внутри» -------------------------------------------

/**
 * Новая версия после «Согласовано внутри» сравнивается с согласованной: в допусках маршрута этап сохраняется,
 * иначе кампания возвращается в переговоры. Тексты — для людей: что изменилось и что из этого следует (ТЗ §4).
 */
export interface ToleranceResult {
  within: boolean;
  /** Для истории кампании и уведомлений: «инвестиции 500 тыс. ₽ при согласованных 400 тыс. ₽ (допуск +10 %)». */
  issues: string[];
  /** Что изменилось относительно согласованной версии. */
  changes: string;
  approved_number: number | null;
  reason: string;
}

/**
 * Шаги, которые маршрут новой версии включает, а в согласованном раунде их не было (пропущены по условиям или
 * отсутствовали): порог инвестиций, рост к прошлому году, ROI, бренд и т. п. Пороги маршрута важнее допусков —
 * такая версия требует повторного согласования (решение Сергея 10.12.2026). Сравнение по названию шага: шаблон
 * могли поменять после согласования, позиции тогда не совпадают.
 */
export async function newRequiredSteps(q: Q, clientId: string, campaignId: string, versionId: string, senderId: string): Promise<string[]> {
  const a = (await q.query<{ id: string }>(
    "select id from kam.approval where client_id=$1 and campaign_id=$2 and status='APPROVED' order by round desc limit 1", [clientId, campaignId])).rows[0];
  if (!a) return [];
  const had = new Set((await q.query<{ title: string }>(
    "select title from kam.approval_step where client_id=$1 and approval_id=$2 and status <> 'SKIPPED'", [clientId, a.id])).rows.map((r) => r.title));
  const route = await computeRoute(q, clientId, campaignId, versionId, senderId);
  return route.steps.filter((s) => s.included && !had.has(s.title)).map((s) => s.title);
}

export async function checkTolerance(q: Q, clientId: string, campaignId: string, inv: number, turn: number,
  cells?: { brand_id: string; investment: number }[], newSteps: string[] = []): Promise<ToleranceResult> {
  const a = (await q.query<{ inv: number; turn: number; ti: number; tt: number; version_id: string; number: number }>(
    `select a.total_investment::float8 inv, a.total_turnover::float8 turn, a.tolerance_investment_pct::float8 ti, a.tolerance_turnover_pct::float8 tt, a.version_id, v.number
       from kam.approval a join kam.offer_version v on v.client_id = a.client_id and v.id = a.version_id
      where a.client_id=$1 and a.campaign_id=$2 and a.status='APPROVED' order by a.round desc limit 1`, [clientId, campaignId])).rows[0];
  if (!a) return { within: false, issues: [], changes: '', approved_number: null, reason: tt('Нет согласованной версии для сравнения.') };
  const sign = CURRENCY_SIGN[await currencyOf(q, clientId)];
  const fm = (v: number) => fmtMoney(v, sign);
  const issues: string[] = [];
  if (inv > a.inv * (1 + a.ti / 100) + 0.005) issues.push(tt('инвестиции {p0} при согласованных {p1}{p2}', { p0: fm(inv), p1: fm(a.inv), p2: a.ti ? tt(' (допуск +{ti} %)', { ti: a.ti }) : '' }));
  if (turn < a.turn * (1 - a.tt / 100) - 0.005) issues.push(tt('оборот {p0} при согласованном {p1}{p2}', { p0: fm(turn), p1: fm(a.turn), p2: a.tt ? tt(' (допуск −{tt} %)', { tt: a.tt }) : '' }));
  for (const t of newSteps) issues.push(tt('маршрут теперь включает шаг «{t}», которого не было при согласовании', { t: t }));
  const changes = await describeChanges(q, clientId, a.version_id, { inv: a.inv, turn: a.turn }, { inv, turn }, cells, fm);
  const reason = issues.length
    ? tt('Изменения требуют повторного согласования версии {number}: {p0}. Согласование сброшено — кампанию нужно отправить на согласование заново.', { number: a.number, p0: issues.join('; ') })
    : tt('Изменения в пределах допусков согласования версии {number} — кампания осталась согласованной.', { number: a.number });
  return { within: !issues.length, issues, changes, approved_number: a.number, reason };
}

/** «инвестиции 400 тыс. ₽ → 380 тыс. ₽; по брендам: Кардиовел 300 → 250 тыс. ₽, …; добавлен …». */
async function describeChanges(q: Q, clientId: string, approvedVersionId: string, was: { inv: number; turn: number }, now: { inv: number; turn: number },
  cells: { brand_id: string; investment: number }[] | undefined, fm: (v: number) => string): Promise<string> {
  const parts: string[] = [];
  const near = (x: number, y: number) => Math.abs(x - y) < 0.005;
  if (!near(was.inv, now.inv)) parts.push(tt('инвестиции {p0} → {p1}', { p0: fm(was.inv), p1: fm(now.inv) }));
  if (!near(was.turn, now.turn)) parts.push(tt('оборот {p0} → {p1}', { p0: fm(was.turn), p1: fm(now.turn) }));
  if (cells) {
    const { rows } = await q.query<{ brand_id: string; name: string; inv: number }>(
      `select c.brand_id, b.name, sum(c.investment)::float8 inv from kam.offer_version_cell c join kam.brand b on b.client_id = c.client_id and b.id = c.brand_id
        where c.client_id=$1 and c.version_id=$2 group by 1,2`, [clientId, approvedVersionId]);
    const before = new Map(rows.map((r) => [r.brand_id, r]));
    const after = new Map<string, number>();
    for (const c of cells) after.set(c.brand_id, (after.get(c.brand_id) ?? 0) + c.investment);
    const names = new Map((await q.query<{ id: string; name: string }>('select id, name from kam.brand where client_id=$1 and id = any($2::uuid[])', [clientId, [...after.keys()]])).rows.map((r) => [r.id, r.name]));
    const changed: string[] = [], added: string[] = [], removed: string[] = [];
    for (const [id, v] of after) {
      const b = before.get(id);
      if (!b) added.push(names.get(id) ?? '—');
      else if (!near(b.inv, v)) changed.push(`${b.name} ${fm(b.inv)} → ${fm(v)}`);
    }
    for (const [id, b] of before) if (!after.has(id)) removed.push(b.name);
    const list = (xs: string[]) => (xs.length > 3 ? tt('{p0} и ещё {p1}', { p0: xs.slice(0, 3).join(', '), p1: xs.length - 3 }) : xs.join(', '));
    if (changed.length) parts.push(`${parts.length ? tt('по брендам') : tt('перераспределены суммы по брендам')}: ${list(changed.sort())}`);
    if (added.length) parts.push(tt('добавлены бренды: {p0}', { p0: list(added.sort()) }));
    if (removed.length) parts.push(tt('убраны бренды: {p0}', { p0: list(removed.sort()) }));
  }
  return parts.length ? parts.join('; ') : tt('суммы и бренды не изменились');
}

// Чтение ------------------------------------------------------------------------

export async function getApproval(ctx: Ctx, campaignId: string) {
  const c = await visibleCampaign(ctx.db, ctx, campaignId);
  const { rows: rounds } = await ctx.db.query(
    `select a.id, a.round, a.status, a.template_name, a.submitted_at, a.finished_at, a.submit_comment, a.submitted_by, su.display_name submitted_by_name,
            v.number version, v.side version_side, a.total_investment::float8 investment, a.total_turnover::float8 turnover,
            a.tolerance_investment_pct::float8 tolerance_investment_pct, a.tolerance_turnover_pct::float8 tolerance_turnover_pct
       from kam.approval a join kam.offer_version v on v.client_id = a.client_id and v.id = a.version_id join kam.employee_profile su on su.client_id = a.client_id and su.id = a.submitted_by
      where a.client_id=$1 and a.campaign_id=$2 order by a.round desc`, [ctx.clientId, campaignId]);
  const { rows: steps } = await ctx.db.query(
    `select s.approval_id, s.id, s.position, s.title, s.assignee_rule, s.condition_text, s.status, s.skip_reason, s.assign_note, s.deadline_days, s.at_submit,
            s.activated_at, s.due_date::text due_date, s.decided_at, s.decision_comment, s.candidates,
            db.display_name decided_by_name, df.display_name decided_for_name,
            coalesce((select json_agg(json_build_object('id', u.id, 'name', u.display_name) order by u.display_name) from kam.employee_profile u where u.client_id = s.client_id and u.id = any(s.candidates)), '[]') candidate_users,
            coalesce((select json_agg(json_build_object('user', u.display_name, 'deputy', d.display_name, 'to', (upper(sb.valid) - 1)::text))
                        from kam.substitution sb join kam.employee_profile u on u.client_id = sb.client_id and u.id = sb.user_id join kam.employee_profile d on d.client_id = sb.client_id and d.id = sb.deputy_id
                       where sb.client_id = s.client_id and sb.user_id = any(s.candidates) and sb.valid @> current_date), '[]') deputies
       from kam.approval_step s left join kam.employee_profile db on db.client_id = s.client_id and db.id = s.decided_by left join kam.employee_profile df on df.client_id = s.client_id and df.id = s.decided_for
      where s.client_id=$1 and s.campaign_id=$2 order by s.position`, [ctx.clientId, campaignId]);
  const day = await today(ctx.db);
  const byRound = rounds.map((r) => ({
    ...r,
    steps: steps.filter((s) => s.approval_id === r.id).map(({ approval_id: _a, candidates: _c, ...s }) => ({ ...s, overdue: s.status === 'ACTIVE' && s.due_date < day })),
  }));
  const current = byRound.find((r) => r.status === 'IN_PROGRESS') ?? null;
  let my: { step_id: string; for_user: string | null } | null = null;
  if (current && ctx.principal.userId !== current.submitted_by && ctx.principal.userId !== c.owner_id) {
    const active = steps.find((s) => s.approval_id === current.id && s.status === 'ACTIVE');
    if (active) {
      const right = await decisionRight(ctx.db, ctx, active.candidates, c.owner_id, current.id);
      if (right.ok) {
        const name = right.forUser ? (await ctx.db.query<{ n: string }>('select display_name n from kam.employee_profile where client_id=$1 and id=$2', [ctx.clientId, right.forUser])).rows[0]?.n ?? null : null;
        my = { step_id: active.id, for_user: name };
      }
    }
  }
  const edit = canEditFor(ctx, c.owner_id, c.last_owner_id);
  // Отзыв — только у отправителя; согласующий (даже руководитель с правом вести кампании подчинённых) отклоняет с причиной.
  const canWithdraw = Boolean(current && edit && (actsAsOwner(ctx, c.owner_id, c.last_owner_id) || current.submitted_by === ctx.principal.userId)
    && !current.steps.some((s: { status: string; at_submit: boolean }) => s.status === 'APPROVED' && !s.at_submit));
  // Отправляет ответственный КАМ: предпросмотр и кнопка отправки — ему (а пока сеть без КАМа — тому, кто ведёт кампанию),
  // и маршрут считается от него, а не от того, кто смотрит (иначе руководитель видел «сам отправил…»). 09.12.2026.
  const iAmSender = actsAsOwner(ctx, c.owner_id, c.last_owner_id);
  // Итог последнего раунда, если он закончился возвратом: кто отклонил, когда и с каким комментарием.
  const lastRound = byRound[0] ?? null;
  let returned = null;
  if (!current && lastRound && lastRound.status === 'REJECTED' && c.stage === 'NEGOTIATION') {
    const s = [...lastRound.steps].filter((x) => x.status === 'REJECTED').pop();
    returned = { version: lastRound.version, by: s?.decided_by_name ?? null, for: s?.decided_for_name ?? null, at: s?.decided_at ?? lastRound.finished_at, comment: s?.decision_comment ?? null,
      by_me: Boolean(s && (await ctx.db.query('select 1 from kam.approval_step where client_id=$1 and id=$2 and decided_by=$3', [ctx.clientId, s.id, ctx.principal.userId])).rowCount),
      owner: c.owner_name ?? null };
  }
  let preview = null;
  if (edit && iAmSender && c.stage === 'NEGOTIATION') {
    const v = await latestVersion(ctx.db, ctx.clientId, campaignId);
    try {
      const r = await computeRoute(ctx.db, ctx.clientId, campaignId, v?.id ?? null, ctx.principal.userId);
      preview = {
        template: r.template, steps: r.steps,
        version: v?.number ?? null,
        problems: [
          ...(!v ? [tt('Нет версии предложения.')] : []),
          ...(v && !v.justification.trim() ? [tt('В версии {number} нет обоснования. Создайте новую версию — цифры подставятся, останется дописать обоснование.', { number: v.number })] : []),
          ...(v && await versionRejected(ctx.db, ctx.clientId, v.id) ? [tt('Отправить можно только новую версию — версия {number} отклонена.', { number: v.number })] : []),
          // Причина уже написана у шага — здесь не повторяем, а говорим, что делать (решение Сергея 10.12.2026).
          ...brokenSummary(r.steps),
        ],
      };
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      preview = { template: null, steps: [], version: v?.number ?? null, problems: [e.message] };
    }
  }
  const rv = current && c.stage === 'APPROVAL' ? await revocableStep(ctx.db, ctx, current.id) : null;
  const canRevoke = rv ? { step: rv.mine.title, next: rv.next.title } : null;
  return { rounds: byRound, current, my_decision: my, can_withdraw: canWithdraw, can_revoke: canRevoke, preview, returned, i_am_sender: iAmSender };
}

/**
 * Шаг s ждёт решения пользователя $2: сам (если $3 — у него есть право «Согласовывать») или как заместитель исполнителя с этим правом.
 * Автор отправки и действующий КАМ сети не решают шаги своей кампании (см. decisionRight).
 */
// Кто уже согласовал шаг этого раунда, другой шаг не решает (один человек — один шаг, 10.12.2026) — и не видит его в очереди.
const pendingForUser = `s.status = 'ACTIVE' and a.submitted_by <> $2 and c.owner_id is distinct from $2
  and not exists (select 1 from kam.approval_step d where d.client_id = s.client_id and d.approval_id = s.approval_id and d.decided_by = $2 and d.status = 'APPROVED')
  and (($3::boolean and s.candidates @> array[$2::uuid]) or exists (select 1 from kam.substitution sb
       where sb.client_id = s.client_id and sb.deputy_id = $2 and sb.valid @> current_date
         and sb.user_id is distinct from c.owner_id and sb.user_id = any(s.candidates) and ${hasApprove('sb.user_id', 'sb.client_id')}))`;

export async function myDecisions(ctx: Ctx, status: string | undefined) {
  const done = status === 'done';
  const params: unknown[] = done ? [ctx.clientId, ctx.principal.userId] : [ctx.clientId, ctx.principal.userId, ctx.access.permissions.has('APPROVE')];
  const who = done ? 's.decided_by = $2' : pendingForUser;
  const { rows } = await ctx.db.query(
    `select s.id step_id, s.title step_title, s.position, s.status, s.activated_at, s.due_date::text due_date, s.decided_at, s.decision_comment,
            (s.status = 'ACTIVE' and s.due_date < current_date) overdue,
            (select count(*)::int from kam.approval_step x where x.client_id = s.client_id and x.approval_id = s.approval_id and x.status <> 'SKIPPED') steps_total,
            c.id campaign_id, c.number, c.title, c.period_from, c.period_to, c.stage, n.name network, t.name type_name, coalesce(ow.display_name, ${sqlText(tt('КАМ не назначен'))}) owner,
            a.round, a.total_investment::float8 investment, a.total_turnover::float8 turnover, v.number version, v.side version_side, sub.display_name submitted_by,
            df.display_name decided_for,
            (case when not (s.candidates @> array[$2::uuid]) then (select string_agg(u.display_name, ', ') from kam.substitution sb join kam.employee_profile u on u.client_id = sb.client_id and u.id = sb.user_id
               where sb.client_id = s.client_id and sb.deputy_id = $2 and sb.valid @> current_date and sb.user_id is distinct from c.owner_id and sb.user_id = any(s.candidates)) end) on_behalf_of
       from kam.approval_step s
       join kam.approval a on a.client_id = s.client_id and a.id = s.approval_id
       join kam.offer_version v on v.client_id = a.client_id and v.id = a.version_id
       join kam.campaign_with_owner c on c.client_id = s.client_id and c.id = s.campaign_id
       join kam.network n on n.client_id = c.client_id and n.id = c.network_id
       join kam.campaign_type t on t.client_id = c.client_id and t.id = c.type_id
       left join kam.employee_profile ow on ow.client_id = c.client_id and ow.id = c.owner_id
       join kam.employee_profile sub on sub.client_id = a.client_id and sub.id = a.submitted_by
       left join kam.employee_profile df on df.client_id = s.client_id and df.id = s.decided_for
      where s.client_id = $1 and ${who}
      order by ${done ? 's.decided_at desc' : 's.due_date, s.activated_at'} limit 200`, params);
  return {
    items: rows.map((r) => ({ ...r, roi: roiOf(r.investment, r.turnover) })),
    pending: done ? undefined : rows.length,
  };
}

/**
 * «Отправленные мной»: кампании, которые ведёт пользователь или которые он отправлял, — последний раунд согласования каждой.
 * На согласовании — текущий шаг, у кого и срок; возвращено — кто, когда и с каким комментарием; согласовано — когда.
 * active=true — только идущие сейчас (решение Сергея 09.12.2026).
 */
export async function mySubmissions(ctx: Ctx, active: boolean) {
  const { rows } = await ctx.db.query(
    `select * from (
       select distinct on (c.id) c.id campaign_id, c.number, c.title, c.stage, c.period_from, c.period_to, n.name network, t.name type_name,
              a.id approval_id, a.round, a.status, a.submitted_at, a.finished_at, a.total_investment::float8 investment, a.total_turnover::float8 turnover,
              v.number version, v.side version_side, sub.display_name submitted_by
         from kam.approval a
         join kam.campaign_with_owner c on c.client_id = a.client_id and c.id = a.campaign_id
         join kam.network n on n.client_id = c.client_id and n.id = c.network_id
         join kam.campaign_type t on t.client_id = c.client_id and t.id = c.type_id
         join kam.offer_version v on v.client_id = a.client_id and v.id = a.version_id
         join kam.employee_profile sub on sub.client_id = a.client_id and sub.id = a.submitted_by
        where a.client_id = $1 and (c.owner_id = $2 or a.submitted_by = $2) and a.status <> 'SUPERSEDED'
        order by c.id, a.round desc) last
      where not $3::boolean or last.status = 'IN_PROGRESS'
      order by (last.status = 'IN_PROGRESS') desc, coalesce(last.finished_at, last.submitted_at) desc limit 200`,
    [ctx.clientId, ctx.principal.userId, active]);
  if (!rows.length) return { items: [] };
  const ids = rows.map((r) => r.approval_id as string);
  // Текущий шаг (у кого и до какого числа, с действующими заместителями) и последнее решение раунда.
  const { rows: steps } = await ctx.db.query<{ approval_id: string; title: string; position: number; status: string; due_date: string | null; overdue: boolean;
    assignees: string | null; deputies: string | null; decided_by: string | null; decided_for: string | null; decided_at: string | null; decision_comment: string | null; total: number }>(
    `select s.approval_id, s.title, s.position, s.status, s.due_date::text due_date, (s.status = 'ACTIVE' and s.due_date < current_date) overdue,
            (select string_agg(u.display_name, ', ' order by u.display_name) from kam.employee_profile u where u.client_id = s.client_id and u.id = any(s.candidates)) assignees,
            (select string_agg(d.display_name || ${sqlText(tt(' за '))} || u.display_name, ', ') from kam.substitution sb
               join kam.employee_profile d on d.client_id = sb.client_id and d.id = sb.deputy_id
               join kam.employee_profile u on u.client_id = sb.client_id and u.id = sb.user_id
              where sb.client_id = s.client_id and sb.user_id = any(s.candidates) and sb.valid @> current_date) deputies,
            db.display_name decided_by, df.display_name decided_for, s.decided_at, s.decision_comment,
            (select count(*)::int from kam.approval_step x where x.client_id = s.client_id and x.approval_id = s.approval_id and x.status <> 'SKIPPED') total
       from kam.approval_step s
       left join kam.employee_profile db on db.client_id = s.client_id and db.id = s.decided_by
       left join kam.employee_profile df on df.client_id = s.client_id and df.id = s.decided_for
      where s.client_id = $1 and s.approval_id = any($2::uuid[]) and (s.status = 'ACTIVE' or s.decided_at is not null)
      order by s.approval_id, s.position`, [ctx.clientId, ids]);
  const byApproval = new Map<string, typeof steps>();
  for (const s of steps) byApproval.set(s.approval_id, [...(byApproval.get(s.approval_id) ?? []), s]);
  return {
    items: rows.map((r) => {
      const list = byApproval.get(r.approval_id) ?? [];
      const current = list.find((s) => s.status === 'ACTIVE') ?? null;
      const last = [...list].filter((s) => s.decided_at).sort((a, b) => String(b.decided_at).localeCompare(String(a.decided_at)))[0] ?? null;
      return {
        ...r,
        roi: roiOf(r.investment, r.turnover),
        current: current && { title: current.title, position: current.position, total: current.total, assignees: current.assignees, deputies: current.deputies, due_date: current.due_date, overdue: current.overdue },
        last_decision: last && { title: last.title, by: last.decided_by, for: last.decided_for, at: last.decided_at, comment: last.decision_comment, status: last.status },
      };
    }),
  };
}

/** Какие вкладки «Согласования» показывать: по фактам, а не по названию роли (решение Сергея 09.12.2026). */
export async function decisionTabs(ctx: Ctx) {
  const me = ctx.principal.userId;
  const { rows: [f] } = await ctx.db.query<{ deputy: boolean; decided: boolean; submitted: boolean; sent_active: number }>(
    `select exists (select 1 from kam.substitution sb where sb.client_id = $1 and sb.deputy_id = $2 and sb.valid @> current_date) deputy,
            exists (select 1 from kam.approval_step s where s.client_id = $1 and s.decided_by = $2) decided,
            exists (select 1 from kam.approval a where a.client_id = $1 and a.submitted_by = $2) submitted,
            (select count(distinct a.campaign_id)::int from kam.approval a join kam.campaign_with_owner c on c.client_id = a.client_id and c.id = a.campaign_id
              where a.client_id = $1 and a.status = 'IN_PROGRESS' and (c.owner_id = $2 or a.submitted_by = $2)) sent_active`, [ctx.clientId, me]);
  return {
    approve: ctx.access.permissions.has('APPROVE') || f!.deputy || f!.decided,
    sent: ctx.access.permissions.has('CAMPAIGN_EDIT') || f!.submitted,
    pending: await pendingCount(ctx),
    sent_active: f!.sent_active,
  };
}

export async function pendingCount(ctx: Ctx): Promise<number> {
  const { rows } = await ctx.db.query<{ n: number }>(
    `select count(*)::int n from kam.approval_step s join kam.approval a on a.client_id = s.client_id and a.id = s.approval_id
       join kam.campaign_with_owner c on c.client_id = s.client_id and c.id = s.campaign_id
      where s.client_id=$1 and ${pendingForUser}`, [ctx.clientId, ctx.principal.userId, ctx.access.permissions.has('APPROVE')]);
  return rows[0]!.n;
}

// Замещения ----------------------------------------------------------------------

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Назначать и завершать замещение может сам отсутствующий, его руководитель (подчинённые по оргструктуре) и администратор. */
function managesSubstitution(ctx: Ctx, userId: string): boolean {
  return userId === ctx.principal.userId || ctx.access.permissions.has('ADMIN') || ctx.access.team.includes(userId);
}

const fmtDay = (d: string) => d.split('-').reverse().join('.');

export async function listSubstitutions(ctx: Ctx) {
  const all = ctx.access.permissions.has('ADMIN');
  const { rows } = await ctx.db.query<Record<string, unknown> & { user_id: string }>(
    `select s.id, s.user_id, u.display_name user_name, s.deputy_id, d.display_name deputy_name, lower(s.valid)::text "from", (upper(s.valid) - 1)::text "to",
            s.comment, (s.valid @> current_date) active, (upper(s.valid) <= current_date) past
       from kam.substitution s join kam.employee_profile u on u.client_id = s.client_id and u.id = s.user_id join kam.employee_profile d on d.client_id = s.client_id and d.id = s.deputy_id
      where s.client_id=$1 and ($2 or s.user_id = any($3::uuid[]) or s.deputy_id = $4) and upper(s.valid) > current_date - 30
      order by lower(s.valid) desc`, [ctx.clientId, all, ctx.access.team, ctx.principal.userId]);
  const { rows: people } = await ctx.db.query<{ id: string; name: string }>(
    `select u.id, u.display_name name from kam.employee_profile u
      where u.client_id=$1 and u.active and not u.disabled order by u.display_name`, [ctx.clientId]);
  // Кого пользователь может отметить отсутствующим: себя, подчинённых, а администратор — любого.
  const absentees = all ? people : people.filter((p) => ctx.access.team.includes(p.id) || p.id === ctx.principal.userId);
  return {
    items: rows.map((r) => ({ ...r, can_manage: managesSubstitution(ctx, r.user_id) })),
    people, absentees, can_manage_all: all,
  };
}

export async function createSubstitution(tx: Tx, ctx: Ctx, b: Record<string, unknown>): Promise<CommandResult> {
  const userId = (b.user_id ?? ctx.principal.userId) as string;
  if (!isUuid(userId)) throw invalid('user_id', tt('Выберите сотрудника.'));
  if (!managesSubstitution(ctx, userId)) throw forbidden(tt('Назначить замещение может сам сотрудник, его руководитель или администратор.'));
  if (!isUuid(b.deputy_id)) throw required('deputy_id', tt('Выберите заместителя.'));
  if (b.deputy_id === userId) throw invalid('deputy_id', tt('Нельзя назначить заместителем самого себя.'));
  const active = (await tx.query("select 1 from kam.membership m join kam.app_user u on u.id = m.user_id and not u.disabled where m.client_id=$1 and m.user_id=$2 and m.active", [ctx.clientId, b.deputy_id])).rowCount;
  if (!active) throw invalid('deputy_id', tt('Выбранный заместитель отключён. Выберите другого сотрудника.'));
  // Заместителем может быть любой сотрудник клиента: замещение передаёт ему право решать шаги замещаемого на эти даты
  // (например, руководитель КАМ на время отпуска поручает подтверждать заявки своему КАМ). Решение Сергея 20.11.2026.
  const from = b.from, to = b.to;
  if (typeof from !== 'string' || !DATE.test(from)) throw invalid('from', tt('Укажите дату начала.'));
  if (typeof to !== 'string' || !DATE.test(to)) throw invalid('to', tt('Укажите дату окончания.'));
  if (to < from) throw invalid('to', tt('Дата окончания раньше даты начала.'));
  if (to < await today(tx)) throw invalid('to', tt('Даты замещения уже прошли. Выберите сегодняшнюю или будущие даты.'));
  const comment = typeof b.comment === 'string' ? b.comment.trim() : '';
  if (comment.length > 500) throw tooLong('comment', tt('Комментарий'), 500);
  const id = randomUUID();
  try {
    await tx.query(`insert into kam.substitution(client_id, id, user_id, deputy_id, valid, comment, created_by) values ($1,$2,$3,$4, daterange($5::date, $6::date, '[]'), $7, $8)`,
      [ctx.clientId, id, userId, b.deputy_id, from, to, comment, ctx.principal.userId]);
  } catch (e) {
    if ((e as { code?: string }).code === '23P01') throw new ApiError(422, 'PERIOD_OVERLAP', tt('У сотрудника уже есть замещение на эти даты.'), {}, 'from');
    throw e;
  }
  await audit(tx, ctx, { entityType: 'substitution', entityId: id, action: 'CREATE', after: { user_id: userId, deputy_id: b.deputy_id, from, to, comment } });
  const names = await displayNames(tx, ctx.clientId, [userId, b.deputy_id as string]);
  const dates = tt('с {p0} по {p1}', { p0: fmtDay(from), p1: fmtDay(to) });
  await notify(tx, ctx.clientId, { kind: 'SUBSTITUTION', users: [b.deputy_id as string], actorId: ctx.principal.userId,
    title: tt('Вы замещаете: {p0} {dates}', { p0: names.get(userId), dates: dates }),
    body: tt('На эти даты вы ведёте кампании этого сотрудника и решаете его шаги согласования.{p0}', { p0: comment ? tt(' Комментарий: {comment}', { comment: comment }) : '' }) });
  if (userId !== ctx.principal.userId) {
    await notify(tx, ctx.clientId, { kind: 'SUBSTITUTION', users: [userId], actorId: ctx.principal.userId,
      title: tt('Назначен заместитель: {p0} {dates}', { p0: names.get(b.deputy_id as string), dates: dates }),
      body: tt('Замещение на время вашего отсутствия назначено: {displayName}.', { displayName: ctx.principal.displayName }) });
  }
  return { status: 201, body: { id } };
}

export async function deleteSubstitution(tx: Tx, ctx: Ctx, id: string): Promise<CommandResult> {
  if (!isUuid(id)) throw notFound();
  const s = (await tx.query<{ user_id: string; deputy_id: string; from: string; to: string; started: boolean }>(
    `select user_id, deputy_id, lower(valid)::text "from", (upper(valid) - 1)::text "to", lower(valid) < current_date started
       from kam.substitution where client_id=$1 and id=$2 for update`, [ctx.clientId, id])).rows[0];
  if (!s) throw notFound();
  if (!managesSubstitution(ctx, s.user_id)) throw forbidden(tt('Завершить замещение может сам сотрудник, его руководитель или администратор.'));
  // Начавшееся замещение не удаляется, а завершается вчерашним днём: решения заместителя остаются объяснимыми.
  if (s.started) {
    await tx.query(`update kam.substitution set valid = daterange(lower(valid), current_date, '[)') where client_id=$1 and id=$2`, [ctx.clientId, id]);
  } else {
    await tx.query('delete from kam.substitution where client_id=$1 and id=$2', [ctx.clientId, id]);
  }
  await audit(tx, ctx, { entityType: 'substitution', entityId: id, action: 'END', before: s });
  const names = await displayNames(tx, ctx.clientId, [s.user_id]);
  await notify(tx, ctx.clientId, { kind: 'SUBSTITUTION', users: [s.deputy_id, s.user_id], actorId: ctx.principal.userId,
    title: s.from <= await today(tx) ? tt('Замещение завершено досрочно: {p0}', { p0: names.get(s.user_id) }) : tt('Замещение отменено: {p0}', { p0: names.get(s.user_id) }),
    body: tt('Было назначено с {p0} по {p1}. Кампании и шаги согласования снова ведёт {p2}. Завершение: {displayName}.', { p0: fmtDay(s.from), p1: fmtDay(s.to), p2: names.get(s.user_id), displayName: ctx.principal.displayName }) });
  return { status: 200, body: { id } };
}

async function displayNames(q: Q, clientId: string, ids: string[]): Promise<Map<string, string>> {
  const { rows } = await q.query<{ id: string; n: string }>('select id, display_name n from kam.employee_profile where client_id=$1 and id = any($2::uuid[])', [clientId, ids]);
  return new Map(rows.map((r) => [r.id, r.n]));
}
