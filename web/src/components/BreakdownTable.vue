<template>
  <!-- Вариант А (решение Сергея 15.12.2026): бренды свёрнуты, SKU раскрываются; сравнение — переключателем, итог факта —
       отдельными колонками. При «Сравнить с: факт» под каждой ячейкой периода — факт того же квартала прошлого года
       у бренда, SKU и строк «Нет в предложении» (v0.9.3, решение Сергея 15.12.2026); при «Не сравнивать» — одно число. -->
  <!-- Одна строка управления над таблицей (решение Сергея 15.12.2026): показатель — кнопками, уровень и сравнение —
       списками; шапка блока остаётся за «Версия / Сравнение версий». -->
  <div class="tableTools bdTools">
    <div class="tdTabs small" role="tablist" :aria-label="tt('Показатель')">
      <template v-for="m in metrics" :key="m.key">
        <button role="tab" :class="{ active: isActive(m.key) }" @click="pick(m.key)">{{ m.label }}</button>
        <!-- Оборот — один показатель в двух единицах (решение Сергея 16.12.2026): единица — сразу при «Обороте»,
             в кампаниях с упаковками и пока выбран оборот. -->
        <span v-if="m.key === 'turnover' && hasQty && isActive('turnover')" class="unitSeg" role="group" :aria-label="tt('Единица оборота')">
          <button type="button" :class="{ on: metric === 'turnover' }" :aria-pressed="metric === 'turnover'" @click="setUnit('turnover')">{{ sign }}</button>
          <button type="button" :class="{ on: metric === 'qty' }" :aria-pressed="metric === 'qty'" @click="setUnit('qty')">{{ tt('уп.') }}</button>
        </span>
      </template>
    </div>
    <div class="spacer" />
    <template v-if="hasSkus">
      <span class="note">{{ tt('Уровень') }}</span>
      <TdSelect :model-value="allOpen ? 'SKU' : 'BRAND'" :options="levelOptions" :aria-label="tt('Уровень')" @update:model-value="(v: unknown) => setAll(v === 'SKU')" />
    </template>
    <span class="note">{{ tt('Сравнить с') }}</span>
    <TdSelect v-model="cmp" :options="cmpOptions" :aria-label="tt('Сравнить с')" />
  </div>
  <!-- Широкая таблица прокручивается вбок: «Бренд» закреплён, тень у правого края — признак, что справа есть ещё столбцы. -->
  <div class="bdOuter">
  <div ref="wrap" class="miniWrap breakdown" @scroll="measure">
    <table class="miniTable">
      <thead>
        <tr>
          <th class="sticky">{{ hasSkus ? tt('Бренд / SKU') : tt('Бренд') }}</th>
          <th v-for="p in version.periods" :key="p.key" class="num">{{ periodHead(p) }}</th>
          <th class="num total">{{ totalHead }}</th>
          <th v-if="showPct" class="num">{{ tt('Инвестиции, %') }}</th>
          <template v-if="cmp === 'prior'">
            <th class="num">{{ priorTitle }}</th>
            <th class="num">{{ tt('К факту') }}</th>
          </template>
          <th>{{ tt('Предупреждения') }}</th>
        </tr>
      </thead>
      <tbody>
        <template v-for="b in version.brands" :key="b.brand_id ?? 'other'">
        <tr :class="['brandRow', { groupRow: hasSkus, openable: !!b.skus?.length, other: b.brand_id === null }]" v-bind="b.skus?.length ? { tabindex: 0, 'aria-expanded': isOpen(b) } : {}"
            @click="toggle(b)" @keydown.enter.prevent="toggle(b)" @keydown.space.prevent="toggle(b)">
          <td class="sticky">
            <div class="nameLine">
              <Icon v-if="b.skus?.length" :id="isOpen(b) ? 'chevron-down' : 'chevron-right'" :size="14" class="chev" />
              <span class="brandName">{{ b.name }}</span>
              <span v-if="b.skus?.length" class="muted small">{{ b.skus.length }} SKU</span>
              <span v-if="b.note" class="noteIcon muted"><Icon id="message-text-square-01" :size="14" /><q-tooltip max-width="320px">{{ b.note }}</q-tooltip></span>
            </div>
          </td>
          <td v-for="p in version.periods" :key="p.key" class="num">{{ brandCell(b, p.key) }}
            <div v-if="cmp === 'prior' && brandPeriodFact(b, p.key)" class="cellSub" :title="tt('Факт {p0}', { p0: priorPeriodLabel(p) })"><span class="factPfx">{{ tt('факт') }}</span>{{ brandPeriodFact(b, p.key) }}</div>
          </td>
          <td class="num total">{{ brandTotal(b) }}</td>
          <td v-if="showPct" class="num">{{ pctText(b.total) }}</td>
          <template v-if="cmp === 'prior'">
            <td class="num">{{ baseText(b) }}</td>
            <td class="num" :class="toneOf(b)">{{ deltaText(b) }}</td>
          </template>
          <td><WarnPill :highlights="b.highlights" :detail="(h: string) => detailOf(b, h)" /></td>
        </tr>
        <template v-if="isOpen(b)">
        <!-- ТЗ v0.3: строки SKU внутри бренда -->
        <tr v-for="k in b.skus ?? []" :key="k.sku_id" class="childRow">
          <!-- SKU — одной строкой (решение Сергея 15.12.2026): без имени бренда, длинное — с многоточием;
               полное название, код и цена — в подсказке. -->
          <td class="sticky"><div class="skuLine one">{{ skuShort(k.name, b.name) }}</div>
            <q-tooltip max-width="360px">{{ skuTip(k) }}</q-tooltip></td>
          <td v-for="p in version.periods" :key="p.key" class="num">{{ skuCell(k.cells[p.key]) }}
            <div v-if="cmp === 'prior' && periodFact(k.period_prior?.[p.key])" class="cellSub" :title="tt('Факт {p0}', { p0: priorPeriodLabel(p) })"><span class="factPfx">{{ tt('факт') }}</span>{{ periodFact(k.period_prior?.[p.key]) }}</div>
          </td>
          <td class="num total">{{ skuCell(k.total) }}</td>
          <td v-if="showPct" class="num">{{ typeof k.total.invest_pct === 'number' ? fmtPctPlain(k.total.invest_pct) : pctText(k.total) }}</td>
          <template v-if="cmp === 'prior'">
            <td class="num">{{ k.prior ? skuPrior(k.prior) : '—' }}</td>
            <td class="num">{{ k.prior ? skuDelta(k) : '—' }}</td>
          </template>
          <td />
        </tr>
        <!-- SKU бренда с фактом прошлого года, которых нет в версии: факт бренда — сумма всех его SKU (v0.8.10). -->
        <tr v-if="b.missing_skus" class="childRow missing">
          <td class="sticky">
            <div class="skuLine one">{{ tt('Нет в предложении') }} <span class="muted">· {{ b.missing_skus.count }} SKU</span></div>
            <q-tooltip max-width="320px">{{ tt('Факт прошлого года по SKU бренда, которых нет в этой версии: {p0}. Без этой строки факт бренда не сходился бы со строками SKU.', { p0: b.missing_skus.names.join(', ') }) }}</q-tooltip>
          </td>
          <td v-for="p in version.periods" :key="p.key" class="num">—
            <div v-if="cmp === 'prior' && periodFact(b.missing_skus.period_prior?.[p.key])" class="cellSub" :title="tt('Факт {p0}', { p0: priorPeriodLabel(p) })"><span class="factPfx">{{ tt('факт') }}</span>{{ periodFact(b.missing_skus.period_prior?.[p.key]) }}</div>
          </td>
          <td class="num total">—</td>
          <td v-if="showPct" class="num">—</td>
          <template v-if="cmp === 'prior'">
            <td class="num">{{ b.missing_skus.prior ? skuPrior(b.missing_skus.prior) : '—' }}</td>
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
          <td v-for="p in version.periods" :key="p.key" class="num">—
            <div v-if="periodFact(version.prior_missing.period_prior?.[p.key])" class="cellSub" :title="tt('Факт {p0}', { p0: priorPeriodLabel(p) })"><span class="factPfx">{{ tt('факт') }}</span>{{ periodFact(version.prior_missing.period_prior?.[p.key]) }}</div>
          </td>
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
          <template v-if="cmp === 'prior'">
            <td class="num"><b>{{ baseText(totalsRow) }}</b></td>
            <td class="num" :class="toneOf(totalsRow)"><b>{{ deltaText(totalsRow) }}</b></td>
          </template>
          <td><WarnPill :highlights="version.totals.highlights" :detail="(h: string) => detailOf({ total: version.totals, prior: version.totals.prior, compare: version.totals.compare }, h)" /></td>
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
import { money } from '../store';
import Icon from './Icon.vue';
import TdSelect from './TdSelect.vue';
import WarnPill from './WarnPill.vue';

export type BreakdownMetric = 'investment' | 'turnover' | 'roi' | 'qty';
const props = defineProps<{ version: Version; metric: BreakdownMetric; metrics: { key: BreakdownMetric; label: string }[]; sign: string; hasQty?: boolean }>();
const emit = defineEmits<{ 'update:metric': [value: BreakdownMetric] }>();
// Единица оборота запоминается на время просмотра; в кампании с упаковками по умолчанию — упаковки, как их вводит КАМ.
const volUnit = ref<'turnover' | 'qty'>(props.hasQty ? 'qty' : 'turnover');
watch(() => props.hasQty, (q) => { volUnit.value = q ? 'qty' : 'turnover'; });
const isActive = (k: BreakdownMetric) => props.metric === k || (k === 'turnover' && props.metric === 'qty');
function pick(k: BreakdownMetric) { emit('update:metric', k === 'turnover' && props.hasQty ? volUnit.value : k); }
function setUnit(u: 'turnover' | 'qty') { volUnit.value = u; emit('update:metric', u); }
const nfMoney = new Intl.NumberFormat(intlLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nfInt = new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 0 });
const nfPct = new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 1 });
const fmtMoney = (v: number) => nfMoney.format(v);
const fmtQty = (v: number | null | undefined) => (v === null || v === undefined ? '—' : nfInt.format(v));
const fmtPctPlain = (v: number) => `${nfPct.format(v)} %`;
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
// «Версия N-1» не здесь: для сравнения версий есть вкладка «Сравнение версий» (ревью 15.12.2026).
const cmp = ref<'prior' | 'none'>('prior');
const levelOptions = [{ value: 'BRAND', label: tt('Бренды') }, { value: 'SKU', label: 'SKU' }];
const cmpOptions = computed(() => [{ value: 'prior', label: priorTitle.value }, { value: 'none', label: tt('Не сравнивать') }]);
/** Единица — в заголовке «Итого» (copy.md): деньги в тысячах валюты кампании, упаковки — штуки, ROI — без единицы. */
const unit = computed(() => (props.metric === 'qty' ? tt('уп.') : props.metric === 'roi' ? '' : tt('тыс. {sign}', { sign: props.sign })));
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
type Row = { total: Money; prior: PriorView | null; compare?: Money | null; qty?: number | null; priorQty?: number | null };
const priorTitle = computed(() => tt('Факт {p0}', { p0: props.version.prior_label || tt('прошлого периода') }));
const priorFact = (p: PriorView) => (props.metric === 'roi' ? p.fact_roi : props.metric === 'turnover' ? p.fact_turnover : p.fact_investment);
// Факт прошлого года — по бюджетному курсу прошлого года (v0.10.0).
const priorText = (p: PriorView) => (props.metric === 'roi' ? fmtRoi(p.fact_roi) : fmtThousands(priorFact(p), money.year ? money.year - 1 : null));
const priorCell = (p: PriorView | null) => (p ? priorText(p) : '—');
/** Один год у всех периодов — в заголовках кварталов год не повторяется, он один раз в «Итого» (решение 15.12.2026). */
const commonYear = computed(() => {
  const years = new Set(props.version.periods.map((p) => p.label.match(/(\d{4})\s*$/)?.[1] ?? ''));
  return years.size === 1 && !years.has('') ? [...years][0]! : null;
});
const periodHead = (p: Period) => (commonYear.value ? p.label.replace(/\s*\d{4}\s*$/, '') : p.label);
const totalHead = computed(() => {
  const head = commonYear.value ? tt('Итого {year}', { year: commonYear.value }) : tt('Итого');
  return unit.value ? `${head}, ${unit.value}` : head;
});
/** Название SKU под брендом — без имени бренда в начале: бренд виден строкой выше. */
function skuShort(name: string, brand: string) {
  const n = name.trim();
  if (brand && n.toLocaleLowerCase().startsWith(brand.toLocaleLowerCase() + ' ')) { const rest = n.slice(brand.length).trim(); return rest || n; }
  return n;
}
const skuTip = (k: VersionSku) => [k.name, k.code, k.price !== null ? tt('цена справочника {p0}', { p0: fmtMoney(k.price) }) : null].filter(Boolean).join(' · ');
/** Факт квартала прошлого года для второй строки ячейки (v0.9.3): в единицах выбранного показателя; нет факта — нет строки. */
function periodFact(p: PriorView | PriorSkuView | null | undefined): string | null {
  if (!p) return null;
  if (props.metric === 'qty') return 'fact_qty' in p && p.fact_qty !== null ? fmtQty(p.fact_qty) : null;
  return (props.metric === 'roi' ? p.fact_roi : priorFact(p)) === null ? null : priorText(p);
}
/** У бренда в упаковках — сумма SKU бренда (и тех, что не вошли в версию), как итог факта бренда. */
function brandPeriodFact(b: VersionBrand, key: string): string | null {
  if (props.metric !== 'qty') return periodFact(b.period_prior?.[key]);
  const q = qtySum([...(b.skus ?? []).map((k) => k.period_prior?.[key]?.fact_qty ?? null), b.missing_skus?.period_prior?.[key]?.fact_qty ?? null]);
  return q === null ? null : fmtQty(q);
}
const priorPeriodLabel = (p: Period) => p.label.replace(/\d{4}/, String(Number(p.key.slice(0, 4)) - 1));
/** Факт бренда в упаковках — сумма фактов его SKU, включая SKU не из версии. */
function brandPriorQty(b: VersionBrand): number | null {
  const v = [...(b.skus ?? []).map((k) => k.prior?.fact_qty ?? null), b.missing_skus?.prior?.fact_qty ?? null];
  return qtySum(v);
}
const totalsRow = computed<Row>(() => ({ total: props.version.totals, prior: props.version.totals.prior, compare: props.version.totals.compare,
  qty: qtySum(props.version.brands.map((b) => brandQty(b, null))), priorQty: qtySum(props.version.brands.map(brandPriorQty)) }));
const rowOf = (b: VersionBrand): Row => ({ total: b.total, prior: b.prior, compare: b.compare, qty: brandQty(b, null), priorQty: brandPriorQty(b) });
function baseText(x: Row | VersionBrand) {
  const r = 'name' in x ? rowOf(x) : x;
  if (props.metric === 'qty') return fmtQty(r.priorQty ?? null);
  return r.prior ? priorText(r.prior) : '—';
}
/** Изменение к факту: у дополнения — базовой вместе с ним (compare). */
function delta(x: Row | VersionBrand): number | null {
  const r = 'name' in x ? rowOf(x) : x;
  if (props.metric === 'qty') return r.qty !== null && r.qty !== undefined ? deltaPct(r.qty, r.priorQty) : null;
  if (!r.prior) return null;
  const cur = r.compare ?? r.total, base = priorFact(r.prior);
  if (props.metric === 'roi') { const v = roiOf(cur); return v !== null && base ? v - base : null; }
  return deltaPct(val(cur), base);
}
function deltaText(x: Row | VersionBrand) {
  const d = delta(x);
  if (d === null) return '—';
  return props.metric === 'roi' ? `${d > 0 ? '+' : ''}${fmtRoi(d).replace('×', '')}` : fmtDelta(d) || '0 %';
}
// Для инвестиций рост к факту — повод присмотреться; для оборота, упаковок и ROI тревожно падение.
function toneOf(x: Row | VersionBrand) {
  const d = delta(x);
  if (d === null) return '';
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
</script>

<style scoped>
.bdTools { margin: 0 0 8px; }
.bdTools .spacer { flex: 1; }
.bdTools .unitSeg { display: inline-flex; align-items: center; margin: 0 6px 0 2px; border: 1px solid var(--line); border-radius: 7px; overflow: hidden; height: 24px; }
.bdTools .unitSeg button { border: 0; background: #fff; color: var(--muted); font: inherit; font-size: 12px; padding: 0 8px; height: 100%; cursor: pointer; }
.bdTools .unitSeg button + button { border-left: 1px solid var(--line); }
.bdTools .unitSeg button.on { background: var(--hover); color: var(--ink); font-weight: 500; }
.bdTools .unitSeg button:focus-visible { outline: none; background: var(--hover); }
.bdOuter { position: relative; }
.breakdown { overflow-x: auto; }
.edgeShadow { position: absolute; top: 1px; right: 1px; bottom: 1px; width: 24px; pointer-events: none; border-radius: 0 8px 8px 0;
  background: linear-gradient(to right, rgba(16, 24, 40, 0), rgba(16, 24, 40, 0.08)); }
.breakdown td { white-space: nowrap; }
/* Заголовки с единицей переносятся, чтобы таблица помещалась на 1280 без прокрутки вбок. */
.breakdown th { white-space: normal; vertical-align: bottom; line-height: 15px; }
.breakdown th.num { min-width: 58px; }
.breakdown th.total { min-width: 88px; }
.breakdown .num { text-align: right; font-variant-numeric: tabular-nums; }
.breakdown .total { background: var(--subtle); }
/* Слово «факт» перед числом второй строки — пока таблица широкая; на узкой (1280 и уже) остаётся серое число,
   смысл задаёт «Сравнить с: Факт …» над таблицей, иначе колонки кварталов раздвигают таблицу и шапка переносится. */
.bdOuter { container-type: inline-size; }
.factPfx { margin-right: 0.3em; }
@container (max-width: 1000px) { .factPfx { display: none; } }
.breakdown .sticky { position: sticky; left: 0; background: #fff; z-index: 1; min-width: 156px; max-width: 260px; white-space: normal; }
.breakdown thead .sticky { background: var(--head); }
/* Строка бренда — группа из темы (.groupRow); итог — белый с линией сверху, чтобы не сливался с группами. */
.breakdown tr.groupRow > td.sticky { background: var(--surface); }
.breakdown tr.groupRow > td.total { background: var(--subtle); }
.breakdown tr.openable { cursor: pointer; }
.breakdown tr.openable:hover > td, .breakdown tr.openable:focus-visible > td { background: var(--hover); }
.breakdown tr.openable:focus-visible { outline: none; }
.breakdown tfoot td { border-top: 1px solid var(--line); }
.breakdown tr.other td { color: var(--muted); }
.breakdown tr.childRow td { color: var(--text-2); }
.breakdown tr.missing td { color: var(--muted); }
.nameLine { display: flex; align-items: center; gap: 6px; min-width: 0; }
.nameLine .small { font-size: 11px; white-space: nowrap; }
.skuLine { padding-left: 20px; }
.skuLine.one { max-width: 170px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text); }
.chev { flex: none; color: var(--muted); }
.brandName { font-weight: 600; color: var(--ink); }
.noteIcon { display: inline-flex; cursor: default; }
.warn { color: var(--amber-text); font-weight: 500; }
.bad { color: var(--red); font-weight: 500; }
.good { color: var(--green); font-weight: 500; }
</style>
