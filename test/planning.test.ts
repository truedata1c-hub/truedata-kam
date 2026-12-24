// Планирование (24.12.2026): расчёт, видимость, включатель, цель кампании.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { C, api, setup, type TestEnv } from './helpers.js';
import { increment } from '../src/planning.js';

let env: TestEnv; let call: ReturnType<typeof api>;
const ADMIN = 'admin', KAM = 'anna.smirnova', HEAD = 'elena.sokolova', BRAND = 'ksenia.orlova';
before(async () => { env = await setup(); call = api(env); });
after(async () => { await env.close(); });
const on = (enabled: boolean, imbalance_pct = 10) => call(`${C(env)}/settings/planning`, { method: 'PUT', as: ADMIN, body: { enabled, imbalance_pct } });

test('отдача прироста: только при заметном росте инвестиций', () => {
  assert.equal(increment(120, 1300, 100, 1000), 15);
  assert.equal(increment(120, 900, 100, 1000), -5);
  assert.equal(increment(100.5, 1300, 100, 1000), null, 'рост меньше 1 % — не делим на почти ноль');
  assert.equal(increment(90, 1300, 100, 1000), null);
  assert.equal(increment(90, 1300, 0, 0), null);
});

test('по умолчанию выключено: страницы и пункта меню нет, модуль работает как раньше', async () => {
  assert.equal((await call(`${C(env)}/reference`, { as: KAM })).json.planning, false);
  assert.equal((await call(`${C(env)}/planning?year=2027`, { as: KAM })).status, 404);
  assert.equal((await call(`${C(env)}/settings/planning`, { method: 'PUT', as: KAM, body: { enabled: true } })).status, 403);
  assert.equal((await on(true, 0)).status, 422);
  assert.equal((await on(true)).status, 200);
  assert.equal((await call(`${C(env)}/reference`, { as: KAM })).json.planning, true);
});

test('КАМ видит свои сети; доли — среди них, а не по компании', async () => {
  const kam = (await call(`${C(env)}/planning?year=2027`, { as: KAM })).json, head = (await call(`${C(env)}/planning?year=2027`, { as: HEAD })).json;
  assert.ok(kam.items.length > 0 && head.items.length > kam.items.length);
  assert.ok(kam.items.every((i: { owner: { name: string } }) => i.owner.name === 'Анна Смирнова'));
  const total = kam.items.reduce((a: number, i: { share_turnover_pct: number }) => a + i.share_turnover_pct, 0);
  assert.ok(Math.abs(total - 100) < 1, `доли КАМа: ${total}`);
  const alien = head.items.find((i: { network_id: string }) => !kam.items.some((k: { network_id: string }) => k.network_id === i.network_id));
  assert.equal((await call(`${C(env)}/networks/${alien.network_id}/profile?year=2027`, { as: KAM })).status, 404);
  assert.equal((await call(`${C(env)}/networks/${kam.items[0].network_id}/profile?year=2027`, { as: KAM })).status, 200);
});

test('цифры сходятся с фактом; сигналы следуют порогам', async () => {
  const p = (await call(`${C(env)}/planning?year=2027`, { as: HEAD })).json;
  for (const i of p.items.slice(0, 5)) {
    const f = (await env.db.query<{ y: number; t: number; i: number }>('select year y, sum(fact_turnover)::float8 t, sum(fact_investment)::float8 i from kam.prior_period where client_id=$1 and network_id=$2 group by year', [env.demo, i.network_id])).rows;
    const now = f.find((x) => x.y === 2026)!, was = f.find((x) => x.y === 2025)!;
    assert.equal(i.turnover, now.t); assert.equal(i.investment, now.i);
    assert.equal(i.increment, increment(now.i, now.t, was.i, was.t));
  }
  for (const i of p.items) {
    assert.equal(i.signals.includes('EXECUTION'), i.execution_pct !== null && i.execution_pct < 90, i.name);
    if (i.signals.includes('NO_RETURN')) assert.ok(i.increment <= 0);
    assert.ok(i.signals.length > 0);
  }
  assert.ok(p.items.some((i: { signals: string[] }) => i.signals.includes('NO_RETURN')), 'в демо есть сеть без отдачи');
});

test('неполный год сравнивается по общим кварталам', async () => {
  const c = await env.db.connect();
  try { await c.query('create temp table keep as select * from kam.prior_period where client_id=$1 and year=2026 and quarter=4', [env.demo]);
    await c.query('delete from kam.prior_period where client_id=$1 and year=2026 and quarter=4', [env.demo]);
    const p = (await call(`${C(env)}/planning?year=2027`, { as: HEAD })).json;
    assert.deepEqual(p.quarters, [1, 2, 3]); assert.deepEqual(p.compare_quarters, [1, 2, 3]);
    assert.ok(p.items.every((i: { growth_pct: number | null }) => i.growth_pct === null || i.growth_pct > -20), 'нет ложного падения на четверть');
  } finally { await c.query('insert into kam.prior_period select * from keep'); await c.query('drop table keep'); c.release(); }
});

test('пробел портфеля: бренд большинства сетей, которого в сети нет; чужих сумм в ответе нет', async () => {
  const p = (await call(`${C(env)}/planning?year=2027`, { as: HEAD })).json;
  const i = p.items.find((x: { gaps: string[] }) => x.gaps.length);
  assert.ok(i, 'в демо есть пробелы');
  const pr = (await call(`${C(env)}/networks/${i.network_id}/profile?year=2027`, { as: HEAD })).json;
  const absent = pr.gaps.filter((g: { kind: string }) => g.kind === 'ABSENT');
  assert.deepEqual(absent.slice(0, 3).map((g: { brand: string }) => g.brand), i.gaps);
  assert.ok(absent.every((g: { brand: string; carriers_pct: number }) => g.carriers_pct >= 67 && !pr.portfolio.some((b: { brand: string }) => b.brand === g.brand)));
  assert.deepEqual(Object.keys(absent[0]).sort(), ['brand', 'brand_id', 'carriers_pct', 'kind', 'mix_pct', 'peer_mix_pct']);
  assert.deepEqual(pr.years.map((y: { year: number }) => y.year), [2025, 2026]);
});

test('бренд-менеджеру сводка по сети не показывается', async () => {
  assert.equal((await call(`${C(env)}/reference`, { as: BRAND })).json.planning, false);
  assert.equal((await call(`${C(env)}/planning?year=2027`, { as: BRAND })).status, 403);
  const id = (await call(`${C(env)}/campaigns`, { as: BRAND })).json.items[0].id;
  assert.deepEqual((await call(`${C(env)}/campaigns/${id}/network-profile`, { as: BRAND })).json, { limited: true });
});

test('цель кампании: необязательна, меняется, попадает в историю; выключение планирования её не удаляет', async () => {
  const ref = (await call(`${C(env)}/reference`, { as: KAM })).json, net = ref.assignable[0].network_ids[0];
  const type = ref.types.find((t: { link_mode: string; name: string }) => t.link_mode === 'STANDALONE' && /акция/i.test(t.name));
  const body = { network_id: net, type_id: type.id, title: 'Проверка цели', period_from: '2027-09-01', period_to: '2027-09-30' };
  assert.equal((await call(`${C(env)}/campaigns`, { as: KAM, body: { ...body, goal: 'WIN' } })).status, 422);
  const made = await call(`${C(env)}/campaigns`, { as: KAM, body: { ...body, goal: 'NEW_BRAND' } });
  assert.equal(made.status, 201, made.body);
  const url = `${C(env)}/campaigns/${made.json.id}`;
  assert.equal((await call(url, { as: KAM })).json.goal, 'NEW_BRAND');
  const kept = await call(url, { method: 'PATCH', as: KAM, ifMatch: made.etag, body: { title: 'Проверка цели 2' } });
  assert.equal(kept.status, 200, kept.body);
  assert.equal((await call(url, { as: KAM })).json.goal, 'NEW_BRAND', 'правка без поля цель не стирает');
  assert.equal((await call(url, { method: 'PATCH', as: KAM, ifMatch: kept.etag, body: { goal: 'GROW' } })).status, 200);
  await on(false);
  const c = (await call(url, { as: KAM })).json;
  assert.equal(c.goal, 'GROW');
  assert.ok(c.events.some((e: { payload: { changes?: string[] } | null }) => e.payload?.changes?.includes('цель')));
  assert.equal((await call(`${url}/network-profile`, { as: KAM })).status, 200, '«О сети» от включателя не зависит');
});

test('аналитика: доли сетей в сумме 100 %, цели посчитаны', async () => {
  const a = (await call(`${C(env)}/analytics?year=2027`, { as: HEAD })).json;
  const s = (k: string) => a.by_network.reduce((x: number, n: Record<string, number>) => x + (n[k] ?? 0), 0);
  assert.ok(Math.abs(s('share_investment_pct') - 100) < 1.5 && Math.abs(s('share_turnover_pct') - 100) < 1.5);
  assert.ok(a.kpi.with_goal > 0 && a.kpi.with_goal <= a.kpi.campaigns);
  assert.ok(a.by_owner.every((o: object) => 'increment' in o));
});
