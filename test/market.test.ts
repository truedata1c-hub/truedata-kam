// Паспорт сети (24.12.2026): загрузка рынка, видимость, «Потенциал роста», демо в разных странах, языках и валютах.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { C, api, setup, type TestEnv } from './helpers.js';
import { fillDemo, resetDemoData } from '../src/demo.js';
import { withTx } from '../src/db.js';
import { UNDERWEIGHT } from '../src/planning.js';

let env: TestEnv; let call: ReturnType<typeof api>;
const KAM = 'anna.smirnova', HEAD = 'elena.sokolova';
type Any = any; // eslint-disable-line
before(async () => { env = await setup(); call = api(env); await call(`${C(env)}/settings/planning`, { method: 'PUT', as: 'admin', body: { enabled: true, imbalance_pct: 10 } }); });
after(async () => { await env.close(); });

async function book(year: number, edit?: (wb: ExcelJS.Workbook) => void) {
  const res = await env.app.inject({ method: 'GET', url: `${C(env)}/network-market/template.xlsx?year=${year}`, headers: { authorization: `Bearer ${await env.login('admin')}` } });
  assert.equal(res.statusCode, 200, res.body.slice(0, 200));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(res.rawPayload as unknown as ArrayBuffer);
  edit?.(wb);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
async function upload(buf: Buffer, year: number, source: string | null, as = 'admin') {
  const b = 'X' + randomUUID(), f = (n: string, v: string) => `--${b}\r\ncontent-disposition: form-data; name="${n}"\r\n\r\n${v}\r\n`;
  const payload = Buffer.concat([Buffer.from(f('year', String(year)) + (source === null ? '' : f('source', source)) + `--${b}\r\ncontent-disposition: form-data; name="file"; filename="m.xlsx"\r\ncontent-type: application/octet-stream\r\n\r\n`), buf, Buffer.from(`\r\n--${b}--\r\n`)]);
  return env.app.inject({ method: 'POST', url: `${C(env)}/network-market/import`, payload, headers: { authorization: `Bearer ${await env.login(as)}`, 'content-type': `multipart/form-data; boundary=${b}`, 'idempotency-key': randomUUID(), 'x-kam-request': '1' } });
}

test('демо: паспорт у каждой сети, источник назван условным, доли не больше 100 %', async () => {
  const s = (await call(`${C(env)}/network-market`, { as: 'admin' })).json;
  assert.equal(s.networks.length, s.networks_total);
  assert.match(s.source, /Условные данные/);
  assert.ok(s.networks.reduce((a: number, n: Any) => a + n.share_pct, 0) < 100);
  const by = new Map<string, number>();
  for (const n of s.networks) for (const c of n.categories) by.set(c.category, (by.get(c.category) ?? 0) + c.share_pct);
  assert.equal(by.size, 8);
  for (const [c, x] of by) assert.ok(x < 100, `${c}: ${x}`);
  assert.ok(s.brands.every((b: Any) => b.category));
});

test('«Потенциал роста»: доля в обороте отстаёт от доли рынка среди видимых сетей', async () => {
  for (const as of [KAM, HEAD]) {
    const p = (await call(`${C(env)}/planning?year=2027`, { as })).json;
    assert.ok(Math.abs(p.items.reduce((a: number, i: Any) => a + i.market_scope_pct, 0) - 100) < 1);
    assert.ok(p.items.some((i: Any) => i.signals.includes('UNDERWEIGHT')), as);
    for (const i of p.items) {
      const k = i.turnover_scope_pct / i.market_scope_pct;
      if (Math.abs(k - UNDERWEIGHT) > 0.02) assert.equal(i.signals.includes('UNDERWEIGHT'), k < UNDERWEIGHT, i.name);
    }
  }
});

test('«О сети»: категории связаны с нашими брендами; без рынка блок работает как раньше', async () => {
  const p = (await call(`${C(env)}/planning?year=2027`, { as: KAM })).json, id = p.items.find((i: Any) => i.signals.includes('UNDERWEIGHT')).network_id, url = `${C(env)}/networks/${id}/profile?year=2027`;
  const pr = (await call(url, { as: KAM })).json;
  for (const c of pr.market.categories) {
    assert.equal(c.strong, c.share_pct >= pr.market.share_pct * 1.2);
    for (const b of c.brands) assert.equal(b.mix_pct, pr.portfolio.find((x: Any) => x.brand_id === b.brand_id)?.mix_pct ?? null);
  }
  assert.ok(pr.market.categories.some((c: Any) => c.strong && c.brands.some((b: Any) => b.mix_pct === null)), 'в демо видно: сеть сильна, а нашего бренда нет');
  assert.deepEqual(pr.market.categories.find((c: Any) => c.category === 'Антибиотики').brands, []);
  assert.equal((await call(`${C(env)}/networks/${id}/profile?year=2026`, { as: KAM })).json.market, null, 'рынок 2026 года не показывается в условиях на 2026');
});

test('загрузка: шаблон с данными принимается обратно, проценты Excel понимаются, год заменяется', async () => {
  const before = (await call(`${C(env)}/network-market?year=2026`, { as: 'admin' })).json;
  assert.equal((await upload(await book(2026), 2026, 'Агентство, 2026')).statusCode, 200);
  const same = (await call(`${C(env)}/network-market?year=2026`, { as: 'admin' })).json;
  assert.deepEqual(same.networks, before.networks); assert.equal(same.source, 'Агентство, 2026'); assert.deepEqual(same.brands, before.brands);
  const r = await upload(await book(2025, (wb) => { const ws = wb.worksheets[0]!; ws.getCell('B2').value = 120; ws.getCell('C2').value = 0.114; ws.getCell('C2').numFmt = '0.0%'; ws.getCell('C3').value = '7,5 %'; }), 2025, 'Агентство');
  assert.equal(r.statusCode, 200, r.body);
  const y25 = (await call(`${C(env)}/network-market?year=2025`, { as: 'admin' })).json;
  assert.deepEqual(y25.networks.map((n: Any) => n.share_pct), [11.4, 7.5], 'пустые строки шаблона не сохраняются');
});

test('загрузка: ошибки по строкам, данные не меняются; источник обязателен; только администратор', async () => {
  const snap = async () => JSON.stringify((await call(`${C(env)}/network-market?year=2026`, { as: 'admin' })).json);
  const was = await snap();
  assert.equal((await upload(await book(2026), 2026, null)).statusCode, 422);
  assert.equal((await upload(await book(2026), 2026, 'x', KAM)).statusCode, 403);
  assert.equal((await call(`${C(env)}/network-market`, { as: KAM })).status, 403);
  const bad = await upload(await book(2026, (wb) => { const ws = wb.worksheets[0]!; ws.getCell('A2').value = 'Нет такой'; ws.getCell('C3').value = 140; ws.getCell('B4').value = 1.5; }), 2026, 'x');
  assert.equal(bad.statusCode, 422);
  assert.equal(bad.json().error.details.issues.length, 3, bad.body);
  const sum = await upload(await book(2026, (wb) => { const ws = wb.worksheets[1]!; ws.eachRow((row, r) => { if (r > 1) row.getCell(3).value = 40; }); }), 2026, 'x');
  assert.match(sum.body, /больше 100/);
  assert.equal(await snap(), was);
});

test('демо в любой стране, языке и валюте: планирование и паспорт на языке компании', async () => {
  for (const [country, currency, locale] of [['RU', 'RUB', 'en'], ['RU', 'EUR', 'ru'], ['KZ', 'KZT', 'ru'], ['KZ', 'USD', 'en'], ['UA', 'UAH', 'ru'], ['UA', 'EUR', 'en']] as const) {
    const id = randomUUID(), name = `${country}-${currency}-${locale}`;
    await env.db.query("insert into kam.client(id, code, name, demo, country, currency, login_mode, locale) values ($1,$2,$2,true,$3,$4,'PLATFORM_AND_PASSWORD',$5)", [id, name.replace(/-/g, '_').toUpperCase(), country, currency, locale]);
    await env.db.query('insert into kam.client_setting(client_id, settings) values ($1,$2) on conflict (client_id) do update set settings=excluded.settings', [id, { planning: { enabled: true, imbalance_pct: 10 } }]);
    const fill = () => withTx(env.db, (tx) => fillDemo(tx, id, { market: country, currency, today: '2026-12-24', domain: `${name.toLowerCase()}.test`, password: 'correct-horse-battery' }));
    await fill();
    await withTx(env.db, async (tx) => { await resetDemoData(tx, id); });
    assert.equal((await env.db.query('select 1 from kam.network_market where client_id=$1', [id])).rowCount, 0, 'сброс убирает рынок');
    await fill();
    const cfo = { RU: 'igor.vasiliev', KZ: 'asel.nurzhanova', UA: 'viktoriia.savchenko' }[country] + `@${name.toLowerCase()}.test`;
    const p = await call(`${C(env, id)}/planning?year=2027`, { as: cfo });
    assert.equal(p.status, 200, `${name} ${p.body}`);
    for (const s of ['UNDERWEIGHT', 'NO_RETURN']) assert.ok(p.json.items.some((i: Any) => i.signals.includes(s)), `${name}: ${s}`);
    assert.ok(p.json.totals.without_campaign > 0, `${name}: есть сеть без кампании`);
    for (const o of new Set(p.json.items.map((i: Any) => i.owner.id))) {
      // Пример «Потенциала роста» есть у каждого КАМа, а не только в списке по всей компании: доли считаются среди его сетей.
      const own = p.json.items.filter((i: Any) => i.owner.id === o), t = own.reduce((a: number, i: Any) => a + i.turnover, 0), m = own.reduce((a: number, i: Any) => a + i.market_share_pct, 0);
      assert.ok(own.length < 2 || own.some((i: Any) => i.turnover / t <= (i.market_share_pct / m) * UNDERWEIGHT), `${name}: КАМ ${own[0].owner.name}`);
    }
    const pr = (await call(`${C(env, id)}/networks/${p.json.items[0].network_id}/profile?year=2027`, { as: cfo })).json;
    assert.ok(pr.market.categories.length === 8 && pr.years.length === 2 && pr.years.every((y: Any) => y.turnover > 0), name);
    if (locale === 'en') assert.equal(JSON.stringify([p.json, pr]).match(/[^"]*[А-Яа-яЁё][^"]*/)?.[0], undefined, name);
    else assert.match(pr.market.source, /Условные/);
    if (locale === 'en') {
      // Весь демо-набор, а не только планирование: сети, юрлица, сотрудники, контакты, кампании, переписка, маршруты.
      for (const q of ['select name v from kam.network', 'select unnest(regions) v from kam.network', 'select name v from kam.legal_entity', 'select display_name v from kam.employee_profile', 'select name v from kam.network_contact', 'select title v from kam.campaign',
        'select name v from kam.brand', 'select name v from kam.sku', 'select name v from kam.campaign_type', 'select name v from kam.business_role', 'select name v from kam.route_template', 'select body v from kam.campaign_comment', 'select category v from kam.brand']) {
        const { rows } = await env.db.query<{ v: string }>(`select v from (${q} where client_id=$1) x where v ~ '[А-Яа-яЁё]' limit 3`, [id]);
        assert.deepEqual(rows.map((x) => x.v), [], `${name}: ${q}`);
      }
    }
  }
});
