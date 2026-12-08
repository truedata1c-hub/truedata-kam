import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { setup, api, C, multipart, type TestEnv } from './helpers.js';

let env: TestEnv;
let call: ReturnType<typeof api>;
before(async () => { env = await setup(); call = api(env); });
after(async () => { await env.close(); });

async function campaignOf(login: string) {
  const r = await env.db.query<{ id: string }>(
    `select c.id from kam.campaign c join kam.app_user u on u.id = c.owner_id where u.email=$1 and c.stage='NEGOTIATION' order by c.number limit 1`, [`${login}@demo.test`]);
  return r.rows[0]!.id;
}
const upload = async (as: string, campaign: string, name: string, content: Buffer) => {
  const token = env.tokens[as] ?? (await env.login(as));
  const mp = multipart({ kind: 'CALCULATION' }, { name, content });
  const res = await env.app.inject({ method: 'POST', url: `${C(env)}/campaigns/${campaign}/documents`, headers: { ...mp.headers, authorization: `Bearer ${token}` }, payload: mp.payload });
  return res.json();
};
const sheet = (campaign: string, doc: string, q = '') => call(`${C(env)}/campaigns/${campaign}/documents/${doc}/sheet${q}`, { as: 'anna.smirnova' });

/** Книга как у клиента: закреплённая шапка, форматы, формула, ссылка на другую книгу, скрытые столбец, строка и лист. */
async function book(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Шаблон плана', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.addRow(['SKU', 'Цена', 'Служебный', 'План, уп.', 'Ставка', 'Сумма']);
  for (let i = 1; i <= 1205; i++) ws.addRow([`Препарат ${i}`, 100 + i, 'x', i * 1.5, 0.05, null]);
  ws.getCell('B2').value = { formula: "'[1]Цены'!B2", result: 214.77 };
  ws.getCell('F2').value = { formula: 'B2*D2', result: 322.155 };
  ws.getColumn(2).numFmt = '#,##0.00 [$₽-419]';
  ws.getColumn(5).numFmt = '0%';
  ws.getColumn(3).hidden = true;
  ws.getRow(5).hidden = true;
  wb.addWorksheet('Пояснения').addRow(['Квартал 4 — остаток']);
  const hidden = wb.addWorksheet('Служебный');
  hidden.state = 'hidden';
  hidden.addRow(['секрет']);
  const zip = await JSZip.loadAsync(Buffer.from(await wb.xlsx.writeBuffer()));
  zip.file('xl/externalLinks/externalLink1.xml', '<externalLink xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>');
  return zip.generateAsync({ type: 'nodebuffer' });
}

test('книга Excel открывается в просмотре: листы, закреплённая шапка, скрытое не показывается, ссылки на другие книги отмечены', async () => {
  const id = await campaignOf('anna.smirnova');
  const up = await upload('anna.smirnova', id, 'согласованный контракт 2026.xlsx', await book());
  const doc = (await call(`${C(env)}/campaigns/${id}/documents`, { as: 'anna.smirnova' })).json.items.find((d: any) => d.id === up.id);
  assert.equal(doc.sheet, true);
  assert.equal(doc.previewable, false, 'в браузере файл по-прежнему не открывается — только разобранный просмотр');

  const p = (await sheet(id, up.id)).json;
  assert.deepEqual(p.sheets.map((s: any) => s.name), ['Шаблон плана', 'Пояснения'], 'скрытый лист не показывается');
  assert.equal(p.external_links, true);
  assert.deepEqual(p.cols, [1, 2, 4, 5, 6], 'скрытый столбец C пропущен');
  assert.equal(p.hidden_cols, 1);
  assert.equal(p.hidden_rows, 1);
  assert.equal(p.header.length, 1);
  assert.equal(p.header[0].cells[0].v, 'SKU');
  assert.equal(p.total, 1204, '1205 строк данных без скрытой');
  assert.equal(p.rows.length, 500);
  const first = p.rows[0];
  assert.equal(first.n, 2);
  assert.deepEqual(first.cells[1], { v: 214.77, t: 'n', f: '#,##0.00 [$₽-419]', x: true }, 'значение на момент сохранения, ячейка отмечена');
  assert.equal(first.cells[3].f, '0%');
  assert.equal(first.cells[4].v, 322.155, 'формула — посчитанное значение');
  assert.equal(first.cells[4].x, undefined);
  assert.ok(!p.rows.some((r: any) => r.n === 5), 'скрытая строка 5 пропущена');

  const next = (await sheet(id, up.id, '?offset=1000')).json;
  assert.equal(next.header.length, 0, 'шапка приходит только с первой частью');
  assert.equal(next.rows.length, 204);
  assert.equal(next.rows.at(-1).n, 1206);

  const second = (await sheet(id, up.id, '?sheet=1')).json;
  assert.equal(second.sheet, 1);
  assert.equal(second.rows[0].cells[0].v, 'Квартал 4 — остаток');
  assert.equal((await sheet(id, up.id, '?sheet=99')).json.sheet, 0, 'несуществующий лист — первый');
});

test('просмотр книги: повреждённый файл, не Excel и чужой КАМ', async () => {
  const id = await campaignOf('anna.smirnova');
  const broken = await upload('anna.smirnova', id, 'битая.xlsx', Buffer.from('PK\u0003\u0004 not really a workbook'));
  const r = await sheet(id, broken.id);
  assert.equal(r.status, 422);
  assert.equal(r.json.error.code, 'SHEET_UNREADABLE');
  assert.match(r.json.error.message, /Скачайте/);

  const pdf = await upload('anna.smirnova', id, 'скан.pdf', Buffer.from('%PDF-1.4\n%%EOF\n%sheet'));
  assert.equal((await sheet(id, pdf.id)).json.error.code, 'SHEET_UNSUPPORTED');
  const doc = (await call(`${C(env)}/campaigns/${id}/documents`, { as: 'anna.smirnova' })).json.items.find((d: any) => d.id === pdf.id);
  assert.equal(doc.sheet, false);

  const good = await upload('anna.smirnova', id, 'книга.xlsx', await book());
  const other = await env.app.inject({ method: 'GET', url: `${C(env)}/campaigns/${id}/documents/${good.id}/sheet`,
    headers: { authorization: `Bearer ${await env.login('ilya.ivanov')}` } });
  assert.equal(other.statusCode, 404);
});
