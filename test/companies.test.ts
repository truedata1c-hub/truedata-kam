// Раздел «Компании» (ТЗ §13): приёмочные сценарии 18–29.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setup, api, C, PASSWORD, type TestEnv } from './helpers.js';
import { signToken } from '../src/sso.js';
import { createUser } from '../src/auth.js';
import { binValid } from '../src/companies.js';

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
  assert.deepEqual(types, ['Годовые условия', 'Ассортиментное соглашение', 'Разовая акция']);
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
  const mine = (await call(`${C(env, id)}/campaigns`, { as: keys.kam, query: { stage: 'PREPARATION,NEGOTIATION' } })).json.items;
  assert.ok(mine.length > 0);
  const pending = (await call(`${C(env, id)}/my-decisions/count`, { as: keys.head })).json.pending;
  assert.ok(pending > 0, 'у руководителя КАМ есть шаги на решение');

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

  // Даты: сдвиг к сегодняшнему дню переносит события и сроки, периоды условий не трогает.
  await env.db.query(`update kam.client_setting set settings = jsonb_set(settings, '{demo,filled_on}', '"2026-10-01"') where client_id=$1`, [id]);
  const before = (await env.db.query<{ at: Date; period_from: string }>('select created_at at, period_from from kam.campaign where client_id=$1 order by number limit 1', [id])).rows[0]!;
  const shift = await call(`${P}/companies/${id}/demo/shift-dates`, { as: ROOT, body: {} });
  assert.equal(shift.status, 200, shift.body);
  assert.ok(shift.json.days > 0);
  const afterShift = (await env.db.query<{ at: Date; period_from: string }>('select created_at at, period_from from kam.campaign where client_id=$1 order by number limit 1', [id])).rows[0]!;
  assert.equal(Math.round((afterShift.at.getTime() - before.at.getTime()) / 86400_000), shift.json.days);
  assert.equal(afterShift.period_from, before.period_from);
  assert.equal((await call(`${P}/companies/${id}/demo/shift-dates`, { as: ROOT, body: {} })).json.days, 0, 'повторный сдвиг в тот же день ничего не меняет');

  // Наполнять и сбрасывать можно только демо-компанию.
  const test = await company('TEST');
  assert.equal((await call(`${P}/companies/${test.id}/demo/reset`, { as: ROOT, body: { confirm_code: 'TEST' } })).json.error.code, 'NOT_DEMO');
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
  const toEur = await call(`${P}/companies/${kz.id}`, { as: ROOT, method: 'PATCH', body: { currency: 'EUR' } });
  assert.equal(toEur.status, 200, toEur.body);
  assert.equal(toEur.json.currency, 'EUR');
  const country = await call(`${P}/companies/${kz.id}`, { as: ROOT, method: 'PATCH', body: { country: 'RU' } });
  assert.equal(country.json.error.code, 'COUNTRY_LOCKED', 'у сетей уже есть юрлица по БИН');
  const demo = await company('DEMO');
  const locked = await call(`${P}/companies/${demo.id}`, { as: ROOT, method: 'PATCH', body: { currency: 'EUR' } });
  assert.equal(locked.status, 422);
  assert.equal(locked.json.error.code, 'CURRENCY_LOCKED');
  const code = await call(`${P}/companies/${demo.id}`, { as: ROOT, method: 'PATCH', body: { code: 'NEW' } });
  assert.equal(code.json.error.field, 'code');
});
