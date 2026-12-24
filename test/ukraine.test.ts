// v0.10.0: Украина, английские названия регионов и часовой пояс компании (решения Сергея 19.12.2026).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, api, C, PASSWORD, type TestEnv } from './helpers.js';
import { signToken } from '../src/sso.js';
import { createUser } from '../src/auth.js';
import { edrpouValid, rnokppValid } from '../src/companies.js';
import { REGIONS } from '../src/regions.js';
import { clientDb, zoneOf } from '../src/db.js';
import { dbToday, todayIso, zoneOffsetHours } from '../src/time.js';

let env: TestEnv;
let call: ReturnType<typeof api>;
const P = '/api/kam/v1/platform';
const ROOT = 'root@truedata.test';
const OMNI = { seller_entity: 'OMNI Digital', brand: 'OMNI' };
const HOST = 'kam.omni.test';

before(async () => {
  process.env.KAM_OMNI_HOST = HOST;
  env = await setup();
  call = api(env);
  await createUser(env.db, ROOT, 'Сергей', PASSWORD);
  await env.db.query('update kam.app_user set platform_admin=true where email=$1', [ROOT]);
});
after(async () => { await env.close(); delete process.env.KAM_OMNI_HOST; });

const sso = async (client: string, email: string, sub: string) => {
  const t = signToken(env.keys.privatePem, { iss: 'test-platform', aud: 'pharmacheck-kam', sub, email, name: email.split('@')[0]!, client });
  const res = await env.app.inject({ method: 'GET', url: `/sso?token=${encodeURIComponent(t)}`, headers: { host: HOST } });
  assert.equal(res.statusCode, 303, res.body);
  return /kam_session=([^;]+)/.exec(String(res.headers['set-cookie']))![1]!;
};
const CYR = /[А-Яа-яЁёІіЇїЄєҐґҚқҒғҮүҰұӨөҺһӘә]/;

test('v0.10.0: ЄДРПОУ и РНОКПП — контрольная цифра', () => {
  // Реальные коды: ПриватБанк, Ощадбанк, Нафтогаз (веса 1–7), Нова пошта (диапазон 30–60 млн, веса 7, 1–6).
  for (const ok of ['14360570', '00032129', '20077720', '31316718']) assert.ok(edrpouValid(ok), ok);
  for (const bad of ['14360571', '3131671', '313167180', 'abcdefgh']) assert.ok(!edrpouValid(bad), bad);
  assert.ok(rnokppValid('3000000008'));
  assert.ok(!rnokppValid('3000000009'));
  assert.equal(REGIONS.UA.length, 27, '24 области, АР Крым, Киев, Севастополь');
  assert.ok(REGIONS.UA.every(([code, , en]) => /^UA\d{17}$/.test(code) && en && !CYR.test(en)));
  assert.ok(REGIONS.KZ.every(([, , en]) => en && !CYR.test(en)), 'у Казахстана — английские названия');
  assert.equal(zoneOffsetHours('Asia/Almaty', new Date('2026-12-19T12:00:00Z')), 5);
  assert.equal(zoneOffsetHours('Europe/Kyiv', new Date('2026-12-19T12:00:00Z')), 2);
  assert.equal(zoneOffsetHours('Europe/Kyiv', new Date('2026-07-01T12:00:00Z')), 3, 'летнее время');
});

test('v0.10.0: компания Украины — гривна, Киев, ЄДРПОУ или РНОКПП, регионы на языке компании', async () => {
  const r = await call(`${P}/companies`, { as: ROOT, body: { code: 'SOPHARMA_UA', name: 'Sopharma Ukraine', country: 'UA', locale: 'en', ...OMNI, admin_email: 'ua.admin@sopharma.test', admin_name: 'UA Admin' } });
  assert.equal(r.status, 201, r.body);
  assert.equal(r.json.currency, 'UAH');
  assert.equal(r.json.time_zone, 'Europe/Kyiv');
  const id = r.json.id as string;
  env.tokens.ua = await sso('SOPHARMA_UA', 'ua.admin@sopharma.test', 'p-ua');

  const ref = (await call(`${C(env, id)}/reference`, { as: 'ua', host: HOST })).json;
  assert.equal(ref.time_zone, 'Europe/Kyiv');
  assert.equal(ref.regions.length, 27);
  assert.ok(ref.regions.includes('Kyiv City') && ref.regions.includes('Lviv Oblast'));
  assert.ok(!ref.regions.some((x: string) => CYR.test(x)), 'у английской компании регионы по-английски');

  const net = await call(`${C(env, id)}/networks`, { as: 'ua', host: HOST, body: { name: 'Test Chain', regions: ['Kyiv City', 'Lviv Oblast'] } });
  assert.equal(net.status, 201, net.body);
  const le = (inn: string) => call(`${C(env, id)}/networks/${net.json.id}/legal-entities`, { as: 'ua', host: HOST, body: { inn, name: `LLC Test ${inn}` } });
  assert.equal((await le('14360571')).json.error.field, 'inn', 'неверная контрольная цифра');
  assert.equal((await le('14360570')).status, 201, 'ЄДРПОУ юрлица');
  assert.equal((await le('3000000008')).status, 201, 'РНОКПП ФОП');
  const codes = (await env.db.query<{ region_codes: string[] }>('select region_codes from kam.network where client_id=$1 and id=$2', [id, net.json.id])).rows[0]!.region_codes;
  assert.deepEqual(codes, ['UA80000000000093317', 'UA46000000000026241']);

  // Смена языка переводит регионы сетей по коду.
  assert.equal((await call(`${C(env, id)}/settings/locale`, { as: 'ua', host: HOST, method: 'PUT', body: { locale: 'ru' } })).status, 200);
  const ru = (await env.db.query<{ regions: string[]; region_codes: string[] }>('select regions, region_codes from kam.network where client_id=$1 and id=$2', [id, net.json.id])).rows[0]!;
  assert.deepEqual(ru.regions, ['м. Київ', 'Львівська область']);
  assert.deepEqual(ru.region_codes, codes);
  await call(`${C(env, id)}/settings/locale`, { as: 'ua', host: HOST, method: 'PUT', body: { locale: 'en' } });
  const en = (await env.db.query<{ regions: string[] }>('select regions from kam.network where client_id=$1 and id=$2', [id, net.json.id])).rows[0]!;
  assert.deepEqual(en.regions, ['Kyiv City', 'Lviv Oblast']);
});

test('v0.10.3: ошибка входа — на языке интерфейса, до выбора компании', async () => {
  const bad = { email: 'nobody@example.test', password: 'wrong-pass-12345' };
  const en = await call('/api/kam/v1/auth/login', { body: bad, locale: 'en' });
  assert.equal(en.status, 401);
  assert.equal(en.json.error.message, 'Incorrect email or password.');
  const ru = await call('/api/kam/v1/auth/login', { body: bad });
  assert.equal(ru.json.error.message, 'Неверный адрес или пароль.');
});

test('v0.10.0: часовой пояс компании — свой пул соединений, «сегодня» по поясу компании', async () => {
  const kz = await call(`${P}/companies`, { as: ROOT, body: { code: 'SOPHARMA_KZ', name: 'Sopharma Kazakhstan', country: 'KZ', locale: 'en', ...OMNI, admin_email: 'kz.admin@sopharma.test', admin_name: 'KZ Admin' } });
  assert.equal(kz.status, 201, kz.body);
  assert.equal(kz.json.time_zone, 'Asia/Almaty');
  const ua = (await call(`${P}/companies`, { as: ROOT })).json.items.find((c: { code: string }) => c.code === 'SOPHARMA_UA');
  const kzDb = await clientDb(env.db, kz.json.id), uaDb = await clientDb(env.db, ua.id);
  assert.equal(zoneOf(kzDb), 'Asia/Almaty');
  assert.equal(zoneOf(uaDb), 'Europe/Kyiv');
  assert.equal(await dbToday(kzDb), todayIso(new Date(), 'Asia/Almaty'));
  assert.equal(await dbToday(uaDb), todayIso(new Date(), 'Europe/Kyiv'));
  assert.equal((await kzDb.query<{ tz: string }>("select current_setting('TimeZone') tz")).rows[0]!.tz, 'Asia/Almaty');
  // Пояс меняет администратор TrueData; неизвестный — отказ.
  const bad = await call(`${P}/companies/${kz.json.id}`, { as: ROOT, method: 'PATCH', body: { time_zone: 'Mars/Olympus' } });
  assert.equal(bad.json.error.field, 'time_zone');
  // Английские регионы и у Казахстана.
  env.tokens.kz = await sso('SOPHARMA_KZ', 'kz.admin@sopharma.test', 'p-kz');
  const ref = (await call(`${C(env, kz.json.id)}/reference`, { as: 'kz', host: HOST })).json;
  assert.ok(ref.regions.includes('Astana') && ref.regions.includes('Akmola Region'));
  assert.equal(ref.time_zone, 'Asia/Almaty');
});

/** Тексты демо в английской компании: ни одной русской или украинской буквы в данных, которые видит пользователь. */
async function cyrillicIn(clientId: string): Promise<string[]> {
  const cols: [string, string[]][] = [
    ['network', ['name', 'array_to_string(regions, \'|\')']], ['network_group', ['name']], ['legal_entity', ['name']], ['brand', ['name']], ['sku', ['name']],
    ['price_list', ['name']], ['campaign', ['title', 'cancel_reason']], ['campaign_type', ['name']], ['business_role', ['name', 'description']],
    ['offer_version', ['justification', 'comment']], ['document', ['file_name']], ['route_template', ['name', 'description', 'steps::text']],
    ['approval', ['template_name']], ['approval_step', ['title', 'decision_comment', 'condition_text', 'assign_note', 'skip_reason']],
    ['campaign_event', ['comment', 'payload::text']], ['activity', ['purpose', 'outcome']], ['network_contact', ['name', 'position']],
    ['campaign_comment', ['body']], ['notification', ['title', 'body']], ['substitution', ['comment']],
  ];
  const found: string[] = [];
  for (const [t, cs] of cols) {
    for (const c of cs) {
      const { rows } = await env.db.query<{ v: string }>(`select distinct (${c})::text v from kam.${t} where client_id=$1 and (${c})::text ~ '[А-Яа-яЁёІіЇїЄєҐґҚқҒғҮүҰұӨөҺһӘә]' limit 3`, [clientId]);
      for (const r of rows) found.push(`${t}.${c}: ${r.v.slice(0, 120)}`);
    }
  }
  const users = (await env.db.query<{ v: string }>(`select u.display_name v from kam.membership m join kam.app_user u on u.id = m.user_id
    where m.client_id=$1 and u.display_name ~ '[А-Яа-яЁё]'`, [clientId])).rows.map((r) => `app_user: ${r.v}`);
  return [...found, ...users];
}

for (const country of ['UA', 'KZ'] as const) {
  test(`v0.10.0: демо ${country} в английской компании — целиком на английском`, async () => {
    const code = `SHOW_${country}_EN`;
    const r = await call(`${P}/companies`, { as: ROOT, body: { code, name: `Show ${country}`, country, locale: 'en', demo: true, ...OMNI, admin_email: `${code.toLowerCase()}@sopharma.test`, admin_name: 'Show Admin' } });
    assert.equal(r.status, 201, r.body);
    const keys = { kam: `kam.${country}@sopharma.test`, head: `head.${country}@sopharma.test`, cfo: `cfo.${country}@sopharma.test`, brand: `brand.${country}@sopharma.test`, admin: `${code.toLowerCase()}@sopharma.test` };
    const fill = await call(`${P}/companies/${r.json.id}/demo/fill`, { as: ROOT, body: { key_emails: keys } });
    assert.equal(fill.status, 200, fill.body);
    assert.deepEqual(await cyrillicIn(r.json.id), []);
    // Регионы всех сетей — из справочника (коды найдены), юрлица — с верными кодами страны.
    const nets = (await env.db.query<{ name: string; n: number; k: number }>(
      'select name, cardinality(regions) n, cardinality(region_codes) k from kam.network where client_id=$1', [r.json.id])).rows;
    assert.ok(nets.length >= 12);
    assert.ok(nets.every((x) => x.n > 0 && x.n === x.k), JSON.stringify(nets.filter((x) => x.n !== x.k)));
    if (country === 'UA') {
      assert.equal(nets.length, 24);
      assert.ok(fill.json.campaigns >= 70, String(fill.json.campaigns));
      const inns = (await env.db.query<{ inn: string }>('select inn from kam.legal_entity where client_id=$1', [r.json.id])).rows.map((x) => x.inn);
      assert.ok(inns.every(edrpouValid), 'ЄДРПОУ демо — с верной контрольной цифрой');
      const covered = new Set((await env.db.query<{ c: string }>('select distinct unnest(region_codes) c from kam.network where client_id=$1', [r.json.id])).rows.map((x) => x.c));
      assert.ok(covered.size >= 22, `регионов с сетями: ${covered.size}`);
      const phones = (await env.db.query<{ phone: string }>('select phone from kam.network_contact where client_id=$1 limit 5', [r.json.id])).rows;
      assert.ok(phones.every((p) => p.phone.startsWith('+380 ')));
      // v0.10.2 (решение Сергея 21.12.2026): условия Украины — на цикл из четырёх месяцев с планом по месяцам; годовые — по циклам, у двух сетей.
      const types = Object.fromEntries((await env.db.query<{ name: string; period_split: string }>('select name, period_split from kam.campaign_type where client_id=$1', [r.json.id])).rows.map((x) => [x.name, x.period_split]));
      assert.equal(types['Cycle terms'], 'MONTH');
      assert.equal(types['Annual terms'], 'FOUR_MONTHS');
      const camps = (await env.db.query<{ type: string; title: string; from: string; to: string; periods: string[] | null }>(
        `select t.name type, c.title, c.period_from::text "from", c.period_to::text "to",
                (select array_agg(p->>'key') from kam.offer_version v, jsonb_array_elements(v.periods) p where v.client_id=c.client_id and v.campaign_id=c.id and v.number=1) periods
           from kam.campaign c join kam.campaign_type t on t.client_id=c.client_id and t.id=c.type_id where c.client_id=$1`, [r.json.id])).rows;
      const cyc27 = camps.filter((x) => x.type === 'Cycle terms' && x.from === '2027-01-01');
      assert.equal(cyc27.length, 17, 'четвёртая сеть каждого КАМа ещё без условий на 2027 год (v0.11.0)');
      assert.ok(cyc27.every((x) => x.to === '2027-04-30' && x.title === 'Cycle I 2027'));
      assert.ok(cyc27.filter((x) => x.periods).every((x) => x.periods!.join() === '2027-M01,2027-M02,2027-M03,2027-M04'));
      assert.equal(camps.filter((x) => x.type === 'Cycle terms' && x.from.startsWith('2026')).length, 66, 'три цикла 2026 года у 22 сетей');
      const annual = camps.filter((x) => x.type === 'Annual terms' && x.from === '2027-01-01');
      assert.equal(annual.length, 2);
      assert.ok(annual.filter((x) => x.periods).every((x) => x.periods!.join() === '2027-T1,2027-T2,2027-T3'));
      // Аналитика открывается циклами; факт прошлого года I цикла — I квартал и треть II.
      env.tokens.uaHead = await sso(code, keys.head, `p-${code}`);
      const an = (await call(`${C(env, r.json.id)}/analytics?year=2027`, { as: 'uaHead', host: HOST })).json;
      assert.equal(an.period_view, 'CYCLE');
      assert.deepEqual(an.by_cycle.map((x: { label: string }) => x.label), ['Jan–Apr', 'May–Aug', 'Sep–Dec']);
      assert.ok(an.by_cycle[0].investment > 0 && an.by_cycle[0].prior_fact_investment > 0);
      assert.ok(an.by_cycle[0].investment > an.by_cycle[1].investment, 'I цикл — у всех сетей, дальше — только годовые');
    }
    // Маршруты Софармы: национальный КАМ → кантри-менеджер от порога (решение Сергея 21.12.2026).
    const routes = (await env.db.query<{ name: string; steps: { title: string }[] }>('select name, steps from kam.route_template where client_id=$1 order by name', [r.json.id])).rows;
    const annualRoute = routes.find((x) => x.name === 'Annual terms')!;
    assert.deepEqual(annualRoute.steps.map((x) => x.title), ['National KAM', 'Country manager']);
  });
}

test('v0.10.0: бюджетный курс евро — задаёт администратор, портфель отдаёт итоги по годам', async () => {
  const ua = (await call(`${P}/companies`, { as: ROOT })).json.items.find((c: { code: string }) => c.code === 'SHOW_UA_EN');
  env.tokens.showua = await sso('SHOW_UA_EN', 'show_ua_en@sopharma.test', 'p-showua');
  const bad = await call(`${C(env, ua.id)}/settings/eur-rates`, { as: 'showua', host: HOST, method: 'PUT', body: { rates: { 2027: -1 } } });
  assert.equal(bad.json.error.field, 'rates.2027');
  const ok = await call(`${C(env, ua.id)}/settings/eur-rates`, { as: 'showua', host: HOST, method: 'PUT', body: { rates: { 2026: 48.5, 2027: '51.25', 2028: '' } } });
  assert.equal(ok.status, 200, ok.body);
  assert.deepEqual(ok.json.rates, { 2026: 48.5, 2027: 51.25 });
  const ref = (await call(`${C(env, ua.id)}/reference`, { as: 'showua', host: HOST })).json;
  assert.deepEqual(ref.eur_rates, { 2026: 48.5, 2027: 51.25 });
  const pf = (await call(`${C(env, ua.id)}/campaigns`, { as: 'showua', host: HOST, query: { stage: 'ALL' } })).json;
  const years = pf.kpi.by_year as { year: number; investment: number }[];
  assert.ok(years.some((y) => y.year === 2027) && years.some((y) => y.year === 2026));
  const sum = years.reduce((a, y) => a + y.investment, 0);
  assert.ok(Math.abs(sum - pf.kpi.investment) < 1, `${sum} ≈ ${pf.kpi.investment}`);
  // Компания в евро курс не задаёт.
  const eur = await call(`${P}/companies`, { as: ROOT, body: { code: 'EURO_CO', name: 'Euro Co', country: 'UA', currency: 'EUR', ...OMNI, admin_email: 'eur.admin@sopharma.test', admin_name: 'Eur Admin' } });
  env.tokens.eur = await sso('EURO_CO', 'eur.admin@sopharma.test', 'p-eur');
  assert.equal((await call(`${C(env, eur.json.id)}/settings/eur-rates`, { as: 'eur', host: HOST, method: 'PUT', body: { rates: { 2027: 1 } } })).json.error.field, 'rates');
});

test('v0.10.0: копия регионов Украины из MDM — украинское основное название, английское у английской компании', async () => {
  const { syncRegions } = await import('../src/mdm.js');
  const { withTx } = await import('../src/db.js');
  const ua = (await call(`${P}/companies`, { as: ROOT })).json.items.find((c: { code: string }) => c.code === 'SOPHARMA_UA');
  const items = REGIONS.UA.map(([code, name, en], i) => ({ id: `m${i}`, official_code: code, name_ru: name, name_uk: name, name_en: en, level: 1 }));
  // Без английского названия в MDM — встроенное по коду.
  items[0]!.name_en = null as unknown as string;
  await withTx(env.db, (tx) => syncRegions(tx, ua.id, { revision: 'ua-rev-0000000001', complete: true, items }));
  const ref = (await call(`${C(env, ua.id)}/reference`, { as: 'ua', host: HOST })).json;
  assert.equal(ref.regions.length, 27);
  assert.ok(ref.regions.includes('Autonomous Republic of Crimea') && ref.regions.includes('Kyiv City'));
  const net = (await env.db.query<{ regions: string[]; region_codes: string[] }>("select regions, region_codes from kam.network where client_id=$1 and name='Test Chain'", [ua.id])).rows[0]!;
  assert.deepEqual(net.regions, ['Kyiv City', 'Lviv Oblast']);
  assert.equal(net.region_codes.length, 2);
});

test('v0.10.0 (ревью P1): регионы сетей английской компании, сохранённые по-русски до 036, переводятся по коду', async () => {
  const kz = (await call(`${P}/companies`, { as: ROOT })).json.items.find((c: { code: string }) => c.code === 'SOPHARMA_KZ');
  // Как до v0.10.0: сеть с русскими названиями регионов (вставка в обход справочника, триггер кодов не находит).
  const id = (await env.db.query<{ id: string }>(
    "insert into kam.network(client_id, id, name, regions) values ($1, gen_random_uuid(), 'Legacy', array['Акмолинская область','г.Алматы','Свой регион']) returning id", [kz.id])).rows[0]!.id;
  assert.equal((await env.db.query<{ n: number }>('select cardinality(region_codes) n from kam.network where id=$1', [id])).rows[0]!.n, 0);
  await env.db.query('select kam.network_regions_to_locale($1)', [kz.id]);
  const n = (await env.db.query<{ regions: string[]; region_codes: string[] }>('select regions, region_codes from kam.network where id=$1', [id])).rows[0]!;
  assert.deepEqual(n.regions, ['Akmola Region', 'Almaty', 'Свой регион'], 'регион вне справочника остаётся как есть');
  assert.deepEqual(n.region_codes, ['110000000', '750000000']);
});
