import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, api, C, multipart, type TestEnv } from './helpers.js';

let env: TestEnv;
let call: ReturnType<typeof api>;
before(async () => { env = await setup(); call = api(env); });
after(async () => { await env.close(); });

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');

async function campaignOf(login: string, stage = 'NEGOTIATION') {
  const r = await env.db.query<{ id: string }>(
    `select c.id from kam.campaign c join kam.app_user u on u.id = c.owner_id where u.email=$1 and c.stage=$2 order by c.number limit 1`, [`${login}@demo.test`, stage]);
  return r.rows[0]!.id;
}
const upload = async (as: string, campaign: string, file: { name: string; content: Buffer }, fields: Record<string, string> = { kind: 'NETWORK_OFFER' }) => {
  const token = env.tokens[as] ?? (await env.login(as));
  const mp = multipart(fields, file);
  const res = await env.app.inject({ method: 'POST', url: `${C(env)}/campaigns/${campaign}/documents`, headers: { ...mp.headers, authorization: `Bearer ${token}` }, payload: mp.payload });
  return { status: res.statusCode, json: res.json() };
};

test('загрузка, список, просмотр PDF и скачивание; повтор того же файла не создаёт дубль', async () => {
  const id = await campaignOf('anna.smirnova');
  const up = await upload('anna.smirnova', id, { name: 'Предложение сети.pdf', content: PDF }, { kind: 'NETWORK_OFFER', comment: 'Ответ сети от 12.11' });
  assert.equal(up.status, 201);
  const again = await upload('anna.smirnova', id, { name: 'копия.pdf', content: PDF });
  assert.deepEqual([again.json.id, again.json.duplicate, again.json.sha256], [up.json.id, true, up.json.sha256]);
  assert.equal(again.json.existing.file_name, 'Предложение сети.pdf', 'в ответе — какой документ уже есть, под прежним именем');
  assert.equal(again.json.existing.kind, 'NETWORK_OFFER');
  const list = (await call(`${C(env)}/campaigns/${id}/documents`, { as: 'anna.smirnova' })).json.items;
  const doc = list.find((d: any) => d.id === up.json.id);
  assert.equal(doc.file_name, 'Предложение сети.pdf');
  assert.equal(doc.previewable, true);
  assert.equal(doc.comment, 'Ответ сети от 12.11');
  const auth = { authorization: `Bearer ${env.tokens['anna.smirnova']}` };
  const view = await env.app.inject({ method: 'GET', url: `${C(env)}/campaigns/${id}/documents/${up.json.id}/file?inline=1`, headers: auth });
  assert.equal(view.headers['content-type'], 'application/pdf');
  assert.match(String(view.headers['content-disposition']), /^inline;/);
  assert.match(String(view.headers['content-security-policy']), /default-src 'none'/);
  assert.equal(view.rawPayload.toString(), PDF.toString());
  const dl = await env.app.inject({ method: 'GET', url: `${C(env)}/campaigns/${id}/documents/${up.json.id}/file`, headers: auth });
  assert.equal(dl.headers['content-type'], 'application/octet-stream');
  assert.match(String(dl.headers['content-disposition']), /^attachment;.*filename\*=UTF-8''%D0%9F/);
  const events = (await call(`${C(env)}/campaigns/${id}`, { as: 'anna.smirnova' })).json.events;
  assert.equal(events[0].kind, 'DOCUMENT_UPLOADED');
});

test('Excel не открывается в браузере, а скачивается; исполняемые файлы не принимаются', async () => {
  const id = await campaignOf('anna.smirnova');
  const xl = await upload('anna.smirnova', id, { name: 'расчёт.xlsx', content: Buffer.from('PK\u0003\u0004 fake xlsx') }, { kind: 'CALCULATION' });
  const auth = { authorization: `Bearer ${env.tokens['anna.smirnova']}` };
  const res = await env.app.inject({ method: 'GET', url: `${C(env)}/campaigns/${id}/documents/${xl.json.id}/file?inline=1`, headers: auth });
  assert.match(String(res.headers['content-disposition']), /^attachment;/);
  assert.equal((await upload('anna.smirnova', id, { name: 'setup.exe', content: Buffer.from('MZ....') })).json.error.code, 'FILE_TYPE_BLOCKED');
  assert.equal((await upload('anna.smirnova', id, { name: 'отчёт.pdf', content: Buffer.from('MZ\u0090\u0000 disguised') })).json.error.code, 'FILE_TYPE_BLOCKED');
  assert.equal((await upload('anna.smirnova', id, { name: 'page.html', content: Buffer.from('<script>') })).json.error.code, 'FILE_TYPE_BLOCKED');
  // Отклонённые файлы не остаются в хранилище: на диске только файлы принятых документов.
  const { readdir } = await import('node:fs/promises');
  const path = await import('node:path');
  const { createHash } = await import('node:crypto');
  const walk = async (dir: string): Promise<string[]> => (await Promise.all((await readdir(dir, { withFileTypes: true }))
    .map((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : Promise.resolve([e.name]))))).flat();
  const blobs = await walk(path.join(process.env.FILES_DIR!, env.demo));
  for (const bad of ['MZ....', 'MZ\u0090\u0000 disguised', '<script>']) {
    assert.ok(!blobs.includes(createHash('sha256').update(Buffer.from(bad)).digest('hex')), bad);
  }
  assert.equal((await upload('anna.smirnova', id, { name: 'пустой.pdf', content: Buffer.alloc(0) })).json.error.field, 'file');
  assert.equal((await upload('anna.smirnova', id, { name: 'x.pdf', content: PDF }, { kind: 'WHATEVER' })).json.error.field, 'kind');
});

test('архив с причиной; архивный документ нельзя приложить к версии; чужой КАМ — 404', async () => {
  const id = await campaignOf('dmitry.petrov');
  const up = await upload('dmitry.petrov', id, { name: 'протокол.pdf', content: Buffer.from('%PDF-1.4 protocol') }, { kind: 'MEETING_MINUTES' });
  const url = `${C(env)}/campaigns/${id}/documents/${up.json.id}`;
  assert.equal((await call(`${url}/archive`, { as: 'dmitry.petrov', body: {} })).json.error.field, 'reason');
  assert.equal((await call(`${url}/archive`, { as: 'dmitry.petrov', body: { reason: 'Загружен по ошибке' } })).status, 200);
  const card = await call(`${C(env)}/campaigns/${id}`, { as: 'dmitry.petrov' });
  const brand = (await env.db.query<{ id: string }>("select id from kam.brand where name='Кардиовел'")).rows[0]!.id;
  const draft = (await call(`${C(env)}/campaigns/${id}/versions/draft`, { as: 'dmitry.petrov' })).json;
  const v = await call(`${C(env)}/campaigns/${id}/versions`, { as: 'dmitry.petrov', ifMatch: card.etag,
    body: { justification: 'Проверка', cells: [{ brand_id: brand, period_key: draft.periods[0].key, investment: 1, turnover: 2 }], document_ids: [up.json.id] } });
  assert.equal(v.json.error.field, 'document_ids');
  assert.equal((await env.app.inject({ method: 'GET', url: `${url}/file`, headers: { authorization: `Bearer ${await env.login('ilya.ivanov')}` } })).statusCode, 404);
  assert.equal((await upload('ilya.ivanov', id, { name: 'x.pdf', content: PDF })).status, 404);
});

test('в отменённую кампанию документы не загружаются', async () => {
  const id = (await env.db.query<{ id: string; email: string }>(
    "select c.id, u.email from kam.campaign c join kam.app_user u on u.id = c.owner_id where c.stage='CANCELLED' limit 1")).rows[0]!;
  const login = (await env.db.query<{ email: string }>("select u.email from kam.campaign c join kam.app_user u on u.id = c.owner_id where c.id=$1", [id.id])).rows[0]!.email.split('@')[0]!;
  assert.equal((await upload(login, id.id, { name: 'x.pdf', content: PDF })).json.error.code, 'STAGE_LOCKED');
});

test('у демо-кампаний есть версии с файлами предложения', async () => {
  const r = (await env.db.query<{ v: number; d: number }>('select count(*)::int v, (select count(*)::int from kam.document) d from kam.offer_version')).rows[0]!;
  assert.ok(r.v > 60 && r.d >= r.v);
});

// Хранилище общее для документов компании: одинаковые байты лежат одним файлом (client_id + sha256).
const blobOf = async (sha: string) => {
  const path = await import('node:path');
  return path.join(process.env.FILES_DIR!, env.demo, sha.slice(0, 2), sha);
};
const download = (as: string, campaign: string, doc: string) =>
  env.app.inject({ method: 'GET', url: `${C(env)}/campaigns/${campaign}/documents/${doc}/file`, headers: { authorization: `Bearer ${env.tokens[as]}` } });
async function twoCampaigns(login: string) {
  const r = await env.db.query<{ id: string }>(
    `select c.id from kam.campaign c join kam.app_user u on u.id = c.owner_id where u.email=$1 and c.stage='NEGOTIATION' order by c.number limit 2`, [`${login}@demo.test`]);
  assert.equal(r.rows.length, 2, 'нужны две кампании одного КАМа');
  return [r.rows[0]!.id, r.rows[1]!.id] as const;
}
const tmpFiles = async () => {
  const { readdir } = await import('node:fs/promises');
  const path = await import('node:path');
  return readdir(path.join(process.env.FILES_DIR!, '.tmp')).catch(() => [] as string[]);
};

test('после неполного восстановления хранилища повторная загрузка возвращает файл обеим кампаниям', async () => {
  const { rm } = await import('node:fs/promises');
  const [a, b] = await twoCampaigns('anna.smirnova');
  const content = Buffer.from(`общий файл ${Date.now()}`);
  const first = await upload('anna.smirnova', a, { name: 'общий.txt', content });
  const second = await upload('anna.smirnova', b, { name: 'общий.txt', content });
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  // Восстановление: записи в базе есть, файла на диске нет.
  await rm(await blobOf(first.json.sha256));
  assert.equal((await download('anna.smirnova', a, first.json.id)).statusCode, 500);
  const again = await upload('anna.smirnova', a, { name: 'общий.txt', content });
  assert.equal(again.status, 200);
  assert.deepEqual([again.json.id, again.json.duplicate], [first.json.id, true], 'существующий документ не меняется');
  for (const [c, d] of [[a, first.json.id], [b, second.json.id]] as const) {
    const r = await download('anna.smirnova', c, d);
    assert.equal(r.statusCode, 200);
    assert.equal(r.rawPayload.toString(), content.toString());
  }
  assert.deepEqual(await tmpFiles(), []);
});

test('отказ базы при фиксации не оставляет файла без записи; общая копия другой кампании сохраняется', async () => {
  const { existsSync } = await import('node:fs');
  const [a, b] = await twoCampaigns('anna.smirnova');
  // Отложенное ограничение: запись документа с этим именем отклоняется при COMMIT.
  await env.db.query(`create function kam.test_fail_on_commit() returns trigger language plpgsql as $$
    begin if new.file_name = 'отказ при фиксации.txt' then raise exception 'отказ при фиксации' using errcode = '23514'; end if; return null; end $$`);
  await env.db.query(`create constraint trigger test_fail_on_commit after insert on kam.document deferrable initially deferred
    for each row execute function kam.test_fail_on_commit()`);
  try {
    // Новое содержимое: файла не остаётся ни в хранилище, ни во временной папке.
    const fresh = Buffer.from(`новое ${Date.now()}`);
    const sha = (await import('node:crypto')).createHash('sha256').update(fresh).digest('hex');
    const failed = await upload('anna.smirnova', a, { name: 'отказ при фиксации.txt', content: fresh });
    assert.ok(failed.status >= 400, String(failed.status));
    assert.equal((await env.db.query('select 1 from kam.document where client_id=$1 and sha256=$2', [env.demo, sha])).rowCount, 0);
    assert.equal(existsSync(await blobOf(sha)), false, 'файла без записи нет');
    // Те же байты уже приняты другой кампанией: при отказе общая копия остаётся и скачивается.
    const shared = Buffer.from(`общая копия ${Date.now()}`);
    const ok = await upload('anna.smirnova', b, { name: 'принят.txt', content: shared });
    assert.equal(ok.status, 201);
    assert.ok((await upload('anna.smirnova', a, { name: 'отказ при фиксации.txt', content: shared })).status >= 400);
    const r = await download('anna.smirnova', b, ok.json.id);
    assert.equal(r.statusCode, 200);
    assert.equal(r.rawPayload.toString(), shared.toString());
    assert.deepEqual(await tmpFiles(), []);
  } finally {
    await env.db.query('drop trigger test_fail_on_commit on kam.document');
    await env.db.query('drop function kam.test_fail_on_commit()');
  }
});

test('короткий текстовый файл принимается и не оставляет временных файлов', async () => {
  const id = await campaignOf('anna.smirnova');
  for (const content of [Buffer.from('ok'), Buffer.from('a'), Buffer.from('abc')]) {
    const r = await upload('anna.smirnova', id, { name: `note-${content.length}.txt`, content });
    assert.equal(r.status, 201, JSON.stringify(r.json));
    assert.equal((await download('anna.smirnova', id, r.json.id)).rawPayload.toString(), content.toString());
  }
  assert.deepEqual(await tmpFiles(), []);
});
