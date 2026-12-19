// Отключение сотрудника одним действием (решение Сергея 11.12.2026, отложено с v0.7.43): до отключения администратор
// передаёт подчинённых, сети (а с ними кампании), открытые шаги согласования и шаги шаблонов маршрутов, где сотрудник
// назван по имени; замещения, где он заместитель, заканчиваются сегодня. Всё — в одной транзакции, с записью в журнал.

import { tt } from './i18n.js';
import type { Tx } from './db.js';
import { invalid, required, notFound } from './errors.js';
import { type Ctx, requirePermission } from './access.js';
import { type CommandResult, audit, isUuid } from './commands.js';
import { dbToday } from './time.js';
import { addAssignment, endAssignment, setManager, updateUser } from './admin.js';
import { notifyStep } from './approval.js';

type Q = Pick<Tx, 'query'>;

async function load(q: Q, clientId: string, userId: string) {
  const user = (await q.query<{ id: string; display_name: string; active: boolean }>(
    'select id, display_name, active from kam.employee_profile where client_id=$1 and id=$2', [clientId, userId])).rows[0];
  if (!user) throw notFound();
  const manager = (await q.query<{ id: string; name: string }>(
    `select m.manager_id id, p.display_name name from kam.user_manager m join kam.employee_profile p on p.client_id = m.client_id and p.id = m.manager_id
      where m.client_id=$1 and m.user_id=$2 and m.valid @> current_date`, [clientId, userId])).rows[0] ?? null;
  const { rows: subordinates } = await q.query<{ id: string; name: string }>(
    `select distinct m.user_id id, p.display_name name from kam.user_manager m join kam.employee_profile p on p.client_id = m.client_id and p.id = m.user_id
      where m.client_id=$1 and m.manager_id=$2 and m.valid && daterange(current_date, null, '[)') and p.active order by name`, [clientId, userId]);
  const { rows: networks } = await q.query<{ assignment_id: string; network_id: string; name: string; campaigns: number }>(
    `select a.id assignment_id, a.network_id, n.name,
            (select count(*)::int from kam.campaign c where c.client_id = a.client_id and c.network_id = a.network_id
              and c.stage <> all(array['CANCELLED','CLOSED','FINAL'])) campaigns
       from kam.kam_assignment a join kam.network n on n.client_id = a.client_id and n.id = a.network_id
      where a.client_id=$1 and a.user_id=$2 and (upper_inf(a.valid) or upper(a.valid) > current_date) order by n.name`, [clientId, userId]);
  const { rows: steps } = await q.query<{ step_id: string; campaign_id: string; number: number; title: string; step_title: string; status: string; others: number }>(
    `select s.id step_id, s.campaign_id, c.number, c.title, s.title step_title, s.status,
            cardinality(array_remove(s.candidates, $2::uuid))::int others
       from kam.approval_step s join kam.approval a on a.client_id = s.client_id and a.id = s.approval_id
       join kam.campaign c on c.client_id = s.client_id and c.id = s.campaign_id
      where s.client_id=$1 and s.status in ('ACTIVE','WAITING') and $2::uuid = any(s.candidates) and a.status = 'IN_PROGRESS'
      order by c.number, s.position`, [clientId, userId]);
  const { rows: templates } = await q.query<{ id: string; name: string }>(
    `select t.id, t.name from kam.route_template t
      where t.client_id=$1 and not t.archived and exists (select 1 from jsonb_array_elements(t.steps) s where s->'assignee'->>'user_id' = $2::text)
      order by t.name`, [clientId, userId]);
  const { rows: deputyFor } = await q.query<{ id: string; name: string; to: string }>(
    `select s.id, p.display_name name, (upper(s.valid) - 1)::text "to" from kam.substitution s join kam.employee_profile p on p.client_id = s.client_id and p.id = s.user_id
      where s.client_id=$1 and s.deputy_id=$2 and upper(s.valid) > current_date order by lower(s.valid)`, [clientId, userId]);
  return { user, manager, subordinates, networks, steps, templates, deputy_for: deputyFor };
}

/** Что держит сотрудник: показывается в окне отключения, чтобы ничего не повисло. */
export async function offboardingInfo(ctx: Ctx, userId: string) {
  requirePermission(ctx, 'ADMIN');
  if (!isUuid(userId)) throw notFound();
  return load(ctx.db, ctx.clientId, userId);
}

/**
 * Передать всё и отключить. Тело: subordinates_to (руководитель для подчинённых; null — без руководителя),
 * networks { assignment_id: user_id | null } (null — сеть остаётся без КАМа, кампании видит руководитель),
 * steps_to (кому открытые шаги), templates_to (кого назвать в шаблонах маршрутов).
 */
export async function offboard(tx: Tx, ctx: Ctx, userId: string, b: Record<string, unknown>): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  if (!isUuid(userId)) throw notFound();
  await tx.query('select 1 from kam.membership where client_id=$1 and user_id=$2 for update', [ctx.clientId, userId]);
  const info = await load(tx, ctx.clientId, userId);
  if (!info.user.active) throw invalid('user', tt('Сотрудник уже отключён.'), 'ALREADY_DISABLED');
  const from = await dbToday(tx);
  const target = async (v: unknown, field: string, label: string) => {
    if (v === null) return null;
    if (!isUuid(v) || v === userId) throw invalid(field, tt('Выберите, {label}.', { label: label }));
    const ok = (await tx.query('select 1 from kam.membership where client_id=$1 and user_id=$2 and active', [ctx.clientId, v])).rowCount;
    if (!ok) throw invalid(field, tt('Выбранный сотрудник отключён. Выберите другого.'));
    return v;
  };
  const done = { subordinates: 0, networks: 0, steps: 0, templates: 0, substitutions: 0 };

  if (info.subordinates.length) {
    if (!('subordinates_to' in b)) throw required('subordinates_to', tt('Выберите нового руководителя для подчинённых.'));
    const to = await target(b.subordinates_to, 'subordinates_to', tt('кому подчинить сотрудников'));
    for (const s of info.subordinates) { await setManager(tx, ctx, s.id, { manager_id: to, from }); done.subordinates++; }
  }
  if (info.networks.length) {
    const map = (b.networks ?? {}) as Record<string, unknown>;
    for (const n of info.networks) {
      if (!(n.assignment_id in map)) throw required('networks', tt('Выберите, кто ведёт сеть «{name}».', { name: n.name }));
      const to = await target(map[n.assignment_id], 'networks', tt('кто ведёт сеть «{name}»', { name: n.name }));
      await endAssignment(tx, ctx, n.assignment_id, { from });
      if (to) await addAssignment(tx, ctx, to, { network_id: n.network_id, from });
      done.networks++;
    }
  }
  if (info.steps.length) {
    const to = await target(b.steps_to ?? undefined, 'steps_to', tt('кому передать шаги согласования'));
    if (!to) throw required('steps_to', tt('Выберите, кому передать открытые шаги согласования.'));
    const name = (await tx.query<{ n: string }>('select display_name n from kam.employee_profile where client_id=$1 and id=$2', [ctx.clientId, to])).rows[0]!.n;
    for (const s of info.steps) {
      const { rows: [st] } = await tx.query<{ candidates: string[]; due: string | null }>(
        `update kam.approval_step set candidates = array(select distinct unnest(array_replace(candidates, $3::uuid, $4::uuid))),
                assign_note = concat_ws(' ', nullif(assign_note, ''), $5::text)
          where client_id=$1 and id=$2 returning candidates, due_date::text due`,
        [ctx.clientId, s.step_id, userId, to, tt('Передан от {display_name} (отключён) к {name}.', { display_name: info.user.display_name, name: name })]);
      if (s.status === 'ACTIVE') await notifyStep(tx, ctx, s.campaign_id, { title: s.step_title, candidates: [to], due: st!.due });
      done.steps++;
    }
  }
  if (info.templates.length) {
    const to = await target(b.templates_to ?? undefined, 'templates_to', tt('кого назвать в шаблонах маршрутов'));
    if (!to) throw required('templates_to', tt('Выберите, кто согласует вместо сотрудника в шаблонах маршрутов.'));
    for (const t of info.templates) {
      const { rows: [row] } = await tx.query<{ steps: { assignee?: { kind?: string; user_id?: string } }[] }>('select steps from kam.route_template where client_id=$1 and id=$2 for update', [ctx.clientId, t.id]);
      const steps = row!.steps.map((s) => (s.assignee?.kind === 'USER' && s.assignee.user_id === userId ? { ...s, assignee: { ...s.assignee, user_id: to } } : s));
      await tx.query('update kam.route_template set steps=$3 where client_id=$1 and id=$2', [ctx.clientId, t.id, JSON.stringify(steps)]);
      await audit(tx, ctx, { entityType: 'route_template', entityId: t.id, action: 'REASSIGN', before: { user_id: userId }, after: { user_id: to } });
      done.templates++;
    }
  }
  // Замещения, где сотрудник заместитель, заканчиваются, как при «Завершить замещение»: будущие удаляются.
  const gone = await tx.query('delete from kam.substitution where client_id=$1 and deputy_id=$2 and lower(valid) >= $3::date', [ctx.clientId, userId, from]);
  const ended = await tx.query(`update kam.substitution set valid = daterange(lower(valid), $3::date, '[)')
      where client_id=$1 and deputy_id=$2 and upper(valid) > $3::date`, [ctx.clientId, userId, from]);
  done.substitutions = (gone.rowCount ?? 0) + (ended.rowCount ?? 0);

  await updateUser(tx, ctx, userId, { active: false });
  await audit(tx, ctx, { entityType: 'user', entityId: userId, action: 'OFFBOARD', after: { ...done, subordinates_to: b.subordinates_to ?? null, steps_to: b.steps_to ?? null, templates_to: b.templates_to ?? null } });
  return { status: 200, body: done };
}
