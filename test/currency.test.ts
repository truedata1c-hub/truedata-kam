// Валюта файлов Excel (§13.3, сценарий 29): суммы не пересчитываются, файл с другой валютой отклоняется целиком.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { parsePrior, parseVersion, priorTemplate, versionTemplate } from '../src/excel.js';

const periods = [{ key: '2027-Q1', label: 'I кв. 2027', from: '2027-01-01', to: '2027-03-31' }, { key: '2027-Q2', label: 'II кв. 2027', from: '2027-04-01', to: '2027-06-30' }];
const brands = [{ id: '11111111-1111-4111-8111-111111111111', name: 'Кардиовел' }];
const load = async (buf: Buffer) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf as unknown as ArrayBuffer); return wb; };
const save = async (wb: ExcelJS.Workbook) => Buffer.from(await wb.xlsx.writeBuffer());

async function versionFile(currency: 'RUB' | 'USD' | 'EUR', edit?: (ws: ExcelJS.Worksheet) => void) {
  const wb = await load(await versionTemplate({ title: 'Т', periods, brands, cells: [{ brand_id: brands[0]!.id, period_key: '2027-Q1', investment: 1000, turnover: 5000 }], currency }));
  edit?.(wb.getWorksheet('Разбивка')!);
  return save(wb);
}
async function priorFile(currency: 'RUB' | 'USD' | 'EUR', edit?: (ws: ExcelJS.Worksheet) => void) {
  const wb = await load(await priorTemplate({ year: 2026, rows: [{ network: 'Ригла', brand: 'Кардиовел', year: 2026, quarter: 2, plan_investment: 1000, fact_investment: 1000, plan_turnover: null, fact_turnover: null }], networks: ['Ригла'], brands: ['Кардиовел'], currency }));
  edit?.(wb.worksheets[0]!);
  return save(wb);
}

test('шаблоны своей валюты принимаются', async () => {
  for (const cur of ['RUB', 'USD', 'EUR'] as const) {
    const v = await parseVersion(await versionFile(cur), periods, brands, cur);
    assert.deepEqual(v.issues, [], cur);
    assert.equal(v.cells[0]!.investment, 1000);
    const p = await parsePrior(await priorFile(cur), cur);
    assert.deepEqual(p.issues, [], cur);
  }
});

test('евро в ячейке долларового шаблона: файл отклонён целиком', async () => {
  const v = await parseVersion(await versionFile('USD', (ws) => { ws.getRow(3).getCell(3).value = '1 250 €'; }), periods, brands, 'USD');
  assert.equal(v.cells.length, 0);
  assert.match(v.issues[0]!.message, /другой валюте \(EUR; ячейки C3\)/);
  const p = await parsePrior(await priorFile('USD', (ws) => { ws.getRow(2).getCell(6).value = '1 250 €'; }), 'USD');
  assert.equal(p.rows.length, 0);
  assert.match(p.issues[0]!.message, /EUR; ячейки F2/);
});

test('код валюты в заголовке и знак в формате ячейки тоже распознаются', async () => {
  const header = await parsePrior(await priorFile('USD', (ws) => { ws.getRow(1).getCell(5).value = 'План инвестиций, EUR'; }), 'USD');
  assert.equal(header.rows.length, 0);
  assert.match(header.issues[0]!.message, /EUR/);
  const fmt = await parseVersion(await versionFile('USD', (ws) => { ws.getRow(3).getCell(3).numFmt = '#,##0.00 [$€-x-euro2]'; }), periods, brands, 'USD');
  assert.equal(fmt.cells.length, 0);
  const rub = await parseVersion(await versionFile('USD', (ws) => { ws.getRow(3).getCell(4).value = '5000 руб.'; }), periods, brands, 'USD');
  assert.match(rub.issues[0]!.message, /RUB/);
  // Служебный код языка в формате Excel ([$-419]) — не валюта.
  const locale = await parseVersion(await versionFile('RUB', (ws) => { ws.getRow(3).getCell(3).numFmt = '[$-419]#,##0.00'; }), periods, brands, 'RUB');
  assert.deepEqual(locale.issues, []);
  // Свой знак в ячейке допускается.
  const own = await parseVersion(await versionFile('USD', (ws) => { ws.getRow(3).getCell(3).value = '$1 250'; }), periods, brands, 'USD');
  assert.deepEqual(own.issues, []);
  assert.equal(own.cells.find((c) => c.period_key === '2027-Q1')!.investment, 1250);
});

test('формула: текстовый результат с другой валютой отклоняется, числовая формула принимается', async () => {
  const euro = { formula: 'CONCATENATE("1 250"," €")', result: '1 250 €' } as ExcelJS.CellFormulaValue;
  const v = await parseVersion(await versionFile('USD', (ws) => { ws.getRow(3).getCell(3).value = euro; }), periods, brands, 'USD');
  assert.equal(v.cells.length, 0);
  assert.match(v.issues[0]!.message, /EUR; ячейки C3/);
  const p = await parsePrior(await priorFile('USD', (ws) => { ws.getRow(2).getCell(6).value = euro; }), 'USD');
  assert.equal(p.rows.length, 0);
  assert.match(p.issues[0]!.message, /EUR; ячейки F2/);
  const sum = { formula: '1000+250', result: 1250 } as ExcelJS.CellFormulaValue;
  const ok = await parseVersion(await versionFile('USD', (ws) => { ws.getRow(3).getCell(3).value = sum; }), periods, brands, 'USD');
  assert.deepEqual(ok.issues, []);
  assert.equal(ok.cells.find((c) => c.period_key === '2027-Q1')!.investment, 1250);
});
