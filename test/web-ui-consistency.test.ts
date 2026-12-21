// Единообразие интерфейса по навыку truedata-module-ui (решения Сергея 25–26.11 и 10.12.2026).
// Тема (web/src/theme.css) — единственное место, где задаются шрифт, цвета и исключения; модуль берёт их из переменных.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../web/src/', import.meta.url));
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : /\.(vue|css)$/.test(n) ? [p] : [];
});
const moduleFiles = files(root).filter((f) => !f.endsWith('theme.css'));

/** Шкала размеров шрифта (components.md, «Шрифт»): подписи 10.5, мелкий текст 11, основной 12, заголовок панели 13, страницы и окна 15, KPI 18. */
const SCALE = new Set(['10.5', '11', '12', '13', '15', '18']);
const EXCEPTION = 'ui-scale-exception';

function scan(rules: [RegExp, string][], list = moduleFiles, check?: (line: string) => string | null) {
  const bad: string[] = [];
  for (const f of list) {
    readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      for (const [rx, why] of rules) if (rx.test(line)) bad.push(`${f.slice(root.length)}:${i + 1} — ${why}`);
      const extra = check?.(line);
      if (extra) bad.push(`${f.slice(root.length)}:${i + 1} — ${extra}`);
    });
  }
  return bad;
}

test('единые элементы: без браузерных списков, видимых полей файла, своих вкладок и рамок фокуса', () => {
  assert.deepEqual(scan([
    [/<select\b/, 'браузерный список — используйте TdSelect'],
    [/<datalist\b|h\('datalist'|[\s{,]list[:=]\s*['"]/, 'браузерные подсказки (datalist) — TdSelect с use-input'],
    [/<q-select\b/, 'q-select напрямую — TdSelect, чтобы все списки выглядели одинаково'],
    [/<input(?![^>]*(visuallyHidden|\bhidden\b))[^>]*type="file"/, 'видимое браузерное поле файла — кнопка «Выбрать файл» со скрытым полем'],
    [/outline:\s*\d+px/, 'рамка фокуса — фокус показывается фоном'],
    [/class="tabs"/, 'свои вкладки — .tdTabs или .subTabs'],
    // Выбор из вариантов — TdSeg (решение Сергея 21.12.2026); вкладки .tdTabs — только смена содержимого.
    [/class="tdTabs[^"]*"[^>]*role="(radiogroup|group)"/, 'выбор варианта вкладками — TdSeg'],
    [/class="(unitSeg|curSeg|seg)"/, 'свой переключатель вариантов — TdSeg'],
  ], moduleFiles.filter((f) => !f.endsWith('TdSelect.vue'))), []);
});

test('шрифт — только Inter из темы, размеры — по шкале', () => {
  assert.deepEqual(scan([[/font-family\s*:/, 'шрифт задаётся только в теме']], moduleFiles, (line) => {
    if (line.includes(EXCEPTION)) return null;
    const sizes = [...line.matchAll(/font-size:\s*([\d.]+)px/g)].map((m) => m[1]!).filter((v) => !SCALE.has(v));
    return sizes.length ? `размер ${sizes.join(', ')} px вне шкалы ${[...SCALE].join(' / ')}` : null;
  }), []);
});

test('цвета — только переменные темы', () => {
  assert.deepEqual(scan([[/#(?![fF]{3}\b|[fF]{6}\b)[0-9a-fA-F]{6}\b|#(?![fF]{3}\b)[0-9a-fA-F]{3}\b(?![0-9a-fA-F])/, 'цвет прямым кодом — заведите переменную в теме']]), []);
});

test('моноширинный шрифт — только для паролей и имён файлов: ИНН, коды и почта — .ident', () => {
  assert.deepEqual(scan([[/class="[^"]*\bmono\b[^"]*"[^>]*>\s*\{\{[^}]*\b(inn|bin|code|email)\b/i, 'идентификатор моноширинным — используйте .ident']]), []);
});

// Даты — только TdDate (время — TdTime): с 11.12.2026 браузерных полей даты в модуле нет.
test('даты — только TdDate', () => {
  assert.deepEqual(scan([[/type="(date|month|datetime-local|time)"/, 'браузерное поле даты — используйте TdDate (время — TdTime)']]), []);
});
