// Демо: прошлый год по SKU (v0.8.10).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, type TestEnv } from './helpers.js';
import { ensureDemoSkusAll } from '../src/demo.js';

let env: TestEnv;
before(async () => { env = await setup(); });
after(async () => { await env.close(); });
const one = async <T>(sql: string, p: unknown[] = []) => (await env.db.query(sql, p)).rows[0] as T;

test('v0.8.10: демо-прошлый год по SKU в сумме равен строкам брендов; старые демо дозасеваются при старте', async () => {
  const diff = async () => (await one<{ n: number; rows: number }>(
    `select count(*) filter (where abs(coalesce(p.fact_investment,0) - coalesce(s.fi,0)) > 0.001 or abs(coalesce(p.fact_turnover,0) - coalesce(s.ft,0)) > 0.001
                                 or abs(coalesce(p.plan_turnover,0) - coalesce(s.pt,0)) > 0.001)::int n, count(s.fi)::int rows
       from kam.prior_period p
       left join (select network_id, brand_id, year, quarter, sum(fact_investment) fi, sum(fact_turnover) ft, sum(plan_turnover) pt
                    from kam.prior_period_sku where client_id=$1 group by 1,2,3,4) s using (network_id, brand_id, year, quarter)
      where p.client_id=$1 and exists (select 1 from kam.sku k where k.client_id=p.client_id and k.brand_id=p.brand_id and not k.archived)`, [env.demo]));
  const a = await diff();
  assert.ok(a.rows > 0, 'демо засеяно по SKU');
  assert.equal(a.n, 0, 'сумма SKU = строка бренда');
  const q = await one<{ n: number }>('select count(*)::int n from kam.prior_period_sku where client_id=$1 and fact_qty > 0', [env.demo]);
  assert.ok(q.n > 0, 'упаковки посчитаны по цене');
  const before = await one<{ n: number }>('select count(*)::int n from kam.prior_period_sku where client_id=$1', [env.demo]);
  await env.db.query('delete from kam.prior_period_sku where client_id=$1', [env.demo]);
  await ensureDemoSkusAll(env.db);
  assert.equal((await one<{ n: number }>('select count(*)::int n from kam.prior_period_sku where client_id=$1', [env.demo])).n, before.n);
  assert.equal((await diff()).n, 0);
  await ensureDemoSkusAll(env.db);
  assert.equal((await one<{ n: number }>('select count(*)::int n from kam.prior_period_sku where client_id=$1', [env.demo])).n, before.n, 'повторный запуск ничего не добавляет');
});
