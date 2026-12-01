// Передача в «Договоры» (ТЗ §6.5): кнопка только у ответственного КАМа, API мастера по токену основной системы,
// приём файла из мастера, связь кампании с договором и её отмена.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { setup, api, C, type TestEnv } from './helpers.js';
import { signToken } from '../src/sso.js';

let env: TestEnv;
let call: ReturnType<typeof api>;
let fin: { id: string; owner: string; manager: string };
let confirmed: { id: string; owner: string };

before(async () => {
  process.env.CONTRACT_IMPORT_URL = 'https://app.truedata.test/contracts/import?campaign={campaign}&client={client}';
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

const token = (email: string) => signToken(env.keys.privatePem, { iss: 'test-platform', aud: 'pharmacheck-kam', sub: 'p-' + email, email, name: email, client: 'DEMO' });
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

test('кнопку «Передать в договоры» видит только ответственный КАМ на этапе финальных условий', async () => {
  const own = (await call(`${C(env)}/campaigns/${fin.id}`, { as: fin.owner })).json;
  assert.equal(own.transfer_url, `https://app.truedata.test/contracts/import?campaign=${fin.id}&client=DEMO`);
  assert.equal(own.contract, null);
  assert.equal((await call(`${C(env)}/campaigns/${fin.id}`, { as: fin.manager })).json.transfer_url, null, 'руководителю КАМ — нет');
  assert.equal((await call(`${C(env)}/campaigns/${confirmed.id}`, { as: confirmed.owner })).json.transfer_url, null, 'на этапе «Подтверждено» — нет');
  delete process.env.CONTRACT_IMPORT_URL;
  assert.equal((await call(`${C(env)}/campaigns/${fin.id}`, { as: fin.owner })).json.transfer_url, null, 'без адреса мастера — нет');
  process.env.CONTRACT_IMPORT_URL = 'https://app.truedata.test/contracts/import?campaign={campaign}&client={client}';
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
  // Одноразовый токен: повтор отклоняется.
  const t = token(fin.owner);
  assert.equal((await wizard('GET', I(fin.id), fin.owner, undefined, t)).statusCode, 200);
  assert.equal((await wizard('GET', I(fin.id), fin.owner, undefined, t)).statusCode, 401);
  // Руководитель КАМ и чужой токен — кампании «нет».
  assert.equal((await wizard('GET', I(fin.id), fin.manager)).statusCode, 404);
  const foreign = signToken(env.keys.privatePem, { iss: 'test-platform', aud: 'pharmacheck-kam', sub: 'x', email: fin.owner, name: 'x', client: 'OTHER' });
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

test('файл из мастера, связь с договором, повтор и отмена связи', async () => {
  const content = Buffer.from('Сеть;Тип плана;SKU\nРигла;Годовой;Кардиовел 5 мг\n');
  const sha = createHash('sha256').update(content).digest('hex');
  const m = multipart('Шаблон импорта.csv', content);
  const up = await env.app.inject({ method: 'POST', url: `${I(fin.id)}/files`, payload: m.payload, headers: { authorization: `Bearer ${token(fin.owner)}`, 'content-type': m.type } });
  assert.equal(up.statusCode, 201, up.body);
  assert.equal(up.json().sha256, sha);
  const kind = (await env.db.query<{ kind: string }>('select kind from kam.document where client_id=$1 and id=$2', [env.demo, up.json().id])).rows[0]!.kind;
  assert.equal(kind, 'CONTRACT_FILE');
  const m2 = multipart('Копия.csv', content);
  const again = await env.app.inject({ method: 'POST', url: `${I(fin.id)}/files`, payload: m2.payload, headers: { authorization: `Bearer ${token(fin.owner)}`, 'content-type': m2.type } });
  assert.equal(again.statusCode, 200, again.body);
  assert.equal(again.json().duplicate, true, 'то же содержимое не создаёт дубль');

  const wrong = await wizard('POST', `${I(fin.id)}/contract`, fin.owner, { contract_id: 'C-1', contract_number: '17/2027', contract_url: 'https://app.truedata.test/contracts/C-1', file_sha256: 'a'.repeat(64) });
  assert.equal(wrong.json().error.code, 'FILE_NOT_IN_CAMPAIGN');
  const linked = await wizard('POST', `${I(fin.id)}/contract`, fin.owner, { contract_id: 'C-1', contract_number: '17/2027', contract_url: 'https://app.truedata.test/contracts/C-1', file_sha256: sha });
  assert.equal(linked.statusCode, 201, linked.body);
  const card = (await call(`${C(env)}/campaigns/${fin.id}`, { as: fin.owner })).json;
  assert.equal(card.transfer_url, null, 'при действующем договоре кнопки нет');
  assert.equal(card.contract.contract_number, '17/2027');
  assert.equal(card.contract.file_name, 'Шаблон импорта.csv');
  assert.equal((await call(`${C(env)}/campaigns/${fin.id}`, { as: fin.manager })).json.contract.contract_id, 'C-1', 'связь видна и руководителю');
  assert.ok(card.events.some((e: { kind: string }) => e.kind === 'CONTRACT_LINKED'));
  // Повтор того же сообщения — тот же результат; другой договор — отказ; новая передача недоступна в мастере.
  assert.equal((await wizard('POST', `${I(fin.id)}/contract`, fin.owner, { contract_id: 'C-1', file_sha256: sha })).statusCode, 200);
  assert.equal((await wizard('POST', `${I(fin.id)}/contract`, fin.owner, { contract_id: 'C-2', file_sha256: sha })).json().error.code, 'CONTRACT_EXISTS');
  assert.equal((await wizard('GET', I(fin.id), fin.owner)).json().contract.contract_id, 'C-1');

  const unl = await wizard('POST', `${I(fin.id)}/contract/unlink`, fin.owner, { contract_id: 'C-1', reason: 'Договор удалён в основной системе' });
  assert.equal(unl.statusCode, 200, unl.body);
  assert.equal((await wizard('POST', `${I(fin.id)}/contract/unlink`, fin.owner, { contract_id: 'C-1' })).json().error.code, 'CONTRACT_NOT_LINKED');
  const after = (await call(`${C(env)}/campaigns/${fin.id}`, { as: fin.owner })).json;
  assert.ok(after.transfer_url, 'после отмены связи кнопка снова доступна');
  assert.equal(after.contract, null);
  const kinds = after.events.map((e: { kind: string }) => e.kind);
  assert.ok(kinds.includes('CONTRACT_LINKED') && kinds.includes('CONTRACT_UNLINKED'));
});
