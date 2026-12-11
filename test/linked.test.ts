// ТЗ v0.3, этап 4: связанные кампании — дополнение складывается с базовой, пересмотр заменяет позиции с даты.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setup, api, C, type TestEnv } from './helpers.js';

let env: TestEnv;
let call: ReturnType<typeof api>;
before(async () => { env = await setup(); call = api(env); });
after(async () => { await env.close(); });

const one = async <T>(sql: string, p: unknown[] = []) => (await env.db.query(sql, p)).rows[0] as T;
const etag = async (cid: string, as: string) => (await call(`${C(env)}/campaigns/${cid}`, { as })).etag!;

test('v0.8.3: дополнение и пересмотр — базовая обязательна, итог по сети, связи в карточках, аналитика', async () => {
  const mkType = async (name: string, link_mode: string) => {
    const r = await call(`${C(env)}/campaign-types`, { as: 'admin', body: { name, period_split: 'QUARTER', control_days: 14, link_mode } });
    assert.equal(r.status, 201, r.body); return r.json.id as string;
  };
  const adds = await mkType('Дополнение к годовым', 'ADDS');
  const revises = await mkType('Пересмотр годовых', 'REVISES');
  const base = await one<{ id: string; network_id: string; owner: string; period_from: string }>(
    `select c.id, c.network_id, split_part(u.email, '@', 1) owner, c.period_from::text period_from
       from kam.campaign_with_owner c join kam.campaign_type t on t.client_id=c.client_id and t.id=c.type_id join kam.app_user u on u.id=c.owner_id
      where c.client_id=$1 and c.stage='APPROVED' and t.name='Годовые условия' order by c.number limit 1`, [env.demo]);
  const kam = base.owner;
  const year = base.period_from.slice(0, 4);
  const candR = await call(`${C(env)}/campaigns/base-candidates`, { as: kam, query: { network_id: base.network_id, period_from: `${year}-04-01`, period_to: `${year}-06-30` } });
  assert.equal(candR.status, 200, candR.body);
  const cand = candR.json.items;
  assert.ok(cand.some((x: { id: string }) => x.id === base.id), 'согласованная годовая — кандидат');
  const entities = (await env.db.query<{ id: string }>('select legal_entity_id id from kam.campaign_legal_entity where client_id=$1 and campaign_id=$2', [env.demo, base.id])).rows.map((r) => r.id);
  const create = (type_id: string, extra: Record<string, unknown>) => call(`${C(env)}/campaigns`, { as: kam, body: {
    network_id: base.network_id, type_id, title: `Связанная ${randomUUID()}`, period_from: `${year}-04-01`, period_to: `${year}-12-31`, legal_entity_ids: entities, ...extra } });
  const noBase = await create(adds, {});
  assert.equal(noBase.status, 422); assert.equal(noBase.json.error.code, 'BASE_REQUIRED');
  const a = await create(adds, { base_campaign_id: base.id });
  assert.equal(a.status, 201, a.body);
  // Правило «одна кампания типа на сеть и период» к связанным не применяется.
  assert.equal((await create(adds, { base_campaign_id: base.id })).status, 201);
  const aid = a.json.id as string;
  const baseCells = (await env.db.query<{ brand_id: string; period_key: string; investment: number; turnover: number }>(
    `select x.brand_id, x.period_key, x.investment::float8 investment, x.turnover::float8 turnover from kam.offer_version_cell x
       where x.client_id=$1 and x.version_id=(select id from kam.offer_version where client_id=$1 and campaign_id=$2 order by number desc limit 1)`, [env.demo, base.id])).rows;
  const brand = baseCells[0]!.brand_id;
  const saveV = async (cid: string, cells: unknown[]) => call(`${C(env)}/campaigns/${cid}/versions`, { as: kam, ifMatch: await etag(cid, kam), body: { justification: 'Связанная', cells } });
  assert.equal((await saveV(aid, [{ brand_id: brand, period_key: `${year}-Q3`, investment: 1000000, turnover: 5000000 }])).status, 201);
  const card = (await call(`${C(env)}/campaigns/${aid}`, { as: kam })).json;
  assert.equal(card.link.link_mode, 'ADDS'); assert.equal(card.link.base.id, base.id);
  const nt = card.network_totals;
  assert.equal(Math.round(nt.after.investment - nt.before.investment), 1000000, 'дополнение складывается с базовой');

  // Решение Сергея 11.12.2026: с прошлым годом сравнивается базовая вместе с дополнением.
  const ver = (await call(`${C(env)}/campaigns/${aid}/versions/current`, { as: kam })).json;
  const baseSum = baseCells.reduce((a, x) => a + x.investment, 0);
  assert.equal(Math.round(ver.totals.compare.investment), Math.round(baseSum + 1000000));
  assert.equal(ver.compare_with.number > 0, true);
  assert.ok(!ver.totals.highlights.includes('PRIOR_UNDERPERFORMED') || ver.totals.prior.execution_pct < 100);
  const baseVer = (await call(`${C(env)}/campaigns/${base.id}/versions/current`, { as: kam })).json;
  assert.equal(ver.prior_label, baseVer.prior_label, 'прошлый год — за период базовой');
  assert.equal(Math.round(ver.totals.prior.fact_investment), Math.round(baseVer.totals.prior.fact_investment));

  const badRf = await create(revises, { base_campaign_id: base.id, revise_from: `${year}-05-01` });
  assert.equal(badRf.status, 422); assert.equal(badRf.json.error.code, 'REVISE_FROM_REQUIRED');
  const rv = await create(revises, { base_campaign_id: base.id, revise_from: `${year}-04-01` });
  assert.equal(rv.status, 201, rv.body);
  const rid = rv.json.id as string;
  assert.equal((await saveV(rid, [{ brand_id: brand, period_key: `${year}-Q2`, investment: 1, turnover: 10 }])).status, 201);
  const rcard = (await call(`${C(env)}/campaigns/${rid}`, { as: kam })).json;
  const replaced = baseCells.filter((x) => x.brand_id === brand && x.period_key >= `${year}-Q2`).reduce((s, x) => s + x.investment, 0);
  assert.equal(Math.round(rcard.network_totals.replaced.investment), Math.round(replaced));
  assert.equal(Math.round(rcard.network_totals.after.investment), Math.round(rcard.network_totals.before.investment - replaced + 1));
  const bcard = (await call(`${C(env)}/campaigns/${base.id}`, { as: kam })).json;
  assert.deepEqual(bcard.link.linked.map((l: { id: string }) => l.id).filter((x: string) => [aid, rid].includes(x)).sort(), [aid, rid].sort());

  // Аналитика: пока пересмотр не согласован — условия базовой; после согласования — замена с даты пересмотра.
  const net = async () => (await call(`${C(env)}/analytics`, { as: 'olga.morozova', query: { year, network: base.network_id } })).json.kpi.investment as number;
  const beforeApprove = await net();
  await env.db.query("update kam.campaign set stage='APPROVED' where client_id=$1 and id=$2", [env.demo, rid]);
  const afterApprove = await net();
  assert.equal(Math.round(beforeApprove - afterApprove), Math.round(replaced - 1));
});
