<template>
  <!-- ТЗ v0.3, этап 3: одна таблица вместо переходов между версиями. Строки — бренды и SKU, колонки — прошлый год и версии по порядку.
       В ячейке — объём (упаковки или оборот) и инвестиции (% или сумма); рост инвестиций и падение объёма к прошлой версии — тоном «внимание». -->
  <div>
    <div v-if="!data" class="placeholder"><q-spinner size="20px" /></div>
    <template v-else>
      <div class="toolbar" style="margin-bottom: 8px">
        <div class="note" style="flex: 1">{{ tt('{legend} Тоном выделены рост инвестиций и падение объёма к предыдущей версии.', { legend: legend }) }}</div>
        <a class="tdBtn" :href="xlsxUrl" download><Icon id="download-01" :size="15" /><span>{{ tt('Выгрузить в Excel') }}</span></a>
      </div>
      <div class="bdOuter">
        <div class="miniWrap cmp">
          <table class="miniTable">
            <thead>
              <tr>
                <th class="sticky">{{ tt('Бренд / SKU') }}</th>
                <th v-if="qty" class="num">{{ tt('Цена, {sign}', { sign: cur.sign }) }}</th>
                <th class="num">{{ tt('Факт {p0}', { p0: data.prior_label || tt('прошлого') }) }}</th>
                <th v-for="v in data.versions" :key="v.number" class="num verHead">
                  <div>v{{ v.number }} · <span :class="v.side === 'NETWORK' ? 'sideNet' : ''">{{ v.side === 'NETWORK' ? tt('сеть') : tt('наше') }}</span></div>
                  <div class="cellSub">{{ v.author }}, {{ fmtDate(v.created_at) }}</div>
                </th>
              </tr>
            </thead>
            <tbody>
              <template v-for="b in data.brands" :key="b.brand_id ?? 'other'">
                <tr class="groupRow">
                  <td class="sticky"><b>{{ b.name }}</b></td>
                  <td v-if="qty" />
                  <td class="num muted">{{ priorText(b.prior) }}</td>
                  <td v-for="(v, i) in data.versions" :key="v.number" class="num" :class="tone(b.versions, i)">
                    <template v-if="b.versions[v.number]"><div><b>{{ main(b.versions[v.number]!) }}</b></div><div class="cellSub">{{ sub(b.versions[v.number]!) }}</div></template>
                    <span v-else class="muted">—</span>
                  </td>
                </tr>
                <tr v-for="s in b.skus" :key="s.sku_id" class="childRow">
                  <td class="sticky">{{ s.name }}<div v-if="s.code" class="cellSub">{{ s.code }}</div></td>
                  <td v-if="qty" class="num">{{ s.price === null ? '—' : fmtMoney(s.price) }}</td>
                  <td class="num muted">{{ priorText(s.prior) }}<div v-if="s.prior?.execution_qty_pct != null && qty" class="cellSub">{{ tt('выполнение {p0}', { p0: fmtPct(s.prior.execution_qty_pct) }) }}</div></td>
                  <td v-for="(v, i) in data.versions" :key="v.number" class="num" :class="tone(s.versions, i)">
                    <template v-if="s.versions[v.number]"><div>{{ main(s.versions[v.number]!) }}</div><div class="cellSub">{{ sub(s.versions[v.number]!) }}</div></template>
                    <span v-else class="muted">—</span>
                  </td>
                </tr>
              </template>
            </tbody>
            <tfoot>
              <tr>
                <td class="sticky"><b>{{ tt('Инвестиции, {sign}', { sign: cur.sign }) }}</b></td><td v-if="qty" />
                <td class="num">{{ fmtShort(data.prior_total?.fact_investment ?? null) }}</td>
                <td v-for="v in data.versions" :key="v.number" class="num"><b>{{ fmtShort(v.total.investment) }}</b></td>
              </tr>
              <tr>
                <td class="sticky"><b>{{ tt('Оборот, {sign}', { sign: cur.sign }) }}</b></td><td v-if="qty" />
                <td class="num">{{ fmtShort(data.prior_total?.fact_turnover ?? null) }}</td>
                <td v-for="v in data.versions" :key="v.number" class="num"><b>{{ fmtShort(v.total.turnover) }}</b><div v-if="v.total.qty !== null" class="cellSub">{{ tt('{p0} уп.', { p0: fmtInt(v.total.qty) }) }}</div></td>
              </tr>
              <tr>
                <td class="sticky"><b>ROI</b></td><td v-if="qty" />
                <td class="num">{{ fmtRoi(data.prior_total?.fact_roi ?? null) }}</td>
                <td v-for="v in data.versions" :key="v.number" class="num"><b>{{ fmtRoi(v.total.roi) }}</b></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { intlLocale, tt } from '../i18n';
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../api';
import { base, cur } from '../store';
import { fmtDate, fmtPct, fmtRoi, fmtShort } from '../format';
import type { OfferProfile, PriorSkuView, PriorView } from '../types';
import Icon from './Icon.vue';

type M = { investment: number; turnover: number; qty: number | null; invest_pct: number | null };
interface Compare {
  profile: OfferProfile; prior_label: string; prior_total: PriorView | null;
  versions: { number: number; side: 'OUR' | 'NETWORK'; author: string; created_at: string; price_list: string | null; total: M & { roi: number | null } }[];
  brands: { brand_id: string | null; name: string; prior: PriorView | null; versions: Record<string, M | null>;
    skus: { sku_id: string; name: string; code: string | null; price: number | null; prior: PriorSkuView | null; versions: Record<string, M | null> }[] }[];
}
const props = defineProps<{ campaignId: string; reloadKey?: number }>();
const data = ref<Compare | null>(null);
const qty = computed(() => !!data.value?.versions.some((v) => v.total.qty !== null));
const pct = computed(() => data.value?.profile.invest === 'PCT');
const xlsxUrl = computed(() => api.url(`${base()}/campaigns/${props.campaignId}/versions/compare.xlsx`));
const legend = computed(() => (qty.value ? tt('В ячейке — упаковки и процент инвестиций.') : pct.value ? tt('В ячейке — оборот и процент инвестиций.') : tt('В ячейке — инвестиции и оборот.')));
const nfInt = new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 0 });
const nfMoney = new Intl.NumberFormat(intlLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nfPct = new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 2 });
const fmtInt = (v: number) => nfInt.format(v);
const fmtMoney = (v: number) => nfMoney.format(v);
const pctText = (v: number | null) => (v === null ? '—' : `${nfPct.format(v)} %`);
// Меры ячейки по профилю: упаковки · % | оборот · % | инвестиции / оборот.
const main = (m: M) => (qty.value ? tt('{p0} уп.', { p0: fmtInt(m.qty ?? 0) }) : pct.value ? fmtShort(m.turnover) : fmtShort(m.investment));
const sub = (m: M) => (qty.value || pct.value ? pctText(m.invest_pct) : tt('оборот {p0}', { p0: fmtShort(m.turnover) }));
function priorText(p: PriorView | PriorSkuView | null) {
  if (!p) return '—';
  if (qty.value && 'fact_qty' in p) return p.fact_qty === null ? '—' : tt('{p0} уп.', { p0: fmtInt(p.fact_qty) });
  return fmtShort(pct.value || qty.value ? p.fact_turnover : p.fact_investment);
}
/** Рост инвестиций или падение объёма к предыдущей версии — «внимание». */
function tone(vs: Record<string, M | null>, i: number) {
  if (!i || !data.value) return '';
  const cur = vs[data.value.versions[i]!.number], prev = vs[data.value.versions[i - 1]!.number];
  if (!cur || !prev) return '';
  const volNow = qty.value ? cur.qty ?? 0 : cur.turnover, volWas = qty.value ? prev.qty ?? 0 : prev.turnover;
  const invUp = pct.value ? (cur.invest_pct ?? 0) > (prev.invest_pct ?? 0) + 1e-9 : cur.investment > prev.investment + 0.005;
  return invUp || volNow < volWas ? 'deltaWarn' : '';
}
async function load() { data.value = await api.get<Compare>(`${base()}/campaigns/${props.campaignId}/versions/compare`); }
onMounted(load);
watch(() => props.reloadKey, load);
</script>

<style scoped>
.bdOuter { position: relative; }
.cmp { overflow-x: auto; }
.cmp th, .cmp td { white-space: nowrap; }
.cmp .num { text-align: right; font-variant-numeric: tabular-nums; }
.cmp .sticky { position: sticky; left: 0; background: #fff; z-index: 1; min-width: 180px; max-width: 260px; white-space: normal; }
.cmp thead .sticky { background: var(--head); }
.cmp tfoot td, .cmp tfoot .sticky { background: var(--surface); }
.cmp tfoot tr:first-child td { border-top: 1px solid var(--line); }
.cmp .groupRow .sticky { background: var(--surface); }
.verHead .cellSub { font-weight: 400; }
.sideNet { color: var(--amber-text); }
.placeholder { display: flex; justify-content: center; padding: 20px; }
</style>
