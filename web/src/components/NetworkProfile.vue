<template>
  <!-- «О сети» (24.12.2026): что было с сетью раньше и чего в ней нет. Нет истории — блок в карточке кампании не показывается. -->
  <div v-if="d && !d.limited && (d.years.length || d.market || !panel)" :class="{ panel }">
    <div v-if="panel" class="panelHead"><div class="panelTitle">{{ tt('О сети') }}</div><div class="spacer" /><span class="note">{{ d.market ? tt('рынок и факт прошлых лет по всей сети') : tt('факт прошлых лет по всей сети') }}</span></div>
    <div :class="{ panelBody: panel }">
      <!-- Паспорт сети: рынок. Продажи отвечают, что сеть даёт нам, рынок — чего от неё можно ждать. -->
      <section v-if="d.market" style="margin-bottom: 14px">
        <div class="passport">
          <div v-if="d.market.share_pct !== null"><span class="muted">{{ tt('Доля рынка') }}</span> <b>{{ pctText(d.market.share_pct) }}</b></div>
          <div v-if="d.market.pharmacies !== null"><span class="muted">{{ tt('Аптек') }}</span> <b>{{ fmtInt(d.market.pharmacies) }}</b></div>
          <div v-if="strong.length"><span class="muted">{{ tt('Сильные категории') }}</span> <b>{{ strong.map((c) => c.category).join(', ') }}</b></div>
        </div>
        <div v-if="d.market.note" style="margin-top: 6px">{{ d.market.note }}</div>
        <div v-if="missed.length" class="banner info" style="margin-top: 10px"><Icon id="info-circle" :size="15" /><div><b>{{ tt('Сеть сильна, а нас там нет') }}</b>
          <div v-for="c in missed" :key="c.category">{{ tt('{p0}: у сети {p1} рынка категории при общей доле {p2}. Не продаются: {p3}', { p0: c.category, p1: pctText(c.share_pct), p2: pctText(d.market.share_pct), p3: c.brands.filter((b) => b.mix_pct === null).map((b) => b.brand).join(', ') }) }}</div></div></div>
        <template v-if="d.market.categories.length">
          <button v-if="panel" type="button" class="tdBtn compact" style="margin-top: 10px" :aria-expanded="openedCats" @click="openedCats = !openedCats"><Icon :id="openedCats ? 'chevron-up' : 'chevron-down'" :size="14" />{{ tt('Категории рынка') }}</button>
          <div v-if="!panel || openedCats" class="miniWrap" style="margin-top: 10px">
            <table class="miniTable">
              <thead><tr><th>{{ tt('Категория') }}</th><th class="num">{{ tt('Доля сети в категории') }}</th><th>{{ tt('Наши бренды в этой сети, доля её оборота') }}</th></tr></thead>
              <tbody><tr v-for="c in d.market.categories" :key="c.category">
                <td style="font-weight: 500">{{ c.category }} <span v-if="c.strong" class="pill green">{{ tt('сильная') }}</span></td><td class="num">{{ pctText(c.share_pct) }}</td>
                <td><span v-if="!c.brands.length" class="muted">{{ tt('наших брендов нет') }}</span><template v-for="(b, i) in c.brands" :key="b.brand_id">{{ i ? ' · ' : '' }}<span :class="{ warnTone: c.strong && b.mix_pct === null }">{{ b.brand }} {{ b.mix_pct === null ? tt('не продаётся') : pctText(b.mix_pct) }}</span></template></td>
              </tr></tbody>
            </table>
          </div>
        </template>
        <div class="note" style="margin-top: 6px">{{ tt('Рынок {p0}. Источник: {p1}', { p0: d.market.year, p1: d.market.source ?? '—' }) }}</div>
      </section>
      <div v-if="!d.years.length" class="muted">{{ tt('По этой сети не загружены данные прошлых лет.') }}</div>
      <template v-else>
        <div v-if="d.gaps.length" class="banner info" style="margin-bottom: 12px"><Icon id="info-circle" :size="15" />
          <div><b>{{ tt('Пробелы в портфеле') }}</b>
            <div v-for="g in d.gaps.slice(0, 5)" :key="g.brand_id">{{ g.kind === 'ABSENT'
              ? tt('{p0} — не продаётся; есть у {p1} % похожих сетей, в среднем {p2} их оборота', { p0: g.brand, p1: g.carriers_pct, p2: pctText(g.peer_mix_pct) })
              : tt('{p0} — {p1} оборота сети; у похожих сетей в среднем {p2}', { p0: g.brand, p1: pctText(g.mix_pct), p2: pctText(g.peer_mix_pct) }) }}</div></div>
        </div>
        <div class="miniWrap">
          <table class="miniTable">
            <thead><tr><th>{{ tt('Год') }}</th><th class="num">{{ tt('Оборот') }}</th><th class="num">{{ tt('Изменение') }}</th><th class="num">{{ tt('Инвестиции') }}</th><th class="num">{{ tt('Изменение') }}</th><th class="num">ROI</th><th class="num">{{ tt('Вып. плана') }}</th>
              <th class="num">{{ tt('Отдача прироста') }}<q-tooltip max-width="320px">{{ incHint }}</q-tooltip></th></tr></thead>
            <tbody><tr v-for="y in yearsDesc" :key="y.year">
              <td style="font-weight: 500">{{ y.year }}<div v-if="quartersText(y.quarters)" class="cellSub">{{ quartersText(y.quarters) }}</div></td>
              <td class="num">{{ fmtShort(y.turnover, y.year) }}</td><td class="num" :class="{ warnTone: (y.growth_pct ?? 0) < 0 }">{{ signed(y.growth_pct) }}</td>
              <td class="num">{{ fmtShort(y.investment, y.year) }}</td><td class="num">{{ signed(y.invest_growth_pct) }}</td>
              <td class="num">{{ fmtRoi(y.roi) }}</td><td class="num">{{ pctText(y.execution_pct) }}</td><td class="num" :class="{ warnTone: y.increment !== null && y.increment <= 0 }">{{ incText(y.increment) }}</td>
            </tr></tbody>
          </table>
        </div>
        <div v-if="partial" class="note" style="margin-top: 6px">{{ tt('Годы сравниваются только по кварталам, которые загружены в обоих.') }}</div>
        <template v-if="d.portfolio.length">
          <!-- В карточке кампании портфель свёрнут: блок не должен отодвигать документы и работу с сетью. -->
          <button v-if="panel" type="button" class="tdBtn compact" style="margin-top: 10px" :aria-expanded="opened" @click="opened = !opened"><Icon :id="opened ? 'chevron-up' : 'chevron-down'" :size="14" />{{ tt('Портфель {p0}', { p0: d.base_year }) }}</button>
          <div v-else class="sectionLabel" style="margin-top: 14px">{{ tt('Портфель {p0}', { p0: d.base_year }) }}</div>
          <div v-if="!panel || opened" class="miniWrap" :style="panel ? 'margin-top: 8px' : ''">
            <table class="miniTable">
              <thead><tr><th>{{ tt('Бренд') }}</th><th class="num">{{ tt('Оборот') }}</th><th class="num">{{ tt('Доля в сети') }}</th><th v-if="d.peers" class="num">{{ tt('У похожих сетей') }}<q-tooltip max-width="300px">{{ peersHint }}</q-tooltip></th><th class="num">{{ tt('Инвестиции') }}</th><th class="num">ROI</th><th class="num">{{ tt('Вып. плана') }}</th></tr></thead>
              <tbody><tr v-for="b in d.portfolio" :key="b.brand_id">
                <td style="font-weight: 500">{{ b.brand }}</td><td class="num">{{ fmtShort(b.turnover, d.base_year) }}</td><td class="num" :class="{ warnTone: b.low }">{{ pctText(b.mix_pct) }}</td><td v-if="d.peers" class="num">{{ pctText(b.peer_mix_pct) }}</td>
                <td class="num">{{ fmtShort(b.investment, d.base_year) }}</td><td class="num">{{ fmtRoi(b.roi) }}</td><td class="num">{{ pctText(b.execution_pct) }}</td>
              </tr></tbody>
            </table>
          </div>
        </template>
      </template>
    </div>
  </div>
  <div v-else-if="!panel && failed" class="muted">{{ failed }}</div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { tt } from '../i18n';
import { api } from '../api';
import { base, cur } from '../store';
import { fmtRoi, fmtShort } from '../format';
import { type Profile, fmtInt, incText, pctText, quartersText, signed } from '../planning';
import Icon from './Icon.vue';

const props = defineProps<{ url: string; panel?: boolean }>();
const d = ref<Profile | null>(null);
const failed = ref('');
const opened = ref(false), openedCats = ref(false);
const strong = computed(() => (d.value?.market?.categories ?? []).filter((c) => c.strong));
/** Сильные категории сети, где хотя бы один наш бренд в ней не продаётся. Без факта продаж сказать это нельзя. */
const missed = computed(() => (d.value?.portfolio.length ? strong.value.filter((c) => c.brands.some((b) => b.mix_pct === null)) : []));
const yearsDesc = computed(() => [...(d.value?.years ?? [])].reverse());
const partial = computed(() => (d.value?.years ?? []).some((y) => y.compare_quarters.length > 0 && y.compare_quarters.length < 4));
const incHint = computed(() => tt('Сколько дополнительного оборота пришлось на каждый дополнительный 1 {sign} инвестиций к году ранее. Прочерк — инвестиции не выросли или нет данных. Это сравнение двух лет, а не доказательство, что оборот вырос из-за инвестиций.', { sign: cur.value.local }));
const peersHint = computed(() => (d.value?.peers === 'GROUP' ? tt('Средняя доля бренда в сетях группы «{p0}», где он продаётся.', { p0: d.value.network.group_name ?? '' }) : tt('Средняя доля бренда во всех сетях компании, где он продаётся.')));
onMounted(async () => {
  try { d.value = await api.get<Profile>(`${base()}${props.url}`); } catch (e) { failed.value = (e as Error).message; }
});
</script>

<style scoped>
.passport { display: flex; flex-wrap: wrap; gap: 6px 22px; }
.miniTable td.num { white-space: nowrap; }
.warnTone { color: var(--amber-text); font-weight: 500; }
</style>
