<template>
  <div>
    <div class="pageHead">
      <div style="flex: 1">
        <div class="pageTitle">Данные прошлого года</div>
        <div class="note">План и факт инвестиций и оборота по сети, бренду и кварталу. С ними сравниваются кампании следующего года: для кампаний {{ thisYear + 1 }} года загрузите {{ thisYear }} год. Согласующий видит отклонения. Позже данные будут приходить из {{ cur.product }} автоматически.</div>
      </div>
    </div>
    <div class="toolbar" style="margin-bottom: 12px">
      <TdSelect v-model="year" :options="yearOptions" aria-label="Год" style="width: 140px" />
      <a class="tdBtn" :href="templateUrl" download><Icon id="download-01" :size="15" /><span>Шаблон Excel {{ year }}</span></a>
      <button class="tdBtn primary" :disabled="uploading" @click="fileInput?.click()"><q-spinner v-if="uploading" size="14px" /><Icon v-else id="upload-01" :size="15" /><span>Загрузить {{ year }}</span></button>
      <input ref="fileInput" type="file" accept=".xlsx" hidden @change="onFile" />
      <span class="note">Загрузка заменяет все данные выбранного года; при ошибках ничего не меняется. При структуре условий «строки по SKU» шаблон — по SKU с упаковками, бренды считаются суммой.</span>
    </div>
    <div v-if="issues.length" class="banner error" style="margin-bottom: 12px">
      <Icon id="alert-triangle" :size="15" />
      <div><b>{{ issuesTitle }}</b>
        <div v-for="(i, n) in issues.slice(0, 15)" :key="n">{{ i.row ? `строка ${i.row}${i.column ? `, ${i.column}` : ''}: ` : '' }}{{ i.message }}</div>
        <div v-if="issues.length > 15">…и ещё {{ issues.length - 15 }}</div></div>
    </div>
    <div v-if="report" class="banner info importReport" style="margin-bottom: 12px">
      <Icon :id="report.changes_total || !report.replaced ? 'check-circle' : 'info-circle'" :size="15" />
      <div class="grow">
        <div><b>{{ reportTitle }}</b><span v-if="report.at" class="muted"> · {{ fmtTime(report.at) }}{{ report.by ? `, ${report.by}` : '' }}</span></div>
        <div>{{ reportText }}</div>
        <template v-if="report.changes_total">
          <button class="tdBtn compact" style="margin-top: 6px" @click="showChanges = !showChanges">
            <Icon :id="showChanges ? 'chevron-up' : 'chevron-down'" :size="13" /> {{ showChanges ? 'Скрыть изменения' : `Показать изменения · ${changesLabel}` }}</button>
          <table v-if="showChanges" class="miniTable changes">
            <thead><tr><th>Сеть · бренд</th><th>Квартал</th><th>Показатель</th><th class="num">Было, {{ cur.sign }}</th><th class="num">Стало, {{ cur.sign }}</th></tr></thead>
            <tbody>
              <tr v-for="(c, i) in report.changes" :key="i">
                <td>{{ c.network }} · {{ c.brand }}</td>
                <td>{{ c.quarter }} кв.</td>
                <template v-if="c.kind === 'changed'">
                  <td>{{ METRIC[c.metric!] }}</td>
                  <td class="num muted">{{ fmtFull(c.before) }}</td>
                  <td class="num"><b>{{ fmtFull(c.after) }}</b></td>
                </template>
                <td v-else colspan="3" :class="c.kind === 'added' ? 'added' : 'removed'">{{ c.kind === 'added' ? 'Новая строка' : 'Строки нет в файле — удалена' }}</td>
              </tr>
            </tbody>
          </table>
          <div v-if="showChanges && report.changes_total > report.changes.length" class="muted" style="margin-top: 4px">Показаны первые {{ report.changes.length }} из {{ report.changes_total }}.</div>
        </template>
      </div>
    </div>
    <div class="miniWrap">
      <table class="miniTable priorTable">
        <thead><tr><th>Сеть</th><th class="num">Брендов</th><th class="num">План инвестиций</th><th class="num">Факт инвестиций</th><th class="num">План оборота</th><th class="num">Факт оборота</th><th class="num">Выполнение</th><th class="num">ROI факт</th></tr></thead>
        <tbody>
          <template v-for="n in data?.networks ?? []" :key="n.network_id">
            <tr class="netRow" :class="{ open: open.has(n.network_id) }" tabindex="0" :aria-expanded="open.has(n.network_id)"
                @click="toggle(n.network_id)" @keydown.enter.prevent="toggle(n.network_id)" @keydown.space.prevent="toggle(n.network_id)">
              <td><span class="netName"><Icon :id="open.has(n.network_id) ? 'chevron-down' : 'chevron-right'" :size="14" class="chev" />{{ n.network }}
                <span v-if="touchedNets.has(n.network_id)" class="dot" title="Изменено последней загрузкой"></span>
                <span v-if="gapBrands(n.network_id)" class="pill amber gap" :title="`Брендов с неполными кварталами: ${gapBrands(n.network_id)}`">неполные кварталы</span></span></td>
              <td class="num">{{ n.brands }}</td>
              <td class="num">{{ fmtShort(n.plan_investment) }}</td>
              <td class="num">{{ fmtShort(n.fact_investment) }}</td>
              <td class="num">{{ fmtShort(n.plan_turnover) }}</td>
              <td class="num">{{ fmtShort(n.fact_turnover) }}</td>
              <td class="num">{{ execution(n) }}</td>
              <td class="num">{{ roiOf(n) }}</td>
            </tr>
            <template v-if="open.has(n.network_id)">
              <template v-for="b in brandsOf(n.network_id)" :key="b.brand_id">
                <tr class="brandRow" :class="{ open: openBrands.has(bk(b)) }" tabindex="0" :aria-expanded="openBrands.has(bk(b))"
                    @click="toggleBrand(bk(b))" @keydown.enter.prevent="toggleBrand(bk(b))" @keydown.space.prevent="toggleBrand(bk(b))">
                  <td><span class="brandName"><Icon :id="openBrands.has(bk(b)) ? 'chevron-down' : 'chevron-right'" :size="13" class="chev" />{{ b.brand }}
                    <span v-if="touched.has(bk(b))" class="dot" title="Изменено последней загрузкой"></span>
                    <span v-if="qCount(b) < 4" class="pill amber gap" :title="`Заполнены не все кварталы: ${qCount(b)} из 4`">{{ qCount(b) }} из 4 кв.</span></span></td>
                  <td></td>
                  <td class="num">{{ fmtShort(b.plan_investment) }}</td>
                  <td class="num">{{ fmtShort(b.fact_investment) }}</td>
                  <td class="num">{{ fmtShort(b.plan_turnover) }}</td>
                  <td class="num">{{ fmtShort(b.fact_turnover) }}</td>
                  <td class="num">{{ execution(b) }}</td>
                  <td class="num">{{ roiOf(b) }}</td>
                </tr>
                <template v-if="openBrands.has(bk(b))">
                  <tr v-for="q in quartersOf(b)" :key="q.quarter" class="quarterRow">
                    <td><span class="quarterName">{{ QUARTER[q.quarter] }} кв.<span v-if="touched.has(`${bk(b)}|${q.quarter}`)" class="dot" title="Изменено последней загрузкой"></span></span></td>
                    <td></td>
                    <template v-if="q.row">
                      <td class="num">{{ fmtShort(q.row.plan_investment) }}</td>
                      <td class="num">{{ fmtShort(q.row.fact_investment) }}</td>
                      <td class="num">{{ fmtShort(q.row.plan_turnover) }}</td>
                      <td class="num">{{ fmtShort(q.row.fact_turnover) }}</td>
                      <td class="num">{{ execution(q.row) }}</td>
                      <td class="num">{{ roiOf(q.row) }}</td>
                    </template>
                    <td v-else colspan="6" class="noData">нет данных</td>
                  </tr>
                  <!-- Год загружен по SKU (v0.8.10): SKU бренда за год; под оборотом — упаковки, выполнение — в упаковках. -->
                  <template v-if="skusOf(b).length">
                    <tr class="skuHead"><td colspan="8">По SKU · {{ skusOf(b).length }}</td></tr>
                    <tr v-for="k in skusOf(b)" :key="k.sku_id" class="skuRow">
                      <td><span class="skuName">{{ k.sku }}<span v-if="k.code" class="muted"> · {{ k.code }}</span>
                        <span v-if="k.quarters < 4" class="pill amber gap" :title="`Заполнены не все кварталы: ${k.quarters} из 4`">{{ k.quarters }} из 4 кв.</span></span></td>
                      <td></td>
                      <td class="num">{{ fmtShort(k.plan_investment) }}</td>
                      <td class="num">{{ fmtShort(k.fact_investment) }}</td>
                      <td class="num">{{ fmtShort(k.plan_turnover) }}<div v-if="k.plan_qty !== null" class="cellSub">{{ fmtQty(k.plan_qty) }} уп.</div></td>
                      <td class="num">{{ fmtShort(k.fact_turnover) }}<div v-if="k.fact_qty !== null" class="cellSub">{{ fmtQty(k.fact_qty) }} уп.</div></td>
                      <td class="num">{{ k.plan_qty && k.fact_qty !== null ? `${fmtPct(k.fact_qty / k.plan_qty * 100)} уп.` : execution(k) }}</td>
                      <td class="num">{{ roiOf(k) }}</td>
                    </tr>
                  </template>
                </template>
              </template>
            </template>
          </template>
          <tr v-if="data && !data.networks.length"><td colspan="8" class="muted">За {{ year }} год данных нет. Скачайте шаблон, заполните и загрузите.</td></tr>
        </tbody>
      </table>
    </div>
  </div>
</template>

<script setup lang="ts">
import { intlLocale } from '../i18n';
import { cur } from '../store';
const thisYear = new Date().getFullYear();
import { computed, onMounted, ref, watch } from 'vue';
import { useQuasar } from 'quasar';
import { api, ApiError } from '../api';
import { base, announceTitle } from '../store';
import { fmtPct, fmtRoi, fmtShort, fmtTime } from '../format';
import Icon from '../components/Icon.vue';
import TdSelect from '../components/TdSelect.vue';

interface Sums { plan_investment: number | null; fact_investment: number | null; plan_turnover: number | null; fact_turnover: number | null }
type Metric = keyof Sums;
interface Change { network_id: string; brand_id: string; network: string; brand: string; quarter: number; kind: 'changed' | 'added' | 'removed'; metric: Metric | null; before: number | null; after: number | null }
interface Report { year: number; rows: number; replaced: number; changed_rows: number; added: number; removed: number; changes: Change[]; changes_total: number; touched: ([string, string] | [string, string, number])[]; at?: string; by?: string; sku_rows?: number }
interface Summary {
  year: number; years: { year: number; rows: number }[];
  networks: ({ network_id: string; network: string; brands: number } & Sums)[];
  brands: ({ network_id: string; brand_id: string; brand: string } & Sums)[];
  quarters: ({ network_id: string; brand_id: string; quarter: number } & Sums)[];
  skus?: ({ network_id: string; brand_id: string; sku_id: string; sku: string; code: string | null; plan_qty: number | null; fact_qty: number | null; quarters: number } & Sums)[];
  last_import: Report | null;
}
const METRIC: Record<Metric, string> = { plan_investment: 'План инвестиций', fact_investment: 'Факт инвестиций', plan_turnover: 'План оборота', fact_turnover: 'Факт оборота' };
const $q = useQuasar();
const data = ref<Summary | null>(null);
const year = ref(String(new Date().getFullYear() - 1));
const uploading = ref(false);
const issues = ref<{ row: number; column: string; message: string }[]>([]);
const issuesTitle = ref('');
const fileInput = ref<HTMLInputElement | null>(null);
const open = ref(new Set<string>());
const showChanges = ref(false);
const report = computed(() => data.value?.last_import ?? null);
// Затронутые ячейки: ключи «сеть|бренд» и «сеть|бренд|квартал» (у старых отчётов квартала нет).
// Отчёты до v0.7.12 хранят только «сеть|бренд» — кварталы добираем из списка изменений, где квартал есть всегда.
const touched = computed(() => {
  const r = report.value;
  const keys = (r?.touched ?? []).flatMap((t) => (t.length === 3 ? [`${t[0]}|${t[1]}`, `${t[0]}|${t[1]}|${t[2]}`] : [`${t[0]}|${t[1]}`]));
  for (const c of r?.changes ?? []) keys.push(`${c.network_id}|${c.brand_id}`, `${c.network_id}|${c.brand_id}|${c.quarter}`);
  return new Set(keys);
});
const touchedNets = computed(() => new Set([...touched.value].map((k) => k.split('|')[0]!)));
const nfFull = new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 2 });
const fmtFull = (v: number | null) => (v === null ? 'пусто' : nfFull.format(v));
const plural = (n: number, one: string, few: string, many: string) => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many; };
// В списке изменений: по записи на каждое изменённое значение и на каждую добавленную или удалённую строку.
const changesLabel = computed(() => {
  const r = report.value!;
  const rows = r.added + r.removed, values = r.changes_total - rows;
  const parts = [];
  if (values) parts.push(`${values} ${plural(values, 'значение', 'значения', 'значений')}`);
  if (rows) parts.push(`${rows} ${plural(rows, 'строка', 'строки', 'строк')}`);
  return parts.join(' и ');
});
const reportTitle = computed(() => (report.value?.at ? 'Последняя загрузка' : 'Загрузка завершена'));
const reportText = computed(() => {
  const r = report.value!;
  const rows = `${r.rows} ${plural(r.rows, 'строка', 'строки', 'строк')}`;
  if (!r.replaced) return `Загружено ${rows}. Раньше данных за ${r.year} год не было.`;
  if (!r.changes_total) return `Загружено ${rows}. Данные не изменились — файл совпадает с загруженным ранее.`;
  return `Загружено ${rows}: изменено строк — ${r.changed_rows}, добавлено — ${r.added}, удалено — ${r.removed}. Затронутые сети, бренды и кварталы отмечены точкой.`;
});
function toggle(id: string) { const s = new Set(open.value); if (!s.delete(id)) s.add(id); open.value = s; }
const brandsOf = (id: string) => data.value?.brands.filter((b) => b.network_id === id) ?? [];
const skusOf = (b: { network_id: string; brand_id: string }) => data.value?.skus?.filter((k) => k.network_id === b.network_id && k.brand_id === b.brand_id) ?? [];
const fmtQty = (v: number) => Math.round(v).toLocaleString(intlLocale());
const QUARTER = ['', 'I', 'II', 'III', 'IV'];
const openBrands = ref(new Set<string>());
const bk = (b: { network_id: string; brand_id: string }) => `${b.network_id}|${b.brand_id}`;
function toggleBrand(k: string) { const s = new Set(openBrands.value); if (!s.delete(k)) s.add(k); openBrands.value = s; }
const quarterMap = computed(() => {
  const m = new Map<string, Summary['quarters'][number][]>();
  for (const q of data.value?.quarters ?? []) { const k = bk(q); const list = m.get(k) ?? []; list.push(q); m.set(k, list); }
  return m;
});
const qCount = (b: { network_id: string; brand_id: string }) => quarterMap.value.get(bk(b))?.length ?? 0;
const quartersOf = (b: { network_id: string; brand_id: string }) => [1, 2, 3, 4].map((quarter) => ({ quarter, row: quarterMap.value.get(bk(b))?.find((q) => q.quarter === quarter) ?? null }));
const gapBrands = (id: string) => brandsOf(id).filter((b) => qCount(b) < 4).length;
const execution = (x: Sums) => (x.plan_turnover && x.fact_turnover !== null ? fmtPct((x.fact_turnover / x.plan_turnover) * 100) : '—');
const roiOf = (x: Sums) => (x.fact_investment && x.fact_turnover !== null ? fmtRoi(x.fact_turnover / x.fact_investment) : '—');
const now = new Date().getFullYear();
const yearOptions = computed(() => [...new Set([now, now - 1, now - 2, ...(data.value?.years.map((y) => y.year) ?? [])])].sort((a, b) => b - a).map((y) => ({ label: String(y), value: String(y) })));
const templateUrl = computed(() => api.url(`${base()}/prior-periods/template.xlsx?year=${year.value}`));

async function load() {
  data.value = await api.get<Summary>(`${base()}/prior-periods`, { year: year.value });
}
async function onFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  (e.target as HTMLInputElement).value = '';
  if (!f) return;
  uploading.value = true;
  issues.value = [];
  try {
    const form = new FormData();
    form.append('year', year.value);
    form.append('file', f);
    const r = await api.upload<Report>(`${base()}/prior-periods/import`, form);
    // Загрузка по SKU (ТЗ v0.3): строки брендов посчитаны суммой SKU.
    $q.notify({ type: 'positive', message: r.data.sku_rows ? `Загружено строк SKU: ${r.data.sku_rows}; по брендам — ${r.data.rows}` : `Загружено строк: ${r.data.rows}` });
    await load();
    // Сразу после загрузки — список изменений открыт, затронутые сети развёрнуты.
    showChanges.value = r.data.changes_total > 0;
    open.value = new Set(r.data.touched.map((t) => t[0]));
    openBrands.value = new Set(r.data.touched.map((t) => `${t[0]}|${t[1]}`));
  } catch (x) {
    const err = x as ApiError;
    issuesTitle.value = err.message;
    issues.value = (err.details?.issues as typeof issues.value) ?? [{ row: 0, column: '', message: err.message }];
  } finally {
    uploading.value = false;
  }
}
watch(year, () => { issues.value = []; open.value = new Set(); openBrands.value = new Set(); showChanges.value = false; void load(); });
onMounted(async () => {
  announceTitle('Данные прошлого года');
  const first = await api.get<Summary>(`${base()}/prior-periods`);
  year.value = String(first.year);
  data.value = first;
});
</script>

<style scoped>
.importReport .grow { flex: 1; min-width: 0; }
.changes { margin-top: 8px; background: #fff; border: 1px solid var(--line); border-radius: 8px; border-collapse: separate; border-spacing: 0; overflow: hidden; }
.changes td.added { color: var(--green); }
.changes td.removed { color: var(--red); }
.netRow { cursor: pointer; }
.netRow:hover td, .netRow:focus-visible td { background: var(--hover); }
.netRow:focus-visible { outline: none; }
.netRow td:first-child { font-weight: 500; }
.netName, .brandName { display: inline-flex; align-items: center; gap: 6px; vertical-align: middle; }
.chev { color: var(--muted); flex: none; }
.brandRow { cursor: pointer; }
.brandRow td { background: var(--surface); color: var(--text-2); }
.brandRow:hover td, .brandRow:focus-visible td { background: var(--head); }
.brandRow:focus-visible { outline: none; }
.brandRow td:first-child { padding-left: 30px; }
.quarterRow td { background: #fff; color: var(--muted); font-size: 12px; }
.quarterRow td:first-child { padding-left: 58px; }
.quarterName { display: inline-flex; align-items: center; gap: 6px; vertical-align: middle; }
.quarterRow td.noData { text-align: left; color: var(--amber); }
.skuHead td { background: #fff; color: var(--muted); font-size: 11px; padding-top: 6px; padding-bottom: 2px; padding-left: 58px; }
.skuRow td { background: #fff; font-size: 12px; }
.skuRow td:first-child { padding-left: 58px; }
.skuName { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.gap { margin-left: 4px; font-size: 11px; padding: 1px 6px; }
.dot { width: 6px; height: 6px; border-radius: 50%; background: var(--purple); flex: none; }
</style>
