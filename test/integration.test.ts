// Передача в «Договоры» (ТЗ §6.5): кнопка только у ответственного КАМа с правом вести кампании, API мастера по токену
// сервера основной системы (отдельный aud), приём файла из мастера, связь с договором, повторы, отмена и откат на v0.7.2.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { setup, api, C, type TestEnv } from './helpers.js';
import { signToken } from '../src/sso.js';
import { withRollback } from '../src/db.js';
import { blobPath, filesDir } from '../src/files.js';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

const URL_TPL = 'https://app.truedata.test/contracts/import?campaign={campaign}&client={client}';
let env: TestEnv;
let call: ReturnType<typeof api>;
let fin: { id: string; owner: string; manager: string };
let confirmed: { id: string; owner: string };

before(async () => {
  process.env.CONTRACT_IMPORT_URL = URL_TPL;
  env = await setup();
  call = api(env);
  const q = async (stage: string) => (await env.db.query<{ id: string; owner: string; manager: string | null }>(
    `select c.id, u.email owner, mu.email manager from kam.campaign_with_owner c join kam.app_user u on u.id = c.owner_id
       left join kam.user_manager m on m.client_id = c.client_id and m.user_id = c.owner_id
       left join kam.app_user mu on mu.id = m.manager_id
      where c.client_id=$1 and c.stage=$2 order by c.number limit 1`, [env.demo, stage])).rows[0]!;
  const f = await q('FINAL');
  fin = { id: f.id, owner: f.owner, manager: f.manager! };
  const k = await q('CONFIRMED');
  confirmed = { id: k.id, owner: k.owner };
  for (const e of [fin.owner, fin.manager, confirmed.owner]) await env.login(e);
});
after(async () => { await env.close(); delete process.env.CONTRACT_IMPORT_URL; });

const token = (email: string, aud = 'pharmacheck-kam-contracts') => signToken(env.keys.privatePem, { iss: 'test-platform', aud, sub: 'p-' + email, email, name: email, client: 'DEMO' });
const I = (id: string) => `/api/kam/v1/integration/campaigns/${id}`;
const wizard = (method: 'GET' | 'POST', url: string, as: string, payload?: unknown, t = token(as)) =>
  env.app.inject({ method, url, payload: payload as never, headers: { authorization: `Bearer ${t}` } });
function multipart(name: string, content: Buffer) {
  const boundary = '----kam' + Math.random().toString(16).slice(2);
  return {
    payload: Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`), content, Buffer.from(`\r\n--${boundary}--\r\n`)]),
    type: `multipart/form-data; boundary=${boundary}`,
  };
}

/** Временно снимает с сотрудника бизнес-роли (право CAMPAIGN_EDIT) и возвращает их. */
async function withoutRoles(email: string, fn: () => Promise<void>) {
  const uid = (await env.db.query<{ id: string }>('select id from kam.app_user where email=$1', [email])).rows[0]!.id;
  const saved = (await env.db.query<{ role_id: string }>('select role_id from kam.user_business_role where client_id=$1 and user_id=$2', [env.demo, uid])).rows;
  await env.db.query('delete from kam.user_business_role where client_id=$1 and user_id=$2', [env.demo, uid]);
  try { await fn(); } finally {
    for (const r of saved) await env.db.query('insert into kam.user_business_role(client_id, user_id, role_id) values ($1,$2,$3)', [env.demo, uid, r.role_id]);
  }
}

test('кнопку «Передать в договоры» видит только ответственный КАМ с правом вести кампании на этапе финальных условий', async () => {
  const own = (await call(`${C(env)}/campaigns/${fin.id}`, { as: fin.owner })).json;
  assert.equal(own.transfer_url, `https://app.truedata.test/contracts/import?campaign=${fin.id}&client=DEMO`);
  assert.equal(own.contract, null);
  assert.equal((await call(`${C(env)}/campaigns/${fin.id}`, { as: fin.manager })).json.transfer_url, null, 'руководителю КАМ — нет');
  assert.equal((await call(`${C(env)}/campaigns/${confirmed.id}`, { as: confirmed.owner })).json.transfer_url, null, 'на этапе «Подтверждено» — нет');
  delete process.env.CONTRACT_IMPORT_URL;
  assert.equal((await call(`${C(env)}/campaigns/${fin.id}`, { as: fin.owner })).json.transfer_url, null, 'без адреса мастера — нет');
  assert.equal((await wizard('GET', I(fin.id), fin.owner)).statusCode, 404, 'без адреса мастера API выключено');
  process.env.CONTRACT_IMPORT_URL = URL_TPL;
});

test('мастер получает сводку и вложения по токену ответственного КАМа; прочие токены отклоняются', async () => {
  const r = await wizard('GET', I(fin.id), fin.owner);
  assert.equal(r.statusCode, 200, r.body);
  const s = r.json();
  assert.equal(s.campaign.id, fin.id);
  assert.equal(s.client, 'DEMO');
  assert.equal(s.currency, 'RUB');
  assert.equal(s.tax_id_label, 'ИНН');
  assert.ok(s.network.name && s.legal_entities.length > 0 && s.version.cells.length > 0);
  assert.deepEqual(s.version.profile, { rows: 'BRAND', volume: 'MONEY', invest: 'MONEY' });
  assert.equal(s.version.cells[0].sku_code, null, 'строки по брендам — без SKU');
  // Строки по SKU: у ячейки финальной версии — SKU с кодом ERP, упаковки, цена и процент (v0.8.10).
  const cell = (await env.db.query<{ brand_id: string; period_key: string }>(
    'select x.brand_id, x.period_key from kam.offer_version_cell x join kam.campaign c on c.client_id=x.client_id and c.final_version_id=x.version_id where c.id=$1 limit 1', [fin.id])).rows[0]!;
  const sku = (await env.db.query<{ id: string }>("insert into kam.sku(client_id, id, brand_id, code, name) values ($1, gen_random_uuid(), $2, 'ERP-777', 'Тест SKU №30') returning id", [env.demo, cell.brand_id])).rows[0]!.id;
  // Версии неизменяемы (триггер): тест подменяет ячейку в обход него, в одной транзакции.
  const cl = await env.db.connect();
  try {
    await cl.query('begin'); await cl.query('set local session_replication_role = replica');
    await cl.query(`update kam.offer_version_cell x set sku_id=$3, qty=1000, price=150.5, invest_pct=12.5, volume_input='QTY', invest_input='PCT'
                      from kam.campaign c where c.client_id=x.client_id and c.final_version_id=x.version_id and c.id=$1 and x.brand_id=$2 and x.period_key=$4`,
      [fin.id, cell.brand_id, sku, cell.period_key]);
    await cl.query('commit');
  } catch (e) { await cl.query('rollback'); throw e; } finally { cl.release(); }
  const withSku = (await wizard('GET', I(fin.id), fin.owner)).json().version.cells.find((x: { sku_code: string | null }) => x.sku_code === 'ERP-777');
  assert.deepEqual([withSku.sku, withSku.qty, withSku.price, withSku.invest_pct], ['Тест SKU №30', 1000, 150.5, 12.5]);
  // Одноразовый токен: повтор отклоняется.
  const t = token(fin.owner);
  assert.equal((await wizard('GET', I(fin.id), fin.owner, undefined, t)).statusCode, 200);
  assert.equal((await wizard('GET', I(fin.id), fin.owner, undefined, t)).statusCode, 401);
  // Токен входа (другой aud) API мастера не открывает.
  assert.equal((await wizard('GET', I(fin.id), fin.owner, undefined, token(fin.owner, 'pharmacheck-kam'))).statusCode, 401);
  // Руководитель КАМ и чужой токен — кампании «нет».
  assert.equal((await wizard('GET', I(fin.id), fin.manager)).statusCode, 404);
  const foreign = signToken(env.keys.privatePem, { iss: 'test-platform', aud: 'pharmacheck-kam-contracts', sub: 'x', email: fin.owner, name: 'x', client: 'OTHER' });
  assert.equal((await wizard('GET', I(fin.id), fin.owner, undefined, foreign)).statusCode, 404);
  assert.equal((await env.app.inject({ method: 'GET', url: I(fin.id) })).statusCode, 401);
  // Кампания не на финальном этапе.
  assert.equal((await wizard('GET', I(confirmed.id), confirmed.owner)).json().error.code, 'NOT_FINAL');

  const files = (await wizard('GET', `${I(fin.id)}/files`, fin.owner)).json().items;
  assert.ok(files.length > 0);
  assert.match(files[0].sha256, /^[0-9a-f]{64}$/);
  const file = await wizard('GET', `${I(fin.id)}/files/${files[0].id}`, fin.owner);
  assert.equal(file.statusCode, 200);
  assert.equal(createHash('sha256').update(file.rawPayload).digest('hex'), files[0].sha256);
});

test('отозванное право вести кампании и заблокированная связанная учётная запись закрывают передачу', async () => {
  await withoutRoles(fin.owner, async () => {
    assert.equal((await call(`${C(env)}/campaigns/${fin.id}`, { as: fin.owner })).json.transfer_url, null, 'кнопки нет без CAMPAIGN_EDIT');
    assert.equal((await wizard('GET', I(fin.id), fin.owner)).statusCode, 404, 'мастер — отказ без CAMPAIGN_EDIT');
  });
  // Учётная запись платформы связана с заблокированным сотрудником: замена по почте не выполняется.
  const blocked = randomUUID();
  await env.db.query("insert into kam.app_user(id, email, display_name, disabled) values ($1, $2, 'Заблокирован', true)", [blocked, `blocked-${blocked}@demo.test`]);
  await env.db.query("insert into kam.external_identity(issuer, subject, user_id) values ('test-platform', $1, $2)", ['p-' + fin.owner, blocked]);
  try {
    assert.equal((await wizard('GET', I(fin.id), fin.owner)).statusCode, 404);
  } finally {
    await env.db.query("delete from kam.external_identity where issuer='test-platform' and subject=$1", ['p-' + fin.owner]);
  }
  assert.equal((await wizard('GET', I(fin.id), fin.owner)).statusCode, 200);
});

test('файл из мастера, связь с договором, повторы, архивирование файла и отмена связи', async () => {
  const content = Buffer.from('Сеть;Тип плана;SKU\nРигла;Годовой;Кардиовел 5 мг\n');
  const sha = createHash('sha256').update(content).digest('hex');
  const m = multipart('Шаблон импорта.csv', content);
  const up = await env.app.inject({ method: 'POST', url: `${I(fin.id)}/files`, payload: m.payload, headers: { authorization: `Bearer ${token(fin.owner)}`, 'content-type': m.type } });
  assert.equal(up.statusCode, 201, up.body);
  assert.equal(up.json().sha256, sha);
  const docId = up.json().id as string;
  const kind = (await env.db.query<{ kind: string }>('select kind from kam.document where client_id=$1 and id=$2', [env.demo, docId])).rows[0]!.kind;
  assert.equal(kind, 'CONTRACT_FILE');
  const m2 = multipart('Копия.csv', content);
  const again = await env.app.inject({ method: 'POST', url: `${I(fin.id)}/files`, payload: m2.payload, headers: { authorization: `Bearer ${token(fin.owner)}`, 'content-type': m2.type } });
  assert.equal(again.statusCode, 200, again.body);
  assert.equal(again.json().duplicate, true, 'то же содержимое не создаёт дубль');

  const C1 = { contract_id: 'C-1', contract_number: '17/2027', contract_url: 'https://app.truedata.test/contracts/C-1', file_sha256: sha };
  const post = (b: unknown) => wizard('POST', `${I(fin.id)}/contract`, fin.owner, b);
  // Первичная регистрация: номер и ссылка на адрес основной системы обязательны, файл должен быть в кампании.
  assert.equal((await post({ ...C1, contract_number: '' })).json().error.field, 'contract_number');
  assert.equal((await post({ ...C1, contract_url: undefined })).json().error.field, 'contract_url');
  assert.equal((await post({ ...C1, contract_url: 'https://evil.test/contracts/C-1' })).json().error.field, 'contract_url');
  assert.equal((await post({ ...C1, contract_url: 'http://app.truedata.test/contracts/C-1' })).json().error.field, 'contract_url');
  assert.equal((await post({ ...C1, file_sha256: 'a'.repeat(64) })).json().error.code, 'FILE_NOT_IN_CAMPAIGN');
  const linked = await post(C1);
  assert.equal(linked.statusCode, 201, linked.body);
  assert.deepEqual(linked.json(), { contract_id: 'C-1', document_id: docId, active: true, replay: false });
  const card = (await call(`${C(env)}/campaigns/${fin.id}`, { as: fin.owner })).json;
  assert.equal(card.transfer_url, null, 'при действующем договоре кнопки нет');
  assert.equal(card.contract.contract_number, '17/2027');
  assert.equal(card.contract.contract_url, C1.contract_url, 'ссылка «открыть» есть всегда');
  assert.equal(card.contract.file_name, 'Шаблон импорта.csv');
  assert.equal((await call(`${C(env)}/campaigns/${fin.id}`, { as: fin.manager })).json.contract.contract_id, 'C-1', 'связь видна и руководителю');
  assert.ok(card.events.some((e: { kind: string }) => e.kind === 'CONTRACT_LINKED'));

  // Повтор — сохранённый результат; другие реквизиты того же договора и другой договор — отказ.
  assert.deepEqual((await post(C1)).json(), { contract_id: 'C-1', document_id: docId, active: true, replay: true });
  assert.equal((await post({ ...C1, contract_number: '18/2027' })).json().error.code, 'CONTRACT_MISMATCH');
  assert.equal((await post({ ...C1, contract_id: 'C-2', contract_url: 'https://app.truedata.test/contracts/C-2' })).json().error.code, 'CONTRACT_EXISTS');
  assert.equal((await wizard('GET', I(fin.id), fin.owner)).json().contract.contract_id, 'C-1');

  // Файл заархивирован и загружен заново другим документом: повтор отвечает исходным вложением.
  await env.db.query('update kam.document set archived_at=now(), archive_reason=$3 where client_id=$1 and id=$2', [env.demo, docId, 'Заменён']);
  const m3 = multipart('Повторно.csv', content);
  const reup = await env.app.inject({ method: 'POST', url: `${I(fin.id)}/files`, payload: m3.payload, headers: { authorization: `Bearer ${token(fin.owner)}`, 'content-type': m3.type } });
  assert.equal(reup.statusCode, 201, reup.body);
  assert.notEqual(reup.json().id, docId);
  const replay = await post(C1);
  assert.equal(replay.statusCode, 200, replay.body);
  assert.equal(replay.json().document_id, docId);

  const unl = await wizard('POST', `${I(fin.id)}/contract/unlink`, fin.owner, { contract_id: 'C-1', reason: 'Договор удалён в основной системе' });
  assert.equal(unl.statusCode, 200, unl.body);
  assert.equal((await wizard('POST', `${I(fin.id)}/contract/unlink`, fin.owner, { contract_id: 'C-1' })).json().replay, true, 'повтор отмены — тот же ответ');
  // Запоздалый повтор сообщения о создании не восстанавливает отменённую связь.
  const late = await post(C1);
  assert.equal(late.statusCode, 200, late.body);
  assert.equal(late.json().active, false);
  const after = (await call(`${C(env)}/campaigns/${fin.id}`, { as: fin.owner })).json;
  assert.ok(after.transfer_url, 'после отмены связи кнопка снова доступна');
  assert.equal(after.contract, null);
  const kinds = after.events.map((e: { kind: string }) => e.kind);
  assert.deepEqual(kinds.filter((k: string) => k.startsWith('CONTRACT_')).sort(), ['CONTRACT_LINKED', 'CONTRACT_UNLINKED']);
  const audit = (await env.db.query<{ action: string; after: { contract_number: string } }>(
    "select action, after from kam.audit_event where client_id=$1 and action like 'CONTRACT_%' and after->>'contract_id' = 'C-1' order by recorded_at", [env.demo])).rows;
  assert.deepEqual(audit.map((a) => a.action), ['CONTRACT_LINK', 'CONTRACT_UNLINK']);
  assert.equal(audit[1]!.after.contract_number, '17/2027');

  // Отмена дошла раньше создания: сохраняется, запоздалое создание связь не открывает.
  const C9 = { ...C1, contract_id: 'C-9', contract_number: '99/2027', contract_url: 'https://app.truedata.test/contracts/C-9' };
  const early = await wizard('POST', `${I(fin.id)}/contract/unlink`, fin.owner, { contract_id: 'C-9', reason: 'Отменён до подтверждения' });
  assert.equal(early.statusCode, 200, early.body);
  assert.equal(early.json().linked, false);
  assert.equal((await wizard('POST', `${I(fin.id)}/contract/unlink`, fin.owner, { contract_id: 'C-9' })).json().replay, true);
  const lateC9 = await post(C9);
  assert.equal(lateC9.statusCode, 200, lateC9.body);
  assert.equal(lateC9.json().active, false);
  assert.equal(lateC9.json().cancelled, true);
  const afterC9 = (await call(`${C(env)}/campaigns/${fin.id}`, { as: fin.owner })).json;
  assert.equal(afterC9.contract, null, 'отменённый договор в карточке не появляется');
  assert.ok(afterC9.transfer_url, 'кнопка передачи остаётся');

  // Новая передача после отмены — другим договором.
  const C3 = { ...C1, contract_id: 'C-3', contract_number: '19/2027', contract_url: 'https://app.truedata.test/contracts/C-3' };
  assert.equal((await post(C3)).statusCode, 201);

  // Замена договора: регистрация нового раньше отмены старого — повторимый 409; после отмены повтор проходит.
  const C4 = { ...C1, contract_id: 'C-4', contract_number: '20/2027', contract_url: 'https://app.truedata.test/contracts/C-4' };
  assert.equal((await post(C4)).json().error.code, 'CONTRACT_EXISTS');
  assert.equal((await wizard('POST', `${I(fin.id)}/contract/unlink`, fin.owner, { contract_id: 'C-3', reason: 'Заменён договором 20/2027' })).statusCode, 200);
  assert.equal((await post(C4)).statusCode, 201);
  const replaced = (await call(`${C(env)}/campaigns/${fin.id}`, { as: fin.owner })).json;
  assert.equal(replaced.contract.contract_id, 'C-4');
  assert.equal(replaced.contract.contract_url, C4.contract_url);
});

test('после отката на v0.7.2 очистка компании со связями (действующей и отменённой) проходит без ошибок', async () => {
  const n = (await env.db.query<{ n: number }>('select count(*)::int n from kam.campaign_contract where client_id=$1', [env.demo])).rows[0]!.n;
  assert.ok(n >= 2, 'есть действующая и отменённая связь');
  assert.ok((await env.db.query('select 1 from kam.campaign_contract_cancel where client_id=$1', [env.demo])).rowCount! >= 1, 'есть заранее сохранённая отмена');
  // Порядок удаления из v0.7.2 (сброс демо-данных и полная очистка): таблицу связей он не знает.
  const reset072 = ['email_outbox', 'notification', 'campaign_comment', 'activity', 'network_contact', 'approval_step', 'approval', 'substitution',
    'offer_version_document', 'offer_version_brand_note', 'offer_version_cell', 'offer_version', 'document', 'prior_period', 'campaign_event',
    'campaign_legal_entity', 'campaign', 'campaign_counter', 'kam_assignment', 'legal_entity', 'network', 'idempotency_request'];
  const purge072 = ['email_outbox', 'notification', 'notification_pref', 'campaign_comment', 'activity', 'network_contact', 'approval_step', 'approval', 'route_rule', 'route_template', 'substitution', 'offer_version_document', 'offer_version_brand_note', 'offer_version_cell', 'offer_version', 'document', 'prior_period', 'client_setting', 'campaign_event', 'campaign_legal_entity', 'campaign', 'campaign_counter', 'kam_assignment', 'legal_entity', 'network', 'network_group',
    'user_brand', 'brand', 'user_manager', 'user_business_role', 'business_role', 'campaign_type', 'idempotency_request', 'audit_event', 'membership'];
  for (const tables of [reset072, purge072]) {
    await withRollback(env.db, async (tx) => {
      await tx.query('alter table kam.audit_event disable trigger audit_event_no_update');
      await tx.query("select set_config('kam.purge', 'on', true)");
      await tx.query('update kam.campaign set confirmation_document_id=null, final_document_id=null, confirmed_version_id=null, final_version_id=null where client_id=$1', [env.demo]);
      for (const t of tables) await tx.query(`delete from kam.${t} where client_id = $1`, [env.demo]);
      const left = (await tx.query<{ n: number }>('select count(*)::int n from kam.campaign_contract where client_id=$1', [env.demo])).rows[0]!.n;
      assert.equal(left, 0);
      assert.equal((await tx.query('select 1 from kam.campaign_contract_cancel where client_id=$1', [env.demo])).rowCount, 0);
    });
  }
});

/** Администратор меняет роли сотрудника (как updateUser: блокирует членство), пока запрос мастера уже начат. */
async function revokeDuring(email: string, request: () => Promise<{ statusCode: number; body: string }>) {
  const uid = (await env.db.query<{ id: string }>('select id from kam.app_user where email=$1', [email])).rows[0]!.id;
  const saved = (await env.db.query<{ role_id: string }>('select role_id from kam.user_business_role where client_id=$1 and user_id=$2', [env.demo, uid])).rows;
  const admin = await env.db.connect();
  try {
    await admin.query('begin');
    await admin.query('select 1 from kam.membership where client_id=$1 and user_id=$2 for update', [env.demo, uid]);
    await admin.query('delete from kam.user_business_role where client_id=$1 and user_id=$2', [env.demo, uid]);
    const pending = request();
    await new Promise((r) => setTimeout(r, 300));
    await admin.query('commit');
    return await pending;
  } finally {
    admin.release();
    for (const x of saved) await env.db.query('insert into kam.user_business_role(client_id, user_id, role_id) values ($1,$2,$3) on conflict do nothing', [env.demo, uid, x.role_id]);
  }
}

test('право, отозванное во время записи связи или приёма файла, операцию не пропускает', async () => {
  const content = Buffer.from(`гонка ${randomUUID()}`);
  const sha = createHash('sha256').update(content).digest('hex');
  const upload = (name: string, body: Buffer) => {
    const m = multipart(name, body);
    return env.app.inject({ method: 'POST', url: `${I(fin.id)}/files`, payload: m.payload, headers: { authorization: `Bearer ${token(fin.owner)}`, 'content-type': m.type } });
  };
  // Сначала снимаем действующую связь (C-4 из предыдущего теста), чтобы новая регистрация была возможна.
  await wizard('POST', `${I(fin.id)}/contract/unlink`, fin.owner, { contract_id: 'C-4' });
  assert.equal((await upload('Гонка.csv', content)).statusCode, 201);
  const r = await revokeDuring(fin.owner, () => wizard('POST', `${I(fin.id)}/contract`, fin.owner,
    { contract_id: 'C-R', contract_number: 'R/2027', contract_url: 'https://app.truedata.test/contracts/C-R', file_sha256: sha }));
  assert.equal(r.statusCode, 404, r.body);
  assert.equal((await env.db.query("select 1 from kam.campaign_contract where client_id=$1 and contract_id='C-R'", [env.demo])).rowCount, 0);

  const other = Buffer.from(`файл ${randomUUID()}`);
  const u = await revokeDuring(fin.owner, () => upload('После отзыва.csv', other));
  assert.equal(u.statusCode, 404, u.body);
  const otherSha = createHash('sha256').update(other).digest('hex');
  assert.equal((await env.db.query('select 1 from kam.document where client_id=$1 and sha256=$2', [env.demo, otherSha])).rowCount, 0);
  // Файл, запись о котором не состоялась, не остаётся на диске — ни в хранилище, ни во временной папке.
  assert.equal(existsSync(blobPath(filesDir(), env.demo, otherSha)), false, 'файла нет в хранилище');
  assert.deepEqual(existsSync(path.join(filesDir(), '.tmp')) ? readdirSync(path.join(filesDir(), '.tmp')) : [], [], 'временная папка пуста');
  assert.equal(existsSync(blobPath(filesDir(), env.demo, sha)), true, 'принятый ранее файл на месте');
});
