// Подключение компании к MDM (решение Сергея 11.12.2026): ключ API клиента MDM хранится зашифрованным, наружу — префикс;
// проверка подключения находит клиента MDM по коду компании и читает каталог и регионы. MDM здесь подменён.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { setup, api, C, PASSWORD, type TestEnv } from './helpers.js';
import { createUser } from '../src/auth.js';
import { REGIONS } from '../src/regions.js';

let env: TestEnv;
let call: ReturnType<typeof api>;
const P = '/api/kam/v1/platform';
const ROOT = 'root@truedata.test';
const KEY = 'mdmk_' + 'a'.repeat(43);
const realFetch = globalThis.fetch;
const seen: { url: string; auth: string | null }[] = [];
// Регионы уровня 1 в MDM: по умолчанию как встроенный список; тест меняет название и ревизию.
let geoRevision = 'rev0000000000001';
let geoNames = new Map(REGIONS.RU.map(([code, name]) => [code, name as string]));
// Каталог MDM: демо-набор DEMO (10 брендов, 18 SKU с кодами ERP KAM-1001…1018), как в truedata-mdm src/demo.ts.
const MDM_SET: [string, [string, string][]][] = [
  ['Кардиовел', [['Кардиовел таблетки 5 мг №30', 'KAM-1001'], ['Кардиовел таблетки 10 мг №30', 'KAM-1002']]],
  ['Нейроспан', [['Нейроспан капсулы 150 мг №56', 'KAM-1003']]],
  ['Гастрофикс', [['Гастрофикс таблетки 20 мг №28', 'KAM-1004'], ['Гастрофикс суспензия 10 мг/мл 150 мл', 'KAM-1005']]],
  ['Иммунорм', [['Иммунорм капсулы 250 мг №20', 'KAM-1006'], ['Иммунорм капли 25 мг/мл 30 мл', 'KAM-1007']]],
  ['Артросил', [['Артросил гель 5% 50 г', 'KAM-1008'], ['Артросил капсулы 500 мг №60', 'KAM-1009']]],
  ['Респивент', [['Респивент сироп 3 мг/мл 100 мл', 'KAM-1010'], ['Респивент спрей назальный 50 мкг/доза 120 доз', 'KAM-1011']]],
  ['Дермалайт', [['Дермалайт крем 1% 30 г', 'KAM-1012'], ['Дермалайт мазь 1% 30 г', 'KAM-1013']]],
  ['Венотон', [['Венотон гель 1000 ЕД/г 40 г', 'KAM-1014'], ['Венотон таблетки 500 мг №60', 'KAM-1015']]],
  ['Аллергофри', [['Аллергофри таблетки 10 мг №10', 'KAM-1016'], ['Аллергофри капли 10 мг/мл 20 мл', 'KAM-1017']]],
  ['Пульмодил', [['Пульмодил аэрозоль 100 мкг/доза 200 доз', 'KAM-1018']]],
];
const bid = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const sid = (i: number) => `00000000-0000-4000-9000-${String(i).padStart(12, '0')}`;
let catHash = 'hash-1';
let mdmBrands = MDM_SET.map(([name], i) => ({ brand_id: bid(i + 1), name }));
let mdmSkus = MDM_SET.flatMap(([, list], i) => list.map(([name, code]) => ({ brand_id: bid(i + 1), name, code }))).map((x, j) => ({ sku_id: sid(j + 1), name: x.name, brand_id: x.brand_id, status: 'ACTIVE', external_codes: [x.code] as string[] }));
const pageOf = <T>(url: string, all: T[]) => {
  const u = new URL(url); const page = Number(u.searchParams.get('page') ?? 1), size = Number(u.searchParams.get('page_size') ?? 50);
  return { items: all.slice((page - 1) * size, page * size), total: all.length, page, page_size: size };
};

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
    if (url.endsWith('/master-data/active')) return json({ state: 'PUBLISHED', catalog_version_id: 'v1', number: 3, published_at: '2026-12-11T10:00:00Z', content_hash: catHash });
    if (url.includes('/catalogs/v1/brands?')) return json({ ...pageOf(url, mdmBrands), next_change: null });
    if (url.includes('/catalogs/v1/skus?')) { assert.ok(url.includes('source=ERP')); return json({ ...pageOf(url, mdmSkus), source: 'ERP' }); }
    if (url.includes('/reference/geo?country=RU&level=1')) return json({ date: '2026-12-12', revision: geoRevision, total: geoNames.size, complete: true,
      items: [...geoNames].map(([code, name], i) => ({ id: 1000 + i, official_code: code, name_ru: name, name_kz: null, level: 1, kind: 'subject', parent_id: null })) });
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

test('регионы из MDM: копия по ревизии, коды у сетей, переименование в MDM меняет название у сети', async () => {
  const demo = (await call(`${P}/companies`, { as: ROOT })).json.items.find((c: { code: string }) => c.code === 'DEMO');
  await call(`${P}/companies/${demo.id}/mdm`, { as: ROOT, method: 'PUT', body: { url: 'https://mdm-app.demo.truedata.tech', key: KEY } });
  // Первый тест уже снял копию регионов — начинаем с компании без копии (встроенный список).
  await env.db.query('delete from kam.region where client_id=$1', [demo.id]);
  await env.db.query('update kam.client set mdm_geo_revision=null where id=$1', [demo.id]);
  const net = (await env.db.query<{ id: string }>("select id from kam.network where client_id=$1 limit 1", [demo.id])).rows[0]!.id;
  await env.db.query("update kam.network set regions=$2 where id=$1", [net, ['г. Москва', 'Республика Татарстан', 'Старое название']]);
  assert.deepEqual((await env.db.query('select region_codes from kam.network where id=$1', [net])).rows[0]!.region_codes, ['77', '16'], 'коды по встроенному списку');

  let chk = (await call(`${P}/companies/${demo.id}/mdm/check`, { as: ROOT, body: {} })).json;
  assert.equal(chk.ok, true, JSON.stringify(chk));
  assert.equal(chk.geo.updated, true, JSON.stringify(chk)); assert.equal(chk.geo.renamed_networks, 0); assert.deepEqual(chk.geo.missing, ['Старое название']);
  assert.equal((await env.db.query('select 1 from kam.region where client_id=$1', [demo.id])).rowCount, 90);
  chk = (await call(`${P}/companies/${demo.id}/mdm/check`, { as: ROOT, body: {} })).json;
  assert.equal(chk.geo.updated, false, 'та же ревизия — копия не переписывается');

  geoNames.set('16', 'Республика Татарстан (Татарстан)'); geoRevision = 'rev0000000000002';
  chk = (await call(`${P}/companies/${demo.id}/mdm/check`, { as: ROOT, body: {} })).json;
  assert.equal(chk.geo.updated, true); assert.equal(chk.geo.renamed_networks, 1);
  const row = (await env.db.query('select regions, region_codes from kam.network where id=$1', [net])).rows[0]!;
  assert.deepEqual(row.regions, ['г. Москва', 'Республика Татарстан (Татарстан)', 'Старое название']);
  assert.deepEqual(row.region_codes, ['77', '16']);
  // Справочник для форм и проверка ввода — из копии MDM.
  const ref = (await call(`${C(env)}/reference`, { as: 'admin' })).json;
  assert.ok(ref.regions.includes('Республика Татарстан (Татарстан)') && !ref.regions.includes('Республика Татарстан'));

  // Неполный ответ MDM — копия не трогается, проверка сообщает причину.
  geoNames = new Map(); geoRevision = 'rev0000000000003';
  chk = (await call(`${P}/companies/${demo.id}/mdm/check`, { as: ROOT, body: {} })).json;
  assert.equal(chk.ok, false); assert.match(chk.error, /неполный справочник регионов/);
  assert.equal((await env.db.query('select 1 from kam.region where client_id=$1', [demo.id])).rowCount, 90);
});

test('встроенный список регионов в базе совпадает с src/regions.ts', async () => {
  const rows = (await env.db.query<{ country: string; code: string; name: string }>('select country, code, name from kam.region_builtin order by country, ord')).rows;
  for (const c of ['RU', 'KZ'] as const) {
    assert.deepEqual(rows.filter((r) => r.country === c).map((r) => [r.code, r.name]), REGIONS[c].map(([code, name]) => [code, name]), c);
  }
});

test('бренды и SKU из MDM: строгое первое подключение, переименование, архив, новые; правка в модуле закрыта', async () => {
  geoNames = new Map(REGIONS.RU.map(([code, name]) => [code, name as string])); geoRevision = 'rev0000000000010';
  const demo = (await call(`${P}/companies`, { as: ROOT })).json.items.find((c: { code: string }) => c.code === 'DEMO');
  const check = async () => (await call(`${P}/companies/${demo.id}/mdm/check`, { as: ROOT, body: {} })).json;
  // С нуля: компания отключена от MDM, в модуле лишний бренд — первое подключение строгое.
  await call(`${P}/companies/${demo.id}/mdm`, { as: ROOT, method: 'PUT', body: { key: null } });
  await env.db.query('update kam.brand set mdm_brand_id=null where client_id=$1', [demo.id]);
  await env.db.query('update kam.sku set mdm_sku_id=null where client_id=$1', [demo.id]);
  const extra = (await call(`${C(env)}/brands`, { as: 'admin', body: { name: 'Лишний бренд' } })).json.id;
  await call(`${P}/companies/${demo.id}/mdm`, { as: ROOT, method: 'PUT', body: { url: 'https://mdm-app.demo.truedata.tech', key: KEY } });
  const before = (await env.db.query('select count(*)::int n from kam.brand where client_id=$1 and mdm_brand_id is not null', [demo.id])).rows[0]!.n;
  let r = await check();
  assert.equal(r.ok, false, JSON.stringify(r)); assert.match(r.error, /расхождений с MDM — \d+/);
  assert.ok(r.issues.some((i: string) => i.includes('«Лишний бренд»')), JSON.stringify(r.issues));
  assert.equal(r.geo.updated, true, 'регионы обновились отдельно от брендов');
  assert.equal((await env.db.query('select count(*)::int n from kam.brand where client_id=$1 and mdm_brand_id is not null', [demo.id])).rows[0]!.n, before, 'бренды не тронуты');
  // До первой успешной синхронизации правка открыта — расхождение исправляется в модуле.
  assert.equal((await call(`${C(env)}/brands/${extra}`, { as: 'admin', method: 'PUT', body: { name: 'Лишний бренд', archived: true } })).status, 200);

  r = await check();
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.brands.updated, true);
  const bound = (await env.db.query<{ name: string; mdm_brand_id: string | null; archived: boolean }>('select name, mdm_brand_id, archived from kam.brand where client_id=$1', [demo.id])).rows;
  assert.equal(bound.filter((b) => b.mdm_brand_id && !b.archived).length, 10);
  const skus = (await env.db.query<{ code: string; mdm_sku_id: string | null; archived: boolean }>('select code, mdm_sku_id, archived from kam.sku where client_id=$1 and not archived', [demo.id])).rows;
  assert.equal(skus.length, 18); assert.ok(skus.every((s) => s.mdm_sku_id));
  assert.equal((await check()).brands.updated, false, 'тот же content_hash — справочник не перечитывается');
  assert.deepEqual(r.totals, { regions: 90, brands: 10, skus: 18 }, 'числа для таблицы справочников');

  // Правка в модуле закрыта; справочники цен — нет.
  const list = (await call(`${C(env)}/brands`, { as: 'admin' })).json;
  assert.ok(list.mdm?.synced_at);
  for (const [m, url, body] of [['POST', 'brands', { name: 'Новый' }], ['PUT', `brands/${list.items[0].id}`, { name: 'X' }],
    ['POST', 'skus', { name: 'X', code: 'X', brand_id: list.items[0].id }]] as const) {
    const x = await call(`${C(env)}/${url}`, { as: 'admin', method: m, body });
    assert.deepEqual([x.status, x.json.error?.code], [409, 'MDM_MANAGED'], url);
  }

  // Новая версия каталога: бренд переименован, бренд и SKU выведены, новый SKU.
  catHash = 'hash-2';
  mdmBrands = mdmBrands.map((b) => b.name === 'Нейроспан' ? { ...b, name: 'Нейроспан Нео' } : b).filter((b) => b.name !== 'Пульмодил');
  mdmSkus = mdmSkus.filter((s) => s.external_codes[0] !== 'KAM-1018' && s.external_codes[0] !== 'KAM-1017')
    .concat({ sku_id: sid(99), name: 'Кардиовел таблетки 20 мг №30', brand_id: bid(1), status: 'ACTIVE', external_codes: ['KAM-1019'] });
  r = await check();
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.brands.brands, { added: 0, renamed: 1, archived: 1, restored: 0 });
  assert.deepEqual(r.brands.skus, { added: 1, changed: 0, archived: 2, restored: 0 });
  const now = (await env.db.query<{ name: string; archived: boolean }>('select name, archived from kam.brand where client_id=$1 and mdm_brand_id is not null order by name', [demo.id])).rows;
  assert.ok(now.some((b) => b.name === 'Нейроспан Нео' && !b.archived));
  assert.ok(now.some((b) => b.name === 'Пульмодил' && b.archived));
  assert.equal((await env.db.query("select archived from kam.sku where client_id=$1 and code='KAM-1017'", [demo.id])).rows[0]!.archived, true);
  assert.equal((await env.db.query("select count(*)::int n from kam.sku where client_id=$1 and code='KAM-1019' and not archived", [demo.id])).rows[0]!.n, 1);

  // Бренд вернулся в MDM — возвращается из архива тот же бренд модуля.
  catHash = 'hash-3'; mdmBrands = [...mdmBrands, { brand_id: bid(10), name: 'Пульмодил' }];
  r = await check();
  assert.equal(r.brands.brands.restored, 1, JSON.stringify(r));

  // Отключение MDM открывает правку.
  await call(`${P}/companies/${demo.id}/mdm`, { as: ROOT, method: 'PUT', body: { key: null } });
  assert.equal((await call(`${C(env)}/brands`, { as: 'admin', body: { name: 'Свой бренд' } })).status, 201);
});
