import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setup, api, C, type TestEnv } from './helpers.js';

// Вход администратора под сотрудником в демо-компании (§13.5.1).
let env: TestEnv;
let call: ReturnType<typeof api>;
before(async () => { env = await setup(); call = api(env); });
after(async () => { await env.close(); });

const B = '/api/kam/v1';
const userId = async (login: string) => (await env.db.query<{ id: string }>('select id from kam.app_user where email=$1', [`${login}@demo.test`])).rows[0]!.id;

/** Запрос интерфейса: сессия в cookie, служебный заголовок на изменяющих запросах. */
async function web(method: string, url: string, cookies: Record<string, string>, payload?: object) {
  const headers: Record<string, string> = { cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ') };
  if (method !== 'GET') headers['idempotency-key'] = randomUUID();
  const res = await env.app.inject({ method: method as 'GET', url, headers, payload });
  const set: Record<string, string> = {};
  for (const c of [res.headers['set-cookie'] ?? []].flat()) { const [kv] = c.split(';'); const [k, v] = kv!.split('='); set[k!] = v ?? ''; }
  return { status: res.statusCode, json: res.json(), set };
}

test('администратор демо-компании входит под сотрудником и возвращается без пароля', async () => {
  const adminToken = await env.login('admin');
  const anna = await userId('anna.smirnova');
  const admin = { kam_session: adminToken };

  // Через токен API — нельзя: режим только для интерфейса.
  const bearer = await call(`${C(env)}/users/${anna}/impersonate`, { as: 'admin', body: {} });
  assert.equal(bearer.status, 400);

  const start = await web('POST', `${C(env)}/users/${anna}/impersonate`, admin, {});
  assert.equal(start.status, 200, JSON.stringify(start.json));
  assert.equal(start.set.kam_return, adminToken, 'своя сессия сохранена для возврата');
  const as = { kam_session: start.set.kam_session!, kam_return: start.set.kam_return! };
  assert.notEqual(as.kam_session, adminToken);

  const me = (await web('GET', `${B}/me`, as)).json;
  assert.equal(me.email, 'anna.smirnova@demo.test');
  assert.ok(me.impersonator?.display_name, 'видно, кто вошёл');
  assert.deepEqual(me.companies.map((c: any) => c.id), [env.demo]);
  assert.equal(me.platform_admin, false);

  // Действие под сотрудником: в истории кампании и журнале — сотрудник с пометкой, кто нажимал.
  const network = (await env.db.query<{ id: string }>("select id from kam.network where client_id=$1 and name='Ригла'", [env.demo])).rows[0]!.id;
  const type = (await env.db.query<{ id: string }>("select id from kam.campaign_type where client_id=$1 and name='Ассортиментное соглашение'", [env.demo])).rows[0]!.id;
  const created = await web('POST', `${C(env)}/campaigns`, as, { network_id: network, type_id: type, title: 'От имени', period_from: '2027-01-01', period_to: '2027-06-30' });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const card = (await web('GET', `${C(env)}/campaigns/${created.json.id}`, as)).json;
  assert.match(card.events.at(-1).actor_name, /\(вошёл .+\)$/);
  // Администрирование и смена пароля под сотрудником недоступны.
  assert.equal((await web('GET', `${C(env)}/users`, as)).status, 403);
  assert.equal((await web('POST', `${B}/me/password`, as, { current_password: 'x', new_password: 'yyyyyyyyyyyy' })).status, 403);
  // Повторный вход «от имени» из режима «от имени» невозможен (у сотрудника и нет прав администратора).
  assert.notEqual((await web('POST', `${C(env)}/users/${await userId('dmitry.petrov')}/impersonate`, as, {})).status, 200);

  const stop = await web('POST', `${B}/auth/impersonation/stop`, as, {});
  assert.equal(stop.status, 200);
  assert.equal(stop.json.relogin, false);
  assert.equal(stop.set.kam_session, adminToken, 'вернулась своя сессия');
  assert.equal((await web('GET', `${B}/me`, { kam_session: as.kam_session })).status, 401, 'сессия «от имени» закрыта');
  const back = (await web('GET', `${B}/me`, admin)).json;
  assert.equal(back.email, 'admin@demo.test');
  assert.equal(back.impersonator, null);

  const log = (await web('GET', `${C(env)}/audit`, admin)).json.items;
  const actions = log.map((a: any) => a.action);
  assert.ok(actions.includes('IMPERSONATE_START') && actions.includes('IMPERSONATE_STOP'));
  assert.ok(log.some((a: any) => a.entity_type === 'campaign' && /\(вошёл /.test(a.actor_name)));
});

test('вход под сотрудником: только демо-компания, не сам себя, не другой администратор', async () => {
  const adminToken = await env.login('admin');
  const admin = { kam_session: adminToken };
  const anna = await userId('anna.smirnova');
  assert.equal((await web('POST', `${C(env)}/users/${await userId('admin')}/impersonate`, admin, {})).status, 422);

  // Второй администратор компании.
  const other = await userId('dmitry.petrov');
  const adminRole = (await env.db.query<{ id: string }>("select id from kam.business_role where client_id=$1 and 'ADMIN' = any(permissions) limit 1", [env.demo])).rows[0]!.id;
  await env.db.query('insert into kam.user_business_role(client_id, user_id, role_id) values ($1,$2,$3) on conflict do nothing', [env.demo, other, adminRole]);
  const r = await web('POST', `${C(env)}/users/${other}/impersonate`, admin, {});
  assert.equal(r.status, 422);
  assert.equal(r.json.error.code, 'TARGET_ADMIN');
  await env.db.query('delete from kam.user_business_role where client_id=$1 and user_id=$2 and role_id=$3', [env.demo, other, adminRole]);

  // Сотрудник без прав администратора не может входить под другими.
  const annaToken = await env.login('anna.smirnova');
  assert.equal((await web('POST', `${C(env)}/users/${other}/impersonate`, { kam_session: annaToken }, {})).status, 403);

  // Не демо-компания — отказ; сессия «от имени» перестаёт открывать компанию, если её перевели из демо.
  const start = await web('POST', `${C(env)}/users/${anna}/impersonate`, admin, {});
  assert.equal(start.status, 200);
  await env.db.query('update kam.client set demo=false where id=$1', [env.demo]);
  try {
    const nd = await web('POST', `${C(env)}/users/${anna}/impersonate`, admin, {});
    assert.equal(nd.json.error.code, 'NOT_DEMO');
    assert.deepEqual((await web('GET', `${B}/me`, { kam_session: start.set.kam_session! })).json.companies, []);
  } finally {
    await env.db.query('update kam.client set demo=true where id=$1', [env.demo]);
  }
  // Своя сессия истекла — возврат просит войти заново.
  await env.db.query("update kam.session set expires_at = now() - interval '1 minute' where user_id = (select id from kam.app_user where email='admin@demo.test') and impersonator_id is null");
  const stop = await web('POST', `${B}/auth/impersonation/stop`, { kam_session: start.set.kam_session!, kam_return: start.set.kam_return! }, {});
  assert.equal(stop.status, 200);
  assert.equal(stop.json.relogin, true);
});
