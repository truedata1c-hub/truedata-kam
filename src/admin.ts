// Администрирование клиента (ТЗ §3, §8): конструктор ролей, пользователи и оргструктура, сети и юрлица,
// бренды, типы кампаний, журнал. Все команды — с журналом в той же транзакции.

import { sqlText, tt } from './i18n.js';
import { randomUUID } from 'node:crypto';
import { dbToday } from './time.js';
import type { Tx } from './db.js';
import { ApiError, invalid, malformed, notFound, required, requiredLabel, tooLong } from './errors.js';
import { type Ctx, PERMISSIONS, SCOPES, type Permission, type Scope, requirePermission } from './access.js';
import { ensureRoleNotInRoutes } from './routes.js';
import { type CommandResult, audit, isUuid } from './commands.js';
import { hashPassword, temporaryPassword } from './auth.js';
import { TAX_ID, type Country } from './companies.js';
import { companyRegions } from './regions.js';
import { catalogManaged } from './mdmCatalog.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const text = (v: unknown, field: string, max: number, label: string, opt = false): string => {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (!s && !opt) throw requiredLabel(field, label);
  if (s.length > max) throw tooLong(field, label, max);
  return s;
};
const date = (v: unknown, field: string, opt = false): string | null => {
  if ((v === undefined || v === null || v === '') && opt) return null;
  if (typeof v !== 'string' || !DATE.test(v) || !Number.isFinite(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v) {
    throw invalid(field, tt('Укажите существующую дату в формате ГГГГ-ММ-ДД.'));
  }
  return v;
};

export { innValid } from './companies.js';

// Роли ---------------------------------------------------------------------

export async function listRoles(ctx: Ctx) {
  requirePermission(ctx, 'ADMIN');
  const { rows } = await ctx.db.query(
    `select r.id, r.name, r.description, r.permissions, r.scope, r.archived,
            (select count(*)::int from kam.user_business_role ur join kam.membership m on m.client_id = ur.client_id and m.user_id = ur.user_id and m.active
              where ur.client_id = r.client_id and ur.role_id = r.id) users
       from kam.business_role r where r.client_id = $1 order by r.archived, r.name`, [ctx.clientId]);
  return { items: rows };
}

function roleBody(b: Record<string, unknown>) {
  const name = text(b.name, 'name', 120, tt('Название роли'));
  const description = text(b.description, 'description', 500, tt('Описание'), true);
  if (!Array.isArray(b.permissions) || !b.permissions.every((p) => (PERMISSIONS as readonly string[]).includes(p as string))) {
    throw invalid('permissions', tt('Такого полномочия нет. Обновите страницу и повторите.'));
  }
  const permissions = [...new Set(b.permissions as Permission[])].sort((a, c) => PERMISSIONS.indexOf(a) - PERMISSIONS.indexOf(c));
  if (!(SCOPES as readonly string[]).includes(b.scope as string)) throw invalid('scope', tt('Выберите область видимости.'));
  return { name, description, permissions, scope: b.scope as Scope };
}

export async function createRole(tx: Tx, ctx: Ctx, b: Record<string, unknown>): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  const r = roleBody(b);
  const id = randomUUID();
  await tx.query('insert into kam.business_role(client_id, id, name, description, permissions, scope) values ($1,$2,$3,$4,$5,$6)',
    [ctx.clientId, id, r.name, r.description, r.permissions, r.scope]);
  await audit(tx, ctx, { entityType: 'role', entityId: id, action: 'CREATE', after: r });
  return { status: 201, body: { id } };
}

export async function updateRole(tx: Tx, ctx: Ctx, id: string, b: Record<string, unknown>): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  if (!isUuid(id)) throw notFound();
  const before = (await tx.query('select name, description, permissions, scope, archived from kam.business_role where client_id=$1 and id=$2 for update', [ctx.clientId, id])).rows[0];
  if (!before) throw notFound();
  const r = roleBody(b);
  const archived = b.archived === undefined ? before.archived : Boolean(b.archived);
  // Нельзя лишить клиента последнего администратора: иначе настройки станут недоступны.
  if (before.permissions.includes('ADMIN') && (!r.permissions.includes('ADMIN') || archived)) await ensureOtherAdmin(tx, ctx, { roleId: id });
  if (before.permissions.includes('APPROVE') && (!r.permissions.includes('APPROVE') || archived)) await ensureRoleNotInRoutes(tx, ctx.clientId, id);
  await tx.query('update kam.business_role set name=$3, description=$4, permissions=$5, scope=$6, archived=$7 where client_id=$1 and id=$2',
    [ctx.clientId, id, r.name, r.description, r.permissions, r.scope, archived]);
  await audit(tx, ctx, { entityType: 'role', entityId: id, action: 'UPDATE', before, after: { ...r, archived } });
  return { status: 200, body: { id } };
}

/** Остаётся ли у клиента активный администратор, если исключить роль или пользователя. */
async function ensureOtherAdmin(tx: Tx, ctx: Ctx, o: { roleId?: string; userId?: string }) {
  const { rows } = await tx.query<{ n: number }>(
    `select count(distinct ur.user_id)::int n from kam.user_business_role ur
       join kam.business_role r on r.client_id = ur.client_id and r.id = ur.role_id and not r.archived and 'ADMIN' = any(r.permissions)
       join kam.membership m on m.client_id = ur.client_id and m.user_id = ur.user_id and m.active
       join kam.app_user u on u.id = ur.user_id and not u.disabled
      where ur.client_id = $1 and ($2::uuid is null or r.id <> $2) and ($3::uuid is null or ur.user_id <> $3)`,
    [ctx.clientId, o.roleId ?? null, o.userId ?? null]);
  if (!rows[0]!.n) throw new ApiError(422, 'LAST_ADMIN', tt('В компании должен остаться хотя бы один администратор. Сначала дайте роль администратора другому сотруднику.'));
}

// Пользователи и оргструктура ----------------------------------------------

export async function listUsers(ctx: Ctx) {
  requirePermission(ctx, 'ADMIN');
  const { rows } = await ctx.db.query(
    `select u.id, u.email, u.display_name, u.disabled, u.last_login_at, u.must_change_password, u.active, u.has_password,
            exists (select 1 from kam.external_identity x where x.user_id = u.id) sso,
            coalesce((select array_agg(ur.role_id) from kam.user_business_role ur where ur.client_id = u.client_id and ur.user_id = u.id), '{}') role_ids,
            coalesce((select array_agg(ub.brand_id) from kam.user_brand ub where ub.client_id = u.client_id and ub.user_id = u.id), '{}') brand_ids,
            (select json_build_object('id', mg.id, 'manager_id', mg.manager_id, 'name', mu.display_name, 'from', lower(mg.valid))
               from kam.user_manager mg join kam.employee_profile mu on mu.client_id = mg.client_id and mu.id = mg.manager_id
              where mg.client_id = u.client_id and mg.user_id = u.id and mg.valid @> current_date) manager,
            coalesce((select json_agg(json_build_object('id', ka.id, 'network_id', ka.network_id, 'network_name', n.name,
                       'from', lower(ka.valid), 'to', upper(ka.valid) - 1) order by n.name)
               from kam.kam_assignment ka join kam.network n on n.client_id = ka.client_id and n.id = ka.network_id
              where ka.client_id = u.client_id and ka.user_id = u.id and (upper_inf(ka.valid) or upper(ka.valid) > current_date)), '[]') assignments
       from kam.employee_profile u
      where u.client_id = $1 order by not u.active, u.display_name`, [ctx.clientId]);
  return { items: rows.map((r) => ({ ...r, me: r.id === ctx.principal.userId })) };
}

async function roleIds(tx: Tx, ctx: Ctx, v: unknown): Promise<string[]> {
  if (!Array.isArray(v) || !v.every(isUuid)) throw invalid('role_ids', tt('Укажите роли.'));
  const ids = [...new Set(v)];
  const { rows } = await tx.query<{ id: string }>('select id from kam.business_role where client_id=$1 and not archived and id = any($2::uuid[])', [ctx.clientId, ids]);
  if (rows.length !== ids.length) throw invalid('role_ids', tt('Выбранная роль удалена или в архиве. Обновите страницу и выберите другую.'));
  return ids;
}

/** Пригласить по адресу. Новой учётной записи выдаётся временный пароль (показывается один раз). */
export async function inviteUser(tx: Tx, ctx: Ctx, b: Record<string, unknown>): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) throw invalid('email', tt('Укажите адрес почты.'));
  const name = text(b.display_name, 'display_name', 120, tt('Имя'), true);
  const roles = await roleIds(tx, ctx, b.role_ids ?? []);
  let user = (await tx.query<{ id: string }>('select id from kam.app_user where email=$1', [email])).rows[0];
  let tempPassword: string | null = null;
  // Учётная запись общая для всех компаний модуля: сотрудника другой компании подключает только администратор TrueData (§13.4).
  if (user && (await tx.query('select 1 from kam.membership where user_id=$1 and client_id<>$2', [user.id, ctx.clientId])).rowCount) {
    throw new ApiError(409, 'ACCOUNT_IN_USE', tt('Эта почта уже используется в другой компании модуля. Подключить её может администратор TrueData.'), {}, 'email');
  }
  if (!user) {
    if (!name) throw required('display_name', tt('Укажите имя сотрудника.'));
    // При входе только через платформу пароль модуля не выдаётся: учётная запись найдётся по почте при первом входе.
    const platformOnly = (await tx.query<{ login_mode: string }>('select login_mode from kam.client where id=$1', [ctx.clientId])).rows[0]!.login_mode === 'PLATFORM';
    tempPassword = platformOnly ? null : temporaryPassword();
    user = { id: randomUUID() };
    await tx.query('insert into kam.app_user(id, email, display_name, password_hash, must_change_password) values ($1,$2,$3,$4,$5)',
      [user.id, email, name, tempPassword ? await hashPassword(tempPassword) : null, Boolean(tempPassword)]);
  }
  const m = (await tx.query('select active from kam.membership where client_id=$1 and user_id=$2', [ctx.clientId, user.id])).rows[0];
  if (m?.active) throw new ApiError(422, 'ALREADY_MEMBER', tt('Сотрудник с этой почтой уже есть в списке.'), {}, 'email');
  if (m) await tx.query('update kam.membership set active=true where client_id=$1 and user_id=$2', [ctx.clientId, user.id]);
  else await tx.query('insert into kam.membership(client_id, user_id) values ($1,$2)', [ctx.clientId, user.id]);
  for (const r of roles) await tx.query('insert into kam.user_business_role(client_id, user_id, role_id) values ($1,$2,$3) on conflict do nothing', [ctx.clientId, user.id, r]);
  await audit(tx, ctx, { entityType: 'user', entityId: user.id, action: 'INVITE', after: { email, role_ids: roles } });
  return { status: 201, body: { id: user.id, temporary_password: tempPassword } };
}

async function lockMember(tx: Tx, ctx: Ctx, userId: string) {
  if (!isUuid(userId)) throw notFound();
  const m = (await tx.query<{ active: boolean }>('select active from kam.membership where client_id=$1 and user_id=$2 for update', [ctx.clientId, userId])).rows[0];
  if (!m) throw notFound();
  return m;
}

/** ФИО, роли, бренды и доступ сотрудника в компании. */
export async function updateUser(tx: Tx, ctx: Ctx, userId: string, b: Record<string, unknown>): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  const m = await lockMember(tx, ctx, userId);
  if ('email' in b) throw invalid('email', tt('Почту для входа изменить нельзя: по ней сотрудник входит в систему.'));
  let before: { display_name: string } | undefined;
  const after: Record<string, unknown> = {};
  if (b.display_name !== undefined) {
    const name = text(b.display_name, 'display_name', 120, tt('Имя'));
    const { rows: [profile] } = await tx.query<{ display_name: string }>(
      'select display_name from kam.employee_profile where client_id=$1 and id=$2', [ctx.clientId, userId]);
    if (profile!.display_name !== name) {
      await tx.query('update kam.membership set display_name=$3 where client_id=$1 and user_id=$2', [ctx.clientId, userId, name]);
      before = profile;
      after.display_name = name;
    }
  }
  if (b.role_ids !== undefined) {
    const roles = await roleIds(tx, ctx, b.role_ids);
    await tx.query('delete from kam.user_business_role where client_id=$1 and user_id=$2', [ctx.clientId, userId]);
    for (const r of roles) await tx.query('insert into kam.user_business_role(client_id, user_id, role_id) values ($1,$2,$3)', [ctx.clientId, userId, r]);
    after.role_ids = roles;
  }
  if (b.brand_ids !== undefined) {
    if (!Array.isArray(b.brand_ids) || !b.brand_ids.every(isUuid)) throw malformed('brand_ids');
    const ids = [...new Set(b.brand_ids)];
    const ok = await tx.query('select id from kam.brand where client_id=$1 and id = any($2::uuid[])', [ctx.clientId, ids]);
    if (ok.rowCount !== ids.length) throw invalid('brand_ids', tt('Выбранный бренд удалён или в архиве. Обновите страницу.'));
    await tx.query('delete from kam.user_brand where client_id=$1 and user_id=$2', [ctx.clientId, userId]);
    for (const id of ids) await tx.query('insert into kam.user_brand(client_id, user_id, brand_id) values ($1,$2,$3)', [ctx.clientId, userId, id]);
    after.brand_ids = ids;
  }
  if (b.active !== undefined) {
    const active = Boolean(b.active);
    if (!active && userId === ctx.principal.userId) throw new ApiError(422, 'SELF_DISABLE', tt('Свою учётную запись отключить нельзя — это может сделать другой администратор.'));
    if (active !== m.active) await tx.query('update kam.membership set active=$3 where client_id=$1 and user_id=$2', [ctx.clientId, userId, active]);
    after.active = active;
  }
  await ensureOtherAdmin(tx, ctx, {});
  if (Object.keys(after).length) await audit(tx, ctx, { entityType: 'user', entityId: userId, action: 'UPDATE', before, after });
  return { status: 200, body: { id: userId } };
}

/**
 * Временный пароль. Учётная запись общая для всех компаний модуля, поэтому администратор компании сбрасывает пароль
 * только сотрудникам, которые работают лишь в его компании: иначе он получил бы вход в данные другой компании.
 * Сотруднику, который хоть раз входил из платформы, пароль модуля не выдаётся: его вход контролирует платформа,
 * и пароль модуля позволил бы обойти отключение в ней. Пароль такому сотруднику задаёт только администратор стенда (cli).
 */
export async function resetPassword(tx: Tx, ctx: Ctx, userId: string): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  await lockMember(tx, ctx, userId);
  const u = (await tx.query<{ others: number; sso: boolean }>(
    `select (select count(*)::int from kam.membership m where m.user_id = u.id and m.client_id <> $2) others,
            exists (select 1 from kam.external_identity x where x.user_id = u.id) sso
       from kam.app_user u where u.id = $1 for update`, [userId, ctx.clientId])).rows[0]!;
  const mode = (await tx.query<{ login_mode: string }>('select login_mode from kam.client where id=$1', [ctx.clientId])).rows[0]!.login_mode;
  if (mode === 'PLATFORM') throw new ApiError(422, 'PLATFORM_ONLY', tt('В компании вход только через платформу, поэтому пароль модуля сотрудникам не выдаётся.'));
  if (u.others) throw new ApiError(422, 'USER_SHARED', tt('Сотрудник работает и в других компаниях модуля, поэтому его пароль сбрасывает администратор TrueData.'));
  if (u.sso) throw new ApiError(422, 'SSO_USER', tt('Сотрудник входит через платформу, поэтому пароль модуля ему не нужен.'));
  const temp = temporaryPassword();
  await tx.query('update kam.app_user set password_hash=$2, must_change_password=true where id=$1', [userId, await hashPassword(temp)]);
  await tx.query("delete from kam.session where user_id=$1 and via='PASSWORD'", [userId]);
  await audit(tx, ctx, { entityType: 'user', entityId: userId, action: 'RESET_PASSWORD' });
  return { status: 200, body: { temporary_password: temp } };
}

/** Руководитель сотрудника с даты: текущая запись закрывается накануне, новая действует с даты. Пустой руководитель — снять. */
export async function setManager(tx: Tx, ctx: Ctx, userId: string, b: Record<string, unknown>): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  await lockMember(tx, ctx, userId);
  const from = date(b.from, 'from', true) ?? await dbToday(tx);
  const managerId = b.manager_id === null || b.manager_id === undefined || b.manager_id === '' ? null : b.manager_id;
  if (managerId !== null) {
    if (!isUuid(managerId)) throw invalid('manager_id', tt('Выберите руководителя.'));
    if (managerId === userId) throw invalid('manager_id', tt('Сотрудник не может быть своим руководителем.'));
    await lockMember(tx, ctx, managerId);
    // Цикл в цепочке: руководитель не может быть подчинённым сотрудника.
    const { rowCount } = await tx.query(
      `with recursive up(id, depth) as (select $2::uuid, 0 union
         select m.manager_id, up.depth + 1 from kam.user_manager m join up on m.user_id = up.id
          where m.client_id = $1 and m.valid @> $4::date and up.depth < 30)
       select 1 from up where id = $3`, [ctx.clientId, managerId, userId, from]);
    if (rowCount) throw invalid('manager_id', tt('Руководитель не может находиться в подчинении у сотрудника, а выбранный подчиняется ему. Выберите другого руководителя.'), 'MANAGER_CYCLE');
  }
  await tx.query(
    `update kam.user_manager set valid = daterange(lower(valid), $3::date, '[)')
      where client_id=$1 and user_id=$2 and valid @> $3::date and lower(valid) < $3::date`, [ctx.clientId, userId, from]);
  await tx.query(`delete from kam.user_manager where client_id=$1 and user_id=$2 and lower(valid) >= $3::date`, [ctx.clientId, userId, from]);
  if (managerId) {
    await tx.query(`insert into kam.user_manager(client_id, id, user_id, manager_id, valid) values ($1,$2,$3,$4, daterange($5::date, null, '[)'))`,
      [ctx.clientId, randomUUID(), userId, managerId, from]);
  }
  await audit(tx, ctx, { entityType: 'user', entityId: userId, action: 'SET_MANAGER', after: { manager_id: managerId, from } });
  return { status: 200, body: { id: userId } };
}

export async function addAssignment(tx: Tx, ctx: Ctx, userId: string, b: Record<string, unknown>): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  await lockMember(tx, ctx, userId);
  if (!isUuid(b.network_id)) throw required('network_id', tt('Выберите сеть.'));
  const from = date(b.from, 'from', true) ?? await dbToday(tx);
  const to = date(b.to, 'to', true);
  if (to && to < from) throw invalid('to', tt('Дата окончания раньше даты начала.'));
  // Два администратора могут назначать одну сеть одновременно. Второй увидит имя первого назначенного КАМа.
  const { rows: [network] } = await tx.query<{ name: string }>(
    'select name from kam.network where client_id=$1 and id=$2 and not archived for update', [ctx.clientId, b.network_id]);
  if (!network) throw invalid('network_id', tt('Выбранная сеть удалена или в архиве. Обновите страницу.'));
  const { rows: [holder] } = await tx.query<{ user_id: string; display_name: string; ended: boolean }>(
    `select a.user_id, u.display_name, coalesce(upper(a.valid) <= current_date, false) as ended
       from kam.kam_assignment a join kam.employee_profile u on u.client_id = a.client_id and u.id = a.user_id
      where a.client_id=$1 and a.network_id=$2 and a.valid && daterange($3::date, $4::date, '[]')
      order by lower(a.valid) limit 1`, [ctx.clientId, b.network_id, from, to]);
  if (holder) {
    if (holder.user_id === userId) throw invalid('network_id', tt('Сотрудник уже закреплён за этой сетью на эти даты.'), 'PERIOD_OVERLAP');
    const next = holder.ended ? tt('Выберите даты после окончания этого закрепления.') : tt('Сначала открепите сеть в карточке этого сотрудника.');
    throw new ApiError(409, 'NETWORK_ALREADY_ASSIGNED',
      tt('На выбранные даты сеть «{name}» уже закреплена. Ответственный КАМ — {display_name}. {next}', { name: network.name, display_name: holder.display_name, next: next }),
      { user_id: holder.user_id, display_name: holder.display_name }, 'network_id');
  }
  const id = randomUUID();
  await tx.query(`insert into kam.kam_assignment(client_id, id, user_id, network_id, valid) values ($1,$2,$3,$4, daterange($5::date, $6::date, '[]'))`,
    [ctx.clientId, id, userId, b.network_id, from, to]);
  await audit(tx, ctx, { entityType: 'assignment', entityId: id, action: 'CREATE', after: { user_id: userId, network_id: b.network_id, from, to } });
  return { status: 201, body: { id } };
}

/** С указанного дня сеть свободна. По умолчанию — с сегодняшнего дня. */
export async function endAssignment(tx: Tx, ctx: Ctx, assignmentId: string, b: Record<string, unknown>): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  if (!isUuid(assignmentId)) throw notFound();
  const requested = date(b.from, 'from', true);
  await tx.query(
    `select n.id from kam.kam_assignment a join kam.network n on n.client_id=a.client_id and n.id=a.network_id
      where a.client_id=$1 and a.id=$2 for update of n`, [ctx.clientId, assignmentId]);
  const { rows: [a] } = await tx.query<{ network_id: string; user_id: string; start: string; end_exclusive: string | null; today: string }>(
    `select network_id, user_id, lower(valid) as start, upper(valid) as end_exclusive, current_date as today
       from kam.kam_assignment where client_id=$1 and id=$2 for update`, [ctx.clientId, assignmentId]);
  if (!a) throw notFound();
  const from = requested ?? a.today;
  if (from < a.today) throw invalid('from', tt('Дата открепления не может быть в прошлом: выберите сегодня или более позднюю дату.'));
  if (a.end_exclusive && a.end_exclusive <= from) return { status: 200, body: { id: assignmentId } };
  if (from <= a.start) await tx.query('delete from kam.kam_assignment where client_id=$1 and id=$2', [ctx.clientId, assignmentId]);
  else await tx.query(`update kam.kam_assignment set valid = daterange(lower(valid), $3::date, '[)') where client_id=$1 and id=$2`, [ctx.clientId, assignmentId, from]);
  await audit(tx, ctx, { entityType: 'assignment', entityId: assignmentId, action: 'END',
    before: { network_id: a.network_id, user_id: a.user_id, from: a.start, end_exclusive: a.end_exclusive }, after: { released_from: from } });
  return { status: 200, body: { id: assignmentId } };
}

// Сети и юрлица -------------------------------------------------------------

export async function listNetworks(ctx: Ctx) {
  requirePermission(ctx, 'ADMIN');
  const { rows } = await ctx.db.query(
    `select n.id, n.name, n.regions, n.group_id, g.name group_name, n.archived,
            coalesce((select json_agg(json_build_object('id', le.id, 'inn', le.inn, 'name', le.name, 'active', le.active) order by le.name)
               from kam.legal_entity le where le.client_id = n.client_id and le.network_id = n.id), '[]') legal_entities,
            coalesce((select json_agg(json_build_object('user_id', u.id, 'name', u.display_name) order by u.display_name)
               from kam.kam_assignment ka join kam.employee_profile u on u.client_id = ka.client_id and u.id = ka.user_id
              where ka.client_id = n.client_id and ka.network_id = n.id and ka.valid @> current_date), '[]') kams,
            (select count(*)::int from kam.campaign c where c.client_id = n.client_id and c.network_id = n.id) campaigns
       from kam.network n left join kam.network_group g on g.client_id = n.client_id and g.id = n.group_id
      where n.client_id = $1 order by n.archived, n.name`, [ctx.clientId]);
  const { rows: groups } = await ctx.db.query('select id, name from kam.network_group where client_id=$1 order by name', [ctx.clientId]);
  return { items: rows, groups };
}

function regionsOf(v: unknown): string[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || !v.every((r) => typeof r === 'string')) throw malformed('regions');
  return [...new Set(v.map((r: string) => r.trim()).filter(Boolean))].slice(0, 100);
}
/** Регионы — из справочника страны компании (как в MDM). Прежнее значение сети, которого нет в справочнике, можно оставить. */
async function checkRegions(tx: Tx, ctx: Ctx, regions: string[], keep: string[] = []) {
  const known = new Set((await companyRegions(tx, ctx.clientId)).map((r) => r.name));
  const bad = regions.filter((r) => !known.has(r) && !keep.includes(r));
  if (bad.length) throw invalid('regions', tt('Регион «{p0}» не найден в справочнике. Выберите регион из списка.', { p0: bad[0] }));
}

export async function saveNetwork(tx: Tx, ctx: Ctx, id: string | null, b: Record<string, unknown>): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  const name = text(b.name, 'name', 200, tt('Название сети'));
  const regions = regionsOf(b.regions);
  const groupId = b.group_id ? b.group_id : null;
  if (groupId !== null && !isUuid(groupId)) throw invalid('group_id', tt('Выбранная группа сетей удалена. Обновите страницу.'));
  if (id === null) {
    await checkRegions(tx, ctx, regions);
    const nid = randomUUID();
    await tx.query('insert into kam.network(client_id, id, name, regions, group_id) values ($1,$2,$3,$4,$5)', [ctx.clientId, nid, name, regions, groupId]);
    await audit(tx, ctx, { entityType: 'network', entityId: nid, action: 'CREATE', after: { name, regions, group_id: groupId } });
    return { status: 201, body: { id: nid } };
  }
  if (!isUuid(id)) throw notFound();
  const before = (await tx.query('select name, regions, group_id, archived from kam.network where client_id=$1 and id=$2 for update', [ctx.clientId, id])).rows[0];
  if (!before) throw notFound();
  await checkRegions(tx, ctx, regions, before.regions);
  const archived = b.archived === undefined ? before.archived : Boolean(b.archived);
  await tx.query('update kam.network set name=$3, regions=$4, group_id=$5, archived=$6 where client_id=$1 and id=$2', [ctx.clientId, id, name, regions, groupId, archived]);
  await audit(tx, ctx, { entityType: 'network', entityId: id, action: 'UPDATE', before, after: { name, regions, group_id: groupId, archived } });
  return { status: 200, body: { id } };
}

export async function saveGroup(tx: Tx, ctx: Ctx, b: Record<string, unknown>): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  const name = text(b.name, 'name', 120, tt('Название группы'));
  const id = randomUUID();
  await tx.query('insert into kam.network_group(client_id, id, name) values ($1,$2,$3)', [ctx.clientId, id, name]);
  await audit(tx, ctx, { entityType: 'network_group', entityId: id, action: 'CREATE', after: { name } });
  return { status: 201, body: { id } };
}

export async function saveLegalEntity(tx: Tx, ctx: Ctx, networkId: string, id: string | null, b: Record<string, unknown>): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  if (!isUuid(networkId)) throw notFound();
  const net = (await tx.query('select 1 from kam.network where client_id=$1 and id=$2', [ctx.clientId, networkId])).rowCount;
  if (!net) throw notFound();
  const name = text(b.name, 'name', 250, tt('Название юрлица'));
  if (id === null) {
    const inn = typeof b.inn === 'string' ? b.inn.replace(/\s/g, '') : '';
    const country = (await tx.query<{ country: Country }>('select country from kam.client where id=$1', [ctx.clientId])).rows[0]!.country;
    if (!TAX_ID[country].valid(inn)) throw invalid('inn', TAX_ID[country].hint);
    const lid = randomUUID();
    await tx.query('insert into kam.legal_entity(client_id, id, network_id, inn, name) values ($1,$2,$3,$4,$5)', [ctx.clientId, lid, networkId, inn, name]);
    await audit(tx, ctx, { entityType: 'legal_entity', entityId: lid, action: 'CREATE', after: { network_id: networkId, inn, name } });
    return { status: 201, body: { id: lid } };
  }
  if (!isUuid(id)) throw notFound();
  const before = (await tx.query('select inn, name, active from kam.legal_entity where client_id=$1 and id=$2 and network_id=$3 for update', [ctx.clientId, id, networkId])).rows[0];
  if (!before) throw notFound();
  const active = b.active === undefined ? before.active : Boolean(b.active);
  await tx.query('update kam.legal_entity set name=$3, active=$4 where client_id=$1 and id=$2', [ctx.clientId, id, name, active]);
  await audit(tx, ctx, { entityType: 'legal_entity', entityId: id, action: 'UPDATE', before, after: { name, active } });
  return { status: 200, body: { id } };
}

// Бренды и типы кампаний ----------------------------------------------------

/** Компания с MDM: бренды и SKU только из MDM (решение Сергея 12.12.2026, ТЗ §14). */
export async function requireOwnCatalog(q: Pick<Tx, 'query'>, clientId: string): Promise<void> {
  if (await catalogManaged(q, clientId)) throw new ApiError(409, 'MDM_MANAGED', tt('Бренды и SKU этой компании ведутся в MDM. Измените их в MDM и выпустите справочник — модуль обновится при проверке подключения или ночью.'));
}

export async function listBrands(ctx: Ctx) {
  requirePermission(ctx, 'ADMIN');
  // campaigns / active — в скольких кампаниях бренд есть в версиях предложения (всего и в работе).
  const { rows } = await ctx.db.query(
    `select b.id, b.name, b.archived,
            count(distinct v.campaign_id)::int campaigns,
            count(distinct v.campaign_id) filter (where c.stage <> all(array['CANCELLED','CLOSED']))::int active,
            (select count(*)::int from kam.sku s where s.client_id = b.client_id and s.brand_id = b.id and not s.archived) skus
       from kam.brand b
       left join kam.offer_version_cell x on x.client_id = b.client_id and x.brand_id = b.id
       left join kam.offer_version v on v.client_id = x.client_id and v.id = x.version_id
       left join kam.campaign c on c.client_id = v.client_id and c.id = v.campaign_id
      where b.client_id=$1 group by b.client_id, b.id order by b.archived, b.name`, [ctx.clientId]);
  const m = (await ctx.db.query<{ at: string | null }>('select mdm_catalog_synced_at at from kam.client where id=$1 and mdm_key is not null', [ctx.clientId])).rows[0];
  return { items: rows, mdm: m?.at ? { synced_at: m.at } : null };
}

export async function saveBrand(tx: Tx, ctx: Ctx, id: string | null, b: Record<string, unknown>): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  await requireOwnCatalog(tx, ctx.clientId);
  const name = text(b.name, 'name', 120, tt('Название бренда'));
  if (id === null) {
    const bid = randomUUID();
    await tx.query('insert into kam.brand(client_id, id, name) values ($1,$2,$3)', [ctx.clientId, bid, name]);
    await audit(tx, ctx, { entityType: 'brand', entityId: bid, action: 'CREATE', after: { name } });
    return { status: 201, body: { id: bid } };
  }
  if (!isUuid(id)) throw notFound();
  const before = (await tx.query('select name, archived from kam.brand where client_id=$1 and id=$2 for update', [ctx.clientId, id])).rows[0];
  if (!before) throw notFound();
  const archived = b.archived === undefined ? before.archived : Boolean(b.archived);
  await tx.query('update kam.brand set name=$3, archived=$4 where client_id=$1 and id=$2', [ctx.clientId, id, name, archived]);
  await audit(tx, ctx, { entityType: 'brand', entityId: id, action: 'UPDATE', before, after: { name, archived } });
  return { status: 200, body: { id } };
}

export const PERIOD_SPLITS = ['MONTH', 'QUARTER', 'FOUR_MONTHS', 'HALF_YEAR', 'WHOLE'] as const;

export async function listTypes(ctx: Ctx) {
  requirePermission(ctx, 'ADMIN');
  // campaigns / active — сколько кампаний этого типа всего и в работе (без отменённых и завершённых).
  const { rows } = await ctx.db.query(
    `select t.id, t.name, t.period_split, t.control_days, t.archived, t.sort_order, t.one_per_period, t.link_mode,
            count(c.id)::int campaigns, count(c.id) filter (where c.stage <> all(array['CANCELLED','CLOSED']))::int active
       from kam.campaign_type t left join kam.campaign c on c.client_id = t.client_id and c.type_id = t.id
      where t.client_id=$1 group by t.client_id, t.id order by t.archived, t.sort_order, t.name`, [ctx.clientId]);
  return { items: rows };
}

export async function saveType(tx: Tx, ctx: Ctx, id: string | null, b: Record<string, unknown>): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  const name = text(b.name, 'name', 120, tt('Название типа'));
  if (!(PERIOD_SPLITS as readonly string[]).includes(b.period_split as string)) throw invalid('period_split', tt('Выберите деление периода.'));
  const days = Number(b.control_days ?? 14);
  if (!Number.isInteger(days) || days < 0 || days > 365) throw invalid('control_days', tt('Укажите число дней от 0 до 365.'));
  const sort = Number.isInteger(b.sort_order) ? Number(b.sort_order) : 0;
  // ТЗ v0.3: поведение типа — самостоятельная, дополняет или пересматривает базовую кампанию.
  if (b.link_mode !== undefined && !['STANDALONE', 'ADDS', 'REVISES'].includes(b.link_mode as string)) throw invalid('link_mode', tt('Выберите поведение типа.'));
  if (id === null) {
    const tid = randomUUID();
    await tx.query('insert into kam.campaign_type(client_id, id, name, period_split, control_days, sort_order, one_per_period, link_mode) values ($1,$2,$3,$4,$5,$6,$7,$8)',
      [ctx.clientId, tid, name, b.period_split, days, sort, b.one_per_period === true, (b.link_mode as string | undefined) ?? 'STANDALONE']);
    await audit(tx, ctx, { entityType: 'campaign_type', entityId: tid, action: 'CREATE', after: { name, period_split: b.period_split, control_days: days } });
    return { status: 201, body: { id: tid } };
  }
  if (!isUuid(id)) throw notFound();
  const before = (await tx.query('select name, period_split, control_days, archived, one_per_period, link_mode from kam.campaign_type where client_id=$1 and id=$2 for update', [ctx.clientId, id])).rows[0];
  if (!before) throw notFound();
  // Деление периода задаёт столбцы разбивки версий: менять его у используемого типа нельзя.
  if (before.period_split !== b.period_split) {
    const used = (await tx.query('select 1 from kam.campaign where client_id=$1 and type_id=$2 limit 1', [ctx.clientId, id])).rowCount;
    if (used) throw invalid('period_split', tt('Тип уже используется в кампаниях, поэтому «Суммы в предложении» менять нельзя. Создайте новый тип.'), 'TYPE_IN_USE');
  }
  const archived = b.archived === undefined ? before.archived : Boolean(b.archived);
  // Без поля в запросе (перестановка порядка) правило не меняется.
  const one = b.one_per_period === undefined ? before.one_per_period : b.one_per_period === true;
  const mode = (b.link_mode as string | undefined) ?? before.link_mode;
  // Поведение задаёт, есть ли у кампаний базовая: у используемого типа его не меняем, иначе связи разойдутся.
  if (mode !== before.link_mode) {
    const used = (await tx.query('select 1 from kam.campaign where client_id=$1 and type_id=$2 limit 1', [ctx.clientId, id])).rowCount;
    if (used) throw invalid('link_mode', tt('Тип уже используется в кампаниях, поэтому поведение менять нельзя. Создайте новый тип.'), 'TYPE_IN_USE');
  }
  await tx.query('update kam.campaign_type set name=$3, period_split=$4, control_days=$5, archived=$6, sort_order=$7, one_per_period=$8, link_mode=$9 where client_id=$1 and id=$2',
    [ctx.clientId, id, name, b.period_split, days, archived, sort, one, mode]);
  await audit(tx, ctx, { entityType: 'campaign_type', entityId: id, action: 'UPDATE', before, after: { name, period_split: b.period_split, control_days: days, archived, one_per_period: one, link_mode: mode } });
  return { status: 200, body: { id } };
}

// Журнал --------------------------------------------------------------------

export async function listAudit(ctx: Ctx, q: { entity_type?: string; before?: string }) {
  requirePermission(ctx, 'ADMIN');
  const params: unknown[] = [ctx.clientId];
  let where = 'a.client_id = $1';
  if (q.entity_type && /^[a-z_]{1,40}$/.test(q.entity_type)) { params.push(q.entity_type); where += ` and a.entity_type = $${params.length}`; }
  if (q.before && !Number.isNaN(Date.parse(q.before))) { params.push(q.before); where += ` and a.recorded_at < $${params.length}`; }
  const { rows } = await ctx.db.query(
    `select a.id, a.entity_type, a.entity_id, a.action, a.before, a.after, a.reason, a.recorded_at,
            u.display_name || coalesce(${sqlText(tt(' (вошёл '))} || i.display_name || ')', '') actor_name
       from kam.audit_event a join kam.employee_profile u on u.client_id = a.client_id and u.id = a.actor
       left join kam.employee_profile i on i.client_id = a.client_id and i.id = a.impersonator where ${where} order by a.recorded_at desc limit 200`, params);
  return { items: rows };
}
