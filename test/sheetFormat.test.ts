import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellText, colLetter, numText } from '../web/src/sheetFormat.js';

const n = (s: string) => s.replace(/ | /g, ' ');

test('просмотр книги: числа по формату Excel', () => {
  const acc0 = '_-* #,##0 _₽_-;-* #,##0 _₽_-;_-* "-"?? _₽_-;_-@_-';
  const accR = '_-* #,##0.00 [$₽-419]_-;-* #,##0.00 [$₽-419]_-;_-* "-"?? [$₽-419]_-;_-@_-';
  assert.equal(n(numText(3286, acc0)), '3 286', '«_₽» — отступ, а не рубли');
  assert.equal(n(numText(214.77, accR)), '214,77 ₽');
  assert.equal(numText(0, accR), '–', 'ноль в финансовом формате — прочерк');
  assert.equal(numText(-12, '#,##0_ ;[Red]-#,##0\\ '), '−12');
  assert.equal(n(numText(0.725, '0.0%')), '72,5 %');
  assert.equal(n(numText(14128.8, '#,##0')), '14 128,8', 'дробные упаковки не округляются');
  assert.equal(n(numText(13147854.7)), '13 147 854,7');
  assert.equal(numText(5, '0.00'), '5,00');
  assert.equal(cellText({ v: '2026-03-31T00:00:00.000Z', t: 'd' }), '31.03.2026');
  assert.equal(cellText({ v: null }), '');
  assert.deepEqual([1, 26, 27, 703].map(colLetter), ['A', 'Z', 'AA', 'AAA']);
});
