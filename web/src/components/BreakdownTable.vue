<template>
  <!-- Вариант А (решение Сергея 15.12.2026): одна ячейка — одно число. Бренды свёрнуты, SKU раскрываются;
       сравнение (факт прошлого года или прошлая версия) — переключателем, отдельными колонками; факт периода — в подсказке. -->
  <!-- Одна строка управления над таблицей (решение Сергея 15.12.2026): показатель — кнопками, уровень и сравнение —
       списками; шапка блока остаётся за «Версия / Сравнение версий». -->
  <div class="tableTools bdTools">
    <div class="tdTabs small" role="tablist" :aria-label="tt('Показатель')">
      <button v-for="m in metrics" :key="m.key" role="tab" :class="{ active: metric === m.key }" @click="emit('update:metric', m.key)">{{ m.label }}</button>
    </div>
    <div class="spacer" />
    <template v-if="hasSkus">
      <span class="toolLabel">{{ tt('Уровень') }}</span>
      <TdSelect :model-value="allOpen ? 'SKU' : 'BRAND'" :options="levelOptions" :aria-label="tt('Уровень')" style="width: 120px" @update:model-value="(v: unknown) => setAll(v === 'SKU')" />
    </template>
    <span class="toolLabel">{{ tt('Сравнить с') }}</span>
    <TdSelect v-model="cmp" :options="cmpOptions" :aria-label="tt('Сравнить с')" style="width: 150px" />
  </div>
  <!-- Широкая таблица прокручивается вбок: «Бренд» закреплён, тень у правого края — признак, что справа есть ещё столбцы. -->
  <div class="bdOuter">
  <div ref="wrap" class="miniWrap breakdown" @scroll="measure">
    <table class="miniTable">
      <thead>
        <tr>
          <th class="sticky">{{ hasSkus ? tt('Бренд · SKU') : tt('Бренд') }}</th>
          <th v-for="p in version.periods" :key="p.key" class="num">{{ p.label }}</th>
          <th class="num total">{{ tt('Итого') }}</th>
          <th v-if="showPct" class="num">{{ tt('Инв., %') }}</th>
          <template v-if="cmp !== 'none'">
            <th class="num">{{ cmp === 'prior' ? priorTitle : tt('Версия {p0}', { p0: version.number - 1 }) }}</th>
            <th class="num">{{ cmp === 'prior' ? tt('К факту') : tt('Изменение') }}</th>
          </template>
          <th class="warnCol" :aria-label="tt('Предупреждения')" />
        </tr>
      </thead>
      <tbody>
        <template v-for="b in version.brands" :key="b.brand_id ?? 'other'">
        <tr class="brandRow" :class="{ other: b.brand_id === null, openable: !!b.skus?.length }" @click="toggle(b)">
          <td class="sticky">
            <div class="nameLine">
              <Icon v-if="b.skus?.length" :id="isOpen(b) ? 'chevron-down' : 'chevron-right'" :size="14" class="chev" />
              <span class="brandName">{{ b.name }}</span>
              <span v-if="b.skus?.length" class="muted small">{{ b.skus.length }} SKU</span>
              <span v-if="b.note" class="noteIcon muted"><Icon id="message-text-square-01" :size="14" /><q-tooltip max-width="320px">{{ b.note }}</q-tooltip></span>
            </div>
          </td>
          <td v-for="p in version.periods" :key="p.key" class="num">{{ brandCell(b, p.key) }}
            <q-tooltip v-if="cmp === 'prior' && metric !== 'qty' && b.period_prior?.[p.key]">{{ tt('Факт {p0}: {p1}', { p0: priorPeriodLabel(p), p1: priorCell(b.period_prior[p.key]) }) }}</q-tooltip>
          </td>
          <td class="num total">{{ brandTotal(b) }}</td>
          <td v-if="showPct" class="num">{{ pctText(b.total) }}</td>
          <template v-if="cmp !== 'none'">
            <td class="num">{{ baseText(b) }}</td>
            <td class="num" :class="toneOf(b)">{{ deltaText(b) }}</td>
          </template>
          <td class="warnCol">
            <span v-if="b.highlights.length && b.highlights[0] !== 'NO_PRIOR'" class="warnIcon" :class="worstTone(b.highlights)">
              <Icon id="alert-triangle" :size="15" />
              <q-tooltip max-width="340px"><div v-for="h in b.highlights" :key="h"><b>{{ HIGHLIGHT[h]?.label ?? h }}.</b> {{ detailOf(b, h) }}</div></q-tooltip>
            </span>
          </td>
        </tr>
        <template v-if="isOpen(b)">
        <!-- ТЗ v0.3: строки SKU внутри бренда -->
        <tr v-for="k in b.skus ?? []" :key="k.sku_id" class="childRow">
          <td class="sticky"><div class="nameLine sku"><span class="skuName">{{ k.name }}</span><template v-if="k.code">{{ ' ' }}<span class="muted small">{{ k.code }}</span></template></div>
            <q-tooltip v-if="k.price !== null">{{ tt('Цена справочника: {p0}', { p0: fmtMoney(k.price) }) }}</q-tooltip></td>
          <td v-for="p in version.periods" :key="p.key" class="num">{{ skuCell(k.cells[p.key]) }}</td>
          <td class="num total">{{ skuCell(k.total) }}</td>
          <td v-if="showPct" class="num">{{ typeof k.total.invest_pct === 'number' ? fmtPctPlain(k.total.invest_pct) : pctText(k.total) }}</td>
          <template v-if="cmp !== 'none'">
            <td class="num">{{ cmp === 'prior' && k.prior ? skuPrior(k.prior) : '—' }}</td>
            <td class="num">{{ cmp === 'prior' && k.prior ? skuDelta(k) : '—' }}</td>
          </template>
          <td />
        </tr>
        <!-- SKU бренда с фактом прошлого года, которых нет в версии: факт бренда — сумма всех его SKU (v0.8.10). -->
        <tr v-if="b.missing_skus" class="childRow missing">
          <td class="sticky">
            <div class="nameLine sku"><span>{{ tt('Нет в предложении') }}</span><span class="muted small">{{ b.missing_skus.count }} SKU</span></div>
            <q-tooltip max-width="320px">{{ tt('Факт прошлого года по SKU бренда, которых нет в этой версии: {p0}. Без этой строки факт бренда не сходился бы со строками SKU.', { p0: b.missing_skus.names.join(', ') }) }}</q-tooltip>
          </td>
          <td v-for="p in version.periods" :key="p.key" class="num">—</td>
          <td class="num total">—</td>
          <td v-if="showPct" class="num">—</td>
          <template v-if="cmp !== 'none'">
            <td class="num">{{ cmp === 'prior' && b.missing_skus.prior ? skuPrior(b.missing_skus.prior) : '—' }}</td>
            <td class="num">—</td>
          </template>
          <td />
        </tr>
        </template>
        </template>
        <tr v-if="version.prior_missing && cmp === 'prior'" class="missing">
          <td class="sticky">
            <div class="nameLine"><span>{{ tt('Нет в предложении') }}</span><span class="muted small">{{ version.prior_missing.count }} {{ plural(version.prior_missing.count, 'бренд', 'бренда', 'брендов') }}</span></div>
            <q-tooltip max-width="320px">{{ tt('Факт прошлого года по брендам сети, которых нет в этой версии: {p0}. Без этой строки итог факта не сходился бы со строками.', { p0: version.prior_missing.names.join(', ') }) }}</q-tooltip>
          </td>
          <td v-for="p in version.periods" :key="p.key" class="num">—</td>
          <td class="num total">—</td>
          <td v-if="showPct" class="num">—</td>
          <td class="num">{{ metric === 'qty' ? '—' : version.prior_missing.prior ? priorText(version.prior_missing.prior) : '—' }}</td>
          <td class="num">—</td>
          <td />
        </tr>
      </tbody>
      <tfoot>
        <tr>
          <td class="sticky"><b>{{ tt('Итого') }}</b></td>
          <td v-for="p in version.periods" :key="p.key" class="num"><b>{{ footCell(p.key) }}</b></td>
          <td class="num total"><b>{{ footTotal() }}</b></td>
          <td v-if="showPct" class="num"><b>{{ pctText(version.totals) }}</b></td>
          <template v-if="cmp !== 'none'">
            <td class="num"><b>{{ baseText(totalsRow) }}</b></td>
            <td class="num" :class="toneOf(totalsRow)"><b>{{ deltaText(totalsRow) }}</b></td>
          </template>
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
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import type { Money, Period, PositionMoney, PriorSkuView, PriorView, Version, VersionBrand, VersionSku } from '../types';
import { HIGHLIGHT, deltaPct, explainHighlights, fmtDelta, fmtRoi, fmtThousands, plural, roiOfMoney } from '../format';
import Icon from './Icon.vue';
import TdSelect from './TdSelect.vue';

export type BreakdownMetric = 'investment' | 'turnover' | 'roi' | 'qty';
const props = defineProps<{ version: Version; metric: BreakdownMetric; metrics: { key: BreakdownMetric; label: string }[] }>();
const emit = defineEmits<{ 'update:metric': [value: BreakdownMetric] }>();
const nfMoney = new Intl.NumberFormat(intlLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nfInt = new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 0 });
const nfPct = new Intl.NumberFormat(intlLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmtMoney = (v: number) => nfMoney.format(v);
const fmtQty = (v: number | null | undefined) => (v === null || v === undefined ? '—' : nfInt.format(v));
const fmtPctPlain = (v: number) => nfPct.format(v);
const roiOf = (m: Money | undefined) => (m ? roiOfMoney(m.investment, m.turnover) : null);

// Раскрытие: бренды свёрнуты, «SKU» раскрывает все; клик по бренду — только его.
const open = reactive(new Set<string>());
const keyOf = (b: VersionBrand) => b.brand_id ?? 'other';
const hasSkus = computed(() => props.version.brands.some((b) => b.skus?.length));
const isOpen = (b: VersionBrand) => !!b.skus?.length && open.has(keyOf(b));
function toggle(b: VersionBrand) { if (!b.skus?.length) return; const k = keyOf(b); if (open.has(k)) open.delete(k); else open.add(k); }
const allOpen = computed(() => hasSkus.value && props.version.brands.filter((b) => b.skus?.length).every((b) => open.has(keyOf(b))));
function setAll(v: boolean) { open.clear(); if (v) for (const b of props.version.brands) if (b.skus?.length) open.add(keyOf(b)); }

// Сравнение: факт прошлого периода (по умолчанию — на нём держатся предупреждения), прошлая версия или ничего.
const cmp = ref<'prior' | 'previous' | 'none'>('prior');
watch(() => props.version.number, (n) => { if (n <= 1 && cmp.value === 'previous') cmp.value = 'prior'; });
const levelOptions = [{ value: 'BRAND', label: tt('Бренды') }, { value: 'SKU', label: 'SKU' }];
const cmpOptions = computed(() => [{ value: 'prior', label: priorTitle.value },
  ...(props.version.number > 1 ? [{ value: 'previous', label: tt('Версия {p0}', { p0: props.version.number - 1 }) }] : []),
  { value: 'none', label: tt('Ничего') }]);
const showPct = computed(() => props.version.profile?.invest === 'PCT');

const wrap = ref<HTMLElement | null>(null);
const moreRight = ref(false);
function measure() {
  const el = wrap.value;
  moreRight.value = !!el && el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
}
let ro: ResizeObserver | null = null;
onMounted(() => { measure(); ro = new ResizeObserver(measure); if (wrap.value) ro.observe(wrap.value); });
onBeforeUnmount(() => ro?.disconnect());
watch(() => [props.version, props.metric, cmp.value, open.size], () => nextTick(measure));

// Значения -----------------------------------------------------------------------
const val = (m: Money) => (props.metric === 'turnover' ? m.turnover : m.investment);
const moneyText = (m: Money | undefined) => (props.metric === 'roi' ? fmtRoi(roiOf(m)) : fmtThousands(m ? val(m) : 0));
/** Упаковки бренда за период — сумма его SKU; у бренда без SKU упаковок нет. */
function brandQty(b: VersionBrand, key: string | null): number | null {
  if (!b.skus?.length) return null;
  return b.skus.reduce((a, k) => a + ((key === null ? k.total.qty : k.cells[key]?.qty) ?? 0), 0);
}
const brandCell = (b: VersionBrand, key: string) => (props.metric === 'qty' ? fmtQty(brandQty(b, key)) : moneyText(b.cells[key]));
const brandTotal = (b: VersionBrand) => (props.metric === 'qty' ? fmtQty(brandQty(b, null)) : moneyText(b.total));
const skuCell = (m: PositionMoney | undefined) => (props.metric === 'qty' ? fmtQty(m?.qty ?? null) : moneyText(m));
function footCell(key: string) {
  if (props.metric === 'qty') return fmtQty(qtySum(props.version.brands.map((b) => brandQty(b, key))));
  return moneyText(props.version.brands.reduce((a, b) => ({ investment: a.investment + (b.cells[key]?.investment ?? 0), turnover: a.turnover + (b.cells[key]?.turnover ?? 0) }), { investment: 0, turnover: 0 }));
}
const footTotal = () => (props.metric === 'qty' ? fmtQty(qtySum(props.version.brands.map((b) => brandQty(b, null)))) : moneyText(props.version.totals));
function qtySum(v: (number | null)[]) { const x = v.filter((n): n is number => n !== null); return x.length ? x.reduce((a, n) => a + n, 0) : null; }
const pctText = (m: Money) => (m.turnover > 0 ? fmtPctPlain((m.investment / m.turnover) * 100) : '—');

// Сравнение ------------------------------------------------------------------------
type Row = { total: Money; prior: PriorView | null; previous?: Money | null; compare?: Money | null; qty?: number | null; priorQty?: number | null };
const priorTitle = computed(() => tt('Факт {p0}', { p0: props.version.prior_label || tt('прошлого периода') }));
const priorFact = (p: PriorView) => (props.metric === 'roi' ? p.fact_roi : props.metric === 'turnover' ? p.fact_turnover : p.fact_investment);
const priorText = (p: PriorView) => (props.metric === 'roi' ? fmtRoi(p.fact_roi) : fmtThousands(priorFact(p)));
const priorCell = (p: PriorView | null) => (p ? priorText(p) : '—');
const priorPeriodLabel = (p: Period) => p.label.replace(/\d{4}/, String(Number(p.key.slice(0, 4)) - 1));
/** Факт бренда в упаковках — сумма фактов его SKU, включая SKU не из версии. */
function brandPriorQty(b: VersionBrand): number | null {
  const v = [...(b.skus ?? []).map((k) => k.prior?.fact_qty ?? null), b.missing_skus?.prior?.fact_qty ?? null];
  return qtySum(v);
}
const totalsRow = computed<Row>(() => ({ total: props.version.totals, prior: props.version.totals.prior, previous: props.version.totals.previous, compare: props.version.totals.compare,
  qty: qtySum(props.version.brands.map((b) => brandQty(b, null))), priorQty: qtySum(props.version.brands.map(brandPriorQty)) }));
const rowOf = (b: VersionBrand): Row => ({ total: b.total, prior: b.prior, previous: b.previous, compare: b.compare, qty: brandQty(b, null), priorQty: brandPriorQty(b) });
function baseText(x: Row | VersionBrand) {
  const r = 'name' in x ? rowOf(x) : x;
  if (cmp.value === 'prior') {
    if (props.metric === 'qty') return fmtQty(r.priorQty ?? null);
    return r.prior ? priorText(r.prior) : '—';
  }
  if (props.metric === 'qty') return '—';
  return r.previous ? moneyText(r.previous) : '—';
}
/** Изменение: к факту — у дополнения от базовой вместе с ним (compare); к прошлой версии — своих цифр. */
function delta(x: Row | VersionBrand): number | null {
  const r = 'name' in x ? rowOf(x) : x;
  if (cmp.value === 'prior') {
    if (props.metric === 'qty') return r.qty !== null && r.qty !== undefined ? deltaPct(r.qty, r.priorQty) : null;
    if (!r.prior) return null;
    const cur = r.compare ?? r.total, base = priorFact(r.prior);
    if (props.metric === 'roi') { const v = roiOf(cur); return v !== null && base ? v - base : null; }
    return deltaPct(val(cur), base);
  }
  if (!r.previous || props.metric === 'qty') return null;
  if (props.metric === 'roi') { const a = roiOf(r.total), b = roiOf(r.previous); return a !== null && b !== null ? a - b : null; }
  return deltaPct(val(r.total), val(r.previous));
}
function deltaText(x: Row | VersionBrand) {
  const d = delta(x);
  if (d === null) return '—';
  return props.metric === 'roi' ? `${d > 0 ? '+' : ''}${fmtRoi(d).replace('×', '')}` : fmtDelta(d) || '0 %';
}
// Для инвестиций рост к факту — повод присмотреться; для оборота, упаковок и ROI тревожно падение.
function toneOf(x: Row | VersionBrand) {
  const d = delta(x);
  if (d === null || cmp.value !== 'prior') return '';
  if (props.metric === 'investment') return props.version.thresholds.investment_growth_on && d > props.version.thresholds.investment_growth_pct ? 'warn' : '';
  return d < 0 ? 'bad' : 'good';
}
const skuPrior = (p: PriorSkuView) => (props.metric === 'qty' ? fmtQty(p.fact_qty) : priorText(p));
function skuDelta(k: VersionSku) {
  if (!k.prior) return '—';
  if (props.metric === 'qty') { const d = k.total.qty !== null ? deltaPct(k.total.qty, k.prior.fact_qty) : null; return d === null ? '—' : fmtDelta(d) || '0 %'; }
  if (props.metric === 'roi') { const a = roiOf(k.total), b = k.prior.fact_roi; if (a === null || !b) return '—'; const d = a - b; return `${d > 0 ? '+' : ''}${fmtRoi(d).replace('×', '')}`; }
  const d = deltaPct(val(k.total), priorFact(k.prior));
  return d === null ? '—' : fmtDelta(d) || '0 %';
}

// Предупреждения — значком с подсказкой: цифрами и порогом; для редких кодов без расчёта — общее пояснение.
function detailOf(b: { total: Money; prior: PriorView | null; compare?: Money | null }, code: string) {
  const d = explainHighlights(b.compare ?? b.total, b.prior, props.version.thresholds, props.version.prior_label).find((x) => x.code === code);
  return d?.detail ?? HIGHLIGHT[code]?.hint ?? '';
}
const worstTone = (h: string[]) => (h.some((x) => HIGHLIGHT[x]?.tone === 'red') ? 'red' : 'amber');
</script>

<style scoped>
.bdTools { margin: 0 0 8px; }
.toolLabel { font-size: 11px; color: var(--muted); }
.bdTools .spacer { flex: 1; }
.toolLabel:not(:first-child) { margin-left: 6px; }
.bdOuter { position: relative; }
.breakdown { overflow-x: auto; }
.edgeShadow { position: absolute; top: 1px; right: 1px; bottom: 1px; width: 24px; pointer-events: none; border-radius: 0 8px 8px 0;
  background: linear-gradient(to right, rgba(16, 24, 40, 0), rgba(16, 24, 40, 0.08)); }
.breakdown th, .breakdown td { white-space: nowrap; }
.breakdown .num { text-align: right; font-variant-numeric: tabular-nums; }
.breakdown .total { background: var(--subtle); }
.breakdown .sticky { position: sticky; left: 0; background: #fff; z-index: 1; min-width: 180px; max-width: 280px; white-space: normal; }
.breakdown thead .sticky { background: var(--head); }
.breakdown tfoot td { border-top: 1px solid var(--line); background: var(--surface); }
.breakdown tfoot .sticky { background: var(--surface); }
/* Бренд — строка-группа: мягкий фон и полужирный; SKU — с отступом, обычным начертанием. */
.breakdown tr.brandRow td { background: var(--surface); }
.breakdown tr.brandRow td.total { background: var(--subtle); }
.breakdown tr.brandRow.openable { cursor: pointer; }
.breakdown tr.brandRow.openable:hover td { background: var(--hover); }
.breakdown tr.other td { color: var(--muted); }
.breakdown tr.childRow td { color: var(--text-2); }
.breakdown tr.missing td { color: var(--muted); }
.nameLine { display: flex; align-items: center; gap: 6px; min-width: 0; }
.nameLine.sku { display: block; padding-left: 20px; }
.nameLine .small { font-size: 11px; white-space: nowrap; }
.chev { flex: none; color: var(--muted); }
.brandName { font-weight: 600; color: var(--ink); }
.skuName { color: var(--text); }
.warnCol { width: 28px; text-align: center; }
.warnIcon, .noteIcon { display: inline-flex; cursor: default; }
.warnIcon.amber { color: var(--amber-text); }
.warnIcon.red { color: var(--red); }
.warn { color: var(--amber-text); font-weight: 500; }
.bad { color: var(--red); font-weight: 500; }
.good { color: var(--green); font-weight: 500; }
</style>
