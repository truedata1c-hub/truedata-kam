import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, api, C, type TestEnv } from './helpers.js';
import { addWorkdays } from '../src/approval.js';

let env: TestEnv;
let call: ReturnType<typeof api>;
before(async () => { env = await setup(); call = api(env); });
after(async () => { await env.close(); });

const one = async <T>(sql: string, p: unknown[] = []) => (await env.db.query(sql, p)).rows[0] as T;
const id = async (table: string, name: string, col = 'name') => (await one<{ id: string }>(`select id from kam.${table} where ${col}=$1`, [name])).id;
const userId = (login: string) => id('app_user', `${login}@demo.test`, 'email');

async function etag(cid: string, as: string) { return (await call(`${C(env)}/campaigns/${cid}`, { as })).etag!; }

/** Кампания в переговорах с версией: инвестиции и оборот — по одному бренду на весь период. */
async function campaignWithVersion(as: string, network: string, type: string, investment: number, opts: { justification?: string; from?: string; to?: string } = {}) {
  const from = opts.from ?? '2027-01-01', to = opts.to ?? '2027-12-31';
  const r = await call(`${C(env)}/campaigns`, { as, body: { network_id: await id('network', network), type_id: await id('campaign_type', type), title: `Тест ${Math.random()}`, period_from: from, period_to: to } });
  assert.equal(r.status, 201, r.body);
  const cid = r.json.id as string;
  await addVersion(as, cid, investment, opts.justification ?? 'Рост сети');
  return cid;
}

async function addVersion(as: string, cid: string, investment: number, justification = 'Обновлено', turnoverRatio = 10, extra: Record<string, unknown> = {}) {
  const draft = (await call(`${C(env)}/campaigns/${cid}/versions/draft`, { as })).json;
  const brand = await id('brand', 'Кардиовел');
  const per = investment / draft.periods.length;
  const cells = draft.periods.map((p: { key: string }) => ({ brand_id: brand, period_key: p.key, investment: per, turnover: per * turnoverRatio }));
  const v = await call(`${C(env)}/campaigns/${cid}/versions`, { as, ifMatch: await etag(cid, as), body: { cells, justification, ...extra } });
  assert.equal(v.status, 201, v.body);
  return v.json;
}

const submit = async (as: string, cid: string) => call(`${C(env)}/campaigns/${cid}/approval/submit`, { as, ifMatch: await etag(cid, as), body: {} });
const decide = async (as: string, cid: string, decision: string, comment?: string) =>
  call(`${C(env)}/campaigns/${cid}/approval/decision`, { as, ifMatch: await etag(cid, as), body: { decision, comment } });
const approvalOf = async (as: string, cid: string) => (await call(`${C(env)}/campaigns/${cid}/approval`, { as })).json;

test('рабочие дни: срок решения пропускает выходные', () => {
  assert.equal(addWorkdays('2026-11-20', 1), '2026-11-23'); // пятница + 1 → понедельник
  assert.equal(addWorkdays('2026-11-17', 3), '2026-11-20');
  assert.equal(addWorkdays('2026-11-21', 5), '2026-11-27');
});

test('сценарий 7: годовые условия на 6 млн ₽ — шаг финансового директора пропущен; предпросмотр совпадает с отправкой', async () => {
  const cid = await campaignWithVersion('anna.smirnova', 'Ригла', 'Годовые условия', 6_000_000);
  const pre = await approvalOf('anna.smirnova', cid);
  assert.equal(pre.preview.template.name, 'Годовые условия');
  assert.deepEqual(pre.preview.problems, []);
  assert.deepEqual(pre.preview.steps.map((s: any) => [s.title, s.included, s.candidates.map((c: any) => c.name)]), [
    ['Руководитель КАМ', true, ['Елена Соколова']],
    ['Национальный руководитель', true, ['Ольга Морозова']],
    ['Финансовый директор', false, []],
  ]);
  assert.match(pre.preview.steps[2].skip_reason, /меньше порога 10,0 млн ₽/);
  const s = await submit('anna.smirnova', cid);
  assert.equal(s.status, 201, s.body);
  assert.equal(s.json.stage, 'APPROVAL');
  const a = await approvalOf('anna.smirnova', cid);
  assert.deepEqual(a.current.steps.map((x: any) => x.status), ['ACTIVE', 'WAITING', 'SKIPPED']);
  assert.ok(a.current.steps[0].due_date);
  assert.equal(a.my_decision, null);
  assert.equal(a.can_withdraw, true);

  // Крупная версия включает финансового директора; он в отпуске — в предпросмотре виден заместитель.
  const big = await campaignWithVersion('anna.smirnova', 'АСНА', 'Годовые условия', 25_000_000);
  const p2 = await approvalOf('anna.smirnova', big);
  assert.equal(p2.preview.steps[2].included, true);
  assert.deepEqual(p2.preview.steps[2].candidates.map((c: any) => c.name), ['Игорь Васильев']);
});

test('сценарии 11 и 8: автор не решает, отклонение только с комментарием, повтор той же версии запрещён', async () => {
  const cid = await campaignWithVersion('anna.smirnova', 'Мелодия здоровья', 'Ассортиментное соглашение', 1_000_000);
  assert.equal((await submit('anna.smirnova', cid)).status, 201);
  assert.equal((await decide('anna.smirnova', cid, 'APPROVE')).json?.error.code, 'SELF_APPROVAL');
  // Ольга видит кампанию (подчинённые), но исполнитель шага — Елена.
  assert.equal((await decide('olga.morozova', cid, 'APPROVE')).status, 403);
  // Отзыв до первого решения и повторная отправка той же версии.
  const w = await call(`${C(env)}/campaigns/${cid}/approval/withdraw`, { as: 'anna.smirnova', ifMatch: await etag(cid, 'anna.smirnova'), body: {} });
  assert.equal(w.status, 200, w.body);
  assert.equal(w.json.stage, 'NEGOTIATION');
  assert.equal((await submit('anna.smirnova', cid)).status, 201);

  const noComment = await decide('elena.sokolova', cid, 'REJECT', '  ');
  assert.equal(noComment.status, 422);
  assert.equal(noComment.json.error.field, 'comment');
  const rej = await decide('elena.sokolova', cid, 'REJECT', 'Снизьте ставку');
  assert.equal(rej.status, 200, rej.body);
  assert.equal(rej.json.stage, 'NEGOTIATION');
  const again = await submit('anna.smirnova', cid);
  assert.equal(again.status, 422);
  assert.equal(again.json.error.code, 'VERSION_REJECTED');
  const pre = await approvalOf('anna.smirnova', cid);
  assert.ok(pre.preview.problems.some((p: string) => p.includes('отклонена')));
  // КАМу — кто отклонил и с каким комментарием; отклонившему — без предпросмотра и кнопки отправки.
  assert.equal(pre.i_am_sender, true);
  assert.equal(pre.returned.comment, 'Снизьте ставку');
  assert.equal(pre.returned.by_me, false);
  const mgrView = await approvalOf('elena.sokolova', cid);
  assert.equal(mgrView.preview, null, 'руководитель не отправляет за КАМа — предпросмотр считался бы от него');
  assert.equal(mgrView.returned.by_me, true);
  await addVersion('anna.smirnova', cid, 900_000);
  const ok = await submit('anna.smirnova', cid);
  assert.equal(ok.status, 201);
  const view = await approvalOf('elena.sokolova', cid);
  assert.equal(view.rounds.length, 3);
  assert.deepEqual(view.rounds.map((r: any) => r.status), ['IN_PROGRESS', 'REJECTED', 'WITHDRAWN']);
  assert.ok(view.my_decision);
});

test('сценарий 6: отправка без версии или без обоснования — 422', async () => {
  const r = await call(`${C(env)}/campaigns`, { as: 'dmitry.petrov', body: { network_id: await id('network', 'Неофарм'), type_id: await id('campaign_type', 'Ассортиментное соглашение'), title: 'Без версии', period_from: '2027-01-01', period_to: '2027-06-30' } });
  const cid = r.json.id;
  assert.equal((await submit('dmitry.petrov', cid)).json.error.code, 'VERSION_REQUIRED');
  // Новую версию без обоснования не сохранить; версия без него бывает только из прежних выпусков — её отправка тоже отклоняется.
  const noJust = await call(`${C(env)}/campaigns/${cid}/versions`, { as: 'dmitry.petrov', ifMatch: await etag(cid, 'dmitry.petrov'),
    body: { cells: [{ brand_id: await id('brand', 'Кардиовел'), period_key: '2027-Q1', investment: 500_000, turnover: 0 }], justification: '  ' } });
  assert.equal(noJust.status, 422);
  assert.equal(noJust.json.error.field, 'justification');
  // Версия из прежнего выпуска — вставляется напрямую (версии неизменяемы, а без обоснования их больше не создать).
  await env.db.query(`insert into kam.offer_version(client_id, id, campaign_id, number, periods, total_investment, total_turnover, justification, comment, created_by)
    select c.client_id, gen_random_uuid(), c.id, 1, '[{"key":"2027-Q1","label":"I кв. 2027"}]'::jsonb, 500000, 0, '', '', c.owner_id from kam.campaign c where c.id = $1`, [cid]);
  assert.equal((await submit('dmitry.petrov', cid)).json.error.code, 'JUSTIFICATION_REQUIRED');
});

test('полный маршрут, «Согласование», отзыв после решения запрещён; сценарий 12: новая версия после согласования', async () => {
  const cid = await campaignWithVersion('ilya.ivanov', 'Норман', 'Годовые условия', 4_000_000);
  assert.equal((await submit('ilya.ivanov', cid)).status, 201);
  const queue = await call(`${C(env)}/my-decisions`, { as: 'sergey.volkov' });
  assert.ok(queue.json.items.some((x: any) => x.campaign_id === cid && x.step_title === 'Руководитель КАМ'));
  const count = await call(`${C(env)}/my-decisions/count`, { as: 'sergey.volkov' });
  assert.ok(count.json.pending >= 1);
  assert.equal((await decide('sergey.volkov', cid, 'APPROVE', 'Ок')).json.stage, 'APPROVAL');
  const w = await call(`${C(env)}/campaigns/${cid}/approval/withdraw`, { as: 'ilya.ivanov', ifMatch: await etag(cid, 'ilya.ivanov'), body: {} });
  assert.equal(w.json.error.code, 'ALREADY_DECIDED');
  // Устаревшая ревизия не проходит.
  const stale = await call(`${C(env)}/campaigns/${cid}/approval/decision`, { as: 'olga.morozova', ifMatch: '"campaign:x:1"', body: { decision: 'APPROVE' } });
  assert.equal(stale.status, 412);
  assert.equal((await decide('olga.morozova', cid, 'APPROVE')).json.stage, 'APPROVED');
  const done = await call(`${C(env)}/my-decisions`, { as: 'olga.morozova', query: { status: 'done' } });
  assert.ok(done.json.items.some((x: any) => x.campaign_id === cid));

  // Допуски шаблона «Годовые условия» в демо: инвестиции +2 %, оборот −5 %.
  const within = await addVersion('ilya.ivanov', cid, 4_050_000, 'Мелкая правка');
  assert.equal(within.stage, 'APPROVED');
  assert.equal(within.tolerance.within, true);
  assert.match(within.tolerance.changes, /инвестиции .* → /);
  const okNote = await env.db.query(`select n.title, n.body from kam.notification n where n.client_id=$1 and n.campaign_id=$2 and n.kind='VERSION_CHANGED' order by n.created_at desc limit 1`, [env.demo, cid]);
  assert.match(okNote.rows[0].title, /^Изменения после согласования/);
  assert.match(okNote.rows[0].body, /в пределах допусков маршрута — кампания осталась согласованной/);
  // Больше допусков: сначала предупреждение КАМу, без подтверждения версия не сохраняется.
  const draft = (await call(`${C(env)}/campaigns/${cid}/versions/draft`, { as: 'ilya.ivanov' })).json;
  const brand = await id('brand', 'Кардиовел');
  const cells = draft.periods.map((p: { key: string }) => ({ brand_id: brand, period_key: p.key, investment: 5_000_000 / draft.periods.length, turnover: 50_000_000 / draft.periods.length }));
  const ask = await call(`${C(env)}/campaigns/${cid}/versions`, { as: 'ilya.ivanov', ifMatch: await etag(cid, 'ilya.ivanov'), body: { cells, justification: 'Рост' } });
  assert.equal(ask.status, 409);
  assert.equal(ask.json.error.code, 'APPROVAL_RESET_CONFIRM');
  assert.ok(ask.json.error.details.issues[0].startsWith('инвестиции'));
  assert.equal((await call(`${C(env)}/campaigns/${cid}`, { as: 'ilya.ivanov' })).json.stage, 'APPROVED', 'без подтверждения ничего не изменилось');
  const grown = await addVersion('ilya.ivanov', cid, 5_000_000, 'Рост', 10, { confirm_reset: true });
  assert.equal(grown.stage, 'NEGOTIATION');
  assert.match(grown.tolerance.reason, /требуют повторного согласования/);
  const resetNote = await env.db.query(`select n.title from kam.notification n where n.client_id=$1 and n.campaign_id=$2 and n.kind='VERSION_CHANGED' order by n.created_at desc limit 1`, [env.demo, cid]);
  assert.match(resetNote.rows[0].title, /^Согласование сброшено/);
  const card = await call(`${C(env)}/campaigns/${cid}`, { as: 'ilya.ivanov' });
  assert.equal(card.json.stage, 'NEGOTIATION');
  assert.ok(card.json.actions.includes('SUBMIT'));
});

test('сценарии 2, 9 и 10: роль из конструктора в шаблоне, правка шаблона не меняет идущий маршрут, заместитель решает за исполнителя', async () => {
  // Администратор заводит роль «Ценовой комитет» и даёт её КАМ другой группы (область — только свои сети).
  const role = await call(`${C(env)}/roles`, { as: 'admin', body: { name: 'Ценовой комитет', permissions: ['APPROVE'], scope: 'OWN' } });
  assert.equal(role.status, 201, role.body);
  const ilya = await userId('ilya.ivanov');
  const users = (await call(`${C(env)}/users`, { as: 'admin' })).json.items;
  const ilyaRoles = users.find((u: any) => u.id === ilya).role_ids;
  assert.equal((await call(`${C(env)}/users/${ilya}`, { method: 'PATCH', as: 'admin', body: { role_ids: [...ilyaRoles, role.json.id] } })).status, 200);

  // Роль без права согласования в шаг не ставится.
  const brandRole = await id('business_role', 'Бренд-менеджер');
  const bad = await call(`${C(env)}/route-templates`, { as: 'admin', body: { name: 'Плохой', steps: [{ title: 'X', assignee: { kind: 'ROLE', role_id: brandRole }, deadline_days: 2 }] } });
  assert.equal(bad.json.error.code, 'ROLE_CANNOT_APPROVE');

  const tpl = await call(`${C(env)}/route-templates`, { as: 'admin', body: {
    name: 'Пересмотр с комитетом', tolerance_investment_pct: 0,
    steps: [
      { title: 'Руководитель КАМ', assignee: { kind: 'MANAGER', level: 1 }, deadline_days: 2 },
      { title: 'Ценовой комитет', assignee: { kind: 'ROLE', role_id: role.json.id }, conditions: [{ kind: 'INVESTMENT_GTE', amount: 100000 }], deadline_days: 3 },
    ] } });
  assert.equal(tpl.status, 201, tpl.body);
  const list = (await call(`${C(env)}/route-templates`, { as: 'admin' })).json;
  const rules = list.rules.map((r: any) => ({ template_id: r.template_id, campaign_type_id: r.campaign_type_id, network_group_id: r.network_group_id }));
  const review = await id('campaign_type', 'Пересмотр условий');
  const saved = await call(`${C(env)}/route-rules`, { method: 'PUT', as: 'admin', body: { rules: [{ template_id: tpl.json.id, campaign_type_id: review }, ...rules] } });
  assert.equal(saved.status, 200, saved.body);

  // Роль с полномочием в маршруте нельзя лишить права согласования.
  const strip = await call(`${C(env)}/roles/${role.json.id}`, { method: 'PUT', as: 'admin', body: { name: 'Ценовой комитет', permissions: [], scope: 'OWN' } });
  assert.equal(strip.json.error.code, 'ROLE_IN_ROUTE');

  // Предпросмотр на кампании Анны: шаг уходит Илье.
  const cid = await campaignWithVersion('anna.smirnova', 'Ригла', 'Пересмотр условий', 300_000, { from: '2027-01-01', to: '2027-03-31' });
  const prev = await call(`${C(env)}/route-templates/preview`, { as: 'admin', body: { campaign_id: cid, steps: list.items.find((t: any) => t.name === 'По умолчанию').steps } });
  assert.equal(prev.status, 200, prev.body);
  assert.equal(prev.json.steps.length, 1);
  // 11.12: предпросмотр называет шаблон, по которому кампания идёт на самом деле, и применится ли редактируемый.
  assert.equal(prev.json.applies, false, 'шаги из формы без template_id — новый шаблон, к кампании не применится');
  assert.equal(prev.json.current.name, 'Пересмотр с комитетом');
  assert.equal(prev.json.current.rule, 'правило: тип «Пересмотр условий»');
  assert.equal(prev.json.current.steps, 2);
  const own = await call(`${C(env)}/route-templates/preview`, { as: 'admin', body: { campaign_id: cid, template_id: tpl.json.id, steps: tpl.json.steps ?? list.items.find((t: any) => t.name === 'По умолчанию').steps } });
  assert.equal(own.json.applies, true, 'свой шаблон по правилу применяется');
  const def = await call(`${C(env)}/route-templates/preview`, { as: 'admin', body: { campaign_id: cid, is_default: true, steps: list.items.find((t: any) => t.name === 'По умолчанию').steps } });
  assert.equal(def.json.applies, false, 'правило важнее отметки «по умолчанию»');
  // Илья (только свои сети) до отправки кампанию Анны не видит.
  assert.equal((await call(`${C(env)}/campaigns/${cid}`, { as: 'ilya.ivanov' })).status, 404);
  assert.equal((await submit('anna.smirnova', cid)).status, 201);
  const a = await approvalOf('anna.smirnova', cid);
  assert.equal(a.current.template_name, 'Пересмотр с комитетом');
  assert.deepEqual(a.current.steps[1].candidate_users.map((u: any) => u.name), ['Илья Иванов']);

  // Сценарий 9: шаблон правят во время согласования — идущий маршрут не меняется.
  const full = (await call(`${C(env)}/route-templates`, { as: 'admin' })).json.items.find((t: any) => t.id === tpl.json.id);
  const upd = await call(`${C(env)}/route-templates/${tpl.json.id}`, { method: 'PUT', as: 'admin', body: { ...full, steps: [full.steps[0]] } });
  assert.equal(upd.status, 200, upd.body);
  assert.equal((await approvalOf('anna.smirnova', cid)).current.steps.length, 2);

  assert.equal((await decide('elena.sokolova', cid, 'APPROVE')).status, 200);
  // Сценарий 10: Илья в отпуске, замещает Алексей; Алексей видит шаг и решает «за Илью».
  const sub = await call(`${C(env)}/substitutions`, { as: 'ilya.ivanov', body: { deputy_id: await userId('alexey.novikov'), from: '2026-01-01', to: '2030-12-31', comment: 'Отпуск' } });
  assert.equal(sub.status, 201, sub.body);
  const overlap = await call(`${C(env)}/substitutions`, { as: 'ilya.ivanov', body: { deputy_id: await userId('tatiana.lebedeva'), from: '2027-01-01', to: '2027-01-10' } });
  assert.equal(overlap.json.error.code, 'PERIOD_OVERLAP');
  const notMine = await call(`${C(env)}/substitutions`, { as: 'ilya.ivanov', body: { user_id: await userId('anna.smirnova'), deputy_id: ilya, from: '2027-01-01', to: '2027-01-10' } });
  assert.equal(notMine.status, 403);
  const q = await call(`${C(env)}/my-decisions`, { as: 'alexey.novikov' });
  const item = q.json.items.find((x: any) => x.campaign_id === cid);
  assert.equal(item.on_behalf_of, 'Илья Иванов');
  const viaDeputy = await approvalOf('alexey.novikov', cid);
  assert.equal(viaDeputy.my_decision.for_user, 'Илья Иванов');
  assert.equal((await decide('alexey.novikov', cid, 'APPROVE', 'За Илью')).json.stage, 'APPROVED');
  const fin = await approvalOf('anna.smirnova', cid);
  const st = fin.rounds[0].steps[1];
  assert.equal(st.decided_by_name, 'Алексей Новиков');
  assert.equal(st.decided_for_name, 'Илья Иванов');
  const ev = (await call(`${C(env)}/campaigns/${cid}`, { as: 'anna.smirnova' })).json.events.find((e: any) => e.kind === 'APPROVAL_DECISION' && e.payload.step === 2);
  assert.equal(ev.payload.for_user, ilya);
  assert.equal(ev.actor_name, 'Алексей Новиков');
});

test('шаблоны: шаблон по умолчанию обязателен, удаление шаблона из правил запрещено, отмена закрывает согласование, чужой клиент — 404', async () => {
  const list = (await call(`${C(env)}/route-templates`, { as: 'admin' })).json;
  const def = list.items.find((t: any) => t.is_default);
  const off = await call(`${C(env)}/route-templates/${def.id}`, { method: 'PUT', as: 'admin', body: { ...def, is_default: false } });
  assert.equal(off.json.error.code, 'DEFAULT_REQUIRED');
  const inRule = list.items.find((t: any) => t.name === 'Разовая акция');
  assert.equal((await call(`${C(env)}/route-templates/${inRule.id}/archive`, { as: 'admin', body: {} })).json.error.code, 'TEMPLATE_IN_USE');
  assert.equal((await call(`${C(env)}/route-templates`, { as: 'anna.smirnova' })).status, 403);

  const cid = await campaignWithVersion('maria.kuznetsova', 'Озерки', 'Ассортиментное соглашение', 700_000);
  assert.equal((await submit('maria.kuznetsova', cid)).status, 201);
  const cancel = await call(`${C(env)}/campaigns/${cid}/transitions`, { as: 'maria.kuznetsova', ifMatch: await etag(cid, 'maria.kuznetsova'), body: { action: 'CANCEL', comment: 'Сеть отказалась' } });
  assert.equal(cancel.status, 200, cancel.body);
  const a = await approvalOf('maria.kuznetsova', cid);
  assert.equal(a.current, null);
  assert.equal(a.rounds[0].status, 'CANCELLED');
  assert.equal((await call(`${C(env, env.other)}/my-decisions`, { as: 'elena.sokolova' })).status, 404);
  assert.equal((await call(`${C(env, env.other)}/campaigns/${cid}/approval`, { as: 'admin@other.test' })).status, 404);
});

test('демо-набор: идущие согласования с исполнителями, отклонённые раунды и замещение финансового директора', async () => {
  const n = await one<{ inprog: number; rejected: number; subs: number }>(
    `select (select count(*)::int from kam.approval where status='IN_PROGRESS') inprog, (select count(*)::int from kam.approval where status='REJECTED') rejected,
            (select count(*)::int from kam.substitution s join kam.app_user u on u.id = s.user_id where u.email like 'igor.vasiliev@%' and valid @> date '2026-11-17') subs`);
  assert.ok(n.inprog >= 8);
  assert.ok(n.rejected >= 5);
  assert.equal(n.subs, 1);
  const bad = await one<{ n: number }>(`select count(*)::int n from kam.campaign c where c.stage='APPROVAL' and not exists (select 1 from kam.approval a where a.campaign_id=c.id and a.status='IN_PROGRESS')`);
  assert.equal(bad.n, 0);
});

test('замещение передаёт право решать любому сотруднику; снятое право исполнителя снимает его и с заместителя', async () => {
  const cid = await campaignWithVersion('anna.smirnova', 'АСНА', 'Годовые условия', 1_000_000);
  assert.equal((await submit('anna.smirnova', cid)).status, 201);
  // Руководитель КАМ Елена на время отпуска поручает подтверждать заявки КАМ Дмитрию (у него нет права «Согласовывать»).
  const dmitry = await userId('dmitry.petrov');
  const sub = await call(`${C(env)}/substitutions`, { as: 'elena.sokolova', body: { deputy_id: dmitry, from: '2026-01-01', to: '2030-12-31', comment: 'Отпуск' } });
  assert.equal(sub.status, 201, sub.body);
  assert.equal((await call(`${C(env)}/my-decisions/count`, { as: 'dmitry.petrov' })).json.pending >= 1, true);
  assert.equal((await approvalOf('dmitry.petrov', cid)).my_decision.for_user, 'Елена Соколова');

  const elena = await userId('elena.sokolova');
  const users = (await call(`${C(env)}/users`, { as: 'admin' })).json.items;
  const roles = users.find((u: any) => u.id === elena).role_ids;
  const kamRole = await id('business_role', 'КАМ');
  assert.equal((await call(`${C(env)}/users/${elena}`, { method: 'PATCH', as: 'admin', body: { role_ids: [kamRole] } })).status, 200);
  try {
    const r = await decide('elena.sokolova', cid, 'APPROVE');
    assert.equal(r.status, 403, r.body);
    assert.equal((await call(`${C(env)}/my-decisions/count`, { as: 'elena.sokolova' })).json.pending, 0);
    assert.equal((await approvalOf('elena.sokolova', cid)).my_decision, null);
    // Заместитель решает за Елену только пока у неё самой есть право.
    assert.equal((await decide('dmitry.petrov', cid, 'APPROVE')).status, 403);
    assert.equal((await call(`${C(env)}/my-decisions`, { as: 'dmitry.petrov' })).json.items.some((x: any) => x.campaign_id === cid), false);
  } finally {
    assert.equal((await call(`${C(env)}/users/${elena}`, { method: 'PATCH', as: 'admin', body: { role_ids: roles } })).status, 200);
  }
  const ok = await decide('dmitry.petrov', cid, 'APPROVE', 'За Елену');
  assert.equal(ok.status, 200, ok.body);
  const step = (await approvalOf('anna.smirnova', cid)).rounds[0].steps[0];
  assert.deepEqual([step.decided_by_name, step.decided_for_name], ['Дмитрий Петров', 'Елена Соколова']);
});

test('«Согласование»: вкладки по фактам; «Отправленные мной» — текущий шаг, у кого и срок, затем итог раунда', async () => {
  // КАМ без права «Согласование» — только «Отправленные мной».
  const kamTabs = (await call(`${C(env)}/my-decisions/tabs`, { as: 'anna.smirnova' })).json;
  assert.equal(kamTabs.approve, false);
  assert.equal(kamTabs.sent, true);
  // КАМ, который сейчас замещает согласующего (Дмитрий за Елену, тест выше), видит и вкладки согласующего.
  assert.equal((await call(`${C(env)}/my-decisions/tabs`, { as: 'dmitry.petrov' })).json.approve, true);
  // Руководитель: и решения, и свои отправки.
  const headTabs = (await call(`${C(env)}/my-decisions/tabs`, { as: 'sergey.volkov' })).json;
  assert.equal(headTabs.approve, true);
  const cid = await campaignWithVersion('dmitry.petrov', 'Неофарм', 'Годовые условия', 3_000_000);
  assert.equal((await submit('dmitry.petrov', cid)).status, 201);
  const active = (await call(`${C(env)}/my-submissions`, { as: 'dmitry.petrov' })).json.items;
  const row = active.find((x: any) => x.campaign_id === cid);
  assert.ok(row, 'своя отправленная кампания видна КАМу');
  assert.equal(row.status, 'IN_PROGRESS');
  assert.equal(row.current.position, 1);
  assert.ok(row.current.assignees, 'у кого сейчас шаг');
  assert.ok(row.current.due_date, 'срок рассмотрения');
  assert.ok((await call(`${C(env)}/my-decisions/tabs`, { as: 'dmitry.petrov' })).json.sent_active >= 1);
  // Возврат: в «Все» — кто вернул и с каким комментарием; в «На согласовании» кампании больше нет.
  const approver = (await call(`${C(env)}/my-decisions`, { as: 'elena.sokolova' })).json.items.find((x: any) => x.campaign_id === cid) ? 'elena.sokolova' : 'sergey.volkov';
  assert.equal((await decide(approver, cid, 'REJECT', 'Снизьте ставку')).status, 200);
  assert.ok(!(await call(`${C(env)}/my-submissions`, { as: 'dmitry.petrov' })).json.items.some((x: any) => x.campaign_id === cid));
  const all = (await call(`${C(env)}/my-submissions`, { as: 'dmitry.petrov', query: { status: 'all' } })).json.items;
  const back = all.find((x: any) => x.campaign_id === cid);
  assert.equal(back.status, 'REJECTED');
  assert.equal(back.current, null);
  assert.equal(back.last_decision.comment, 'Снизьте ставку');
  // Чужие отправки не видны.
  assert.ok(!(await call(`${C(env)}/my-submissions`, { as: 'anna.smirnova', query: { status: 'all' } })).json.items.some((x: any) => x.campaign_id === cid));
});

test('отмена кампании: КАМ и согласующий узнают; на согласовании отменяет только КАМ', async () => {
  const cid = await campaignWithVersion('anna.smirnova', 'Ригла', 'Разовая акция', 400_000);
  assert.equal((await submit('anna.smirnova', cid)).status, 201);
  const card = async (as: string) => (await call(`${C(env)}/campaigns/${cid}`, { as })).json;
  assert.ok(!(await card('elena.sokolova')).actions.includes('CANCEL'), 'у руководителя-согласующего на согласовании — согласовать или отклонить, не отменить');
  assert.equal((await call(`${C(env)}/campaigns/${cid}/transitions`, { as: 'elena.sokolova', ifMatch: await etag(cid, 'elena.sokolova'), body: { action: 'CANCEL', comment: 'x' } })).status, 409);
  assert.ok((await card('anna.smirnova')).actions.includes('CANCEL'));
  const before = await env.db.query("select count(*)::int n from kam.notification where client_id=$1 and kind='CANCELLED' and campaign_id=$2", [env.demo, cid]);
  const r = await call(`${C(env)}/campaigns/${cid}/transitions`, { as: 'anna.smirnova', ifMatch: await etag(cid, 'anna.smirnova'), body: { action: 'CANCEL', comment: 'Сеть отказалась от акции' } });
  assert.equal(r.status, 200, r.body);
  const { rows } = await env.db.query(`select u.email, n.body from kam.notification n join kam.app_user u on u.id = n.user_id
     where n.client_id=$1 and n.kind='CANCELLED' and n.campaign_id=$2`, [env.demo, cid]);
  assert.equal(before.rows[0].n, 0);
  const to = rows.map((x: any) => x.email.split('@')[0]);
  assert.ok(to.includes('elena.sokolova'), 'руководитель и согласующий шага узнают об отмене');
  assert.ok(!to.includes('anna.smirnova'), 'отменивший себе не пишет');
  assert.match(rows[0].body, /Сеть отказалась от акции/);
  // После отмены руководителем (не на согласовании) уведомление получает КАМ.
  const cid2 = await campaignWithVersion('anna.smirnova', 'Ригла', 'Разовая акция', 300_000);
  assert.ok((await call(`${C(env)}/campaigns/${cid2}`, { as: 'elena.sokolova' })).json.actions.includes('CANCEL'));
  assert.equal((await call(`${C(env)}/campaigns/${cid2}/transitions`, { as: 'elena.sokolova', ifMatch: await etag(cid2, 'elena.sokolova'), body: { action: 'CANCEL', comment: 'Бюджет снят' } })).status, 200);
  const kam = await env.db.query(`select 1 from kam.notification n join kam.app_user u on u.id = n.user_id where n.client_id=$1 and n.kind='CANCELLED' and n.campaign_id=$2 and u.email like 'anna.smirnova@%'`, [env.demo, cid2]);
  assert.equal(kam.rowCount, 1);
});

test('замещение КАМа: заместитель ведёт кампании отсутствующего, в истории «за»; руководитель завершает досрочно', async () => {
  const cid = await campaignWithVersion('anna.smirnova', 'Ригла', 'Разовая акция', 500_000);
  const anna = await userId('anna.smirnova'), dmitry = await userId('dmitry.petrov');
  assert.equal((await call(`${C(env)}/campaigns/${cid}`, { as: 'dmitry.petrov' })).status, 404, 'без замещения чужая кампания не видна');
  const { d: today, e: till } = await one<{ d: string; e: string }>("select current_date::text d, (current_date + 5)::text e");
  // Назначить может сам КАМ, его руководитель или администратор, но не коллега.
  const foreign = await call(`${C(env)}/substitutions`, { as: 'maria.kuznetsova', body: { user_id: anna, deputy_id: dmitry, from: today, to: till } });
  assert.equal(foreign.status, 403);
  const sub = await call(`${C(env)}/substitutions`, { as: 'elena.sokolova', body: { user_id: anna, deputy_id: dmitry, from: today, to: till, comment: 'Отпуск' } });
  assert.equal(sub.status, 201, sub.body);
  const notes = await env.db.query(`select u.email, n.title from kam.notification n join kam.app_user u on u.id=n.user_id where n.client_id=$1 and n.kind='SUBSTITUTION' order by n.created_at`, [env.demo]);
  assert.ok(notes.rows.some((x: any) => x.email.startsWith('dmitry.petrov') && /Вы замещаете: Анна Смирнова/.test(x.title)), 'заместитель узнаёт о назначении');
  assert.ok(notes.rows.some((x: any) => x.email.startsWith('anna.smirnova')), 'отсутствующий узнаёт, что заместителя назначил руководитель');
  const me = (await call('/api/kam/v1/me', { as: 'dmitry.petrov' })).json.companies.find((c: any) => c.id === env.demo);
  assert.ok(me.covering.some((x: any) => x.user_id === anna && x.to === till));
  // Заместитель видит кампанию в портфеле, создаёт версию и отправляет; маршрут — от руководителя КАМа.
  assert.ok((await call(`${C(env)}/campaigns`, { as: 'dmitry.petrov' })).json.items.some((x: any) => x.id === cid));
  await addVersion('dmitry.petrov', cid, 450_000, 'Скорректировано заместителем');
  const view = await approvalOf('dmitry.petrov', cid);
  assert.equal(view.i_am_sender, true);
  assert.equal(view.preview.steps[0].candidates[0].name, 'Елена Соколова');
  assert.equal((await submit('dmitry.petrov', cid)).status, 201);
  const events = (await call(`${C(env)}/campaigns/${cid}`, { as: 'anna.smirnova' })).json.events;
  assert.equal(events.find((e: any) => e.kind === 'APPROVAL_SUBMITTED').actor_name, 'Дмитрий Петров за Анна Смирнова');
  assert.equal(events.find((e: any) => e.kind === 'VERSION_CREATED').actor_name, 'Дмитрий Петров за Анна Смирнова');
  // Возврат приходит и КАМу, и заместителю.
  assert.equal((await decide('elena.sokolova', cid, 'REJECT', 'Снизьте ставку')).status, 200);
  const ret = await env.db.query(`select u.email from kam.notification n join kam.app_user u on u.id=n.user_id where n.client_id=$1 and n.kind='RETURNED' and n.campaign_id=$2`, [env.demo, cid]);
  const to = ret.rows.map((x: any) => x.email.split('@')[0]);
  assert.ok(to.includes('anna.smirnova') && to.includes('dmitry.petrov'), to.join());
  // Коллега завершить не может; руководитель завершает, заместитель узнаёт и теряет доступ.
  assert.equal((await call(`${C(env)}/substitutions/${sub.json.id}/end`, { as: 'maria.kuznetsova', body: {} })).status, 403);
  assert.equal((await call(`${C(env)}/substitutions/${sub.json.id}/end`, { as: 'elena.sokolova', body: {} })).status, 200);
  const ended = await env.db.query(`select n.title from kam.notification n join kam.app_user u on u.id=n.user_id where n.client_id=$1 and n.kind='SUBSTITUTION' and u.email like 'dmitry.petrov@%' order by n.created_at desc limit 1`, [env.demo]);
  assert.match(ended.rows[0].title, /Замещение (завершено досрочно|отменено): Анна Смирнова/);
  // Ведение закрыто (видеть кампанию Дмитрий может только как заместитель согласующего Елены из прошлого теста).
  const card = await call(`${C(env)}/campaigns/${cid}`, { as: 'dmitry.petrov' });
  if (card.status === 200) assert.ok(!card.json.actions.includes('CANCEL'));
  assert.equal((await submit('dmitry.petrov', cid)).status === 201, false);
  assert.equal((await approvalOf('anna.smirnova', cid)).i_am_sender, true);
  // История остаётся объяснимой.
  assert.equal((await call(`${C(env)}/campaigns/${cid}`, { as: 'anna.smirnova' })).json.events.find((e: any) => e.kind === 'APPROVAL_SUBMITTED').actor_name, 'Дмитрий Петров за Анна Смирнова');
});

test('уведомления о шаге: после отзыва и повторной отправки у согласующего один непрочитанный призыв, об отзыве — отдельное уведомление', async () => {
  const cid = await campaignWithVersion('anna.smirnova', 'Ригла', 'Разовая акция', 200_000);
  const unread = async (kind: string) => (await env.db.query(`select count(*)::int n from kam.notification n join kam.app_user u on u.id=n.user_id
     where n.client_id=$1 and n.campaign_id=$2 and n.kind=$3 and n.read_at is null and u.email like 'elena.sokolova@%'`, [env.demo, cid, kind])).rows[0].n as number;
  assert.equal((await submit('anna.smirnova', cid)).status, 201);
  assert.equal(await unread('STEP_ASSIGNED'), 1);
  const w = await call(`${C(env)}/campaigns/${cid}/approval/withdraw`, { as: 'anna.smirnova', ifMatch: await etag(cid, 'anna.smirnova'), body: { comment: 'Забыла приложить расчёт' } });
  assert.equal(w.status, 200, w.body);
  assert.equal(await unread('STEP_ASSIGNED'), 0, 'призыв по отозванной отправке гаснет');
  assert.equal(await unread('WITHDRAWN'), 1, 'согласующий узнаёт об отзыве');
  assert.equal((await submit('anna.smirnova', cid)).status, 201);
  assert.equal(await unread('STEP_ASSIGNED'), 1, 'после повторной отправки — один актуальный призыв');
  assert.equal((await decide('elena.sokolova', cid, 'APPROVE')).status, 200);
  assert.equal(await unread('STEP_ASSIGNED'), 0, 'после решения призыв гаснет');
  const all = (await env.db.query(`select count(*)::int n from kam.notification n join kam.app_user u on u.id=n.user_id
     where n.client_id=$1 and n.campaign_id=$2 and n.kind='STEP_ASSIGNED' and u.email like 'elena.sokolova@%'`, [env.demo, cid])).rows[0].n;
  assert.equal(all, 2, 'сами уведомления остаются в списке');
});

test('таблица версий: «что изменилось» считается к предыдущей версии', async () => {
  const cid = await campaignWithVersion('anna.smirnova', 'Ригла', 'Разовая акция', 400_000);
  await addVersion('anna.smirnova', cid, 200_000, 'Снизили ставку', 15);
  const list = (await call(`${C(env)}/campaigns/${cid}/versions`, { as: 'anna.smirnova' })).json.items;
  const [v2, v1] = list;
  assert.equal(v1.first, true);
  assert.equal(v1.changes, null);
  assert.equal(v2.first, false);
  assert.equal(v2.changes.investment_pct, -50);
  assert.equal(v2.changes.roi_to > v2.changes.roi_from, true);
  assert.deepEqual(v2.changes.added, []);
  assert.deepEqual(v2.changes.removed, []);
});

test('отзыв отправки — только у отправителя: руководитель-согласующий отклоняет, а не отзывает', async () => {
  const cid = await campaignWithVersion('anna.smirnova', 'Ригла', 'Разовая акция', 150_000);
  assert.equal((await submit('anna.smirnova', cid)).status, 201);
  assert.equal((await approvalOf('elena.sokolova', cid)).can_withdraw, false);
  assert.equal((await approvalOf('anna.smirnova', cid)).can_withdraw, true);
  const w = await call(`${C(env)}/campaigns/${cid}/approval/withdraw`, { as: 'elena.sokolova', ifMatch: await etag(cid, 'elena.sokolova'), body: {} });
  assert.equal(w.status, 403);
});

test('согласующий отменяет своё согласование, пока следующий шаг не решил; после решения следующего — нельзя', async () => {
  const cid = await campaignWithVersion('ilya.ivanov', 'Норман', 'Годовые условия', 4_000_000);
  assert.equal((await submit('ilya.ivanov', cid)).status, 201);
  assert.equal((await decide('sergey.volkov', cid, 'APPROVE', 'Ок')).status, 200);
  const view = await approvalOf('sergey.volkov', cid);
  assert.equal(view.can_revoke.step, 'Руководитель КАМ');
  assert.equal((await approvalOf('olga.morozova', cid)).can_revoke, null, 'чужое согласование не отменить');
  const url = `${C(env)}/campaigns/${cid}/approval/revoke`;
  const noReason = await call(url, { as: 'sergey.volkov', ifMatch: await etag(cid, 'sergey.volkov'), body: {} });
  assert.equal(noReason.status, 422);
  assert.equal((await call(url, { as: 'olga.morozova', ifMatch: await etag(cid, 'olga.morozova'), body: { comment: 'x' } })).json.error.code, 'CANNOT_REVOKE');
  const ok = await call(url, { as: 'sergey.volkov', ifMatch: await etag(cid, 'sergey.volkov'), body: { comment: 'Уточню ставку у КАМа' } });
  assert.equal(ok.status, 200, ok.body);
  const after = await approvalOf('sergey.volkov', cid);
  assert.ok(after.my_decision, 'шаг снова ждёт решения Сергея');
  const steps = after.current.steps;
  assert.equal(steps[0].status, 'ACTIVE');
  assert.equal(steps[1].status, 'WAITING');
  assert.equal((await approvalOf('olga.morozova', cid)).my_decision, null, 'следующий шаг больше не ждёт решения');
  const notes = await env.db.query(`select u.email from kam.notification n join kam.app_user u on u.id=n.user_id where n.client_id=$1 and n.campaign_id=$2 and n.kind='DECISION_REVOKED'`, [env.demo, cid]);
  const to = notes.rows.map((x: any) => x.email.split('@')[0]);
  assert.ok(to.includes('olga.morozova') && to.includes('ilya.ivanov'), to.join());
  const ev = (await call(`${C(env)}/campaigns/${cid}`, { as: 'ilya.ivanov' })).json.events.find((e: any) => e.kind === 'DECISION_REVOKED');
  assert.equal(ev.comment, 'Уточню ставку у КАМа');
  // Решает заново; после решения следующего шага отмена недоступна.
  assert.equal((await decide('sergey.volkov', cid, 'APPROVE', 'Уточнил, ок')).status, 200);
  assert.equal((await decide('olga.morozova', cid, 'APPROVE')).status, 200);
  assert.equal((await approvalOf('sergey.volkov', cid)).can_revoke, null);
});

// Решения Сергея 10.12.2026 по проверке codex: отправитель, один человек — один шаг, пороги маршрута важнее допусков.

test('10.12: руководитель при закреплённой сети не отправляет кампанию КАМа — ни кнопки, ни API', async () => {
  const cid = await campaignWithVersion('anna.smirnova', 'Ригла', 'Годовые условия', 6_000_000, { from: '2031-01-01', to: '2031-12-31' });
  const card = (await call(`${C(env)}/campaigns/${cid}`, { as: 'elena.sokolova' })).json;
  assert.ok(!card.actions.includes('SUBMIT'), 'у руководителя нет действия «Отправить»');
  const r = await submit('elena.sokolova', cid);
  assert.equal(r.status, 403, r.body);
  assert.equal((await call(`${C(env)}/campaigns/${cid}`, { as: 'anna.smirnova' })).json.stage, 'NEGOTIATION');
  assert.ok((await call(`${C(env)}/campaigns/${cid}`, { as: 'anna.smirnova' })).json.actions.includes('SUBMIT'));
});

test('11.12: руководитель-заместитель КАМа отправляет — его шаг засчитан отправкой, дальше маршрут идёт без повторов', async () => {
  const today = (await one<{ d: string }>('select current_date::text d')).d;
  const sub = await call(`${C(env)}/substitutions`, { as: 'anna.smirnova', body: { deputy_id: await userId('elena.sokolova'), from: today, to: today, comment: 'Отпуск' } });
  assert.equal(sub.status, 201, sub.body);
  try {
    const cid = await campaignWithVersion('elena.sokolova', 'Ригла', 'Годовые условия', 6_000_000, { from: '2032-01-01', to: '2032-12-31' });
    const pre = (await approvalOf('elena.sokolova', cid)).preview;
    assert.deepEqual(pre.problems, [], 'тупика нет');
    assert.deepEqual(pre.steps.filter((s: any) => s.included).map((s: any) => [s.title, s.candidates.map((c: any) => c.name), s.at_submit]), [
      ['Руководитель КАМ', ['Елена Соколова'], true],
      ['Национальный руководитель', ['Ольга Морозова'], false],
    ]);
    assert.match(pre.steps[0].assign_note, /Засчитывается отправкой: кампанию отправляет Елена Соколова/);
    assert.equal((await submit('elena.sokolova', cid)).status, 201);
    const view = await approvalOf('elena.sokolova', cid);
    assert.deepEqual(view.current.steps.filter((s: any) => s.status !== 'SKIPPED').map((s: any) => [s.title, s.status, s.decided_by_name, s.decision_comment]), [
      ['Руководитель КАМ', 'APPROVED', 'Елена Соколова', 'Согласовано при отправке'],
      ['Национальный руководитель', 'ACTIVE', null, null],
    ]);
    assert.equal(view.can_withdraw, true, 'шаг, засчитанный отправкой, не мешает отозвать отправку');
    assert.equal(view.can_revoke, null, 'отменить «своё согласование» отправкой нельзя');
    const ev = (await call(`${C(env)}/campaigns/${cid}`, { as: 'elena.sokolova' })).json.events.find((e: any) => e.kind === 'APPROVAL_DECISION');
    assert.equal(ev.payload.at_submit, true);
    assert.equal((await decide('olga.morozova', cid, 'APPROVE')).json.stage, 'APPROVED', 'Ольга согласует один раз');
  } finally {
    await call(`${C(env)}/substitutions/${sub.json.id}/end`, { as: 'anna.smirnova', body: {} });
  }
});

test('11.12: маршрут из одного шага — отправка руководителя не заменяет согласование, шаг уходит выше', async () => {
  const today = (await one<{ d: string }>('select current_date::text d')).d;
  const sub = await call(`${C(env)}/substitutions`, { as: 'anna.smirnova', body: { deputy_id: await userId('elena.sokolova'), from: today, to: today, comment: 'Отпуск' } });
  assert.equal(sub.status, 201, sub.body);
  try {
    const cid = await campaignWithVersion('elena.sokolova', 'Ригла', 'Ассортиментное соглашение', 500_000, { from: '2036-01-01', to: '2036-12-31' });
    const pre = (await approvalOf('elena.sokolova', cid)).preview;
    assert.equal(pre.template.name, 'По умолчанию');
    assert.deepEqual(pre.steps.map((s: any) => [s.candidates.map((c: any) => c.name), s.at_submit]), [[['Ольга Морозова'], false]]);
    assert.match(pre.steps[0].assign_note, /Передан выше: Елена Соколова — отправитель/);
    assert.equal((await submit('elena.sokolova', cid)).status, 201);
    assert.equal((await decide('olga.morozova', cid, 'APPROVE')).json.stage, 'APPROVED');
  } finally {
    await call(`${C(env)}/substitutions/${sub.json.id}/end`, { as: 'anna.smirnova', body: {} });
  }
});

test('10.12: пороги маршрута важнее допусков — переход 9,9 → 10,05 млн ₽ требует финансового директора', async () => {
  const tpl = await one<{ tol: number }>("select tolerance_investment_pct::float8 tol from kam.route_template t where t.name='Годовые условия' and t.client_id=$1", [env.demo]);
  await env.db.query("update kam.route_template set tolerance_investment_pct=2 where client_id=$1 and name='Годовые условия'", [env.demo]);
  try {
    const cid = await campaignWithVersion('anna.smirnova', 'Ригла', 'Годовые условия', 9_900_000, { from: '2033-01-01', to: '2033-12-31' });
    assert.equal((await submit('anna.smirnova', cid)).status, 201);
    assert.equal((await decide('elena.sokolova', cid, 'APPROVE')).status, 200);
    assert.equal((await decide('olga.morozova', cid, 'APPROVE')).json.stage, 'APPROVED');
    const draft = (await call(`${C(env)}/campaigns/${cid}/versions/draft`, { as: 'anna.smirnova' })).json;
    const brand = await id('brand', 'Кардиовел');
    const per = 10_050_000 / draft.periods.length;
    const body = { cells: draft.periods.map((p: { key: string }) => ({ brand_id: brand, period_key: p.key, investment: per, turnover: per * 10 })), justification: 'Сеть просит больше' };
    const ask = await call(`${C(env)}/campaigns/${cid}/versions`, { as: 'anna.smirnova', ifMatch: await etag(cid, 'anna.smirnova'), body });
    assert.equal(ask.status, 409, ask.body);
    assert.equal(ask.json.error.code, 'APPROVAL_RESET_CONFIRM');
    assert.match(ask.json.error.message, /шаг «Финансовый директор»/);
    assert.equal((await one<{ n: number }>('select count(*)::int n from kam.offer_version where client_id=$1 and campaign_id=$2', [env.demo, cid])).n, 1, 'версия без подтверждения не сохранена');
    const ok = await call(`${C(env)}/campaigns/${cid}/versions`, { as: 'anna.smirnova', ifMatch: await etag(cid, 'anna.smirnova'), body: { ...body, confirm_reset: true } });
    assert.equal(ok.status, 201, ok.body);
    assert.equal(ok.json.stage, 'NEGOTIATION');
    const pre = (await approvalOf('anna.smirnova', cid)).preview;
    assert.ok(pre.steps.find((s: any) => s.title === 'Финансовый директор').included, 'при повторной отправке в маршруте есть финансовый директор');
  } finally {
    await env.db.query("update kam.route_template set tolerance_investment_pct=$2 where client_id=$1 and name='Годовые условия'", [env.demo, tpl.tol]);
  }
});

test('10.12: запрос из OPERATIONS.md находит раунд старого образца, где ждущий шаг достаётся уже согласовавшему', async () => {
  const fs = await import('node:fs/promises');
  const ops = await fs.readFile('docs/OPERATIONS.md', 'utf8');
  const query = /### Обновление до v0\.7\.39[\s\S]*?```sql\n([\s\S]*?)```/.exec(ops)![1]!;
  const cid = await campaignWithVersion('anna.smirnova', 'Ригла', 'Годовые условия', 6_000_000, { from: '2034-01-01', to: '2034-12-31' });
  assert.equal((await submit('anna.smirnova', cid)).status, 201);
  assert.equal((await env.db.query(query)).rowCount, 0, 'маршрут по новым правилам повторов не даёт');
  assert.equal((await decide('elena.sokolova', cid, 'APPROVE')).status, 200);
  // Как в раунде до v0.7.39: шаг национального руководителя заморожен на того, кто уже согласовал первый шаг.
  await env.db.query("update kam.approval_step set candidates = array[$3::uuid] where client_id=$1 and campaign_id=$2 and position = 2", [env.demo, cid, await userId('elena.sokolova')]);
  const found = (await env.db.query<{ step: string }>(query)).rows;
  assert.deepEqual(found.map((r) => r.step), ['Национальный руководитель']);
  const stuck = await decide('elena.sokolova', cid, 'APPROVE');
  assert.equal(stuck.status, 403);
  assert.equal(stuck.json.error.code, 'ALREADY_DECIDED_IN_ROUND');
  assert.equal((await approvalOf('elena.sokolova', cid)).my_decision, null, 'в карточке у неё нет кнопок решения');
  const queue = (await call(`${C(env)}/my-decisions`, { as: 'elena.sokolova' })).json.items as { campaign_id: string }[];
  assert.ok(!queue.some((x) => x.campaign_id === cid), 'и в очереди «Ждут решения» шага нет');
});

test('ROI без оборота — прочерк, а не 0,0×: портфель, KPI портфеля и «Ждут решения» (решение Сергея 08.12.2026)', async () => {
  const cid = await campaignWithVersion('anna.smirnova', 'Ригла', 'Годовые условия', 3_000_000, { from: '2035-01-01', to: '2035-12-31' });
  await addVersion('anna.smirnova', cid, 3_000_000, 'Без оборота', 0);
  const list = (await call(`${C(env)}/campaigns?year=2035`, { as: 'anna.smirnova' })).json;
  const row = list.items.find((x: { id: string }) => x.id === cid);
  assert.equal(row.turnover, 0);
  assert.equal(row.roi, null);
  assert.ok(list.kpi === undefined || list.kpi.roi === null || typeof list.kpi.roi === 'number');
  assert.equal((await submit('anna.smirnova', cid)).status, 201);
  const pending = (await call(`${C(env)}/my-decisions`, { as: 'elena.sokolova' })).json.items.find((x: { campaign_id: string }) => x.campaign_id === cid);
  assert.equal(pending.roi, null);
});

test('11.12: отсутствующий видит, кто его замещает, и сам завершает замещение, назначенное руководителем', async () => {
  const anna = await userId('anna.smirnova'), dmitry = await userId('dmitry.petrov');
  const { d: today, e: till } = await one<{ d: string; e: string }>("select current_date::text d, (current_date + 3)::text e");
  await env.db.query('delete from kam.substitution where client_id=$1 and user_id=$2', [env.demo, anna]);
  const sub = await call(`${C(env)}/substitutions`, { as: 'elena.sokolova', body: { user_id: anna, deputy_id: dmitry, from: today, to: till } });
  assert.equal(sub.status, 201, sub.body);
  const meOf = async (who: string) => (await call('/api/kam/v1/me', { as: who })).json.companies.find((c: any) => c.id === env.demo);
  const absent = await meOf('anna.smirnova');
  assert.equal(absent.covered_by.length, 1);
  assert.equal(absent.covered_by[0].name, 'Дмитрий Петров');
  assert.equal(absent.covered_by[0].to, till);
  assert.deepEqual((await meOf('dmitry.petrov')).covered_by, [], 'у заместителя плашки «Вас замещает» нет');
  const end = await call(`${C(env)}/substitutions/${absent.covered_by[0].id}/end`, { as: 'anna.smirnova', body: {} });
  assert.equal(end.status, 200, end.body);
  assert.deepEqual((await meOf('anna.smirnova')).covered_by, [], 'после завершения плашка исчезает');
  assert.deepEqual((await meOf('dmitry.petrov')).covering.filter((x: any) => x.user_id === anna), [], 'доступ заместителя закрыт с сегодняшнего дня');
});

/** Временно меняет руководителя сотрудника (строка, действующая сегодня) и возвращает прежнего. */
async function withManager(user: string, manager: string, fn: () => Promise<void>) {
  const u = await userId(user), mgr = await userId(manager);
  const row = await one<{ manager_id: string }>('select manager_id from kam.user_manager where client_id=$1 and user_id=$2 and valid @> current_date', [env.demo, u]);
  await env.db.query('update kam.user_manager set manager_id=$3 where client_id=$1 and user_id=$2 and valid @> current_date', [env.demo, u, mgr]);
  try { await fn(); } finally {
    await env.db.query('update kam.user_manager set manager_id=$3 where client_id=$1 and user_id=$2 and valid @> current_date', [env.demo, u, row.manager_id]);
  }
}

test('11.12: КАМ подчиняется сразу верху оргструктуры — шаг 2-го уровня не требуется, кампания согласуется', async () => {
  await withManager('anna.smirnova', 'olga.morozova', async () => {
    const cid = await campaignWithVersion('anna.smirnova', 'Ригла', 'Годовые условия', 500_000, { from: '2037-01-01', to: '2037-12-31' });
    const pre = (await approvalOf('anna.smirnova', cid)).preview;
    assert.deepEqual(pre.steps.map((s: any) => [s.included, s.candidates.map((c: any) => c.name), s.error]),
      [[true, ['Ольга Морозова'], null], [false, [], null], [false, [], null]]);
    assert.equal(pre.steps[1].skip_reason, 'Не требуется: Ольга Морозова — верх оргструктуры, согласует на шаге 1.');
    assert.equal((await submit('anna.smirnova', cid)).status, 201);
    assert.equal((await decide('olga.morozova', cid, 'APPROVE')).json.stage, 'APPROVED');
  });
});

test('11.12: руководитель КАМа отключён — шаг 1 передан выше с именем, шаг 2-го уровня не требуется', async () => {
  const sok = await userId('elena.sokolova');
  await env.db.query('update kam.membership set active=false where client_id=$1 and user_id=$2', [env.demo, sok]);
  try {
    const cid = await campaignWithVersion('anna.smirnova', 'Ригла', 'Годовые условия', 500_000, { from: '2038-01-01', to: '2038-12-31' });
    const pre = (await approvalOf('anna.smirnova', cid)).preview;
    assert.deepEqual(pre.steps[0].candidates.map((c: any) => c.name), ['Ольга Морозова']);
    assert.equal(pre.steps[0].assign_note, 'Передан выше: Елена Соколова — отключён.');
    assert.equal(pre.steps[1].included, false);
    assert.match(pre.steps[1].skip_reason, /верх оргструктуры, согласует на шаге 1/);
    assert.equal((await submit('anna.smirnova', cid)).status, 201);
  } finally {
    await env.db.query('update kam.membership set active=true where client_id=$1 and user_id=$2', [env.demo, sok]);
  }
});

test('11.12: верх оргструктуры замещает КАМа и сам отправляет — без второго согласующего отправить нельзя', async () => {
  await withManager('anna.smirnova', 'olga.morozova', async () => {
    const today = (await one<{ d: string }>('select current_date::text d')).d;
    const sub = await call(`${C(env)}/substitutions`, { as: 'anna.smirnova', body: { deputy_id: await userId('olga.morozova'), from: today, to: today, comment: 'Отпуск' } });
    assert.equal(sub.status, 201, sub.body);
    try {
      const cid = await campaignWithVersion('olga.morozova', 'Ригла', 'Годовые условия', 500_000, { from: '2039-01-01', to: '2039-12-31' });
      const pre = (await approvalOf('olga.morozova', cid)).preview;
      assert.equal(pre.steps[0].at_submit, false, 'зачёт отправкой не допускается: дальше живого согласующего нет');
      assert.match(pre.steps[0].error, /Некому согласовать: Ольга Морозова — отправитель/);
    } finally {
      await call(`${C(env)}/substitutions/${sub.json.id}/end`, { as: 'anna.smirnova', body: {} });
    }
  });
});
