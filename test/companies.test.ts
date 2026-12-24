// Раздел «Компании» (ТЗ §13): приёмочные сценарии 18–29.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setup, api, C, PASSWORD, type TestEnv } from './helpers.js';
import { signToken } from '../src/sso.js';
import { createUser } from '../src/auth.js';
import { binValid } from '../src/companies.js';
import { parseVersion } from '../src/excel.js';
import { blobPath, filesDir } from '../src/files.js';
import type { Period } from '../src/periods.js';
import { readFile } from 'node:fs/promises';

let env: TestEnv;
let call: ReturnType<typeof api>;
const P = '/api/kam/v1/platform';
const ROOT = 'root@truedata.test';

before(async () => {
  process.env.KAM_OMNI_HOST = 'kam.omni.test';
  env = await setup();
  call = api(env);
  await createUser(env.db, ROOT, 'Сергей', PASSWORD);
  await env.db.query('update kam.app_user set platform_admin=true where email=$1', [ROOT]);
});
after(async () => { await env.close(); delete process.env.KAM_OMNI_HOST; });

const sso = (client: string, email: string, sub: string, host?: string) => {
  const t = signToken(env.keys.privatePem, { iss: 'test-platform', aud: 'pharmacheck-kam', sub, email, name: email.split('@')[0]!, client });
  return env.app.inject({ method: 'GET', url: `/sso?token=${encodeURIComponent(t)}`, headers: host ? { host } : {} });
};
const sessionOf = (res: { headers: Record<string, unknown> }) => /kam_session=([^;]+)/.exec(String(res.headers['set-cookie']))?.[1];
const company = async (code: string) => (await call(`${P}/companies`, { as: ROOT })).json.items.find((c: { code: string }) => c.code === code);

const RU = { country: 'RU', seller_entity: 'ООО «ТрууДата»', brand: 'TRUEDATA' };

test('сценарий 18: администратор TrueData создаёт компанию «только через платформу»; первый вход из платформы — с правами администратора', async () => {
  const r = await call(`${P}/companies`, { as: ROOT, body: { code: 'TEST', name: 'Тест-фарм', ...RU, admin_email: 'boss@test.test', admin_name: 'Начальник' } });
  assert.equal(r.status, 201, r.body);
  assert.equal(r.json.login_mode, 'PLATFORM');
  assert.equal(r.json.currency, 'RUB', 'валюта по стране');
  assert.equal(r.json.admin.temporary_password, null, 'при входе через платформу пароль не выдаётся');
  const c = await company('TEST');
  assert.equal(c.seller_entity, 'ООО «ТрууДата»');
  assert.deepEqual(c.admins.map((a: { email: string }) => a.email), ['boss@test.test']);
  // Стартовый набор настроек — без данных.
  const roles = (await env.db.query<{ name: string }>('select name from kam.business_role where client_id=$1 order by name', [c.id])).rows.map((x) => x.name);
  assert.equal(roles.length, 7);
  const types = (await env.db.query<{ name: string }>('select name from kam.campaign_type where client_id=$1 order by sort_order', [c.id])).rows.map((x) => x.name);
  assert.deepEqual(types, ['Годовые условия', 'Дополнительные условия', 'Ассортиментное соглашение', 'Разовая акция']);
  assert.equal((await env.db.query('select 1 from kam.route_template where client_id=$1 and is_default', [c.id])).rowCount, 1);
  assert.equal((await env.db.query('select 1 from kam.network where client_id=$1', [c.id])).rowCount, 0);

  const res = await sso('TEST', 'boss@test.test', 'p-boss');
  assert.equal(res.statusCode, 303, res.body);
  env.tokens.boss = sessionOf(res)!;
  const me = (await call('/api/kam/v1/me', { as: 'boss' })).json;
  assert.equal(me.companies[0].code, 'TEST');
  assert.ok(me.companies[0].permissions.includes('ADMIN'));
  assert.equal((await call(`${C(env, c.id)}/users`, { as: 'boss' })).status, 200);
  // Повтор команды с тем же ключом — тот же ответ, без второй компании.
  const key = randomUUID();
  const body = { code: 'TEST2', name: 'Второй', ...RU, admin_email: 'boss@test.test' };
  const a = await call(`${P}/companies`, { as: ROOT, body, key });
  const b = await call(`${P}/companies`, { as: ROOT, body, key });
  assert.equal(a.status, 201);
  assert.equal(b.headers['idempotent-replay'], 'true');
  assert.equal(b.json.id, a.json.id);
  const dup = await call(`${P}/companies`, { as: ROOT, body: { ...body, code: 'test' } });
  assert.equal(dup.json.error.code, 'CLIENT_EXISTS');
});

test('сценарий 19: раздел «Компании» скрыт от администраторов компаний; администратор TrueData не видит данные компании без роли', async () => {
  for (const who of ['boss', 'admin']) {
    assert.equal((await call(`${P}/companies`, { as: who })).status, 404);
    assert.equal((await call(`${P}/companies`, { as: who, body: { code: 'X', name: 'X', ...RU, admin_email: 'x@x.test', admin_name: 'X' } })).status, 404);
  }
  const me = (await call('/api/kam/v1/me', { as: ROOT })).json;
  assert.equal(me.platform_admin, true);
  assert.deepEqual(me.companies, []);
  const c = await company('TEST');
  assert.equal((await call(`${C(env, c.id)}/campaigns`, { as: ROOT })).status, 404);
  assert.equal((await call(`${C(env, c.id)}/users`, { as: ROOT })).status, 404);
  assert.equal((await call('/api/kam/v1/me', { as: 'boss' })).json.platform_admin, false);
});

test('сценарий 20: в компании «только через платформу» пароль модуля не открывает её данные, временный пароль не выдаётся', async () => {
  const c = await company('TEST');
  const kam = await createUser(env.db, 'pass.user@test.test', 'С паролем', PASSWORD);
  await env.db.query('insert into kam.membership(client_id, user_id) values ($1,$2)', [c.id, kam]);
  await env.login('pass.user@test.test');
  const me = (await call('/api/kam/v1/me', { as: 'pass.user@test.test' })).json;
  assert.deepEqual(me.companies, [], 'по паролю компания недоступна');
  assert.equal((await call(`${C(env, c.id)}/campaigns`, { as: 'pass.user@test.test' })).status, 404);
  const fromPlatform = await sso('TEST', 'pass.user@test.test', 'p-pass');
  env.tokens.passSso = sessionOf(fromPlatform)!;
  assert.equal((await call(`${C(env, c.id)}/campaigns`, { as: 'passSso' })).status, 200, 'из платформы — доступна');
  const reset = await call(`${C(env, c.id)}/users/${kam}/password-reset`, { as: 'boss', body: {} });
  assert.equal(reset.json.error.code, 'PLATFORM_ONLY');
  const invite = await call(`${C(env, c.id)}/users`, { as: 'boss', body: { email: 'new.kam@test.test', display_name: 'Новый КАМ', role_ids: [] } });
  assert.equal(invite.status, 201);
  assert.equal(invite.json.temporary_password, null);
  const tmp = await call(`${P}/companies/${c.id}/members`, { as: ROOT, body: { email: 'other.admin@test.test', display_name: 'X', temporary_password: true } });
  assert.equal(tmp.json.error.field, 'temporary_password');
});

test('сценарий 21: отключённая компания — сессии не действуют, вход из платформы отклонён, после включения данные на месте', async () => {
  const c = await company('TEST');
  const off = await call(`${P}/companies/${c.id}`, { as: ROOT, method: 'PATCH', body: { disabled: true } });
  assert.equal(off.status, 200, off.body);
  assert.equal((await call(`${C(env, c.id)}/users`, { as: 'boss' })).status, 404);
  const res = await sso('TEST', 'boss@test.test', 'p-boss');
  assert.equal(res.statusCode, 403);
  assert.match(res.body, /Компания отключена/);
  await call(`${P}/companies/${c.id}`, { as: ROOT, method: 'PATCH', body: { disabled: false } });
  const users = await call(`${C(env, c.id)}/users`, { as: 'boss' });
  assert.equal(users.status, 200);
  assert.ok(users.json.items.some((u: { email: string }) => u.email === 'new.kam@test.test'));
  const events = (await call(`${P}/events`, { as: ROOT, query: { company: c.id } })).json.items.map((e: { action: string }) => e.action);
  assert.ok(events.includes('company.create') && events.includes('company.update'));
});

test('сценарии 22–24: демо-компания наполняется с ключевыми ролями платформы, сбрасывается и наполняется снова', async () => {
  const r = await call(`${P}/companies`, { as: ROOT, body: { code: 'SHOW', name: 'Показ', ...RU, demo: true, login_mode: 'PLATFORM', admin_email: 'show.admin@truedata.test', admin_name: 'Админ показа' } });
  assert.equal(r.status, 201, r.body);
  const id = r.json.id;
  const keys = { kam: 'kam@truedata.test', head: 'head@truedata.test', cfo: 'cfo@truedata.test', brand: 'brand@truedata.test', admin: 'show.admin@truedata.test' };
  const fill = await call(`${P}/companies/${id}/demo/fill`, { as: ROOT, body: { key_emails: keys } });
  assert.equal(fill.status, 200, fill.body);
  assert.ok(fill.json.campaigns > 50);
  assert.equal((await call(`${P}/companies/${id}/demo/fill`, { as: ROOT, body: {} })).json.error.code, 'DEMO_NOT_EMPTY');
  // Вымышленные сотрудники — свои у каждой демо-компании, а не учётные записи DEMO.
  const shared = (await env.db.query("select 1 from kam.membership m join kam.app_user u on u.id = m.user_id where m.client_id=$1 and u.email like '%@demo.truedata.tech'", [id])).rowCount;
  assert.equal(shared, 0);
  const fictional = (await env.db.query<{ email: string; password_hash: string | null }>(
    "select u.email, u.password_hash from kam.membership m join kam.app_user u on u.id = m.user_id where m.client_id=$1 and u.email like '%@show-%.demo.truedata.tech'", [id])).rows;
  assert.ok(fictional.length >= 9);
  assert.ok(fictional.every((u) => u.password_hash === null), 'вымышленные сотрудники входа не имеют');

  // Каждая учётная запись платформы открывает демо со своей ролью.
  const open = async (email: string) => {
    const res = await sso('SHOW', email, 'p-' + email);
    assert.equal(res.statusCode, 303, res.body);
    env.tokens[email] = sessionOf(res)!;
    return (await call('/api/kam/v1/me', { as: email })).json.companies[0];
  };
  assert.deepEqual((await open(keys.kam)).roles, ['КАМ']);
  assert.deepEqual((await open(keys.head)).roles, ['Руководитель КАМ']);
  assert.deepEqual((await open(keys.cfo)).roles, ['Финансовый директор']);
  assert.deepEqual((await open(keys.brand)).roles, ['Бренд-менеджер']);
  assert.ok((await open(keys.admin)).permissions.includes('ADMIN'));
  // Вымышленные сотрудники входа не имеют.
  const login = await env.app.inject({ method: 'POST', url: '/api/kam/v1/auth/login', payload: { email: 'olga.morozova@demo.truedata.tech', password: PASSWORD } });
  assert.equal(login.statusCode, 401);
  // Портфель КАМа — его сети; путь согласования КАМ → руководитель КАМ.
  const mine = (await call(`${C(env, id)}/campaigns`, { as: keys.kam, query: { stage: 'NEGOTIATION' } })).json.items;
  assert.ok(mine.length > 0);
  const pending = (await call(`${C(env, id)}/my-decisions/count`, { as: keys.head })).json.pending;
  assert.ok(pending > 0, 'у руководителя КАМ есть шаги на решение');

  // Сквозной показ: КАМ отправляет годовые условия на 20 млн ₽, руководитель КАМ и финансовый директор согласуют.
  const kamUser = (await env.db.query<{ id: string }>('select id from kam.app_user where email=$1', [keys.kam])).rows[0]!.id;
  const netId = (await env.db.query<{ network_id: string }>('select network_id from kam.kam_assignment where client_id=$1 and user_id=$2 limit 1', [id, kamUser])).rows[0]!.network_id;
  const typeId = (await env.db.query<{ id: string }>("select id from kam.campaign_type where client_id=$1 and name='Годовые условия'", [id])).rows[0]!.id;
  const etag = async (cid: string, as: string) => (await call(`${C(env, id)}/campaigns/${cid}`, { as })).etag!;
  const made = await call(`${C(env, id)}/campaigns`, { as: keys.kam, body: { network_id: netId, type_id: typeId, title: 'Показ 2029', period_from: '2029-01-01', period_to: '2029-12-31' } });
  assert.equal(made.status, 201, made.body);
  const cid = made.json.id;
  const draft = (await call(`${C(env, id)}/campaigns/${cid}/versions/draft`, { as: keys.kam })).json;
  const brandId = (await env.db.query<{ id: string }>("select id from kam.brand where client_id=$1 and name='Кардиовел'", [id])).rows[0]!.id;
  const per = 20_000_000 / draft.periods.length;
  const cells = draft.periods.map((p: { key: string }) => ({ brand_id: brandId, period_key: p.key, investment: per, turnover: per * 10 }));
  assert.equal((await call(`${C(env, id)}/campaigns/${cid}/versions`, { as: keys.kam, ifMatch: await etag(cid, keys.kam), body: { cells, justification: 'Рост сети' } })).status, 201);
  const sub = await call(`${C(env, id)}/campaigns/${cid}/approval/submit`, { as: keys.kam, ifMatch: await etag(cid, keys.kam), body: {} });
  assert.equal(sub.status, 201, sub.body);
  const steps = (await call(`${C(env, id)}/campaigns/${cid}/approval`, { as: keys.kam })).json.current.steps.filter((x: { status: string }) => x.status !== 'SKIPPED');
  assert.deepEqual(steps.map((x: { title: string }) => x.title), ['Руководитель КАМ', 'Финансовый директор']);
  const decide = async (as: string) => call(`${C(env, id)}/campaigns/${cid}/approval/decision`, { as, ifMatch: await etag(cid, as), body: { decision: 'APPROVE' } });
  assert.equal((await decide(keys.head)).json.stage, 'APPROVAL');
  const last = await decide(keys.cfo);
  assert.equal(last.status, 200, last.body);
  assert.equal(last.json.stage, 'APPROVED', 'финансовый директор принимает заключительное решение');

  // Правило маршрута по группе сетей — настройка администратора: сброс его сохраняет.
  const group = (await env.db.query<{ id: string }>("select id from kam.network_group where client_id=$1 and name='Федеральные сети'", [id])).rows[0]!.id;
  const tpl = (await env.db.query<{ id: string }>('select id from kam.route_template where client_id=$1 and is_default', [id])).rows[0]!.id;
  await env.db.query('insert into kam.route_rule(client_id, id, priority, template_id, network_group_id) values ($1,$2,5,$3,$4)', [id, randomUUID(), tpl, group]);

  // Сброс: подтверждение кодом, компания, роли и привязки остаются.
  const bad = await call(`${P}/companies/${id}/demo/reset`, { as: ROOT, body: { confirm_code: 'show' } });
  assert.equal(bad.json.error.code, 'CONFIRMATION_REQUIRED');
  const reset = await call(`${P}/companies/${id}/demo/reset`, { as: ROOT, body: { confirm_code: 'SHOW' } });
  assert.equal(reset.status, 200, reset.body);
  assert.equal((await env.db.query('select 1 from kam.campaign where client_id=$1', [id])).rowCount, 0);
  assert.equal((await env.db.query('select 1 from kam.network where client_id=$1', [id])).rowCount, 0);
  assert.deepEqual((await call('/api/kam/v1/me', { as: keys.kam })).json.companies[0].roles, ['КАМ'], 'роль и привязка сохранились');
  const again = await call(`${P}/companies/${id}/demo/fill`, { as: ROOT, body: { key_emails: keys } });
  assert.equal(again.status, 200, again.body);
  assert.equal(again.json.campaigns, fill.json.campaigns);
  const roles = (await env.db.query('select 1 from kam.business_role where client_id=$1', [id])).rowCount;
  assert.equal(roles, 7, 'роли не задвоились');
  const templates = (await env.db.query('select 1 from kam.route_template where client_id=$1', [id])).rowCount;
  assert.equal(templates, 3, 'маршруты не задвоились');
  assert.equal((await env.db.query('select 1 from kam.route_rule where client_id=$1 and network_group_id=$2', [id, group])).rowCount, 1, 'правило по группе сетей сохранилось');

  // Даты: сдвиг к сегодняшнему дню переносит события и сроки, периоды условий не трогает.
  await env.db.query(`update kam.client_setting set settings = jsonb_set(settings, '{demo,filled_on}', '"2026-10-01"') where client_id=$1`, [id]);
  const before = (await env.db.query<{ at: Date; period_from: string }>('select created_at at, period_from from kam.campaign where client_id=$1 order by number limit 1', [id])).rows[0]!;
  const shift = await call(`${P}/companies/${id}/demo/shift-dates`, { as: ROOT, body: {} });
  assert.equal(shift.status, 200, shift.body);
  assert.ok(shift.json.days > 0);
  const afterShift = (await env.db.query<{ at: Date; period_from: string }>('select created_at at, period_from from kam.campaign where client_id=$1 order by number limit 1', [id])).rows[0]!;
  assert.equal(Math.round((afterShift.at.getTime() - before.at.getTime()) / 86400_000), shift.json.days);
  assert.equal(afterShift.period_from, before.period_from);
  // Контрольная дата не уходит за конец периода: карточку по-прежнему можно редактировать.
  assert.equal((await env.db.query('select 1 from kam.campaign where client_id=$1 and control_date > period_to', [id])).rowCount, 0);
  const editable = (await env.db.query<{ id: string }>(
    "select c.id from kam.campaign_with_owner c join kam.app_user u on u.id = c.owner_id where c.client_id=$1 and u.email=$2 and c.stage = 'NEGOTIATION' order by c.control_date desc limit 1",
    [id, keys.kam])).rows[0]!;
  const rename = await call(`${C(env, id)}/campaigns/${editable.id}`, { as: keys.kam, method: 'PATCH', ifMatch: await etag(editable.id, keys.kam), body: { title: 'Переименована после сдвига' } });
  assert.equal(rename.status, 200, rename.body);
  assert.equal((await call(`${P}/companies/${id}/demo/shift-dates`, { as: ROOT, body: {} })).json.days, 0, 'повторный сдвиг в тот же день ничего не меняет');

  // Без почт ключевых ролей наполнять нельзя.
  const empty = await call(`${P}/companies`, { as: ROOT, body: { code: 'show-eur', name: 'Показ EUR', ...RU, currency: 'EUR', demo: true, login_mode: 'PLATFORM', admin_email: 'show.admin@truedata.test' } });
  assert.equal(empty.status, 201, empty.body);
  assert.equal(empty.json.code, 'SHOW-EUR', 'код хранится заглавными');
  const noKeys = await call(`${P}/companies/${empty.json.id}/demo/fill`, { as: ROOT, body: { key_emails: { kam: keys.kam } } });
  assert.equal(noKeys.json.error.field, 'key_emails.head');

  // Наполнять и сбрасывать можно только демо-компанию.
  const test = await company('TEST');
  assert.equal((await call(`${P}/companies/${test.id}/demo/reset`, { as: ROOT, body: { confirm_code: 'TEST' } })).json.error.code, 'NOT_DEMO');
});

test('переход с v0.7.0: стандартные маршруты показа обновляются миграцией и повторным наполнением, изменённые — нет', async () => {
  const fs = await import('node:fs/promises');
  const r = await call(`${P}/companies`, { as: ROOT, body: { code: 'FRESH_2026', name: 'Показ 1', ...RU, demo: true, admin_email: 'f1@truedata.test', admin_name: 'Ф1' } });
  const r2 = await call(`${P}/companies`, { as: ROOT, body: { code: 'FRESH-2026', name: 'Показ 2', ...RU, demo: true, admin_email: 'f2@truedata.test', admin_name: 'Ф2' } });
  const keys = (n: string) => ({ kam: `k${n}@truedata.test`, head: `h${n}@truedata.test`, cfo: `c${n}@truedata.test`, brand: `b${n}@truedata.test`, admin: `f${n}@truedata.test` });
  // Коды, различающиеся только «_» и «-», наполняются независимо.
  assert.equal((await call(`${P}/companies/${r.json.id}/demo/fill`, { as: ROOT, body: { key_emails: keys('1') } })).status, 200);
  const second = await call(`${P}/companies/${r2.json.id}/demo/fill`, { as: ROOT, body: { key_emails: keys('2') } });
  assert.equal(second.status, 200, second.body);
  const id = r.json.id;
  const steps = async (name: string) => (await env.db.query<{ titles: string[] }>(
    "select array(select s->>'title' from jsonb_array_elements(steps) s) titles from kam.route_template where client_id=$1 and name=$2", [id, name])).rows[0]!.titles;
  assert.deepEqual(await steps('Годовые условия'), ['Руководитель КАМ', 'Финансовый директор']);
  // Состояние v0.7.0: стандартные маршруты с вымышленными национальным руководителем и финансовым контролёром.
  const roles = Object.fromEntries((await env.db.query<{ name: string; id: string }>('select name, id from kam.business_role where client_id=$1', [id])).rows.map((x) => [x.name, x.id]));
  const v070 = async () => {
    await env.db.query(`update kam.route_template set description='Руководитель КАМ → национальный руководитель → финансовый директор при инвестициях от 10 млн ₽.', steps=$2 where client_id=$1 and name='Годовые условия'`,
      [id, JSON.stringify([{ title: 'Руководитель КАМ', assignee: { kind: 'MANAGER', level: 1 }, conditions: [], deadline_days: 3 }, { title: 'Национальный руководитель', assignee: { kind: 'MANAGER', level: 2 }, conditions: [], deadline_days: 3 },
        { title: 'Финансовый директор', assignee: { kind: 'ROLE', role_id: roles['Финансовый директор'], scoped: false }, conditions: [{ kind: 'INVESTMENT_GTE', amount: 10_000_000 }], deadline_days: 5 }])]);
    await env.db.query(`update kam.route_template set description='Руководитель КАМ → финансовый контролёр при инвестициях от 250 тыс. ₽.', steps=$2 where client_id=$1 and name='Разовая акция'`,
      [id, JSON.stringify([{ title: 'Руководитель КАМ', assignee: { kind: 'MANAGER', level: 1 }, conditions: [], deadline_days: 2 },
        { title: 'Финансовый контролёр', assignee: { kind: 'ROLE', role_id: roles['Финансовый контролёр'], scoped: false }, conditions: [{ kind: 'INVESTMENT_GTE', amount: 250_000 }], deadline_days: 3 }])]);
  };
  await v070();
  await env.db.query(await fs.readFile('migrations/014_demo_show_routes.sql', 'utf8'));
  assert.deepEqual(await steps('Годовые условия'), ['Руководитель КАМ', 'Финансовый директор']);
  assert.deepEqual(await steps('Разовая акция'), ['Руководитель КАМ', 'Финансовый директор']);
  const promoCfo = (await env.db.query<{ r: string }>("select steps->1->'assignee'->>'role_id' r from kam.route_template where client_id=$1 and name='Разовая акция'", [id])).rows[0]!.r;
  assert.equal(promoCfo, roles['Финансовый директор']);
  // Повторное наполнение после сброса тоже переводит неизменённый стандартный маршрут.
  await v070();
  await call(`${P}/companies/${id}/demo/reset`, { as: ROOT, body: { confirm_code: 'FRESH_2026' } });
  assert.equal((await call(`${P}/companies/${id}/demo/fill`, { as: ROOT, body: { key_emails: keys('1') } })).status, 200);
  assert.deepEqual(await steps('Годовые условия'), ['Руководитель КАМ', 'Финансовый директор']);
  // Маршрут, где администратор изменил только порог и срок (название и описание прежние), — пользовательский.
  await v070();
  await env.db.query(`update kam.route_template set steps = jsonb_set(jsonb_set(steps, '{1,conditions,0,amount}', '750000'), '{1,deadline_days}', '7')
    where client_id=$1 and name='Разовая акция'`, [id]);
  await env.db.query(await fs.readFile('migrations/014_demo_show_routes.sql', 'utf8'));
  const promo = async () => (await env.db.query<{ s: { title: string; deadline_days: number; conditions: { amount: number }[] }[] }>(
    "select steps s from kam.route_template where client_id=$1 and name='Разовая акция'", [id])).rows[0]!.s[1]!;
  const kept = { title: 'Финансовый контролёр', deadline_days: 7, amount: 750000 };
  const now = async () => { const p = await promo(); return { title: p.title, deadline_days: p.deadline_days, amount: Number(p.conditions[0]!.amount) }; };
  assert.deepEqual(await now(), kept, 'миграция сохранила порог, срок и исполнителя');
  await call(`${P}/companies/${id}/demo/reset`, { as: ROOT, body: { confirm_code: 'FRESH_2026' } });
  assert.equal((await call(`${P}/companies/${id}/demo/fill`, { as: ROOT, body: { key_emails: keys('1') } })).status, 200);
  assert.deepEqual(await now(), kept, 'повторное наполнение тоже');
  // Единственное изменение — «Разовая акция» стала маршрутом по умолчанию: это тоже пользовательский маршрут.
  await v070();
  await env.db.query('update kam.route_template set is_default = false where client_id=$1 and is_default', [id]);
  await env.db.query("update kam.route_template set is_default = true where client_id=$1 and name='Разовая акция'", [id]);
  await env.db.query(await fs.readFile('migrations/014_demo_show_routes.sql', 'utf8'));
  assert.equal((await now()).title, 'Финансовый контролёр');
  await call(`${P}/companies/${id}/demo/reset`, { as: ROOT, body: { confirm_code: 'FRESH_2026' } });
  assert.equal((await call(`${P}/companies/${id}/demo/fill`, { as: ROOT, body: { key_emails: keys('1') } })).status, 200);
  assert.deepEqual(await steps('Разовая акция'), ['Руководитель КАМ', 'Финансовый контролёр'], 'после наполнения согласующий тот же');
  await env.db.query('update kam.route_template set is_default = false where client_id=$1', [id]);
  await env.db.query("update kam.route_template set is_default = true where client_id=$1 and name = 'По умолчанию'", [id]);
  // Изменённое описание — тоже пользовательский маршрут.
  await v070();
  await env.db.query("update kam.route_template set description='Наш порядок' where client_id=$1 and name='Годовые условия'", [id]);
  await env.db.query(await fs.readFile('migrations/014_demo_show_routes.sql', 'utf8'));
  await call(`${P}/companies/${id}/demo/reset`, { as: ROOT, body: { confirm_code: 'FRESH_2026' } });
  await call(`${P}/companies/${id}/demo/fill`, { as: ROOT, body: { key_emails: keys('1') } });
  assert.deepEqual(await steps('Годовые условия'), ['Руководитель КАМ', 'Национальный руководитель', 'Финансовый директор']);

  // Отключённое членство в другой компании (как после миграции 015) не мешает повторному наполнению,
  // действующее — по-прежнему не позволяет подключить вымышленного сотрудника.
  const fict = (await env.db.query<{ id: string }>("select u.id from kam.app_user u join kam.membership m on m.user_id = u.id where m.client_id=$1 and u.email like 'olga.morozova@%'", [id])).rows[0]!.id;
  const other = r2.json.id;
  await env.db.query('insert into kam.membership(client_id, user_id, active) values ($1,$2,false)', [other, fict]);
  await call(`${P}/companies/${id}/demo/reset`, { as: ROOT, body: { confirm_code: 'FRESH_2026' } });
  const refill = await call(`${P}/companies/${id}/demo/fill`, { as: ROOT, body: { key_emails: keys('1') } });
  assert.equal(refill.status, 200, refill.body);
  assert.ok((await env.db.query('select 1 from kam.campaign where client_id=$1', [id])).rowCount! > 50);
  await env.db.query('update kam.membership set active=true where client_id=$1 and user_id=$2', [other, fict]);
  await call(`${P}/companies/${id}/demo/reset`, { as: ROOT, body: { confirm_code: 'FRESH_2026' } });
  assert.equal((await call(`${P}/companies/${id}/demo/fill`, { as: ROOT, body: { key_emails: keys('1') } })).json.error.code, 'ACCOUNT_IN_USE');
});

test('переход с v0.7.0: раунд, ждущий национального руководителя из DEMO, завершают по замещению до обновления', async () => {
  const fs = await import('node:fs/promises');
  const id = (await company('FRESH-2026')).id;
  const k = { kam: 'k2@truedata.test', head: 'h2@truedata.test', cfo: 'c2@truedata.test', admin: 'f2@truedata.test' };
  for (const e of Object.values(k)) {
    const res = await sso('FRESH-2026', e, 'p-' + e);
    assert.equal(res.statusCode, 303, res.body);
    env.tokens[e] = sessionOf(res)!;
  }
  // Маршрут годовых условий в состоянии v0.7.0.
  const cfo = (await env.db.query<{ id: string }>("select id from kam.business_role where client_id=$1 and name='Финансовый директор'", [id])).rows[0]!.id;
  await env.db.query(`update kam.route_template set description='Руководитель КАМ → национальный руководитель → финансовый директор при инвестициях от 10 млн ₽.', steps=$2 where client_id=$1 and name='Годовые условия'`,
    [id, JSON.stringify([{ title: 'Руководитель КАМ', assignee: { kind: 'MANAGER', level: 1 }, conditions: [], deadline_days: 3 }, { title: 'Национальный руководитель', assignee: { kind: 'MANAGER', level: 2 }, conditions: [], deadline_days: 3 },
      { title: 'Финансовый директор', assignee: { kind: 'ROLE', role_id: cfo, scoped: false }, conditions: [{ kind: 'INVESTMENT_GTE', amount: 10_000_000 }], deadline_days: 5 }])]);
  // Как в v0.7.0: национальный руководитель демо-компании показа — вымышленный сотрудник DEMO.
  const national = await createUser(env.db, 'dmitry.national@demo.truedata.tech', 'Дмитрий Национальный', PASSWORD);
  await env.db.query('insert into kam.membership(client_id, user_id) values ($1,$2), ($3,$2)', [env.demo, national, id]);
  await env.db.query("insert into kam.user_business_role(client_id, user_id, role_id) select $1, $2, id from kam.business_role where client_id=$1 and name='Национальный руководитель'", [id, national]);
  const headId = (await env.db.query<{ id: string }>('select id from kam.app_user where email=$1', [k.head])).rows[0]!.id;
  await env.db.query('update kam.user_manager set manager_id=$3 where client_id=$1 and user_id=$2', [id, headId, national]);
  const kamUser = (await env.db.query<{ id: string }>('select id from kam.app_user where email=$1', [k.kam])).rows[0]!.id;
  const netId = (await env.db.query<{ network_id: string }>('select network_id from kam.kam_assignment where client_id=$1 and user_id=$2 limit 1', [id, kamUser])).rows[0]!.network_id;
  const typeId = (await env.db.query<{ id: string }>("select id from kam.campaign_type where client_id=$1 and name='Годовые условия'", [id])).rows[0]!.id;
  const etag = async (cid: string, as: string) => (await call(`${C(env, id)}/campaigns/${cid}`, { as })).etag!;
  const cid = (await call(`${C(env, id)}/campaigns`, { as: k.kam, body: { network_id: netId, type_id: typeId, title: 'До обновления', period_from: '2030-01-01', period_to: '2030-12-31' } })).json.id;
  const draft = (await call(`${C(env, id)}/campaigns/${cid}/versions/draft`, { as: k.kam })).json;
  const brandId = (await env.db.query<{ id: string }>("select id from kam.brand where client_id=$1 and name='Кардиовел'", [id])).rows[0]!.id;
  const per = 20_000_000 / draft.periods.length;
  await call(`${C(env, id)}/campaigns/${cid}/versions`, { as: k.kam, ifMatch: await etag(cid, k.kam),
    body: { cells: draft.periods.map((p: { key: string }) => ({ brand_id: brandId, period_key: p.key, investment: per, turnover: per * 10 })), justification: 'Рост' } });
  assert.equal((await call(`${C(env, id)}/campaigns/${cid}/approval/submit`, { as: k.kam, ifMatch: await etag(cid, k.kam), body: {} })).status, 201);
  const decide = async (as: string) => call(`${C(env, id)}/campaigns/${cid}/approval/decision`, { as, ifMatch: await etag(cid, as), body: { decision: 'APPROVE', comment: 'Ок' } });
  assert.equal((await decide(k.head)).json.stage, 'APPROVAL');
  assert.equal((await decide(k.cfo)).status, 403, 'финансовый директор ждёт национального руководителя');
  // Перед выпуском: запрос из docs/OPERATIONS.md находит раунд.
  const ops = await fs.readFile('docs/OPERATIONS.md', 'utf8');
  const query = /```sql\n\s*(select c\.code, k\.number[\s\S]*?)```/.exec(ops)![1]!;
  const found = (await env.db.query<{ code: string; step: string }>(query)).rows;
  assert.deepEqual(found.map((x) => [x.code, x.step]), [['FRESH-2026', 'Национальный руководитель']]);
  // Порядок из инструкции: заместитель национального руководителя — тот, кто в раунде ещё не решал, затем финансовый директор.
  // Руководитель КАМ уже согласовал свой шаг: второй шаг по замещению ему не дают (один человек — один шаг, 10.12.2026).
  const today = (await env.db.query<{ d: string }>('select current_date::text d')).rows[0]!.d;
  const headSub = await call(`${C(env, id)}/substitutions`, { as: k.admin, body: { user_id: national, deputy_id: headId, from: today, to: today, comment: 'Проверка запрета' } });
  assert.equal(headSub.status, 201, headSub.body);
  const twice = await decide(k.head);
  assert.equal(twice.status, 403);
  assert.equal(twice.json.error.code, 'ALREADY_DECIDED_IN_ROUND');
  await call(`${C(env, id)}/substitutions/${headSub.json.id}/end`, { as: k.admin, body: {} });
  const adminId = (await env.db.query<{ id: string }>('select id from kam.app_user where email=$1', [k.admin])).rows[0]!.id;
  const sub = await call(`${C(env, id)}/substitutions`, { as: k.admin, body: { user_id: national, deputy_id: adminId, from: today, to: today, comment: 'Завершение раунда перед обновлением' } });
  assert.equal(sub.status, 201, sub.body);
  assert.equal((await decide(k.admin)).status, 200);
  assert.equal((await decide(k.cfo)).json.stage, 'APPROVED');
  // Обновление: миграции 014 и 015 не меняют завершённый раунд и его историю.
  await env.db.query(await fs.readFile('migrations/014_demo_show_routes.sql', 'utf8'));
  const sql = await fs.readFile('migrations/015_secrets_and_codes.sql', 'utf8');
  await env.db.query(sql.slice(0, sql.indexOf('-- Код компании уникален')));
  assert.equal((await env.db.query('select 1 from kam.membership where client_id=$1 and user_id=$2 and active', [id, national])).rowCount, 0, 'сотрудник DEMO отключён в демо-компании показа');
  const history = (await env.db.query<{ title: string; status: string; decided_by: string; decided_for: string | null }>(
    'select title, status, decided_by, decided_for from kam.approval_step where client_id=$1 and campaign_id=$2 order by position', [id, cid])).rows;
  assert.deepEqual(history.map((x) => [x.title, x.status]), [['Руководитель КАМ', 'APPROVED'], ['Национальный руководитель', 'APPROVED'], ['Финансовый директор', 'APPROVED']]);
  assert.equal(history[1]!.decided_by, adminId);
  assert.equal(history[1]!.decided_for, national, 'в истории видно решение по замещению');
  assert.equal((await call(`${C(env, id)}/campaigns/${cid}`, { as: k.kam })).json.stage, 'APPROVED');
  assert.deepEqual((await env.db.query(query)).rows, [], 'незавершённых раундов не осталось');
});

test('переход с v0.7.0: сохранённые временные пароли и общие вымышленные сотрудники очищаются', async () => {
  const fs = await import('node:fs/promises');
  const sql = await fs.readFile('migrations/015_secrets_and_codes.sql', 'utf8');
  const cleanup = sql.slice(0, sql.indexOf('-- Код компании уникален'));
  const root = (await env.db.query<{ id: string }>('select id from kam.app_user where email=$1', [ROOT])).rows[0]!.id;
  await env.db.query(`insert into kam.platform_idempotency(actor_id, key, method, path, body_hash, result_status, result_body) values ($1,$2,'POST','/x','h',201,$3)`,
    [root, randomUUID(), JSON.stringify({ id: 'c', admin: { email: 'a@b.c', temporary_password: 'Secret123Secret12' } })]);
  await env.db.query(`insert into kam.idempotency_request(client_id, actor_id, key, method, path, body_hash, result_status, result_body) values ($1,$2,$3,'POST','/y','h',201,$4)`,
    [env.demo, root, randomUUID(), JSON.stringify({ id: 'u', temporary_password: 'Other456Other4567' })]);
  // Вымышленный сотрудник DEMO, подключённый v0.7.0 к другой демо-компании.
  const show = (await env.db.query<{ id: string }>("select id from kam.client where code='SHOW'")).rows[0]!.id;
  // На стенде вымышленные сотрудники DEMO — с адресами @demo.truedata.tech и паролем.
  const olga = await createUser(env.db, 'olga.morozova@demo.truedata.tech', 'Ольга Морозова', PASSWORD);
  await env.db.query('insert into kam.membership(client_id, user_id) values ($1,$2), ($3,$2)', [env.demo, olga, show]);
  await env.db.query(cleanup);
  const bodies = [
    ...(await env.db.query<{ b: string }>('select result_body::text b from kam.platform_idempotency')).rows,
    ...(await env.db.query<{ b: string }>('select result_body::text b from kam.idempotency_request')).rows,
  ].map((x) => x.b).join('\n');
  assert.ok(!bodies.includes('Secret123Secret12') && !bodies.includes('Other456Other4567'));
  assert.match(bodies, /"temporary_password_issued": true/);
  assert.equal((await env.db.query('select 1 from kam.membership where client_id=$1 and user_id=$2 and active', [show, olga])).rowCount, 0);
  assert.equal((await env.db.query("select 1 from kam.membership m join kam.client c on c.id = m.client_id where c.code='DEMO' and m.user_id=$1 and m.active", [olga])).rowCount, 1, 'в DEMO вход сохраняется');
});

test('сценарий 25: почту сотрудника другой компании подключает только администратор TrueData', async () => {
  const test = await company('TEST');
  const byAdmin = await call(`${C(env, test.id)}/users`, { as: 'boss', body: { email: 'anna.smirnova@demo.test', display_name: 'Анна', role_ids: [] } });
  assert.equal(byAdmin.status, 409);
  assert.equal(byAdmin.json.error.code, 'ACCOUNT_IN_USE');
  const byRoot = await call(`${P}/companies/${test.id}/members`, { as: ROOT, body: { email: 'anna.smirnova@demo.test', admin: false } });
  assert.equal(byRoot.status, 201, byRoot.body);
  const audit = (await env.db.query<{ action: string }>("select action from kam.audit_event where client_id=$1 and entity_type='user' and reason='Администратор TrueData'", [test.id])).rows;
  assert.ok(audit.some((a) => a.action === 'CONNECT'), 'подключение видно в журнале компании');
});

test('сценарий 26: у DEMO сохраняется вход по паролю', async () => {
  const me = (await call('/api/kam/v1/me', { as: 'anna.smirnova' })).json;
  const demo = me.companies.find((c: { code: string }) => c.code === 'DEMO');
  assert.ok(demo, 'пароль открывает DEMO');
  assert.equal(demo.login_mode, 'PLATFORM_AND_PASSWORD');
  assert.equal(demo.demo, true);
});

test('сценарий 27: казахстанская компания — БИН и тенге', async () => {
  assert.ok(binValid('040340008429'));
  assert.ok(!binValid('040340008428'));
  const r = await call(`${P}/companies`, { as: ROOT, body: { code: 'KZTEST', name: 'Казахстан', country: 'KZ', seller_entity: 'ТОО «OMNI Digital»', brand: 'OMNI', login_mode: 'PLATFORM_AND_PASSWORD', admin_email: 'kz.admin@omni.test', admin_name: 'Админ КЗ', temporary_password: true } });
  assert.equal(r.status, 201, r.body);
  assert.equal(r.json.currency, 'KZT');
  assert.match(r.json.admin.temporary_password, /^[A-Za-z0-9]{16}$/, 'при «платформа и пароль» временный пароль выдаётся по запросу');
  // Пароль показывается один раз: в сохранённом ответе команды его нет.
  const stored = (await env.db.query<{ body: string }>("select result_body::text body from kam.platform_idempotency where path = '/api/kam/v1/platform/companies'")).rows;
  assert.ok(stored.every((x) => !x.body.includes(r.json.admin.temporary_password)));
  const id = r.json.id;
  await env.db.query('update kam.app_user set must_change_password=false where email=$1', ['kz.admin@omni.test']);
  const token = (await env.app.inject({ method: 'POST', url: '/api/kam/v1/auth/login', headers: { host: 'kam.omni.test' }, payload: { email: 'kz.admin@omni.test', password: r.json.admin.temporary_password } })).json().token;
  const omni = (url: string, payload?: object) => env.app.inject({ method: payload ? 'POST' : 'GET', url, payload,
    headers: { host: 'kam.omni.test', authorization: `Bearer ${token}`, ...(payload ? { 'idempotency-key': randomUUID() } : {}) } });
  const me = (await omni('/api/kam/v1/me')).json();
  assert.equal(me.brand, 'OMNI');
  assert.equal(me.companies[0].tax_id_label, 'БИН');
  assert.equal(me.companies[0].currency, 'KZT');
  assert.equal((await omni('/api/kam/v1/brand')).json().product, 'DataTrade');
  const net = (await omni(`${C(env, id)}/networks`, { name: 'Europharma' })).json();
  const bad = (await omni(`${C(env, id)}/networks/${net.id}/legal-entities`, { inn: '7707083893', name: 'ТОО «Европа»' })).json();
  assert.match(bad.error.message, /БИН/, 'российский ИНН не проходит как БИН');
  const ok = await omni(`${C(env, id)}/networks/${net.id}/legal-entities`, { inn: '040340008429', name: 'ТОО «Европа»' });
  assert.equal(ok.statusCode, 201, ok.body);
  // Шаблон прошлого периода — в тенге.
  const xlsx = await omni(`${C(env, id)}/prior-periods/template.xlsx?year=2026`);
  assert.equal(xlsx.statusCode, 200);
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(xlsx.rawPayload as unknown as ArrayBuffer);
  assert.equal(String(wb.worksheets[0]!.getRow(1).getCell(5).value), 'План инвестиций, ₸');
  // Рублёвый файл компания в тенге не принимает: суммы не пересчитываются.
  const rub = await env.app.inject({ method: 'GET', url: `${C(env)}/prior-periods/template.xlsx?year=2026`, headers: { authorization: `Bearer ${await env.login('admin')}` } });
  const upload = async (buf: Buffer) => {
    const boundary = '----kam' + Math.random().toString(16).slice(2);
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="year"\r\n\r\n2026\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="p.xlsx"\r\nContent-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n`),
      buf, Buffer.from(`\r\n--${boundary}--\r\n`)]);
    return env.app.inject({ method: 'POST', url: `${C(env, id)}/prior-periods/import`, payload,
      headers: { host: 'kam.omni.test', authorization: `Bearer ${token}`, 'content-type': `multipart/form-data; boundary=${boundary}`, 'idempotency-key': randomUUID() } });
  };
  const rejected = await upload(rub.rawPayload);
  assert.match(rejected.body, /другой валюте/, rejected.body);
  assert.equal((await env.db.query('select 1 from kam.prior_period where client_id=$1', [id])).rowCount, 0);
});

test('код компании как в платформе: DEMO_KZ, вход из платформы без учёта регистра', async () => {
  const r = await call(`${P}/companies`, { as: ROOT, body: { code: 'demo_kz', name: 'Демо Казахстан', country: 'KZ', seller_entity: 'ТОО «OMNI Digital»', brand: 'TRUEDATA', demo: true, admin_email: 'kzshow@truedata.test', admin_name: 'Показ КЗ' } });
  assert.equal(r.status, 201, r.body);
  assert.equal(r.json.code, 'DEMO_KZ');
  assert.equal((await sso('DEMO_KZ', 'kzshow@truedata.test', 'p-kzshow')).statusCode, 303);
  assert.equal((await call(`${P}/companies`, { as: ROOT, body: { code: 'Demo_Kz', name: 'Дубль', ...RU, admin_email: 'x@x.test', admin_name: 'X' } })).json.error.code, 'CLIENT_EXISTS');
});

test('сценарий 28: компания открывается только по адресу своего бренда', async () => {
  const kz = await company('KZTEST');
  const onTd = await sso('KZTEST', 'kz.admin@omni.test', 'p-kz');
  assert.equal(onTd.statusCode, 403);
  assert.match(onTd.body, /OMNI Digital/);
  const onOmni = await sso('KZTEST', 'kz.admin@omni.test', 'p-kz', 'kam.omni.test');
  assert.equal(onOmni.statusCode, 303, onOmni.body);
  const t = sessionOf(onOmni)!;
  const get = (url: string, host?: string) => env.app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${t}`, ...(host ? { host } : {}) } });
  assert.equal((await get(`${C(env, kz.id)}/campaigns`, 'kam.omni.test')).statusCode, 200);
  assert.equal((await get(`${C(env, kz.id)}/campaigns`)).statusCode, 404, 'на адресе TrueData компании OMNI нет');
  assert.deepEqual((await get('/api/kam/v1/me')).json().companies, []);
  // И наоборот: DEMO (TrueData) на адресе OMNI недоступна.
  const anna = await env.login('anna.smirnova');
  const onOmniDemo = await env.app.inject({ method: 'GET', url: `${C(env)}/campaigns`, headers: { authorization: `Bearer ${anna}`, host: 'kam.omni.test' } });
  assert.equal(onOmniDemo.statusCode, 404);
  // Раздел «Компании» показывает все компании независимо от адреса.
  const all = await env.app.inject({ method: 'GET', url: `${P}/companies`, headers: { authorization: `Bearer ${env.tokens[ROOT] ?? await env.login(ROOT)}`, host: 'kam.omni.test' } });
  assert.ok(all.json().items.some((c: { code: string }) => c.code === 'DEMO'));
});

test('сценарий 29: валюта меняется, пока нет кампаний', async () => {
  const kz = await company('KZTEST');
  // Кластер международной компании в СНГ считает в долларах или евро.
  const toUsd = await call(`${P}/companies/${kz.id}`, { as: ROOT, method: 'PATCH', body: { currency: 'USD' } });
  assert.equal(toUsd.status, 200, toUsd.body);
  assert.equal(toUsd.json.currency, 'USD');
  const ExcelJS = (await import('exceljs')).default;
  const { versionTemplate } = await import('../src/excel.js');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await versionTemplate({ title: 'Т', periods: [{ key: '2027-Q1', label: 'I кв. 2027', from: '2027-01-01', to: '2027-03-31' }], brands: [], cells: [], currency: 'USD' }) as unknown as ArrayBuffer);
  assert.match(JSON.stringify(wb.getWorksheet('Разбивка')!.getRow(2).values), /инвестиции, \$/);
  const toEur = await call(`${P}/companies/${kz.id}`, { as: ROOT, method: 'PATCH', body: { currency: 'EUR' } });
  assert.equal(toEur.status, 200, toEur.body);
  assert.equal(toEur.json.currency, 'EUR');
  // Факт прошлого периода — тоже суммы: после него валюта не меняется.
  const net = (await env.db.query<{ id: string }>('select id from kam.network where client_id=$1 limit 1', [kz.id])).rows[0]!.id;
  const brand = randomUUID();
  await env.db.query("insert into kam.brand(client_id, id, name) values ($1,$2,'Бренд КЗ')", [kz.id, brand]);
  await env.db.query('insert into kam.prior_period(client_id, network_id, brand_id, year, quarter, fact_investment) values ($1,$2,$3,2026,1,1000)', [kz.id, net, brand]);
  assert.equal((await call(`${P}/companies/${kz.id}`, { as: ROOT, method: 'PATCH', body: { currency: 'KZT' } })).json.error.code, 'CURRENCY_LOCKED');
  const country = await call(`${P}/companies/${kz.id}`, { as: ROOT, method: 'PATCH', body: { country: 'RU', currency: 'EUR' } });
  assert.equal(country.json.error.code, 'COUNTRY_LOCKED', 'у сетей уже есть юрлица по БИН');
  const demo = await company('DEMO');
  const locked = await call(`${P}/companies/${demo.id}`, { as: ROOT, method: 'PATCH', body: { currency: 'EUR' } });
  assert.equal(locked.status, 422);
  assert.equal(locked.json.error.code, 'CURRENCY_LOCKED');
  const code = await call(`${P}/companies/${demo.id}`, { as: ROOT, method: 'PATCH', body: { code: 'NEW' } });
  assert.equal(code.json.error.field, 'code');
});

test('казахстанский демо-набор: сети с БИН по регионам РК, суммы и пороги маршрутов в валюте компании', async () => {
  const KZ = { country: 'KZ', seller_entity: 'ТОО «OMNI Digital»', brand: 'OMNI' };
  const keys = (n: string) => ({ kam: `kz${n}.kam@omni.test`, head: `kz${n}.head@omni.test`, cfo: `kz${n}.cfo@omni.test`, brand: `kz${n}.brand@omni.test`, admin: `kz${n}.admin@omni.test` });
  const made = async (code: string, currency: string, n: string) => {
    const r = await call(`${P}/companies`, { as: ROOT, body: { code, name: `Показ ${code}`, ...KZ, currency, demo: true, login_mode: 'PLATFORM', admin_email: `kz${n}.admin@omni.test`, admin_name: 'Админ' } });
    assert.equal(r.status, 201, r.body);
    const fill = await call(`${P}/companies/${r.json.id}/demo/fill`, { as: ROOT, body: { key_emails: keys(n) } });
    assert.equal(fill.status, 200, fill.body);
    return { id: r.json.id as string, campaigns: fill.json.campaigns as number };
  };
  const kzt = await made('DEMO_KZ_T', 'KZT', '1');
  assert.ok(kzt.campaigns >= 30 && kzt.campaigns <= 50, String(kzt.campaigns));
  const q = async <T extends Record<string, unknown>>(sql: string, id: string) => (await env.db.query<T>(sql, [id])).rows;

  const nets = await q<{ name: string; regions: string[] }>('select name, regions from kam.network where client_id=$1', kzt.id);
  assert.equal(nets.length, 12);
  assert.ok(nets.some((x) => x.name === 'Биосфера' && x.regions.includes('г.Алматы')));
  const les = await q<{ inn: string; name: string }>('select inn, name from kam.legal_entity where client_id=$1', kzt.id);
  assert.ok(les.length >= 12);
  assert.ok(les.every((x) => binValid(x.inn)), 'все юрлица — с верным БИН');
  assert.ok(les.every((x) => /^(ТОО|АО) «/.test(x.name)));
  const groups = (await q<{ name: string }>('select name from kam.network_group where client_id=$1 order by name', kzt.id)).map((x) => x.name);
  assert.deepEqual(groups, ['Региональные сети', 'Республиканские сети']);

  // Пороги маршрутов в тенге: 10 млн ₽ и 250 тыс. ₽ российского набора → 20 млн ₸ и 500 тыс. ₸.
  const routes = await q<{ name: string; description: string; steps: { conditions: { amount: number }[] }[] }>(
    "select name, description, steps from kam.route_template where client_id=$1 and name in ('Годовые условия', 'Разовая акция') order by name", kzt.id);
  assert.match(routes[0]!.description, /от 20 млн ₸\.$/);
  assert.equal(routes[0]!.steps.at(-1)!.conditions[0]!.amount, 20_000_000);
  assert.match(routes[1]!.description, /от 500 тыс\. ₸\.$/);
  assert.equal(routes[1]!.steps.at(-1)!.conditions[0]!.amount, 500_000);
  // Маршрут Софармы (решение Сергея 21.12.2026): национальный КАМ, затем кантри-менеджер от порога; финансового директора нет.
  assert.deepEqual((routes[0]!.steps as unknown as { title: string; assignee: { kind: string; level: number } }[]).map((x) => [x.title, x.assignee.kind, x.assignee.level]),
    [['Национальный КАМ', 'MANAGER', 1], ['Кантри-менеджер', 'MANAGER', 2]]);
  assert.match(routes[0]!.description, /^Национальный КАМ → кантри-менеджер/);
  // Масштаб сумм: годовые условия крупной сети — десятки миллионов тенге, кратно тысяче.
  const annual = await q<{ inv: string }>(`select max(v.total_investment)::text inv from kam.offer_version v join kam.campaign c on c.client_id=v.client_id and c.id=v.campaign_id
      join kam.network n on n.client_id=c.client_id and n.id=c.network_id where v.client_id=$1 and n.name='Биосфера' and c.title='Годовые условия 2027'`, kzt.id);
  assert.ok(Number(annual[0]!.inv) >= 5e6 && Number(annual[0]!.inv) <= 300e6, annual[0]!.inv);
  const cells = await q<{ odd: number }>('select count(*) filter (where investment % 1000 <> 0)::int odd from kam.offer_version_cell where client_id=$1', kzt.id);
  assert.equal(cells[0]!.odd, 0);
  // Вымышленные сотрудники — на адресах OMNI Digital, письма — от DataTrade.
  const emails = (await q<{ email: string }>('select u.email from kam.membership m join kam.app_user u on u.id=m.user_id where m.client_id=$1', kzt.id)).map((x) => x.email);
  assert.ok(emails.includes(`bauyrzhan.akhmetov@demo-kz-t-${kzt.id.slice(0, 6)}.demo.omni-digital.tech`), emails.join(' '));
  assert.ok(emails.includes('kz1.kam@omni.test'), 'КАМ показа — учётная запись платформы');
  const subjects = await q<{ subject: string }>('select subject from kam.email_outbox where client_id=$1 limit 5', kzt.id);
  assert.ok(subjects.length > 0 && subjects.every((x) => x.subject.startsWith('DataTrade · ')));
  const phones = await q<{ phone: string }>('select phone from kam.network_contact where client_id=$1', kzt.id);
  assert.ok(phones.every((x) => /^\+7 7\d\d /.test(x.phone)));
  // Замещение финансового директора — казахстанские сотрудники.
  const sub = await q<{ who: string; deputy: string }>(`select u.display_name who, d.display_name deputy from kam.substitution s join kam.app_user u on u.id=s.user_id
      join kam.app_user d on d.id=s.deputy_id where s.client_id=$1`, kzt.id);
  assert.equal(sub.length, 1);
  assert.equal(sub[0]!.deputy, 'Марат Жаксыбеков');

  // Вложения версий — в валюте компании: КАМ может загрузить файл обратно как основу следующей версии.
  const roundTrip = async (id: string, currency: 'KZT' | 'EUR') => {
    const docs = await q<{ sha256: string; periods: Period[]; brands: { id: string; name: string }[] }>(
      `select d.sha256, v.periods, (select json_agg(json_build_object('id', b.id, 'name', b.name)) from kam.brand b where b.client_id = v.client_id) brands
         from kam.offer_version_document vd join kam.document d on d.client_id = vd.client_id and d.id = vd.document_id
         join kam.offer_version v on v.client_id = vd.client_id and v.id = vd.version_id where vd.client_id=$1 limit 3`, id);
    assert.ok(docs.length > 0);
    for (const d of docs) {
      const parsed = await parseVersion(await readFile(blobPath(filesDir(), id, d.sha256)), d.periods, d.brands, currency);
      assert.deepEqual(parsed.issues, [], `${currency}: ${JSON.stringify(parsed.issues)}`);
      assert.ok(parsed.cells.length > 0);
    }
  };
  await roundTrip(kzt.id, 'KZT');

  // Сброс, смена валюты на евро и повторное наполнение: штатные маршруты пересчитываются (25 тыс. € и 1 тыс. €),
  // маршрут, изменённый администратором, остаётся как есть.
  await env.db.query("update kam.route_template set description='Настроено администратором' where client_id=$1 and name='Разовая акция'", [kzt.id]);
  assert.equal((await call(`${P}/companies/${kzt.id}/demo/reset`, { as: ROOT, body: { confirm_code: 'DEMO_KZ_T' } })).status, 200);
  const toEur = await call(`${P}/companies/${kzt.id}`, { as: ROOT, method: 'PATCH', body: { currency: 'EUR' } });
  assert.equal(toEur.status, 200, toEur.body);
  assert.equal((await call(`${P}/companies/${kzt.id}/demo/fill`, { as: ROOT, body: { key_emails: keys('1') } })).status, 200);
  const switched = await q<{ name: string; description: string; steps: { conditions: { amount: number }[] }[] }>(
    "select name, description, steps from kam.route_template where client_id=$1 and name in ('Годовые условия', 'Разовая акция') order by name", kzt.id);
  assert.match(switched[0]!.description, /от 25 тыс\. €\.$/);
  assert.equal(switched[0]!.steps.at(-1)!.conditions[0]!.amount, 25_000);
  assert.equal(switched[1]!.description, 'Настроено администратором');
  // Кампания с инвестициями выше порога в евро снова требует кантри-менеджера (маршрут Софармы, решение 21.12.2026).
  const cfoSteps = await q<{ n: number }>(`select count(*)::int n from kam.approval_step s join kam.approval a on a.client_id=s.client_id and a.id=s.approval_id
      where s.client_id=$1 and s.title='Кантри-менеджер' and s.status <> 'SKIPPED' and a.total_investment >= 25000`, kzt.id);
  assert.ok(cfoSteps[0]!.n > 0);
  await roundTrip(kzt.id, 'EUR');

  // Та же компания в евро: пороги 25 тыс. € и 1 тыс. €, суммы — целые евро.
  const eur = await made('DEMO_KZ_E', 'EUR', '2');
  const er = await q<{ description: string }>("select description from kam.route_template where client_id=$1 and name in ('Годовые условия', 'Разовая акция') order by name", eur.id);
  assert.match(er[0]!.description, /от 25 тыс\. €\.$/);
  assert.match(er[1]!.description, /от 1 тыс\. €\.$/);
  const ea = await q<{ inv: string }>(`select max(v.total_investment)::text inv from kam.offer_version v join kam.campaign c on c.client_id=v.client_id and c.id=v.campaign_id
      join kam.network n on n.client_id=c.client_id and n.id=c.network_id where v.client_id=$1 and n.name='Биосфера' and c.title='Годовые условия 2027'`, eur.id);
  assert.ok(Number(ea[0]!.inv) >= 10_000 && Number(ea[0]!.inv) <= 600_000, ea[0]!.inv);

});

test('повторное наполнение не трогает маршрут, который правил администратор, даже если он совпал со штатным вариантом другой валюты', async () => {
  // Российская демо-компания в евро: штатный порог годовых условий — 100 тыс. €. Администратор снижает его до 25 тыс. € —
  // ровно до штатного порога казахстанского набора в евро — и меняет описание так же, как сделал бы генератор.
  const r = await call(`${P}/companies`, { as: ROOT, body: { code: 'RU_EUR', name: 'Показ RU EUR', ...RU, currency: 'EUR', demo: true, login_mode: 'PLATFORM_AND_PASSWORD', admin_email: 'rueur.admin@truedata.test', admin_name: 'Админ' } });
  assert.equal(r.status, 201, r.body);
  const id = r.json.id as string;
  const keys = { kam: 'rueur.kam@truedata.test', head: 'rueur.head@truedata.test', cfo: 'rueur.cfo@truedata.test', brand: 'rueur.brand@truedata.test', admin: 'rueur.admin@truedata.test' };
  assert.equal((await call(`${P}/companies/${id}/demo/fill`, { as: ROOT, body: { key_emails: keys } })).status, 200);
  assert.equal((await call(`${P}/companies/${id}/members`, { as: ROOT, body: { email: ROOT, admin: true } })).status, 201);
  const list = (await call(`${C(env, id)}/route-templates`, { as: ROOT })).json.items as { id: string; name: string; description: string; revision: number; is_default: boolean;
    tolerance_investment_pct: number; tolerance_turnover_pct: number; steps: { conditions: { kind: string; amount: number }[] }[] }[];
  const annual = list.find((t) => t.name === 'Годовые условия')!;
  assert.equal(annual.steps.at(-1)!.conditions[0]!.amount, 100_000);
  const steps = structuredClone(annual.steps);
  steps.at(-1)!.conditions[0]!.amount = 25_000;
  const saved = await call(`${C(env, id)}/route-templates/${annual.id}`, { as: ROOT, method: 'PUT', body: {
    name: annual.name, description: 'Руководитель КАМ → финансовый директор при инвестициях от 25 тыс. €.', is_default: annual.is_default,
    tolerance_investment_pct: annual.tolerance_investment_pct, tolerance_turnover_pct: annual.tolerance_turnover_pct, steps, revision: annual.revision } });
  assert.equal(saved.status, 200, saved.body);

  assert.equal((await call(`${P}/companies/${id}/demo/reset`, { as: ROOT, body: { confirm_code: 'RU_EUR' } })).status, 200);
  assert.equal((await call(`${P}/companies/${id}/demo/fill`, { as: ROOT, body: { key_emails: keys } })).status, 200);
  const after = (await env.db.query<{ description: string; steps: { conditions: { amount: number }[] }[] }>(
    "select description, steps from kam.route_template where client_id=$1 and name='Годовые условия'", [id])).rows[0]!;
  assert.equal(after.steps.at(-1)!.conditions[0]!.amount, 25_000, 'ручной порог сохранился');
  assert.equal(after.description, 'Руководитель КАМ → финансовый директор при инвестициях от 25 тыс. €.');
  // Кампании от 25 тыс. € идут к финансовому директору.
  const cfo = (await env.db.query<{ n: number }>(`select count(*)::int n from kam.approval_step s join kam.approval a on a.client_id=s.client_id and a.id=s.approval_id
      where s.client_id=$1 and s.title='Финансовый директор' and s.status <> 'SKIPPED' and a.total_investment >= 25000 and a.total_investment < 100000`, [id])).rows[0]!.n;
  assert.ok(cfo > 0);
});

test('структура условий задаётся при создании компании; демо-кампании идут в ней — SKU, упаковки, процент (решение 14.12.2026)', async () => {
  // Упаковки без строк по SKU — нельзя.
  const bad = await call(`${P}/companies`, { as: ROOT, body: { code: 'SKU_BAD', name: 'SKU', ...RU, demo: true, admin_email: 'skub@truedata.test', offer_rows: 'BRAND', offer_volume: 'QTY' } });
  assert.equal(bad.json.error.code, 'QTY_NEEDS_SKU');
  await createUser(env.db, 'sku@truedata.test', 'Админ', PASSWORD);
  const r = await call(`${P}/companies`, { as: ROOT, body: { code: 'SKU_DEMO', name: 'SKU-демо', ...RU, demo: true, admin_email: 'sku@truedata.test', admin_name: 'Админ',
    offer_rows: 'SKU', offer_volume: 'QTY', offer_invest: 'PCT', login_mode: 'PLATFORM_AND_PASSWORD' } });
  assert.equal(r.status, 201, r.body);
  const row = await company('SKU_DEMO');
  assert.deepEqual([row.offer_rows, row.offer_volume, row.offer_invest], ['SKU', 'QTY', 'PCT']);
  // Обычная компания — по умолчанию бренды в деньгах.
  const plain = await company('TEST');
  assert.deepEqual([plain.offer_rows, plain.offer_volume, plain.offer_invest], ['BRAND', 'MONEY', 'MONEY']);

  const keys = { kam: 'sku.kam@truedata.test', head: 'sku.head@truedata.test', cfo: 'sku.cfo@truedata.test', brand: 'sku.brand@truedata.test', admin: 'sku@truedata.test' };
  const fill = await call(`${P}/companies/${r.json.id}/demo/fill`, { as: ROOT, body: { key_emails: keys } });
  assert.equal(fill.status, 200, fill.body);
  const id = r.json.id;
  const profiles = (await env.db.query<{ p: unknown; pl: string | null }>('select distinct offer_profile p, price_list_id pl from kam.campaign where client_id=$1', [id])).rows;
  assert.equal(profiles.length, 1);
  assert.deepEqual(profiles[0]!.p, { rows: 'SKU', volume: 'QTY', invest: 'PCT' });
  assert.ok(profiles[0]!.pl, 'справочник цен кампании — основной');
  const cells = (await env.db.query<{ sku_id: string | null; qty: number; price: number; invest_pct: number; investment: number; turnover: number; vi: string; ii: string }>(
    `select x.sku_id, x.qty::float8 qty, x.price::float8 price, x.invest_pct::float8 invest_pct, x.investment::float8 investment, x.turnover::float8 turnover,
            x.volume_input vi, x.invest_input ii
       from kam.offer_version_cell x where x.client_id=$1`, [id])).rows;
  assert.ok(cells.length > 100);
  for (const x of cells) {
    assert.ok(x.sku_id && x.vi === 'QTY' && x.ii === 'PCT');
    assert.ok(Math.abs(x.turnover - Math.round(x.qty * x.price * 100) / 100) < 0.011, 'оборот = упаковки × цена');
    assert.ok(Math.abs(x.investment - Math.round(x.turnover * x.invest_pct) / 100) < 0.011, 'инвестиции = оборот × процент');
  }
  // Итог версии сходится с ячейками; версия открывается как обычная версия по SKU.
  const v = (await env.db.query<{ campaign_id: string; number: number; inv: number; sum: number }>(
    `select v.campaign_id, v.number, v.total_investment::float8 inv, (select sum(investment)::float8 from kam.offer_version_cell x where x.client_id = v.client_id and x.version_id = v.id) sum
       from kam.offer_version v where v.client_id=$1 order by v.created_at desc limit 1`, [id])).rows[0]!;
  assert.ok(Math.abs(v.inv - v.sum) < 0.011);
  const view = await call(`${C(env, id)}/campaigns/${v.campaign_id}/versions/${v.number}`, { as: 'sku@truedata.test' });
  assert.equal(view.status, 200, view.body);

  // В карточке структуру можно сменить: действует для новых кампаний.
  const upd = await call(`${P}/companies/${id}`, { as: ROOT, method: 'PATCH', body: { offer_invest: 'MONEY' } });
  assert.equal(upd.status, 200, upd.body);
  assert.deepEqual([upd.json.offer_rows, upd.json.offer_volume, upd.json.offer_invest], ['SKU', 'QTY', 'MONEY']);
});

test('демо: контрольные даты идущих переговоров — от дня наполнения, просрочена меньшая часть (v0.9.4)', async () => {
  const r = await call(`${P}/companies`, { as: ROOT, body: { code: 'CTL_DEMO', name: 'Даты', ...RU, demo: true, admin_email: 'ctl@truedata.test', admin_name: 'Админ' } });
  assert.equal(r.status, 201, r.body);
  const keys = { kam: 'ctl.kam@truedata.test', head: 'ctl.head@truedata.test', cfo: 'ctl.cfo@truedata.test', brand: 'ctl.brand@truedata.test', admin: 'ctl@truedata.test' };
  // Наполнение после 01.12.2026: раньше почти все годовые кампании 2027 оказывались просроченными.
  const fill = await call(`${P}/companies/${r.json.id}/demo/fill`, { as: ROOT, body: { key_emails: keys } });
  assert.equal(fill.status, 200, fill.body);
  const x = (await env.db.query<{ live: number; overdue: number; late: number }>(
    `select count(*) filter (where stage in ('NEGOTIATION','APPROVAL'))::int live,
            count(*) filter (where stage in ('NEGOTIATION','APPROVAL') and control_date < current_date)::int overdue,
            count(*) filter (where control_date > period_to)::int late
       from kam.campaign where client_id=$1`, [r.json.id])).rows[0]!;
  assert.equal(x.late, 0);
  assert.ok(x.live > 5);
  assert.ok(x.overdue / x.live < 0.4, `просрочено ${x.overdue} из ${x.live}`);
});

test('почты демо: подставляются по коду, после наполнения и сброса — те же, бывшего администратора не предлагают', async () => {
  const make = async (code: string, admin: string) => (await call(`${P}/companies`, { as: ROOT, body: { code, name: code, ...RU, demo: true, login_mode: 'PLATFORM_AND_PASSWORD', admin_email: admin, admin_name: 'Админ' } })).json.id as string;
  const row = async (id: string) => (await call(`${P}/companies`, { as: ROOT })).json.items.find((c: { id: string }) => c.id === id);
  const id = await make('MAILS_UA', 'first.admin@truedata.test');
  assert.deepEqual((await row(id)).demo_accounts, { kam: 'kam@mails-ua.demo', head: 'head@mails-ua.demo', cfo: 'cfo@mails-ua.demo', brand: 'brand@mails-ua.demo', admin: 'first.admin@truedata.test' });
  // Подставленного достаточно, чтобы наполнить; изменённая почта запоминается.
  const keys = { ...(await row(id)).demo_accounts, kam: 'my.kam@truedata.test' };
  const fill = await call(`${P}/companies/${id}/demo/fill`, { as: ROOT, body: { key_emails: keys } });
  assert.equal(fill.status, 200, fill.body);
  assert.deepEqual((await row(id)).demo_accounts, keys);
  await call(`${P}/companies/${id}/demo/reset`, { as: ROOT, body: { confirm_code: 'MAILS_UA' } });
  assert.deepEqual((await row(id)).demo_accounts, keys, 'после сброса — почты прошлого наполнения');
  // Отключённый администратор не подставляется: наполнение вернуло бы ему права.
  await env.db.query("update kam.membership m set active=false from kam.app_user u where u.id=m.user_id and m.client_id=$1 and u.email='first.admin@truedata.test'", [id]);
  assert.equal((await row(id)).demo_accounts.admin, '');
  // Коды, которые дают один адрес, различаются; обычной компании почты не предлагаются.
  const twin = await make('MAILS-UA', 'second.admin@truedata.test');
  assert.equal((await row(twin)).demo_accounts.kam, `kam@mails-ua-${twin.slice(0, 6)}.demo`);
  await env.db.query('update kam.client set demo=false where id=$1', [twin]);
  assert.equal((await row(twin)).demo_accounts, null);
});
