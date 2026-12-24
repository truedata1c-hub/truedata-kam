<template>
  <div>
    <div class="pageHead">
      <div style="flex: 1">
        <div class="pageTitle">{{ tt('Планирование') }}</div>
        <div class="note">{{ tt('Куда идти и с чем: ваши сети по факту {p0} года. Кампанию можно создать прямо отсюда или, как раньше, в «Переговорах».', { p0: Number(year) - 1 }) }}{{ quartersNote }}</div>
      </div>
    </div>
    <div class="toolbar filters">
      <TdSelect v-model="year" :options="yearOptions" :aria-label="tt('Год условий')" style="width: 150px" />
      <TdSelect v-if="owners.length > 1" v-model="owner" :options="owners" clearable :placeholder="tt('Все КАМ')" :aria-label="tt('КАМ')" style="width: 200px" />
      <TdSelect v-if="groups.length > 1" v-model="group" :options="groups" clearable :placeholder="tt('Все группы сетей')" :aria-label="tt('Группа сетей')" style="width: 200px" />
      <TdSeg v-model="show" :options="showOptions" :aria-label="tt('Показать')" />
      <q-spinner v-if="loading" size="18px" color="primary" />
    </div>
    <div v-if="error" class="banner error"><Icon id="alert-circle" :size="15" /><span>{{ error }}</span></div>
    <template v-if="d">
      <div class="kpiGrid tight" style="margin: 12px 0">
        <div class="kpi"><div class="kpiLabel">{{ tt('Оборот {p0}', { p0: d.base_year }) }}</div><div class="kpiValue">{{ fmtShort(d.totals.turnover, d.base_year) }}</div><div class="kpiSub">{{ d.totals.networks }} {{ plural(d.totals.networks, 'сеть', 'сети', 'сетей') }}</div></div>
        <div class="kpi"><div class="kpiLabel">{{ tt('Инвестиции {p0}', { p0: d.base_year }) }}</div><div class="kpiValue">{{ fmtShort(d.totals.investment, d.base_year) }}</div><div class="kpiSub">ROI {{ fmtRoi(d.totals.roi) }}</div></div>
        <div class="kpi"><div class="kpiLabel">{{ tt('Требуют внимания') }}</div><div class="kpiValue">{{ d.totals.attention }}</div><div class="kpiSub">{{ tt('план не выполнен или деньги без отдачи') }}</div></div>
        <div class="kpi"><div class="kpiLabel">{{ tt('Без кампании {p0}', { p0: d.year }) }}</div><div class="kpiValue">{{ d.totals.without_campaign }}</div><div class="kpiSub">{{ tt('из {p0}', { p0: d.totals.networks }) }}</div></div>
      </div>
      <div v-if="!d.totals.turnover" class="banner info" style="margin-bottom: 12px"><Icon id="info-circle" :size="15" /><span>{{ tt('Факт {p0} года не загружен. Администратор загружает его в «Данные прошлого года» — после этого появятся доли, ROI и подсказки.', { p0: d.base_year }) }}</span></div>
      <q-table class="tdTable planTable" flat row-key="network_id" :rows="rows" :columns="columns" :pagination="{ rowsPerPage: 0 }" hide-pagination :no-data-label="tt('Сетей по этому отбору нет')" @row-click="(_: unknown, r: PlanItem) => (open = r)">
        <template #body-cell-name="p"><q-td :props="p"><span style="font-weight: 500">{{ p.row.name }}</span><div class="cellSub">{{ sub(p.row) }}</div></q-td></template>
        <template #body-cell-turnover="p"><q-td :props="p">{{ p.row.turnover ? fmtShort(p.row.turnover, d.base_year) : '—' }}<div v-if="p.row.growth_pct !== null" class="cellSub">{{ signed(p.row.growth_pct) }}</div></q-td></template>
        <template #body-cell-market_share_pct="p"><q-td :props="p">{{ pctText(p.row.market_share_pct) }}<div v-if="p.row.pharmacies !== null" class="cellSub">{{ tt('{p0} апт.', { p0: fmtInt(p.row.pharmacies) }) }}</div></q-td></template>
        <template #body-cell-share_turnover_pct="p"><q-td :props="p">
          <div v-if="p.row.turnover" class="shares"><div class="shareRow"><div class="shareTrack"><div class="shareBar" :style="{ width: w(p.row.share_turnover_pct) }" /></div><span>{{ pctText(p.row.share_turnover_pct) }}</span></div>
            <div class="shareRow"><div class="shareTrack"><div class="shareBar inv" :style="{ width: w(p.row.share_investment_pct) }" /></div><span>{{ pctText(p.row.share_investment_pct) }}</span></div></div><span v-else class="muted">—</span></q-td></template>
        <template #body-cell-roi="p"><q-td :props="p">{{ fmtRoi(p.row.roi) }}<div v-if="p.row.execution_pct !== null" class="cellSub" :class="{ warnTone: d.execution_pct !== null && p.row.execution_pct < d.execution_pct }">{{ tt('план {p0}', { p0: pctText(p.row.execution_pct) }) }}</div></q-td></template>
        <template #body-cell-signals="p"><q-td :props="p">
          <div class="chips"><span v-for="s in (p.row as PlanItem).signals" :key="s" class="pill" :class="SIGNAL[s]?.tone">{{ SIGNAL[s]?.label ?? s }}</span></div>
          <div v-if="p.row.strong.length" class="cellSub">{{ tt('Сильна: {p0}', { p0: p.row.strong.join(', ') }) }}</div>
          <div v-if="p.row.gaps.length" class="cellSub">{{ tt('Не продаются: {p0}', { p0: p.row.gaps.join(', ') }) }}</div></q-td></template>
        <template #body-cell-campaigns="p"><q-td :props="p" @click.stop>
          <div v-for="c in (p.row as PlanItem).campaigns.slice(0, 2)" :key="c.id"><button type="button" class="campLink" @click="go('campaign', c.id)"><span class="pill" :class="STAGE_TONE[c.stage]">{{ STAGE_SHORT[c.stage] }}</span><span class="campTitle">{{ c.title }}</span></button></div>
          <div v-if="p.row.campaigns.length > 2" class="cellSub">{{ tt('ещё {p0}', { p0: p.row.campaigns.length - 2 }) }}</div>
          <button v-if="!p.row.campaigns.length && canCreate(p.row)" type="button" class="tdBtn compact" @click="create(p.row)"><Icon id="plus" :size="14" />{{ tt('Создать кампанию') }}</button>
          <span v-else-if="!p.row.campaigns.length" class="muted">—</span></q-td></template>
      </q-table>
      <div class="note" style="margin-top: 8px"><span class="key"><span class="swatch" />{{ tt('доля в обороте') }}</span><span class="key"><span class="swatch inv" />{{ tt('доля в инвестициях') }}</span>{{ tt('Доли — среди сетей, которые вы видите. Подсказка появляется, если доли расходятся на {p0} % и больше.', { p0: d.imbalance_pct }) }}
        <div v-if="d.market">{{ tt('«Потенциал роста» — доля сети в вашем обороте хотя бы на четверть меньше её доли на рынке, среди сетей, которые вы видите. Рынок {p0}, источник: {p1}', { p0: d.market.year, p1: d.market.source ?? '—' }) }}</div></div>
    </template>

    <q-dialog v-if="open" :model-value="true" @hide="open = null">
      <div class="q-card tdDialog wide planDialog">
        <div class="dlgHead"><div><div class="dlgTitle">{{ open.name }}</div><div class="dlgSub">{{ sub(open) }}</div></div><div class="spacer" /><button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button></div>
        <div class="dlgBody" style="padding-top: 14px">
          <div class="chips" style="margin-bottom: 12px"><span v-for="s in open.signals" :key="s" class="pill" :class="SIGNAL[s]?.tone">{{ SIGNAL[s]?.label ?? s }}</span></div>
          <div v-if="open.signals.includes('UNDERWEIGHT')" style="margin-bottom: 12px">{{ tt('Среди ваших сетей на неё приходится {p0} рынка, но только {p1} вашего оборота.', { p0: pctText(open.market_scope_pct), p1: pctText(open.turnover_scope_pct) }) }}</div>
          <NetworkProfile :url="`/networks/${open.network_id}/profile?year=${year}`" />
        </div>
        <div class="dlgFoot"><button v-close-popup class="tdBtn">{{ tt('Закрыть') }}</button><button v-if="canCreate(open)" class="tdBtn primary" @click="create(open)">{{ tt('Создать кампанию') }}</button></div>
      </div>
    </q-dialog>
    <NewCampaignDialog v-if="creating" :network-id="creating.network_id" :goal="suggestedGoal(creating.signals)" @close="creating = null" @created="onCreated" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useQuasar } from 'quasar';
import { tt } from '../i18n';
import { api } from '../api';
import { announceTitle, base, cur, go, state, useMoneyYear } from '../store';
import { STAGE_SHORT, STAGE_TONE, fmtRoi, fmtShort, plural } from '../format';
import { type PlanItem, type Planning, SIGNAL, fmtInt, incText, pctText, quartersText, signed, suggestedGoal } from '../planning';
import Icon from '../components/Icon.vue';
import NetworkProfile from '../components/NetworkProfile.vue';
import NewCampaignDialog from '../components/NewCampaignDialog.vue';
import TdSeg from '../components/TdSeg.vue';
import TdSelect from '../components/TdSelect.vue';

const $q = useQuasar();
const now = new Date().getFullYear();
const year = ref(String(now + 1));
const yearOptions = [now, now + 1].map((y) => ({ value: String(y), label: tt('Условия {p0}', { p0: y }) }));
const d = ref<Planning | null>(null), loading = ref(false), error = ref('');
const owner = ref<string | null>(null), group = ref<string | null>(null);
const show = ref<'ALL' | 'ATTENTION' | 'FREE'>('ALL');
const showOptions = [{ value: 'ALL' as const, label: tt('Все') }, { value: 'ATTENTION' as const, label: tt('Требуют внимания') }, { value: 'FREE' as const, label: tt('Без кампании') }];
const open = ref<PlanItem | null>(null), creating = ref<PlanItem | null>(null);
useMoneyYear(() => Number(year.value) - 1);

const uniq = (xs: { value: string; label: string }[]) => [...new Map(xs.map((x) => [x.value, x])).values()].sort((a, b) => a.label.localeCompare(b.label));
const owners = computed(() => uniq((d.value?.items ?? []).filter((i) => i.owner).map((i) => ({ value: i.owner!.id, label: i.owner!.name }))));
const groups = computed(() => uniq((d.value?.items ?? []).filter((i) => i.group_name).map((i) => ({ value: i.group_name!, label: i.group_name! }))));
const ATTENTION = ['EXECUTION', 'OVERPAID', 'NO_RETURN'];
const rows = computed(() => (d.value?.items ?? []).filter((i) => (!owner.value || i.owner?.id === owner.value) && (!group.value || i.group_name === group.value)
  && (show.value === 'ALL' || (show.value === 'FREE' ? !i.campaigns.length : i.signals.some((s) => ATTENTION.includes(s))))));
const maxShare = computed(() => Math.max(1, ...(d.value?.items ?? []).flatMap((i) => [i.share_turnover_pct ?? 0, i.share_investment_pct ?? 0])));
const w = (v: number | null) => `${((v ?? 0) / maxShare.value) * 100}%`;
const quartersNote = computed(() => { const q = quartersText(d.value?.quarters ?? []); return q ? ` ${tt('Загружены только {p0}', { p0: q })}` : ''; });
const sub = (r: PlanItem) => [r.group_name, owners.value.length > 1 ? r.owner?.name : null].filter(Boolean).join(' · ');
const num = (a: number | null, b: number | null) => (a ?? -Infinity) - (b ?? -Infinity);
const columns = computed(() => [
  { name: 'name', label: tt('Сеть'), field: 'name', align: 'left' as const, sortable: true },
  { name: 'turnover', label: tt('Оборот'), field: 'turnover', align: 'right' as const, classes: 'nw', sortable: true },
  ...(d.value?.market ? [{ name: 'market_share_pct', label: tt('Доля рынка'), field: 'market_share_pct', align: 'right' as const, classes: 'nw', sortable: true, sort: num }] : []),
  { name: 'share_turnover_pct', label: tt('Оборот и инвестиции, доля'), field: 'share_turnover_pct', align: 'left' as const, headerStyle: 'width: 130px' },
  { name: 'roi', label: tt('ROI и план'), field: 'roi', align: 'right' as const, classes: 'nw', sortable: true, sort: num },
  { name: 'increment', label: tt('Отдача прироста, {sign}', { sign: cur.value.local }), field: 'increment', align: 'right' as const, sortable: true, sort: num, format: (v: number | null) => incText(v) },
  { name: 'signals', label: tt('На что смотреть'), field: 'signals', align: 'left' as const },
  { name: 'campaigns', label: tt('Кампании {p0}', { p0: year.value }), field: 'campaigns', align: 'left' as const },
]);
const assignable = computed(() => new Set((state.ref?.assignable ?? []).flatMap((a) => a.network_ids)));
const canCreate = (r: PlanItem) => assignable.value.has(r.network_id);
function create(r: PlanItem) { open.value = null; creating.value = r; }
function onCreated(r: { id: string; warnings: { message: string }[] }) {
  creating.value = null;
  $q.notify({ type: 'positive', message: tt('Кампания создана') });
  for (const x of r.warnings ?? []) $q.notify({ type: 'warning', message: x.message });
  go('campaign', r.id);
}
let seq = 0;
async function load() {
  const id = ++seq; loading.value = true; error.value = '';
  try { const r = await api.get<Planning>(`${base()}/planning`, { year: year.value }); if (id === seq) d.value = r; } catch (e) { if (id === seq) error.value = (e as Error).message; } finally { if (id === seq) loading.value = false; }
}
watch(year, load);
onMounted(() => { announceTitle(tt('Планирование')); void load(); });
</script>

<style scoped>
.filters { gap: 8px; flex-wrap: wrap; }
.shares { display: grid; gap: 2px; min-width: 100px; }
.shareRow { display: grid; grid-template-columns: 1fr 48px; gap: 8px; align-items: center; font-variant-numeric: tabular-nums; }
.shareRow span { text-align: right; }
.shareTrack { height: 6px; }
.shareBar, .swatch { background: var(--purple); border-radius: 3px; }
.shareBar { height: 6px; min-width: 2px; }
.shareBar.inv, .swatch.inv { background: var(--faint); }
.swatch { display: inline-block; width: 14px; height: 6px; margin-right: 6px; }
.key { margin-right: 14px; white-space: nowrap; }
.campLink { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; border: 0; background: none; padding: 2px 0; font: inherit; color: inherit; cursor: pointer; text-align: left; }
.campLink:hover .campTitle { color: var(--ink); }
.planTable :deep(tbody tr) { cursor: pointer; }
.planTable :deep(td) { white-space: normal; }
.planTable :deep(td.nw) { white-space: nowrap; }
.planTable :deep(td), .planTable :deep(th) { padding-left: 10px; padding-right: 10px; }
.planTable .chips .pill { white-space: normal; height: auto; line-height: 15px; padding-top: 2px; padding-bottom: 2px; }
.planTable .warnTone { color: var(--red); }
.planDialog { width: 760px; max-width: 94vw; }
</style>
