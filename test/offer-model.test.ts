// ТЗ v0.3, этап 1: ядро настраиваемой модели предложения — без видимых изменений.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { setup, api, C, multipart, type TestEnv } from './helpers.js';
import { writeSetting } from '../src/settings.js';

let env: TestEnv;
let call: ReturnType<typeof api>;
before(async () => {
  env = await setup(); call = api(env);
  // Тесты заводят свои SKU и справочники: демо-справочник SKU и цен (заполняется при посеве) убираем.
  for (const t of ['price_list_item', 'price_list', 'sku']) await env.db.query(`delete from kam.${t} where client_id=$1`, [env.demo]);
});
after(async () => { await env.close(); });

const one = async <T>(sql: string, p: unknown[] = []) => (await env.db.query(sql, p)).rows[0] as T;
const id = async (table: string, name: string) => (await one<{ id: string }>(`select id from kam.${table} where client_id=$1 and name=$2`, [env.demo, name])).id;
const etag = async (cid: string, as: string) => (await call(`${C(env)}/campaigns/${cid}`, { as })).etag!;

async function newCampaign(year: number) {
  const r = await call(`${C(env)}/campaigns`, { as: 'anna.smirnova', body: {
    network_id: await id('network', 'Ригла'), type_id: await id('campaign_type', 'Разовая акция'),
    title: `Профиль ${randomUUID()}`, period_from: `${year}-03-01`, period_to: `${year}-03-31`,
  } });
  assert.equal(r.status, 201, r.body);
  return r.json.id as string;
}

test('v0.8.0: существующие ячейки — уровень бренда, введены в деньгах, основной вид условия', async () => {
  const r = await one<{ n: number; bad: number }>(`select count(*)::int n,
      count(*) filter (where sku_id is not null or condition_kind <> 'MAIN' or volume_input <> 'MONEY' or invest_input <> 'MONEY'
                       or qty is not null or price is not null or invest_pct is not null)::int bad
     from kam.offer_version_cell where client_id=$1`, [env.demo]);
  assert.ok(r.n > 0);
  assert.equal(r.bad, 0);
});

test('v0.8.0: кампания запоминает профиль компании при создании; смена профиля начатую кампанию не меняет', async () => {
  const a = await newCampaign(2041);
  assert.deepEqual((await one<{ p: unknown }>('select offer_profile p from kam.campaign where id=$1', [a])).p, { rows: 'BRAND', volume: 'MONEY', invest: 'MONEY' });
  await writeSetting(env.db, env.demo, 'offer_profile', { rows: 'SKU', volume: 'MONEY', invest: 'PCT' });
  try {
    const b = await newCampaign(2042);
    assert.deepEqual((await one<{ p: unknown }>('select offer_profile p from kam.campaign where id=$1', [b])).p, { rows: 'SKU', volume: 'MONEY', invest: 'PCT' });
    assert.deepEqual((await one<{ p: unknown }>('select offer_profile p from kam.campaign where id=$1', [a])).p, { rows: 'BRAND', volume: 'MONEY', invest: 'MONEY' });
  } finally {
    await env.db.query(`update kam.client_setting set settings = settings - 'offer_profile' where client_id=$1`, [env.demo]);
  }
});

test('v0.8.0: версия в деньгах сохраняется как раньше, суммы версии = суммы ячеек', async () => {
  const cid = await newCampaign(2043);
  const draft = (await call(`${C(env)}/campaigns/${cid}/versions/draft`, { as: 'anna.smirnova' })).json;
  const brand = await id('brand', 'Кардиовел');
  const cells = draft.periods.map((p: { key: string }) => ({ brand_id: brand, period_key: p.key, investment: 100_000.5, turnover: 1_000_000.25 }));
  const v = await call(`${C(env)}/campaigns/${cid}/versions`, { as: 'anna.smirnova', ifMatch: await etag(cid, 'anna.smirnova'), body: { cells, justification: 'Проверка ядра' } });
  assert.equal(v.status, 201, v.body);
  const s = await one<{ ti: string; tt: string; ci: string; ct: string }>(`select v.total_investment::text ti, v.total_turnover::text tt,
      sum(c.investment)::text ci, sum(c.turnover)::text ct
     from kam.offer_version v join kam.offer_version_cell c on c.client_id=v.client_id and c.version_id=v.id
    where v.campaign_id=$1 group by v.total_investment, v.total_turnover`, [cid]);
  assert.equal(s.ti, s.ci); assert.equal(s.tt, s.ct);
});

test('v0.8.0: база не принимает несогласованную ячейку', async () => {
  const v = await one<{ id: string; brand_id: string }>(`select c.version_id id, c.brand_id from kam.offer_version_cell c where c.client_id=$1 limit 1`, [env.demo]);
  const other = await one<{ id: string }>('select id from kam.brand where client_id=$1 and id<>$2 limit 1', [env.demo, v.brand_id]);
  const sku = randomUUID();
  await env.db.query('insert into kam.sku(client_id, id, brand_id, code, name) values ($1,$2,$3,$4,$5)', [env.demo, sku, other.id, `T-${sku.slice(0, 8)}`, `Тест ${sku}`]);
  const ins = (extra: string, vals: unknown[]) => env.db.query(
    `insert into kam.offer_version_cell(client_id, version_id, brand_id, period_key, investment, turnover${extra ? ', ' + extra : ''})
     values ($1,$2,$3,'2099-Q1',1,10${vals.map((_, i) => `,$${i + 4}`).join('')})`, [env.demo, v.id, v.brand_id, ...vals]);
  await assert.rejects(ins('volume_input', ['QTY']), /offer_cell_qty_input_chk/, 'упаковки без количества и цены');
  await assert.rejects(ins('invest_input', ['PCT']), /offer_cell_pct_input_chk/, 'процент без ставки');
  await assert.rejects(ins('invest_pct, invest_input', [120, 'PCT']), /offer_cell_pct_chk/, 'ставка больше 100 %');
  await assert.rejects(ins('sku_id', [sku]), /offer_cell_sku_fk/, 'SKU другого бренда');
  await assert.rejects(ins('condition_kind', ['MARKETING']), /offer_cell_kind_chk/, 'вид условия пока один');
  const dup = await one<{ period_key: string }>('select period_key from kam.offer_version_cell where client_id=$1 and version_id=$2 and brand_id=$3 limit 1', [env.demo, v.id, v.brand_id]);
  await assert.rejects(env.db.query(`insert into kam.offer_version_cell(client_id, version_id, brand_id, period_key, investment, turnover) values ($1,$2,$3,$4,1,10)`,
    [env.demo, v.id, v.brand_id, dup.period_key]), /offer_version_cell_uq/, 'повтор ячейки бренда');
});

// Этап 2 (v0.8.1): SKU, справочники цен, упаковки и проценты --------------------------------

async function skuSetup() {
  const brand = await id('brand', 'Кардиовел');
  const mk = async (name: string, code: string) => {
    const r = await call(`${C(env)}/skus`, { as: 'admin', body: { brand_id: brand, name, code } });
    assert.equal(r.status, 201, r.body); return r.json.id as string;
  };
  const a = await mk('Кардиовел табл. 10 мг №30', 'KV-10'), b = await mk('Кардиовел табл. 20 мг №30', 'KV-20');
  const pl = await call(`${C(env)}/price-lists`, { as: 'admin', body: { name: 'Учётные цены 2027' } });
  assert.equal(pl.status, 201, pl.body);
  return { brand, a, b, pl: pl.json.id as string };
}

test('v0.8.1: SKU — повтор кода отклоняется; профиль «упаковки» требует строк SKU и основного справочника', async () => {
  const brand = await id('brand', 'Нейроспан');
  const ok = await call(`${C(env)}/skus`, { as: 'admin', body: { brand_id: brand, name: 'Нейроспан капс. №20', code: 'NS-20' } });
  assert.equal(ok.status, 201, ok.body);
  const dup = await call(`${C(env)}/skus`, { as: 'admin', body: { brand_id: brand, name: 'Другой', code: 'ns-20' } });
  assert.equal(dup.status, 422); assert.equal(dup.json.error.code, 'SKU_DUPLICATE');
  const brandQty = await call(`${C(env)}/settings/offer-profile`, { method: 'PUT', as: 'admin', body: { rows: 'BRAND', volume: 'QTY', invest: 'PCT' } });
  assert.equal(brandQty.json.error.code, 'QTY_NEEDS_SKU');
  assert.equal((await call(`${C(env)}/skus`, { as: 'anna.smirnova' })).status, 403, 'справочник SKU — для администратора');
});

test('v0.8.1: кампания в упаковках и % — оборот = упаковки × цена справочника, инвестиции = % × оборот; цена фиксируется в версии', async () => {
  const s = await skuSetup();
  // Основной справочник — первый созданный; цены по одному из двух SKU.
  await env.db.query('insert into kam.price_list_item(client_id, price_list_id, sku_id, price) values ($1,$2,$3,158.94)', [env.demo, s.pl, s.a]);
  const prof = await call(`${C(env)}/settings/offer-profile`, { method: 'PUT', as: 'admin', body: { rows: 'SKU', volume: 'QTY', invest: 'PCT' } });
  assert.equal(prof.status, 200, prof.body);
  try {
    const cid = await newCampaign(2044);
    assert.equal((await one<{ p: string }>('select price_list_id p from kam.campaign where id=$1', [cid])).p, s.pl, 'основной справочник подставлен');
    const draft = (await call(`${C(env)}/campaigns/${cid}/versions/draft`, { as: 'anna.smirnova' })).json;
    const key = draft.periods[0].key;
    // По второму SKU цены нет — версия не сохраняется.
    const bad = await call(`${C(env)}/campaigns/${cid}/versions`, { as: 'anna.smirnova', ifMatch: await etag(cid, 'anna.smirnova'), body: {
      justification: 'Проверка', cells: [{ sku_id: s.a, period_key: key, qty: 99, invest_pct: 22 }, { sku_id: s.b, period_key: key, qty: 10, invest_pct: 22 }] } });
    assert.equal(bad.status, 422, bad.body); assert.equal(bad.json.error.code, 'PRICE_MISSING');
    assert.match(bad.json.error.message, /20 мг/);
    const v = await call(`${C(env)}/campaigns/${cid}/versions`, { as: 'anna.smirnova', ifMatch: await etag(cid, 'anna.smirnova'), body: {
      justification: 'Проверка', cells: [{ sku_id: s.a, period_key: key, qty: 99, invest_pct: 22, turnover: 1, investment: 1 }] } });
    assert.equal(v.status, 201, v.body);
    const cell = await one<{ turnover: string; investment: string; price: string; qty: string; brand_id: string; vi: string; ii: string }>(
      `select c.turnover::text, c.investment::text, c.price::text, c.qty::text, c.brand_id, c.volume_input vi, c.invest_input ii
         from kam.offer_version_cell c join kam.offer_version v on v.client_id=c.client_id and v.id=c.version_id
        where v.campaign_id=$1 and c.period_key=$2`, [cid, key]);
    assert.equal(cell.turnover, '15735.06', '99 × 158,94 — цена с сервера, присланный оборот игнорируется');
    assert.equal(cell.investment, '3461.71', '22 % от 15 735,06');
    assert.equal(cell.price, '158.94'); assert.equal(cell.qty, '99'); assert.equal(cell.brand_id, s.brand);
    assert.equal(cell.vi, 'QTY'); assert.equal(cell.ii, 'PCT');
    const ver = await one<{ p: string; ti: string }>('select price_list_id p, total_investment::text ti from kam.offer_version where campaign_id=$1', [cid]);
    assert.equal(ver.p, s.pl); assert.equal(ver.ti, '3461.71');
    // Смена цены в справочнике сохранённую версию не меняет.
    await env.db.query('update kam.price_list_item set price=200 where client_id=$1 and price_list_id=$2 and sku_id=$3', [env.demo, s.pl, s.a]);
    assert.equal((await one<{ t: string }>(`select c.turnover::text t from kam.offer_version_cell c join kam.offer_version v on v.client_id=c.client_id and v.id=c.version_id where v.campaign_id=$1 and c.period_key=$2`, [cid, key])).t, '15735.06');
  } finally {
    await env.db.query(`update kam.client_setting set settings = settings - 'offer_profile' where client_id=$1`, [env.demo]);
  }
});

test('v0.8.1: строки по брендам, оборот в деньгах, инвестиции в % — считается без SKU', async () => {
  await writeSetting(env.db, env.demo, 'offer_profile', { rows: 'BRAND', volume: 'MONEY', invest: 'PCT' });
  try {
    const cid = await newCampaign(2045);
    const brand = await id('brand', 'Нейроспан');
    const draft = (await call(`${C(env)}/campaigns/${cid}/versions/draft`, { as: 'anna.smirnova' })).json;
    assert.deepEqual(draft.profile, { rows: 'BRAND', volume: 'MONEY', invest: 'PCT' });
    const key = draft.periods[0].key;
    const v = await call(`${C(env)}/campaigns/${cid}/versions`, { as: 'anna.smirnova', ifMatch: await etag(cid, 'anna.smirnova'), body: {
      justification: 'Проверка', cells: [{ brand_id: brand, period_key: key, turnover: 1000000, invest_pct: 12.5 }] } });
    assert.equal(v.status, 201, v.body);
    const cell = await one<{ investment: string; sku: string | null; pct: string }>(
      `select c.investment::text, c.sku_id sku, c.invest_pct::text pct from kam.offer_version_cell c join kam.offer_version v on v.client_id=c.client_id and v.id=c.version_id where v.campaign_id=$1`, [cid]);
    assert.equal(cell.investment, '125000.00'); assert.equal(cell.sku, null); assert.equal(Number(cell.pct), 12.5);
    const card = (await call(`${C(env)}/campaigns/${cid}`, { as: 'anna.smirnova' })).json;
    assert.deepEqual(card.offer_profile, { rows: 'BRAND', volume: 'MONEY', invest: 'PCT' });
    assert.equal(card.price_list, null);
  } finally {
    await env.db.query(`update kam.client_setting set settings = settings - 'offer_profile' where client_id=$1`, [env.demo]);
  }
});

test('v0.8.1: справочник цен меняется только новой версией — с записью в историю и пометкой «не основной»', async () => {
  const brand = await id('brand', 'Нейроспан');
  const sku = (await call(`${C(env)}/skus`, { as: 'admin', body: { brand_id: brand, name: 'Нейроспан капс. №60', code: 'NS-60' } })).json.id as string;
  // Основной справочник уже есть (первый созданный); второй — не основной, цена только в нём.
  const pl2 = (await call(`${C(env)}/price-lists`, { as: 'admin', body: { name: 'Цены для сетей-партнёров' } })).json.id as string;
  await env.db.query('insert into kam.price_list_item(client_id, price_list_id, sku_id, price) values ($1,$2,$3,100)', [env.demo, pl2, sku]);
  await writeSetting(env.db, env.demo, 'offer_profile', { rows: 'SKU', volume: 'QTY', invest: 'PCT' });
  try {
    const cid = await newCampaign(2046);
    const mainId = (await one<{ p: string }>('select price_list_id p from kam.campaign where id=$1', [cid])).p;
    assert.notEqual(mainId, pl2);
    const preview = (await call(`${C(env)}/campaigns/${cid}/versions/draft?price_list_id=${pl2}`, { as: 'anna.smirnova' })).json;
    assert.equal(preview.price_list.id, pl2); assert.equal(preview.campaign_price_list_id, mainId);
    assert.equal(preview.skus.find((x: { id: string }) => x.id === sku).price, 100, 'цены другого справочника в предпросмотре');
    assert.equal((await one<{ p: string }>('select price_list_id p from kam.campaign where id=$1', [cid])).p, mainId, 'предпросмотр справочник не меняет');
    const key = preview.periods[0].key;
    const v = await call(`${C(env)}/campaigns/${cid}/versions`, { as: 'anna.smirnova', ifMatch: await etag(cid, 'anna.smirnova'), body: {
      justification: 'Цены партнёров', price_list_id: pl2, cells: [{ sku_id: sku, period_key: key, qty: 10, invest_pct: 10 }] } });
    assert.equal(v.status, 201, v.body);
    const card = (await call(`${C(env)}/campaigns/${cid}`, { as: 'anna.smirnova' })).json;
    assert.equal(card.price_list.id, pl2); assert.equal(card.price_list.is_main, false);
    const ev = card.events.find((e: { kind: string }) => e.kind === 'PRICE_LIST_CHANGED');
    assert.ok(ev, 'смена справочника в истории'); assert.equal(ev.payload.to, 'Цены для сетей-партнёров'); assert.equal(ev.payload.to_main, false);
    assert.equal((await one<{ t: string }>(`select c.turnover::text t from kam.offer_version_cell c join kam.offer_version v on v.client_id=c.client_id and v.id=c.version_id where v.campaign_id=$1`, [cid])).t, '1000.00');
  } finally {
    await env.db.query(`update kam.client_setting set settings = settings - 'offer_profile' where client_id=$1`, [env.demo]);
  }
});

test('v0.8.1: шаблон Excel по профилю — упаковки и процент по SKU; цена для сведения; шаблон при другой структуре условий отклоняется', async () => {
  await writeSetting(env.db, env.demo, 'offer_profile', { rows: 'SKU', volume: 'QTY', invest: 'PCT' });
  try {
    const cid = await newCampaign(2047);
    const auth = { authorization: `Bearer ${env.tokens['anna.smirnova']}` };
    const tpl = await env.app.inject({ method: 'GET', url: `${C(env)}/campaigns/${cid}/versions/template.xlsx`, headers: auth });
    assert.equal(tpl.statusCode, 200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(tpl.rawPayload as unknown as ArrayBuffer);
    const ws = wb.getWorksheet('Позиции')!;
    assert.equal(ws.getRow(1).getCell(1).value, 'profile:SKU:QTY:PCT');
    const keys = (ws.getRow(1).values as unknown[]).slice(1);
    const volCol = keys.indexOf('vol:2047-M03') + 1, pctCol = keys.indexOf('pct') + 1;
    assert.ok(volCol > 0 && pctCol > 0, String(keys));
    let target = 0;
    ws.eachRow((row, r) => { if (r > 2 && row.getCell(4).value === 'KV-10') target = r; });
    assert.ok(target, 'строка SKU по коду');
    assert.equal(ws.getRow(target).getCell(5).value, 200, 'цена основного справочника для сведения');
    ws.getRow(target).getCell(volCol).value = 50;
    ws.getRow(target).getCell(pctCol).value = 10;
    const mp = multipart({}, { name: 't.xlsx', content: Buffer.from(await wb.xlsx.writeBuffer()) });
    const parsed = await env.app.inject({ method: 'POST', url: `${C(env)}/campaigns/${cid}/versions/parse`, headers: { ...mp.headers, ...auth }, payload: mp.payload });
    assert.equal(parsed.statusCode, 200, parsed.body);
    assert.deepEqual(parsed.json().issues, []);
    const sku = (await one<{ id: string }>("select id from kam.sku where client_id=$1 and code='KV-10'", [env.demo])).id;
    assert.deepEqual(parsed.json().cells, [{ row_id: sku, period_key: '2047-M03', volume: 50, investment: null, invest_pct: 10 }]);
    // Дробные упаковки — ошибка по ячейке.
    ws.getRow(target).getCell(volCol).value = 5.5;
    const mp2 = multipart({}, { name: 't.xlsx', content: Buffer.from(await wb.xlsx.writeBuffer()) });
    const bad = (await env.app.inject({ method: 'POST', url: `${C(env)}/campaigns/${cid}/versions/parse`, headers: { ...mp2.headers, ...auth }, payload: mp2.payload })).json();
    assert.match(bad.issues[0].message, /целое число/);
    // Шаблон, скачанный при другой структуре условий, не принимается.
    ws.getRow(1).getCell(1).value = 'profile:BRAND:MONEY:PCT';
    const mp3 = multipart({}, { name: 't.xlsx', content: Buffer.from(await wb.xlsx.writeBuffer()) });
    const other = (await env.app.inject({ method: 'POST', url: `${C(env)}/campaigns/${cid}/versions/parse`, headers: { ...mp3.headers, ...auth }, payload: mp3.payload })).json();
    assert.match(other.issues[0].message, /другой структуре условий/);
  } finally {
    await env.db.query(`update kam.client_setting set settings = settings - 'offer_profile' where client_id=$1`, [env.demo]);
  }
});

test('v0.8.1: прошлый год по SKU — упаковки и деньги; строки брендов — сумма SKU; факт SKU в черновике', async () => {
  const sku = await one<{ id: string; brand_id: string }>("select id, brand_id from kam.sku where client_id=$1 and code='KV-10'", [env.demo]);
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Прошлый год по SKU');
  ws.addRow(['Сеть', 'Бренд', 'SKU', 'Код', 'Год', 'Квартал', 'План, уп.', 'Факт, уп.', 'План инвестиций, ₽', 'Факт инвестиций, ₽', 'План оборота, ₽', 'Факт оборота, ₽']);
  ws.addRow(['Ригла', 'Кардиовел', '', 'KV-10', 2047, 1, 1000, 900, 10000, 9000, 200000, 180000]);
  ws.addRow(['Ригла', 'Кардиовел', 'Кардиовел табл. 20 мг №30', '', 2047, 1, null, null, 5000, 5000, 100000, 90000]);
  const mp = multipart({ year: '2047' }, { name: 'p.xlsx', content: Buffer.from(await wb.xlsx.writeBuffer()) });
  const r = await env.app.inject({ method: 'POST', url: `${C(env)}/prior-periods/import`, headers: { ...mp.headers, authorization: `Bearer ${env.tokens.admin}` }, payload: mp.payload });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().sku_rows, 2);
  const brand = await one<{ fi: string; ft: string }>(
    `select fact_investment::text fi, fact_turnover::text ft from kam.prior_period where client_id=$1 and brand_id=$2 and year=2047 and quarter=1`, [env.demo, sku.brand_id]);
  assert.equal(brand.fi, '14000.00'); assert.equal(brand.ft, '270000.00');
  await writeSetting(env.db, env.demo, 'offer_profile', { rows: 'SKU', volume: 'QTY', invest: 'PCT' });
  try {
    const cid = await newCampaign(2048);
    const draft = (await call(`${C(env)}/campaigns/${cid}/versions/draft`, { as: 'anna.smirnova' })).json;
    const p = draft.prior_sku[sku.id];
    // Кампания на март берёт из I квартала прошлого года долю по дням — 31 из 90 (v0.10.2), а не весь квартал.
    assert.equal(p.fact_qty, 310); assert.equal(p.execution_qty_pct, 90); assert.equal(p.fact_turnover, 62000);
    // Загрузка по брендам заменяет и строки SKU года.
    const wb2 = new ExcelJS.Workbook();
    const w2 = wb2.addWorksheet('Данные прошлого года');
    w2.addRow(['Сеть', 'Бренд', 'Год', 'Квартал', 'План инвестиций, ₽', 'Факт инвестиций, ₽', 'План оборота, ₽', 'Факт оборота, ₽']);
    w2.addRow(['Ригла', 'Кардиовел', 2047, 1, 1, 1, 1, 1]);
    const mp2 = multipart({ year: '2047' }, { name: 'p.xlsx', content: Buffer.from(await wb2.xlsx.writeBuffer()) });
    assert.equal((await env.app.inject({ method: 'POST', url: `${C(env)}/prior-periods/import`, headers: { ...mp2.headers, authorization: `Bearer ${env.tokens.admin}` }, payload: mp2.payload })).statusCode, 200);
    assert.equal((await one<{ n: number }>('select count(*)::int n from kam.prior_period_sku where client_id=$1 and year=2047', [env.demo])).n, 0);
  } finally {
    await env.db.query(`update kam.client_setting set settings = settings - 'offer_profile' where client_id=$1`, [env.demo]);
  }
});

test('v0.9.3: факт прошлого года по SKU по кварталам — у строк SKU и у «Нет в предложении»', async () => {
  const brand = await id('brand', 'Кардиовел');
  const a = (await call(`${C(env)}/skus`, { as: 'admin', body: { brand_id: brand, name: 'Кардиовел табл. 5 мг №28', code: 'KV-Q5' } })).json.id as string;
  const b = (await call(`${C(env)}/skus`, { as: 'admin', body: { brand_id: brand, name: 'Кардиовел табл. 40 мг №28', code: 'KV-Q40' } })).json.id as string;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Прошлый год по SKU');
  ws.addRow(['Сеть', 'Бренд', 'SKU', 'Код', 'Год', 'Квартал', 'План, уп.', 'Факт, уп.', 'План инвестиций, ₽', 'Факт инвестиций, ₽', 'План оборота, ₽', 'Факт оборота, ₽']);
  ws.addRow(['Ригла', 'Кардиовел', '', 'KV-Q5', 2050, 1, 100, 80, 1000, 900, 20000, 16000]);
  ws.addRow(['Ригла', 'Кардиовел', '', 'KV-Q5', 2050, 2, 100, 120, 1000, 1100, 20000, 24000]);
  ws.addRow(['Ригла', 'Кардиовел', '', 'KV-Q40', 2050, 2, 10, 7, 300, 250, 5000, 3500]);
  const mp = multipart({ year: '2050' }, { name: 'p.xlsx', content: Buffer.from(await wb.xlsx.writeBuffer()) });
  const imp = await env.app.inject({ method: 'POST', url: `${C(env)}/prior-periods/import`, headers: { ...mp.headers, authorization: `Bearer ${env.tokens.admin}` }, payload: mp.payload });
  assert.equal(imp.statusCode, 200, imp.body);
  await writeSetting(env.db, env.demo, 'offer_profile', { rows: 'SKU', volume: 'MONEY', invest: 'MONEY' });
  try {
    const r = await call(`${C(env)}/campaigns`, { as: 'anna.smirnova', body: {
      network_id: await id('network', 'Ригла'), type_id: await id('campaign_type', 'Годовые условия'),
      title: `Кварталы SKU ${randomUUID()}`, period_from: '2051-01-01', period_to: '2051-06-30' } });
    assert.equal(r.status, 201, r.body);
    const cid = r.json.id as string;
    const draft = (await call(`${C(env)}/campaigns/${cid}/versions/draft`, { as: 'anna.smirnova' })).json;
    assert.deepEqual(draft.periods.map((p: { key: string }) => p.key), ['2051-Q1', '2051-Q2']);
    const v = await call(`${C(env)}/campaigns/${cid}/versions`, { as: 'anna.smirnova', ifMatch: await etag(cid, 'anna.smirnova'), body: {
      justification: 'Проверка', cells: draft.periods.map((p: { key: string }) => ({ sku_id: a, period_key: p.key, investment: 1000, turnover: 20000 })) } });
    assert.equal(v.status, 201, v.body);
    const view = (await call(`${C(env)}/campaigns/${cid}/versions/current`, { as: 'anna.smirnova' })).json;
    const row = view.brands.find((x: { brand_id: string }) => x.brand_id === brand);
    const sku = row.skus.find((x: { sku_id: string }) => x.sku_id === a);
    assert.equal(sku.period_prior['2051-Q1'].fact_qty, 80, 'I кв. 2050 под I кв. 2051');
    assert.equal(sku.period_prior['2051-Q1'].fact_investment, 900);
    assert.equal(sku.period_prior['2051-Q2'].fact_turnover, 24000);
    assert.equal(sku.prior.fact_qty, 200, 'итог за период — как раньше');
    // SKU с фактом, которого нет в версии: по кварталам — только там, где был факт.
    assert.equal(row.missing_skus.period_prior['2051-Q1'], null);
    assert.equal(row.missing_skus.period_prior['2051-Q2'].fact_qty, 7);
    // Бренд по кварталам — сумма SKU (данные прошлого года по брендам — сумма загруженных SKU).
    assert.equal(row.period_prior['2051-Q2'].fact_investment, 1350);
  } finally {
    await env.db.query(`update kam.client_setting set settings = settings - 'offer_profile' where client_id=$1`, [env.demo]);
  }
});
