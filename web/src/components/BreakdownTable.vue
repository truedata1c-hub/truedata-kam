<template>
  <!-- Широкая таблица прокручивается вбок: «Бренд» закреплён, тень у правого края — признак, что справа есть ещё столбцы. -->
  <div class="bdOuter">
  <div ref="wrap" class="miniWrap breakdown" @scroll="measure">
    <table class="miniTable">
      <thead>
        <tr>
          <th class="sticky">{{ tt('Бренд') }}</th>
          <th v-for="p in version.periods" :key="p.key" class="num">{{ p.label }}</th>
          <th class="num total">{{ tt('Итого') }}</th>
          <th class="num">{{ priorTitle }}</th>
          <th class="num">{{ tt('К факту') }}</th>
          <th>{{ tt('Предупреждения') }}</th>
        </tr>
      </thead>
      <tbody>
        <template v-for="b in version.brands" :key="b.brand_id ?? 'other'">
        <tr :class="{ other: b.brand_id === null }">
          <td class="sticky">
            <div class="brandName">{{ b.name }}</div>
            <div v-if="b.note" class="cellSub" :title="b.note">{{ b.note }}</div>
            <div v-if="b.previous" class="cellSub">{{ tt('к v{p0}: {p1}', { p0: version.number - 1, p1: previousText(b.total, b.previous) }) }}</div>
          </td>
          <td v-for="p in version.periods" :key="p.key" class="num">
            <div>{{ cellText(b.cells[p.key]) }}</div>
            <div v-if="b.period_prior?.[p.key]" class="cellSub" :title="tt('Факт {p0}', { p0: p.label.replace(/\d{4}/, String(Number(p.key.slice(0, 4)) - 1)) })">{{ tt('факт {p0}', { p0: priorCell(b.period_prior[p.key]) }) }}</div>
          </td>
          <td class="num total"><b>{{ totalText(b.total) }}</b></td>
          <td class="num">{{ b.prior ? priorText(b.prior) : '—' }}<div v-if="b.prior && metric === 'turnover' && b.prior.execution_pct !== null" class="cellSub">{{ tt('выполнение {p0}', { p0: fmtPct(b.prior.execution_pct) }) }}</div></td>
          <td class="num" :class="toneOf(b)">{{ changeText(b) }}</td>
          <td>
            <div class="chips">
              <span v-for="h in b.highlights" :key="h" class="pill" :class="HIGHLIGHT[h]?.tone">{{ HIGHLIGHT[h]?.short ?? h }}<q-tooltip max-width="320px"><b>{{ HIGHLIGHT[h]?.label }}.</b> {{ detailOf(b, h) }}</q-tooltip></span>
            </div>
          </td>
        </tr>
        <!-- ТЗ v0.3: строки SKU внутри бренда; подстрочник — упаковки (оборот) или процент инвестиций -->
        <tr v-for="k in b.skus ?? []" :key="k.sku_id" class="childRow">
          <td class="sticky"><div class="skuName">{{ k.name }}</div><div v-if="k.code || k.price !== null" class="cellSub">{{ [k.code, k.price !== null ? tt('цена {p0}', { p0: fmtMoney(k.price) }) : ''].filter(Boolean).join(' · ') }}</div></td>
          <td v-for="p in version.periods" :key="p.key" class="num">
            <div>{{ cellText(k.cells[p.key]) }}</div>
            <div v-if="subOf(k.cells[p.key])" class="cellSub">{{ subOf(k.cells[p.key]) }}</div>
          </td>
          <td class="num total"><div>{{ totalText(k.total) }}</div><div v-if="subOf(k.total)" class="cellSub">{{ subOf(k.total) }}</div></td>
          <td class="num">{{ k.prior ? priorText(k.prior) : '—' }}<div v-if="k.prior && skuPriorSub(k.prior)" class="cellSub">{{ skuPriorSub(k.prior) }}</div></td>
          <td class="num">{{ k.prior ? changeText({ total: k.total, prior: k.prior }) : '—' }}</td>
          <td />
        </tr>
        <!-- SKU бренда с фактом прошлого года, которых нет в версии: факт бренда — сумма всех его SKU (v0.8.10). -->
        <tr v-if="b.missing_skus" class="childRow missing">
          <td class="sticky">
            <div class="skuName">{{ tt('Нет в предложении') }}</div>
            <div class="cellSub">{{ tt('{count} SKU с фактом {prior_label}', { count: b.missing_skus.count, prior_label: version.prior_label }) }}</div>
            <q-tooltip max-width="320px">{{ tt('Факт прошлого года по SKU бренда, которых нет в этой версии: {p0}. Без этой строки факт бренда не сходился бы со строками SKU.', { p0: b.missing_skus.names.join(', ') }) }}</q-tooltip>
          </td>
          <td v-for="p in version.periods" :key="p.key" class="num">—</td>
          <td class="num total">—</td>
          <td class="num">{{ b.missing_skus.prior ? priorText(b.missing_skus.prior) : '—' }}<div v-if="b.missing_skus.prior && skuPriorSub(b.missing_skus.prior)" class="cellSub">{{ skuPriorSub(b.missing_skus.prior) }}</div></td>
          <td class="num">—</td>
          <td />
        </tr>
        </template>
        <tr v-if="version.prior_missing" class="missing">
          <td class="sticky">
            <div>{{ tt('Нет в предложении') }}</div>
            <div class="cellSub">{{ tt('{count} {p0} с фактом {prior_label}', { count: version.prior_missing.count, p0: plural(version.prior_missing.count, 'бренд', 'бренда', 'брендов'), prior_label: version.prior_label }) }}</div>
            <q-tooltip max-width="320px">{{ tt('Факт прошлого года по брендам сети, которых нет в этой версии: {p0}. Без этой строки итог факта не сходился бы со строками.', { p0: version.prior_missing.names.join(', ') }) }}</q-tooltip>
          </td>
          <td v-for="p in version.periods" :key="p.key" class="num">
            <div>—</div>
            <div v-if="version.prior_missing.period_prior?.[p.key]" class="cellSub">{{ tt('факт {p0}', { p0: priorCell(version.prior_missing.period_prior[p.key]) }) }}</div>
          </td>
          <td class="num total">—</td>
          <td class="num">{{ version.prior_missing.prior ? priorText(version.prior_missing.prior) : '—' }}</td>
          <td class="num">—</td>
          <td />
        </tr>
      </tbody>
      <tfoot>
        <tr>
          <td class="sticky"><b>{{ tt('Итого') }}</b></td>
          <td v-for="p in version.periods" :key="p.key" class="num"><b>{{ cellText(periodTotal(p.key)) }}</b></td>
          <td class="num total"><b>{{ totalText(version.totals) }}</b></td>
          <td class="num"><b>{{ version.totals.prior ? priorText(version.totals.prior) : '—' }}</b></td>
          <td class="num" :class="toneOf({ total: version.totals, prior: version.totals.prior, compare: version.totals.compare })"><b>{{ changeText({ total: version.totals, prior: version.totals.prior, compare: version.totals.compare }) }}</b></td>
          <td />
        </tr>
      </tfoot>
    </table>
  </div>
  <div v-if="moreRight" class="edgeShadow" aria-hidden="true" />
  </div>
</template>

<script setup lang="ts">
import { intlLocale, tt } from '../i18n';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { Money, PositionMoney, PriorSkuView, PriorView, Version } from '../types';
import { HIGHLIGHT, deltaPct, explainHighlights, fmtDelta, fmtPct, fmtRoi, fmtThousands, plural, roiOfMoney } from '../format';

const props = defineProps<{ version: Version; metric: 'investment' | 'turnover' | 'roi' }>();
const nfMoney = new Intl.NumberFormat(intlLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nfInt = new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 0 });
const nfPct = new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 2 });
const fmtMoney = (v: number) => nfMoney.format(v);
/** Подстрочник SKU: при обороте — упаковки, при инвестициях — процент от оборота; при ROI — ничего. */
function subOf(m: PositionMoney | undefined) {
  if (!m) return '';
  if (props.metric === 'turnover' && typeof m.qty === 'number') return tt('{p0} уп.', { p0: nfInt.format(m.qty) });
  if (props.metric === 'investment' && typeof m.invest_pct === 'number') return `${nfPct.format(m.invest_pct)} %`;
  return '';
}
/** Подстрочник прошлого года по SKU: упаковки и выполнение в упаковках (ТЗ v0.3: в единицах ввода). */
function skuPriorSub(p: PriorSkuView) {
  if (props.metric !== 'turnover' || p.fact_qty === null) return '';
  return tt('{p0} уп.{p1}', { p0: nfInt.format(p.fact_qty), p1: p.execution_qty_pct !== null ? tt(' · выполнение {p0}', { p0: fmtPct(p.execution_qty_pct) }) : '' });
}
const roiOf = (m: Money | undefined) => (m ? roiOfMoney(m.investment, m.turnover) : null);
const wrap = ref<HTMLElement | null>(null);
const moreRight = ref(false);
function measure() {
  const el = wrap.value;
  moreRight.value = !!el && el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
}
let ro: ResizeObserver | null = null;
onMounted(() => { measure(); ro = new ResizeObserver(measure); if (wrap.value) ro.observe(wrap.value); });
onBeforeUnmount(() => ro?.disconnect());
watch(() => [props.version, props.metric], () => nextTick(measure));
const val = (m: Money) => (props.metric === 'turnover' ? m.turnover : m.investment);
const cellText = (m: Money | undefined) => (props.metric === 'roi' ? fmtRoi(roiOf(m)) : fmtThousands(m ? val(m) : 0));
const totalText = (m: Money) => (props.metric === 'roi' ? fmtRoi(roiOf(m)) : fmtThousands(val(m)));
// Подсказка к предупреждению — цифрами и порогом; для редких кодов без расчёта — общее пояснение.
function detailOf(b: { total: Money; prior: PriorView | null; compare?: Money | null }, code: string) {
  const d = explainHighlights(b.compare ?? b.total, b.prior, props.version.thresholds, props.version.prior_label).find((x) => x.code === code);
  return d?.detail ?? HIGHLIGHT[code]?.hint ?? '';
}
const priorTitle = computed(() => tt('Факт {p0}', { p0: props.version.prior_label || tt('прошлого периода') }));
const priorFact = (p: PriorView) => (props.metric === 'roi' ? p.fact_roi : props.metric === 'turnover' ? p.fact_turnover : p.fact_investment);
const priorText = (p: PriorView) => (props.metric === 'roi' ? fmtRoi(p.fact_roi) : fmtThousands(priorFact(p)));
const priorCell = (p: PriorView | null) => (p ? priorText(p) : '—');
// Подстрочники одинаковы во всех показателях: при переключении «Инвестиции / Оборот / ROI» высота таблицы не меняется.
function previousText(now: Money, before: Money) {
  if (props.metric !== 'roi') return fmtDelta(deltaPct(val(now), val(before))) || '0 %';
  const a = roiOf(now), b = roiOf(before);
  if (a === null || b === null) return '—';
  const d = a - b;
  return d === 0 ? '0' : `${d > 0 ? '+' : ''}${fmtRoi(d).replace('×', '')}`;
}
// У дополнения с прошлым годом сравнивается базовая вместе с ним (compare), строки показывают свои цифры.
function change(b: { total: Money; prior: PriorView | null; compare?: Money | null }) {
  if (!b.prior) return null;
  const base = priorFact(b.prior);
  const cur = b.compare ?? b.total;
  if (props.metric === 'roi') { const r = roiOf(cur); return r !== null && base ? r - base : null; }
  return deltaPct(val(cur), base);
}
function changeText(b: { total: Money; prior: PriorView | null; compare?: Money | null }) {
  const d = change(b);
  if (d === null) return '—';
  return props.metric === 'roi' ? `${d > 0 ? '+' : ''}${fmtRoi(d).replace('×', '')}` : fmtDelta(d);
}
// Для инвестиций рост — повод присмотреться; для оборота и ROI тревожно падение.
function toneOf(b: { total: Money; prior: PriorView | null; compare?: Money | null }) {
  const d = change(b);
  if (d === null) return '';
  if (props.metric === 'investment') return props.version.thresholds.investment_growth_on && d > props.version.thresholds.investment_growth_pct ? 'warn' : '';
  return d < 0 ? 'bad' : 'good';
}
function periodTotal(key: string): Money {
  return props.version.brands.reduce((a, b) => ({ investment: a.investment + (b.cells[key]?.investment ?? 0), turnover: a.turnover + (b.cells[key]?.turnover ?? 0) }), { investment: 0, turnover: 0 });
}
</script>

<style scoped>
.bdOuter { position: relative; }
.breakdown { overflow-x: auto; }
.edgeShadow { position: absolute; top: 1px; right: 1px; bottom: 1px; width: 24px; pointer-events: none; border-radius: 0 8px 8px 0;
  background: linear-gradient(to right, rgba(16, 24, 40, 0), rgba(16, 24, 40, 0.08)); }
.breakdown tr.missing td { color: var(--muted); background: var(--surface); }
.breakdown tr.missing .sticky { background: var(--surface); }
.breakdown th, .breakdown td { white-space: nowrap; }
.breakdown .num { text-align: right; font-variant-numeric: tabular-nums; }
.breakdown .total { background: var(--subtle); }
.breakdown .sticky { position: sticky; left: 0; background: #fff; z-index: 1; min-width: 150px; max-width: 220px; white-space: normal; }
.breakdown thead .sticky { background: var(--head); }
.breakdown tfoot td { border-top: 1px solid var(--line); background: var(--surface); }
.breakdown tfoot .sticky { background: var(--surface); }
.breakdown tr.other td { color: var(--muted); }
.brandName { font-weight: 600; color: var(--ink); }
.breakdown tr.childRow td { color: var(--text-2); }
.skuName { color: var(--text); }
.cellSub { overflow: hidden; text-overflow: ellipsis; max-width: 200px; }
td .chips { display: flex; flex-wrap: wrap; gap: 4px; max-width: 170px; white-space: normal; }
.warn { color: var(--amber-text); font-weight: 500; }
.bad { color: var(--red); font-weight: 500; }
.good { color: var(--green); font-weight: 500; }
</style>
