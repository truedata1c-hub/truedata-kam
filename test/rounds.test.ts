// ТЗ v0.3, этап 3: чьё предложение в версии, пометка «Согласуется ответ сети», сравнение версий и выгрузка.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { randomUUID } from 'node:crypto';
import { setup, api, C, type TestEnv } from './helpers.js';

let env: TestEnv;
let call: ReturnType<typeof api>;
before(async () => { env = await setup(); call = api(env); });
after(async () => { await env.close(); });

const one = async <T>(sql: string, p: unknown[] = []) => (await env.db.query(sql, p)).rows[0] as T;
const id = async (table: string, name: string) => (await one<{ id: string }>(`select id from kam.${table} where client_id=$1 and name=$2`, [env.demo, name])).id;
const etag = async (cid: string, as: string) => (await call(`${C(env)}/campaigns/${cid}`, { as })).etag!;

test('v0.8.2: версия «ответ сети» — признак версии, сравнение версий по порядку, пометка в уведомлении согласующему', async () => {
  const r = await call(`${C(env)}/campaigns`, { as: 'anna.smirnova', body: {
    network_id: await id('network', 'Ригла'), type_id: await id('campaign_type', 'Разовая акция'),
    title: `Раунды ${randomUUID()}`, period_from: '2049-03-01', period_to: '2049-03-31' } });
  assert.equal(r.status, 201, r.body);
  const cid = r.json.id as string;
  const brand = await id('brand', 'Кардиовел');
  const key = (await call(`${C(env)}/campaigns/${cid}/versions/draft`, { as: 'anna.smirnova' })).json.periods[0].key;
  const save = async (side: string | undefined, inv: number, turn: number) => call(`${C(env)}/campaigns/${cid}/versions`, { as: 'anna.smirnova', ifMatch: await etag(cid, 'anna.smirnova'),
    body: { justification: 'Раунд', side, cells: [{ brand_id: brand, period_key: key, investment: inv, turnover: turn }] } });
  assert.equal((await save(undefined, 100000, 1000000)).status, 201);
  assert.equal((await save('NETWORK', 150000, 900000)).status, 201);
  const bad = await save('THEIRS', 1, 1);
  assert.equal(bad.status, 422); assert.equal(bad.json.error.field, 'side');
  const list = (await call(`${C(env)}/campaigns/${cid}/versions`, { as: 'anna.smirnova' })).json.items;
  assert.deepEqual(list.map((v: { number: number; side: string }) => [v.number, v.side]), [[2, 'NETWORK'], [1, 'OUR']]);
  const cmp = (await call(`${C(env)}/campaigns/${cid}/versions/compare`, { as: 'anna.smirnova' })).json;
  assert.deepEqual(cmp.versions.map((v: { side: string }) => v.side), ['OUR', 'NETWORK']);
  const row = cmp.brands.find((b: { brand_id: string }) => b.brand_id === brand);
  assert.equal(row.versions['1'].investment, 100000); assert.equal(row.versions['2'].invest_pct, 16.67);
  assert.equal(cmp.versions[1].total.roi, 6);
  const x = await env.app.inject({ method: 'GET', url: `${C(env)}/campaigns/${cid}/versions/compare.xlsx`, headers: { authorization: `Bearer ${env.tokens['anna.smirnova']}` } });
  assert.equal(x.statusCode, 200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(x.rawPayload as unknown as ArrayBuffer);
  const ws = wb.getWorksheet('Сравнение версий')!;
  assert.match(String(ws.getRow(1).getCell(5).value), /v1 · наше/);
  // Ответ сети отправляется на согласование наравне с нашим; согласующий видит пометку.
  const sub = await call(`${C(env)}/campaigns/${cid}/approval/submit`, { as: 'anna.smirnova', ifMatch: await etag(cid, 'anna.smirnova'), body: {} });
  assert.equal(sub.status, 201, sub.body);
  const note = await one<{ body: string }>(`select body from kam.notification where client_id=$1 and campaign_id=$2 and kind='STEP_ASSIGNED' order by created_at desc limit 1`, [env.demo, cid]);
  assert.match(note.body, /Согласуется ответ сети/);
  const ap = (await call(`${C(env)}/campaigns/${cid}/approval`, { as: 'anna.smirnova' })).json;
  assert.equal(ap.rounds[0].version_side, 'NETWORK');
  // Аналитика «сколько уступили»: первое наше (v1) против согласованной (v2, ответ сети).
  await env.db.query("update kam.approval set status='APPROVED' where client_id=$1 and campaign_id=$2", [env.demo, cid]);
  const an = (await call(`${C(env)}/analytics`, { as: 'olga.morozova', query: { year: '2049' } })).json;
  const net = an.concessions.by_network.find((x: { name: string }) => x.name === 'Ригла');
  assert.equal(net.campaigns, 1);
  assert.equal(net.first_investment, 100000); assert.equal(net.approved_investment, 150000);
  assert.equal(net.investment_change_pct, 50); assert.equal(net.first_invest_pct, 10); assert.equal(net.approved_invest_pct, 16.67);
});

test('v0.8.2: демо, наполненное до v0.8.1, получает SKU и «Учётные цены» при запуске; повтор ничего не делает', async () => {
  const { ensureDemoSkusAll } = await import('../src/demo.js');
  for (const t of ['price_list_item', 'price_list', 'sku']) await env.db.query(`delete from kam.${t} where client_id=$1`, [env.demo]);
  assert.ok(await ensureDemoSkusAll(env.db) >= 1);
  const r = await one<{ skus: number; main: number; items: number }>(
    `select (select count(*)::int from kam.sku where client_id=$1) skus, (select count(*)::int from kam.price_list where client_id=$1 and is_main) main,
            (select count(*)::int from kam.price_list_item where client_id=$1) items`, [env.demo]);
  assert.ok(r.skus >= 10); assert.equal(r.main, 1); assert.equal(r.items, r.skus);
  const before = r.skus;
  await ensureDemoSkusAll(env.db);
  assert.equal((await one<{ n: number }>('select count(*)::int n from kam.sku where client_id=$1', [env.demo])).n, before);
  assert.deepEqual((await one<{ p: unknown }>(`select settings->'offer_profile' p from kam.client_setting where client_id=$1`, [env.demo]))?.p ?? null, null, 'модель не меняется');
});
