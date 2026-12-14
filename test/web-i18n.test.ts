// Английский интерфейс (v0.9.0): у каждой строки tt('…') в коде есть перевод с теми же подстановками,
// у каждой тройки форм plural(…) — пара «единственное|множественное».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { EN } from '../web/src/i18n/en.ts';

const ROOT = join(import.meta.dirname, '../web/src');
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === 'i18n' || f === 'assets' ? [] : files(p);
    return /\.(vue|ts)$/.test(f) ? [p] : [];
  });
}
const unescape = (s: string) => s.replace(/\\(.)/g, (_, c: string) => (c === 'n' ? '\n' : c));
const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('v0.9.0: у всех строк интерфейса есть английский перевод с теми же подстановками', () => {
  const missing: string[] = [];
  const wrongVars: string[] = [];
  for (const f of files(ROOT)) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(/\btt\('((?:[^'\\]|\\.)*)'/g)) {
      const key = unescape(m[1]!);
      const en = EN[key];
      if (en === undefined) missing.push(`${f.slice(ROOT.length + 1)}: ${key}`);
      else if (vars(en).join() !== vars(key).join()) wrongVars.push(`${key} → ${en}`);
    }
    for (const m of src.matchAll(/plural\([^;]*?, '((?:[^'\\]|\\.)*)', '((?:[^'\\]|\\.)*)', '((?:[^'\\]|\\.)*)'\)/g)) {
      const en = EN[`${m[1]}|${m[2]}|${m[3]}`];
      if (!en || en.split('|').length !== 2) missing.push(`${f.slice(ROOT.length + 1)}: plural ${m[1]}|${m[2]}|${m[3]}`);
    }
  }
  assert.deepEqual(missing, [], 'нет перевода');
  assert.deepEqual(wrongVars, [], 'подстановки в переводе не совпадают');
});

test('v0.9.0: в переводах нет русских букв', () => {
  const ru = Object.entries(EN).filter(([, v]) => /[А-Яа-яЁё]/.test(v)).map(([k]) => k);
  assert.deepEqual(ru, []);
});
