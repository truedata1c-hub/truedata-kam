// Английский язык компании (v0.9.0): переводы сервера, язык запроса, настройка администратором,
// шаблоны Excel на языке компании и загрузка файлов на любом из языков.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { setup, api, C, type TestEnv } from './helpers.js';
import { EN } from '../src/i18n/en.js';
import { headerIs, plural, tt, withLocale } from '../src/i18n.js';
import { parsePrior, priorTemplate } from '../src/excel.js';

const SRC = join(import.meta.dirname, '../src');
const unescape = (s: string) => s.replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c));
const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('v0.9.0: у строк сервера есть английский перевод с теми же подстановками', () => {
  const missing: string[] = [];
  const wrong: string[] = [];
  for (const f of readdirSync(SRC).filter((x) => x.endsWith('.ts'))) {
    const src = readFileSync(join(SRC, f), 'utf8');
    const keys = [...src.matchAll(/\btt\('((?:[^'\\]|\\.)*)'/g)].map((m) => unescape(m[1]!));
    for (const m of src.matchAll(/trMap\(\{([^}]*)\}\)/g)) keys.push(...[...m[1]!.matchAll(/'([^']*[А-Яа-яЁё][^']*)'/g)].map((x) => x[1]!));
    for (const k of keys) {
      if (EN[k] === undefined) missing.push(`${f}: ${k}`);
      else if (vars(EN[k]!).join() !== vars(k).join()) wrong.push(k);
    }
  }
  assert.deepEqual(missing, []);
  assert.deepEqual(wrong, []);
  assert.deepEqual(Object.values(EN).filter((v) => /[А-Яа-яЁё]/.test(v)), []);
});

test('v0.9.0: язык фоновой задачи и формы множественного числа', () => {
  assert.equal(tt('Шаблон Excel'), 'Шаблон Excel');
  assert.equal(withLocale('en', () => tt('Выберите сеть.')), 'Choose a chain.');
  assert.equal(withLocale('en', () => tt('Неизвестная строка {x}', { x: 1 })), 'Неизвестная строка 1');
  assert.equal(withLocale('en', () => plural(2, 'кампания', 'кампании', 'кампаний')), 'кампании', 'без пары в словаре — русская форма');
  assert.ok(headerIs('Chain', 'Сеть') && headerIs(' сеть ', 'Сеть') && !headerIs('Бренд', 'Сеть'));
});

let env: TestEnv;
let call: ReturnType<typeof api>;
before(async () => { env = await setup(); call = api(env); });
after(async () => { await env.close(); });

test('v0.9.0: администратор переключает язык; ошибки и шаблоны — на языке компании, загрузка — на любом', async () => {
  const s = await call(`${C(env)}/settings`, { as: 'admin' });
  assert.equal(s.json.locale, 'ru');
  assert.equal((await call(`${C(env)}/settings/locale`, { method: 'PUT', as: 'admin', body: { locale: 'de' } })).status, 422);
  assert.equal((await call(`${C(env)}/settings/locale`, { method: 'PUT', as: 'anna.smirnova', body: { locale: 'en' } })).status, 403);
  const r = await call(`${C(env)}/settings/locale`, { method: 'PUT', as: 'admin', body: { locale: 'en' } });
  assert.equal(r.status, 200);
  const me = await call('/api/kam/v1/me', { as: 'admin' });
  assert.equal(me.json.companies.find((c: { id: string }) => c.id === env.demo).locale, 'en');
  const err = (await call(`${C(env)}/campaigns`, { as: 'anna.smirnova', body: {} })).json?.error?.message as string;
  assert.ok(err && !/[А-Яа-яЁё]/.test(err), `ошибка на английском: ${err}`);

  const tpl = await withLocale('en', () => priorTemplate({ year: 2026, rows: [], networks: ['Сеть А'], brands: ['Бренд Б'], currency: 'KZT' }));
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(tpl as unknown as ArrayBuffer);
  assert.equal(wb.worksheets[0]!.name, 'Prior-year data');
  assert.equal(wb.worksheets[0]!.getRow(1).getCell(1).value, 'Chain');
  // Английский файл загружается в русскую компанию и наоборот.
  const ws = wb.worksheets[0]!;
  ws.addRow(['Сеть А', 'Бренд Б', 2026, 1, 100, 90, 1000, 900]);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const ru = await parsePrior(buf, 'KZT');
  assert.deepEqual(ru.issues, []);
  assert.equal(ru.rows.length, 1);
  await call(`${C(env)}/settings/locale`, { method: 'PUT', as: 'admin', body: { locale: 'ru' } });
});

test('в запросах к базе нет русских подписей: они не переводятся — sqlText(tt(…))', () => {
  const dir = new URL('../src/', import.meta.url), bad: string[] = [];
  for (const f of readdirSync(dir)) {
    // demoPlatform — страница-заглушка платформы; «Администратор TrueData» — имя учётной записи, а не подпись.
    if (!f.endsWith('.ts') || f === 'demoPlatform.ts') continue;
    for (const m of readFileSync(new URL(f, dir), 'utf8').matchAll(/`[^`]*`/g)) {
      const sql = m[0].replace(/--[^\n]*/g, '').replace(/\$\{sqlText\(tt\('[^']*'\)\)\}/g, '');
      if (!/\b(select|insert into|update)\b/.test(sql)) continue;
      for (const x of sql.match(/'[^'\n]*[А-Яа-яЁё][^'\n]*'/g) ?? []) if (x !== "'Администратор TrueData'") bad.push(`${f}: ${x}`);
    }
  }
  assert.deepEqual(bad, []);
});
