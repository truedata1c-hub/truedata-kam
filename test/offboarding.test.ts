// Отключение сотрудника с передачей подчинённых, сетей, открытых шагов и шагов шаблонов (решение Сергея 11.12.2026).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, api, C, type TestEnv } from './helpers.js';

let env: TestEnv;
let call: ReturnType<typeof api>;
before(async () => { env = await setup(); call = api(env); });
after(async () => { await env.close(); });

const one = async <T>(sql: string, p: unknown[] = []) => (await env.db.query(sql, p)).rows[0] as T;
const uid = async (login: string) => (await one<{ id: string }>("select id from kam.app_user where email like $1 || '@%'", [login])).id;

test('руководитель: без выбора нового руководителя не отключается; с выбором — подчинённые и шаги переданы, уведомление новому согласующему', async () => {
  const elena = await uid('elena.sokolova');
  const olga = await uid('olga.morozova');
  const info = (await call(`${C(env)}/users/${elena}/offboarding`, { as: 'admin' })).json;
  assert.ok(info.subordinates.length > 0, 'у руководителя КАМов есть подчинённые');
  assert.equal(info.manager.id, olga);
  // Чтобы проверить передачу шага, сделаем Елену согласующей в одном открытом шаге.
  const step = await one<{ id: string; campaign_id: string }>(
    `select s.id, s.campaign_id from kam.approval_step s join kam.approval a on a.client_id=s.client_id and a.id=s.approval_id
      where s.client_id=$1 and s.status='ACTIVE' and a.status='IN_PROGRESS' limit 1`, [env.demo]);
  await env.db.query('update kam.approval_step set candidates = array[$3::uuid] where client_id=$1 and id=$2', [env.demo, step.id, elena]);
  const tpl = await one<{ id: string }>('select id from kam.route_template where client_id=$1 and not archived limit 1', [env.demo]);
  await env.db.query(`update kam.route_template set steps = jsonb_set(steps, '{0,assignee}', jsonb_build_object('kind','USER','user_id',$3::text)) where client_id=$1 and id=$2`, [env.demo, tpl.id, elena]);
  const info2 = (await call(`${C(env)}/users/${elena}/offboarding`, { as: 'admin' })).json;
  assert.deepEqual(info2.templates.map((t: { id: string }) => t.id), [tpl.id]);
  assert.ok(info2.steps.some((s: { step_id: string }) => s.step_id === step.id));

  const noTarget = await call(`${C(env)}/users/${elena}/offboard`, { as: 'admin', body: { steps_to: olga, templates_to: olga } });
  assert.equal(noTarget.status, 422); assert.equal(noTarget.json.error.field, 'subordinates_to');
  assert.equal((await one<{ active: boolean }>('select active from kam.membership where client_id=$1 and user_id=$2', [env.demo, elena])).active, true, 'ничего не изменилось');

  const ok = await call(`${C(env)}/users/${elena}/offboard`, { as: 'admin', body: { subordinates_to: olga, steps_to: olga, templates_to: olga, networks: Object.fromEntries(info2.networks.map((n: { assignment_id: string }) => [n.assignment_id, null])) } });
  assert.equal(ok.status, 200, ok.body);
  assert.equal(ok.json.subordinates, info.subordinates.length);
  assert.equal((await one<{ active: boolean }>('select active from kam.membership where client_id=$1 and user_id=$2', [env.demo, elena])).active, false);
  const sub = info.subordinates[0].id;
  assert.equal((await one<{ m: string }>('select manager_id m from kam.user_manager where client_id=$1 and user_id=$2 and valid @> current_date', [env.demo, sub])).m, olga);
  const st = await one<{ candidates: string[]; note: string }>('select candidates, assign_note note from kam.approval_step where client_id=$1 and id=$2', [env.demo, step.id]);
  assert.deepEqual(st.candidates, [olga]); assert.match(st.note, /Передан от .* \(отключён\)/);
  const n = await one<{ c: number }>(`select count(*)::int c from kam.notification where client_id=$1 and campaign_id=$2 and kind='STEP_ASSIGNED' and user_id=$3`, [env.demo, step.campaign_id, olga]);
  assert.ok(n.c >= 1, 'новый согласующий получил уведомление');
  assert.equal((await one<{ u: string }>(`select steps->0->'assignee'->>'user_id' u from kam.route_template where client_id=$1 and id=$2`, [env.demo, tpl.id])).u, olga);
  const again = await call(`${C(env)}/users/${elena}/offboard`, { as: 'admin', body: {} });
  assert.equal(again.status, 422); assert.equal(again.json.error.code, 'ALREADY_DISABLED');
});

test('КАМ: сети переходят новому КАМу вместе с кампаниями; без выбора по сети — отказ', async () => {
  const anna = await uid('anna.smirnova');
  const dmitry = await uid('dmitry.petrov');
  const info = (await call(`${C(env)}/users/${anna}/offboarding`, { as: 'admin' })).json;
  assert.ok(info.networks.length > 0);
  const partial = await call(`${C(env)}/users/${anna}/offboard`, { as: 'admin', body: { subordinates_to: null, steps_to: dmitry, templates_to: dmitry, networks: {} } });
  assert.equal(partial.status, 422); assert.equal(partial.json.error.field, 'networks');
  const ok = await call(`${C(env)}/users/${anna}/offboard`, { as: 'admin', body: { subordinates_to: null, steps_to: dmitry, templates_to: dmitry,
    networks: Object.fromEntries(info.networks.map((n: { assignment_id: string }) => [n.assignment_id, dmitry])) } });
  assert.equal(ok.status, 200, ok.body);
  const net = info.networks[0].network_id;
  const owners = (await env.db.query<{ owner_id: string }>('select distinct owner_id from kam.campaign_with_owner where client_id=$1 and network_id=$2', [env.demo, net])).rows.map((r) => r.owner_id);
  assert.deepEqual(owners, [dmitry], 'кампании сети — у нового КАМа');
  const audit = await one<{ n: number }>("select count(*)::int n from kam.audit_event where client_id=$1 and entity_id=$2 and action='OFFBOARD'", [env.demo, anna]);
  assert.equal(audit.n, 1);
});
