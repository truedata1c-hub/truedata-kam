<template>
  <div class="sheetView">
    <div v-if="data && data.sheets.length > 1" class="subTabs" role="tablist" aria-label="Листы книги">
      <button v-for="(s, i) in data.sheets" :key="i" role="tab" :aria-selected="i === data.sheet" :class="{ active: i === data.sheet }" @click="load(i)">{{ s.name }}</button>
    </div>
    <div v-if="notes.length" class="sheetNotes">
      <div v-for="n in notes" :key="n" class="banner info"><Icon id="info-circle" :size="16" /><span>{{ n }}</span></div>
    </div>
    <div v-if="error" class="sheetState"><div class="banner error" role="alert">{{ error }}</div></div>
    <div v-else-if="!data" class="sheetState"><q-spinner size="22px" color="grey-6" /></div>
    <div v-else-if="!rows.length && !data.header.length" class="sheetState muted">Лист пустой.</div>
    <div v-else ref="scroller" class="sheetScroll" tabindex="0" :aria-label="`Лист «${data.sheets[data.sheet]?.name}»`">
      <table class="sheetTable">
        <colgroup><col style="width: 44px" /><col v-for="(w, i) in widths" :key="i" :style="{ width: w + 'px' }" /></colgroup>
        <thead>
          <tr class="letters"><th class="rn" /><th v-for="c in data.cols" :key="c">{{ letter(c) }}</th></tr>
          <tr v-for="(r, i) in header" :key="r.n" class="frozen">
            <th class="rn" :style="{ top: frozenTop(i) }">{{ r.n }}</th>
            <th v-for="(c, j) in r.cells" :key="j" :class="cls(c)" :title="tip(c)" :style="{ top: frozenTop(i) }">{{ show(c) }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="r in rows" :key="r.n">
            <th class="rn">{{ r.n }}</th>
            <td v-for="(c, j) in r.cells" :key="j" :class="cls(c)" :title="tip(c)">{{ show(c) }}</td>
          </tr>
        </tbody>
      </table>
      <div v-if="rows.length < data.total" class="more">
        <span class="note">Показано {{ fmtInt(rows.length) }} из {{ fmtInt(data.total) }} строк</span>
        <button class="tdBtn compact" :disabled="loading" @click="more"><q-spinner v-if="loading" size="12px" /><span>Показать ещё</span></button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { intlLocale } from '../i18n';
import { computed, nextTick, onMounted, ref } from 'vue';
import { api } from '../api';
import Icon from './Icon.vue';
import { type PCell, cellText, colLetter } from '../sheetFormat';

interface Row { n: number; cells: PCell[] }
interface Page {
  sheets: { name: string; rows: number }[]; external_links: boolean; sheet: number; cols: number[]; widths: (number | null)[];
  hidden_cols: number; hidden_rows: number; cut_cols: boolean; header: Row[]; rows: Row[]; offset: number; total: number;
}

const props = defineProps<{ path: string }>();
const data = ref<Page | null>(null);
const header = ref<Row[]>([]);
const rows = ref<Row[]>([]);
const error = ref('');
const loading = ref(false);
const scroller = ref<HTMLElement | null>(null);

const letter = colLetter;
// Закреплённые строки Excel липнут под строкой букв столбцов: отступ — по фактической высоте строк шапки.
const headH = ref<number[]>([24, 29]);
const frozenTop = (i: number) => `${headH.value[0]! + i * (headH.value[1] ?? 29)}px`;
function measure() {
  const trs = scroller.value?.querySelectorAll<HTMLTableRowElement>('thead tr');
  if (trs?.length) headH.value = Array.from(trs).map((t) => t.getBoundingClientRect().height);
}
const fmtInt = (n: number) => n.toLocaleString(intlLocale());
// Ширина столбца Excel (в символах) → пиксели, в разумных пределах.
const widths = computed(() => (data.value?.widths ?? []).map((w) => Math.round(Math.min(360, Math.max(56, w ? w * 7 + 8 : 90)))));
const notes = computed(() => {
  const d = data.value;
  if (!d) return [];
  const out: string[] = [];
  if (d.external_links) out.push('В книге есть ссылки на другие файлы Excel. Показаны значения на момент сохранения книги, такие ячейки отмечены оранжевым. При открытии в Excel значения могут измениться.');
  const hidden: string[] = [];
  if (d.hidden_cols) hidden.push(`${d.hidden_cols} ${plural(d.hidden_cols, 'столбец', 'столбца', 'столбцов')}`);
  if (d.hidden_rows) hidden.push(`${d.hidden_rows} ${plural(d.hidden_rows, 'строка', 'строки', 'строк')}`);
  if (hidden.length) out.push(`Скрытые в Excel ${hidden.join(' и ')} не показаны — они есть в скачанном файле.`);
  if (d.cut_cols) out.push('Показаны первые 200 столбцов. Остальные — в скачанном файле.');
  return out;
});
function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10; const m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
}

const show = (c: PCell) => cellText(c);
const cls = (c: PCell) => ({ num: c.t === 'n', ext: c.x, err: c.t === 'e' });
const tip = (c: PCell) => {
  if (c.x) return 'Значение из другой книги Excel на момент сохранения файла';
  if (c.t === 'e') return 'Ошибка в формуле Excel';
  const t = cellText(c);
  return t.length > 14 ? t : undefined;
};

async function fetchPage(sheet: number, offset: number) {
  return api.get<Page>(props.path, { sheet: String(sheet), offset: String(offset) });
}
async function load(sheet: number) {
  error.value = '';
  try {
    const p = await fetchPage(sheet, 0);
    data.value = p; header.value = p.header; rows.value = p.rows;
    await nextTick();
    measure();
    scroller.value?.scrollTo({ top: 0, left: 0 });
  } catch (e) {
    error.value = (e as Error).message;
  }
}
async function more() {
  if (!data.value) return;
  loading.value = true;
  try {
    const p = await fetchPage(data.value.sheet, rows.value.length);
    rows.value = rows.value.concat(p.rows);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}
onMounted(() => load(0));
</script>

<style scoped>
.sheetView { flex: 1; min-height: 0; display: flex; flex-direction: column; background: #fff; }
.sheetView > .subTabs { flex: none; }
.sheetNotes { flex: none; display: grid; gap: 6px; padding: 10px 20px 0; }
.sheetState { flex: 1; display: grid; place-items: center; padding: 20px; }
.sheetScroll { flex: 1; min-height: 0; overflow: auto; margin: 10px 20px 16px; border: 1px solid var(--line); border-radius: 8px; }
.sheetScroll:focus { outline: none; }
.sheetTable { border-collapse: separate; border-spacing: 0; table-layout: fixed; font-size: 12px; line-height: 16px; color: var(--text); }
.sheetTable th, .sheetTable td { height: 28px; padding: 6px 8px; border-right: 1px solid var(--line); border-bottom: 1px solid var(--line);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-align: left; font-weight: 400; background: #fff; }
.sheetTable .num { text-align: right; font-variant-numeric: tabular-nums; }
.sheetTable thead tr.letters th { position: sticky; top: 0; z-index: 3; height: 24px; padding: 4px 8px; background: var(--subtle); color: var(--muted); text-align: center; font-size: 11px; }
.sheetTable thead tr.frozen th { position: sticky; z-index: 2; background: var(--subtle); font-weight: 600; }
.sheetTable .rn { position: sticky; left: 0; z-index: 1; background: var(--subtle); color: var(--muted); text-align: right; font-size: 11px; }
.sheetTable thead tr th.rn { z-index: 5; }
.sheetTable td.ext, .sheetTable th.ext { background: var(--amber-soft); }
.sheetTable .err { color: var(--red); }
.more { position: sticky; left: 0; display: flex; align-items: center; gap: 10px; padding: 10px 12px; }
</style>
