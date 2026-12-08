import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moneyText, tidyMoneyText } from '../web/src/numText.js';

const n = (s: string) => s.replace(/ | /g, ' ');

test('деньги в ячейках: целое без копеек, дробное — ровно две цифры', () => {
  assert.equal(n(moneyText(200000)), '200 000');
  assert.equal(n(moneyText(200000.5)), '200 000,50', 'не «200 000,5»');
  assert.equal(n(moneyText(450000.1)), '450 000,10');
  assert.equal(n(moneyText(0.05)), '0,05');
  assert.equal(moneyText(null), '');
  assert.equal(n(tidyMoneyText('100 000,00')), '100 000');
  assert.equal(n(tidyMoneyText('150000,5')), '150 000,50');
  assert.equal(n(tidyMoneyText('1 000,')), '1 000');
  assert.equal(tidyMoneyText('  '), '');
  assert.equal(tidyMoneyText('abc'), 'abc', 'не число не трогаем — ошибку покажет проверка');
});
