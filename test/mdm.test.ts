// Подключение компании к MDM (решение Сергея 11.12.2026): ключ API клиента MDM хранится зашифрованным, наружу — префикс;
// проверка подключения находит клиента MDM по коду компании и читает каталог и регионы. MDM здесь подменён.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setup, api, PASSWORD, type TestEnv } from './helpers.js';
import { createUser } from '../src/auth.js';

let env: TestEnv;
let call: ReturnType<typeof api>;
const P = '/api/kam/v1/platform';
const ROOT = 'root@truedata.test';
const KEY = 'mdmk_' + 'a'.repeat(43);
const realFetch = globalThis.fetch;
const seen: { url: string; auth: string | null }[] = [];

before(async () => {
  process.env.SETTINGS_KEY = randomBytes(32).toString('base64');
  env = await setup(); call = api(env);
  await createUser(env.db, ROOT, 'Сергей', PASSWORD);
  await env.db.query('update kam.app_user set platform_admin=true where email=$1', [ROOT]);
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const auth = new Headers(init?.headers).get('authorization');
    seen.push({ url, auth });
    if (auth !== `Bearer ${KEY}`) return new Response('{}', { status: 401 });
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
    if (url.endsWith('/api/mdm/v1/me')) return json({ companies: [{ id: '11111111-1111-4111-8111-111111111111', code: 'DEMO', name: 'Демо-фарм' }] });
    if (url.endsWith('/master-data/active')) return json({ state: 'PUBLISHED', catalog_version_id: 'x', number: 3, published_at: '2026-12-11T10:00:00Z' });
    if (url.includes('/reference/geo?country=RU&level=1')) return json({ total: 90, items: [] });
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
});
after(async () => { globalThis.fetch = realFetch; delete process.env.SETTINGS_KEY; await env.close(); });

test('ключ MDM: шифруется, наружу — префикс; проверка находит клиента DEMO, каталог и 90 регионов', async () => {
  const demo = (await call(`${P}/companies`, { as: ROOT })).json.items.find((c: { code: string }) => c.code === 'DEMO');
  const bad = await call(`${P}/companies/${demo.id}/mdm`, { as: ROOT, method: 'PUT', body: { url: 'https://mdm-app.demo.truedata.tech', key: 'not-a-key' } });
  assert.equal(bad.status, 422); assert.equal(bad.json.error.field, 'key');
  const r = await call(`${P}/companies/${demo.id}/mdm`, { as: ROOT, method: 'PUT', body: { url: 'https://mdm-app.demo.truedata.tech/', key: KEY } });
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.mdm_key_prefix, 'mdmk_aaaaa…');
  assert.ok(!r.body.includes(KEY), 'ключ не возвращается');
  const stored = (await env.db.query<{ k: string; u: string }>('select mdm_key k, mdm_url u from kam.client where id=$1', [demo.id])).rows[0]!;
  assert.ok(stored.k.startsWith('enc:v1:') && !stored.k.includes(KEY), 'в базе — зашифрованный ключ');
  assert.equal(stored.u, 'https://mdm-app.demo.truedata.tech');
  const listed = JSON.stringify((await call(`${P}/companies`, { as: ROOT })).json);
  assert.ok(!listed.includes(KEY) && !listed.includes('enc:v1:'), 'список компаний не отдаёт ключ');
  const events = JSON.stringify((await env.db.query('select * from kam.platform_event where client_id=$1', [demo.id])).rows);
  assert.ok(!events.includes(KEY), 'журнал платформы — без ключа');

  const chk = await call(`${P}/companies/${demo.id}/mdm/check`, { as: ROOT, body: {} });
  assert.equal(chk.status, 200, chk.body);
  assert.equal(chk.json.ok, true, chk.body);
  assert.equal(chk.json.client.code, 'DEMO'); assert.equal(chk.json.catalog.state, 'PUBLISHED'); assert.equal(chk.json.regions, 90);
  assert.ok(seen.every((s) => s.url.startsWith('https://mdm-app.demo.truedata.tech/api/mdm/v1/')));
  assert.ok(seen.some((s) => s.url.endsWith('/companies/11111111-1111-4111-8111-111111111111/master-data/active')));

  // Новый адрес без ключа — прежний ключ остаётся; неверный ключ — понятная причина, не 500.
  await env.db.query("update kam.client set mdm_key=$2 where id=$1", [demo.id, 'mdmk_' + 'b'.repeat(43)]);
  const fail = await call(`${P}/companies/${demo.id}/mdm/check`, { as: ROOT, body: {} });
  assert.equal(fail.json.ok, false); assert.match(fail.json.error, /не принял ключ/);
  const off = await call(`${P}/companies/${demo.id}/mdm`, { as: ROOT, method: 'PUT', body: { key: null } });
  assert.equal(off.status, 200);
  assert.equal((await env.db.query('select mdm_key from kam.client where id=$1', [demo.id])).rows[0]!.mdm_key, null);
});

test('демо: первый набор SKU (v0.8.1) заменяется набором MDM с кодами KAM-1001…1018, если не использован', async () => {
  const { ensureDemoSkusAll } = await import('../src/demo.js');
  const d = env.demo;
  for (const t of ['price_list_item', 'price_list', 'sku']) await env.db.query(`delete from kam.${t} where client_id=$1`, [d]);
  const brand = (await env.db.query<{ id: string }>("select id from kam.brand where client_id=$1 and name='Кардиовел'", [d])).rows[0]!.id;
  await env.db.query("insert into kam.sku(client_id, id, brand_id, code, name) values ($1, gen_random_uuid(), $2, 'KV-10-30', 'Кардиовел табл. 10 мг №30')", [d, brand]);
  await env.db.query("insert into kam.price_list(client_id, id, name, is_main) values ($1, gen_random_uuid(), 'Учётные цены', true)", [d]);
  await ensureDemoSkusAll(env.db);
  const codes = (await env.db.query<{ code: string }>('select code from kam.sku where client_id=$1 order by code', [d])).rows.map((r) => r.code);
  assert.equal(codes.length, 18); assert.equal(codes[0], 'KAM-1001'); assert.equal(codes[17], 'KAM-1018');
  assert.equal((await env.db.query('select 1 from kam.price_list where client_id=$1', [d])).rowCount, 1, 'справочник цен тот же');
  assert.equal((await env.db.query('select 1 from kam.price_list_item where client_id=$1', [d])).rowCount, 18);
  await ensureDemoSkusAll(env.db);
  assert.equal((await env.db.query('select 1 from kam.sku where client_id=$1', [d])).rowCount, 18, 'повтор ничего не делает');
});
