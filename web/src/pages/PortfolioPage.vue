<template>
  <div>
    <div class="pageHead">
      <div style="flex: 1">
        <div class="pageTitle">{{ tt('Переговорные кампании') }}</div>
        <div class="note">{{ scopeText }}</div>
      </div>
      <button v-if="canCreate" class="tdBtn primary" @click="createDlg = true"><Icon id="plus" :size="15" /><span>{{ tt('Создать кампанию') }}</span></button>
    </div>
    <CoveredByBanner />
    <div v-for="x in company?.covering ?? []" :key="x.user_id" class="banner info coverBanner">
      <Icon id="users-01" :size="15" />
      <div><b>{{ tt('Замещение: {name}', { name: x.name }) }}</b>{{ tt(', по {p0} включительно. Кампании этого сотрудника — в списке с пометкой «замещаю»: вы ведёте их и отправляете на согласование, а в истории кампании ваши действия отмечены «за» и именем отсутствующего.', { p0: fmtDate(x.to) }) }}</div>
    </div>

    <!-- KPI в области видимости пользователя и выбранного года: компактно, в одну строку; пояснения — в подсказках -->
    <div class="kpiBox"><div class="kpiGrid compact">
      <!-- «Активные» — фильтр по умолчанию, поэтому карточка не выделяется: клик по ней только сбрасывает выбор этапа и просрочки -->
      <button type="button" class="kpi" @click="setStage('ACTIVE')">
        <span class="kpiLabel">{{ tt('Активные кампании') }}</span>
        <span class="kpiValue">{{ kpi.active }}</span>
        <q-tooltip>{{ tt('Все кампании, кроме отменённых и завершённых') }}</q-tooltip>
      </button>
      <button type="button" class="kpi" :aria-pressed="filters.stage === 'APPROVAL'" @click="setStage('APPROVAL')">
        <span class="kpiLabel">{{ tt('Ждут решения') }}</span>
        <span class="kpiValue">{{ kpi.awaiting_decision }}</span>
        <q-tooltip>{{ tt('Кампании на внутреннем согласовании') }}</q-tooltip>
      </button>
      <button type="button" class="kpi" :aria-pressed="filters.stage === 'AGREED'" @click="setStage('AGREED')">
        <span class="kpiLabel">{{ tt('Согласованы') }}</span>
        <span class="kpiValue">{{ kpi.approved }}</span>
        <q-tooltip>{{ tt('Условия согласованы внутри, сетью или финально') }}</q-tooltip>
      </button>
      <button type="button" class="kpi" :aria-pressed="filters.overdue" @click="toggleOverdue">
        <span class="kpiLabel"><Icon id="alert-triangle" :size="13" />{{ tt('Просрочены') }}</span>
        <span class="kpiValue" :class="{ red: kpi.overdue > 0 }">{{ kpi.overdue }}</span>
        <q-tooltip>{{ tt('Просрочена контрольная дата: срок прошёл, а условия не согласованы') }}</q-tooltip>
      </button>
      <div class="kpi">
        <div class="kpiLabel">{{ tt('План инвестиций') }}</div>
        <div class="kpiValue">{{ fmtShortYears(kpi.investment, kpi.by_year?.map((y) => ({ year: y.year, value: y.investment }))) }}<span class="kpiNote">{{ kpi.with_versions }} {{ plural(kpi.with_versions, 'кампания', 'кампании', 'кампаний') }}</span></div>
        <q-tooltip>{{ tt('Полные суммы текущих версий {with_versions} {p0}: каждая кампания целиком, включая месяцы других лет. В «Аналитике» — только часть, приходящаяся на выбранный год.', { with_versions: kpi.with_versions, p0: plural(kpi.with_versions, 'кампании', 'кампаний', 'кампаний') }) }}</q-tooltip>
      </div>
      <div class="kpi">
        <div class="kpiLabel">{{ tt('Ожидаемый оборот') }}</div>
        <div class="kpiValue">{{ fmtShortYears(kpi.turnover, kpi.by_year?.map((y) => ({ year: y.year, value: y.turnover }))) }}<span class="kpiNote">ROI {{ fmtRoi(kpi.roi) }}</span></div>
        <q-tooltip>{{ tt('ROI {p0} — оборот на 1 {sign} инвестиций', { p0: fmtRoi(kpi.roi), sign: cur.sign }) }}</q-tooltip>
      </div>
    </div>

    <!-- Количество кампаний по этапам: в том же виде, что этапы в карточке кампании (путь, а не ещё один ряд показателей) -->
    <div class="stagePath" role="group" :aria-label="tt('Кампании по этапам')">
      <template v-for="(s, i) in STAGES" :key="s">
        <Icon v-if="i" id="chevron-right" :size="14" class="sep" aria-hidden="true" />
        <!-- Этап переговоров с частью «не начаты» — один блок: это не отдельный этап, а часть переговоров (признак по данным) -->
        <div v-if="s === 'NEGOTIATION' && kpi.not_started" class="stageGroup">
          <button type="button" :class="{ active: filters.stage === s, empty: !(kpi.by_stage[s] ?? 0) }" :aria-pressed="filters.stage === s" @click="setStage(filters.stage === s ? 'ACTIVE' : s)">
            <span class="n">{{ kpi.by_stage[s] ?? 0 }}</span>
            <span class="l">{{ STAGE_LABEL[s] }}</span>
            <q-tooltip :delay="400">{{ STAGE_LABEL[s] }}: {{ kpi.by_stage[s] ?? 0 }} {{ plural(kpi.by_stage[s] ?? 0, 'кампания', 'кампании', 'кампаний') }}</q-tooltip>
          </button>
          <button type="button" class="subStage" :class="{ active: filters.stage === 'NOT_STARTED' }" :aria-pressed="filters.stage === 'NOT_STARTED'"
                  @click="setStage(filters.stage === 'NOT_STARTED' ? 'ACTIVE' : 'NOT_STARTED')">
            <span class="n">{{ kpi.not_started }}</span><span class="l">{{ tt('не {p0}', { p0: plural(kpi.not_started, 'начата', 'начаты', 'начаты') }) }}</span>
            <q-tooltip :delay="400" max-width="280px">{{ tt('Из них не начаты: нет ни версии предложения, ни документов, ни встреч. Отметка снимается сама, когда появляется первое из них.') }}</q-tooltip>
          </button>
        </div>
        <button v-else type="button" :class="{ active: filters.stage === s, empty: !(kpi.by_stage[s] ?? 0) }" :aria-pressed="filters.stage === s" @click="setStage(filters.stage === s ? 'ACTIVE' : s)">
          <span class="n">{{ kpi.by_stage[s] ?? 0 }}</span>
          <span class="l">{{ STAGE_LABEL[s] }}</span>
          <q-tooltip :delay="400">{{ STAGE_LABEL[s] }}: {{ kpi.by_stage[s] ?? 0 }} {{ plural(kpi.by_stage[s] ?? 0, 'кампания', 'кампании', 'кампаний') }}</q-tooltip>
        </button>
      </template>
    </div>
    </div>

    <div class="tableTools">
      <q-input v-model="filters.q" outlined dense clearable debounce="300" :placeholder="tt('Сеть, название или номер')" class="searchCtl" style="width: 240px" :aria-label="tt('Поиск')" hide-bottom-space>
        <template #prepend><Icon id="search-sm" :size="15" class="muted" /></template>
      </q-input>
      <TdSelect v-model="filters.year" :options="yearOptions" :aria-label="tt('Год')" />
      <TdSelect :model-value="filters.stage" :options="stageOptions" :aria-label="tt('Этап')" @update:model-value="setStage(String($event ?? ''))" />
      <TdSelect v-model="filters.type" clearable :options="typeOptions" :placeholder="tt('Все типы')" :aria-label="tt('Тип')" />
      <TdSelect v-model="filters.network" clearable :options="networkOptions" :placeholder="tt('Все сети')" :aria-label="tt('Сеть')" />
      <TdSelect v-model="filters.brand" clearable :options="brandOptions" :placeholder="tt('Все бренды')" :aria-label="tt('Бренд')" />
      <TdSelect v-if="allOwners.length > 1" v-model="filters.owner" clearable :options="ownerOptions" :placeholder="tt('Все КАМ')" :aria-label="tt('Ответственный')" />
      <div class="spacer" />
      <button v-if="hasFilters" class="tdBtn accent" @click="reset"><Icon id="eraser" :size="15" /><span>{{ tt('Сбросить') }}</span></button>
    </div>

    <q-table
      class="tdTable portfolioTable" flat row-key="id" :rows="rows" :columns="columns" :loading="loading"
      v-model:pagination="pagination" :rows-per-page-options="[25, 50, 100, 0]"
      :pagination-label="(first: number, last: number, total: number) => tt('{first}–{last} из {total}', { first: first, last: last, total: total })"
      :no-data-label="tt('Кампаний по этим условиям нет')"
      @row-click="(_: unknown, row: Row) => go('campaign', row.id)"
    >
      <template #no-data="{ message }">
        <div class="portfolioEmpty"><Icon id="alert-triangle" :size="18" /><span>{{ message }}<template v-if="emptyHint">. {{ emptyHint }}</template></span>
          <button v-if="hasFilters" class="tdBtn compact" @click="reset">{{ tt('Сбросить фильтры') }}</button></div>
      </template>
      <template #header-cell-control="p"><q-th :props="p">{{ p.col.label }}<q-tooltip>{{ tt('Срок, к которому условия должны быть согласованы') }}</q-tooltip></q-th></template>
      <template #body-cell-network="p">
        <q-td :props="p">
          <div style="font-weight: 600">{{ p.row.network_name }}</div>
          <div class="cellSub clip" :title="p.row.network_regions.join(', ')">{{ p.row.network_regions.join(', ') }}</div>
        </q-td>
      </template>
      <template #body-cell-title="p">
        <q-td :props="p">
          <div style="font-weight: 500">{{ p.row.title }}</div>
          <!-- Тип не повторяем, если он уже есть в названии («Годовые условия 2027 · Годовые условия»). -->
          <div class="cellSub">{{ campaignNo(p.row.number) }}<template v-if="!p.row.title.toLowerCase().includes(p.row.type_name.toLowerCase())"> · {{ p.row.type_name }}</template></div>
        </q-td>
      </template>
      <template #body-cell-period="p">
        <!-- Период — как в copy.md: «01.01.2027 – 31.12.2027», даты не разрываются. -->
        <q-td :props="p"><div>{{ fmtDate(p.row.period_from) }} –</div><div>{{ fmtDate(p.row.period_to) }}</div></q-td>
      </template>
      <template #body-cell-stage="p">
        <q-td :props="p"><span class="pill" :class="STAGE_TONE[p.row.stage]">{{ STAGE_LABEL[p.row.stage] }}</span><div v-if="p.row.not_started" class="cellSub">{{ tt('не начата') }}</div>
          <!-- Сколько кампания на этапе — видно, какие переговоры застряли (решение Сергея 10.12.2026; вместо «обновлено» под ответственным). -->
          <div v-else-if="daysOnStage(p.row) !== null" class="cellSub" :title="tt('На этапе с {p0}', { p0: fmtDate(p.row.stage_changed_at) })">{{ daysOnStage(p.row) === 0 ? tt('на этапе с сегодня') : tt('на этапе {p0} дн.', { p0: daysOnStage(p.row) }) }}</div></q-td>
      </template>
      <template #body-cell-money="p">
        <q-td :props="p" class="text-right">
          <template v-if="p.row.version">
            <div style="font-weight: 500">{{ fmtShort(p.row.investment, yearOf(p.row.period_from)) }}</div>
            <div class="cellSub" :title="tt('Оборот {p0}, ROI {p1}, версия {version}', { p0: fmtShort(p.row.turnover, yearOf(p.row.period_from)), p1: fmtRoi(p.row.roi), version: p.row.version })"><span class="nowrap">{{ fmtShort(p.row.turnover, yearOf(p.row.period_from)) }}</span> · <span class="nowrap">ROI {{ fmtRoi(p.row.roi) }}</span></div>
          </template>
          <span v-else class="muted">{{ tt('нет версии') }}</span>
        </q-td>
      </template>
      <template #body-cell-control="p">
        <q-td :props="p">
          <span :class="{ overdue: p.row.overdue }">{{ fmtDate(p.row.control_date) }}</span>
          <div v-if="p.row.overdue" class="cellSub" style="color: var(--red)">{{ tt('просрочена') }}</div>
        </q-td>
      </template>
      <template #body-cell-owner="p">
        <q-td :props="p">
          <div>{{ p.row.owner_name }}</div>
          <!-- «Замещаю» — не статус кампании, а отношение к ней: не пилюля, как у этапа, а строка со значком, как «замещаю до …» в карточке (решение Сергея 10.12.2026). -->
          <div v-if="coveringOf(p.row.owner_id)" class="coverLine"><Icon id="users-01" :size="12" />{{ tt('замещаю до {p0}', { p0: fmtDate(coveringOf(p.row.owner_id)!.to) }) }}</div>
        </q-td>
      </template>
    </q-table>

    <NewCampaignDialog v-if="createDlg" @close="createDlg = false" @created="onCreated" />
  </div>
</template>

<script setup lang="ts">
import { tt } from '../i18n';
import { cur } from '../store';
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useQuasar } from 'quasar';
import { api } from '../api';
import { base, company, coveringOf, go, state, announceTitle } from '../store';
import { STAGES, STAGE_LABEL, STAGE_TONE, campaignNo, fmtDate, fmtRoi, fmtShort, fmtShortYears, plural, yearOf } from '../format';
import Icon from '../components/Icon.vue';
import TdSelect from '../components/TdSelect.vue';
import NewCampaignDialog from '../components/NewCampaignDialog.vue';
import CoveredByBanner from '../components/CoveredByBanner.vue';

interface Row {
  version: number | null; investment: number | null; turnover: number | null; roi: number | null;
  id: string; number: number; title: string; stage: string; period_from: string; period_to: string; control_date: string; overdue: boolean; not_started: boolean; updated_at: string; stage_changed_at: string;
  network_name: string; network_regions: string[]; type_name: string; owner_id: string | null; owner_name: string;
}
interface Facets { type: Record<string, number>; network: Record<string, number>; brand: Record<string, number>; owner: Record<string, number> }
interface Kpi { investment: number; turnover: number; roi: number | null; with_versions: number; active: number; overdue: number; awaiting_decision: number; approved: number; by_stage: Record<string, number>; not_started: number; by_year?: { year: number; investment: number; turnover: number }[] }

const $q = useQuasar();
const thisYear = new Date().getFullYear();
// С октября основной поток — условия следующего года.
const defaultYear = new Date().getMonth() >= 9 ? thisYear + 1 : thisYear;
const defaults = () => ({ q: '', year: String(defaultYear), stage: 'ACTIVE', type: null as string | null, network: null as string | null, owner: null as string | null, brand: null as string | null, overdue: false });
const filters = reactive(readFilters());
const rows = ref<Row[]>([]);
const kpi = ref<Kpi>({ investment: 0, turnover: 0, roi: null, with_versions: 0, active: 0, overdue: 0, awaiting_decision: 0, approved: 0, by_stage: {}, not_started: 0 });
const loading = ref(false);
let latestRequest = 0;
const createDlg = ref(false);
const pagination = ref({ rowsPerPage: 50, page: 1 });

/** Дней на текущем этапе (календарных). У завершённых и отменённых не показываем. */
const DAY = 86_400_000;
function daysOnStage(r: Row): number | null {
  if (!r.stage_changed_at || r.stage === 'CLOSED' || r.stage === 'CANCELLED') return null;
  return Math.max(0, Math.floor((Date.now() - new Date(r.stage_changed_at).getTime()) / DAY));
}

const columns = [
  // Ширины: название кампании не ломается по слову, регионы сети обрезаются с подсказкой, даты, суммы и этап — без переноса (10.12.2026).
  { name: 'network', label: tt('Аптечная сеть'), field: 'network_name', align: 'left' as const, sortable: true, classes: 'colNetwork' },
  { name: 'title', label: tt('Кампания'), field: 'title', align: 'left' as const, sortable: true, classes: 'colTitle' },
  { name: 'period', label: tt('Период'), field: 'period_from', align: 'left' as const, sortable: true, classes: 'nowrap' },
  { name: 'money', label: tt('Инвестиции · оборот'), field: 'investment', align: 'right' as const, sortable: true, classes: 'colMoney' },
  { name: 'stage', label: tt('Этап'), field: (r: Row) => STAGES.indexOf(r.stage as never), align: 'left' as const, sortable: true, classes: 'nowrap' },
  { name: 'control', label: tt('Контрольная дата'), field: 'control_date', align: 'left' as const, sortable: true, classes: 'nowrap' },
  { name: 'owner', label: tt('Ответственный'), field: 'owner_name', align: 'left' as const, sortable: true, classes: 'colOwner' },
];

const yearOptions = [thisYear - 1, thisYear, thisYear + 1].map((y) => ({ label: tt('Условия {y}', { y: y }), value: String(y) })).concat([{ label: tt('Все годы'), value: '' }]);
const stageOptions = [
  { label: tt('Активные'), value: 'ACTIVE' },
  { label: tt('Все этапы'), value: '' },
  { label: tt('Согласованы'), value: 'AGREED' },
  ...STAGES.flatMap((s) => [{ label: STAGE_LABEL[s], value: s }, ...(s === 'NEGOTIATION' ? [{ label: tt('— из них не начатые'), value: 'NOT_STARTED' }] : [])]),
  { label: tt('Отменённые'), value: 'CANCELLED' },
  { label: tt('Завершённые'), value: 'CLOSED' },
];
// Списки фильтров показывают только значения, при которых с остальными выбранными фильтрами есть кампании, с их числом.
// Выбранное значение остаётся в списке и при нуле — его видно и можно снять (решение Сергея 08.12.2026).
const facets = ref<Facets | null>(null);
function facetOptions(all: { id: string; name: string }[], f: keyof Facets, selected: string | null) {
  const counts = facets.value?.[f];
  if (!counts) return all.map((x) => ({ label: x.name, value: x.id }));
  return all.filter((x) => (counts[x.id] ?? 0) > 0 || x.id === selected).map((x) => ({ label: x.name, value: x.id, count: counts[x.id] ?? 0 }));
}
const typeOptions = computed(() => facetOptions(state.ref?.types ?? [], 'type', filters.type));
const networkOptions = computed(() => facetOptions(state.ref?.networks ?? [], 'network', filters.network));
const allOwners = computed(() => state.ref?.owners ?? []);
const ownerOptions = computed(() => facetOptions(allOwners.value, 'owner', filters.owner));
const brandOptions = computed(() => facetOptions(state.ref?.brands ?? [], 'brand', filters.brand));
// Подсказка в пустой таблице: какой выбранный фильтр достаточно снять. Снять фильтр помогает, если без него
// в его списке есть значения с кампаниями (варианты считаются без самого фильтра).
const emptyHint = computed(() => {
  if (rows.value.length || !facets.value) return '';
  const f = facets.value;
  const helps = (k: keyof Facets) => Object.values(f[k]).some((n) => n > 0);
  const names: string[] = [];
  if (filters.type && helps('type')) names.push(tt('тип'));
  if (filters.network && helps('network')) names.push(tt('сеть'));
  if (filters.brand && helps('brand')) names.push(tt('бренд'));
  if (filters.owner && helps('owner')) names.push(tt('КАМ'));
  if (names.length === 1) return tt('Снимите фильтр «{p0}».', { p0: names[0] });
  if (names.length > 1) return tt('Снимите один из фильтров: {p0}.', { p0: names.join(', ') });
  return hasFilters.value ? tt('Измените или сбросьте фильтры.') : '';
});
const canCreate = computed(() => (state.ref?.assignable.length ?? 0) > 0);
const hasFilters = computed(() => JSON.stringify({ ...filters }) !== JSON.stringify(defaults()));
const scopeText = computed(() => {
  const s = company.value?.scopes ?? [];
  if (s.includes('ALL') || s.includes('BRANDS')) return tt('Все кампании компании.');
  if (s.includes('SUBORDINATES')) return tt('Ваши кампании и кампании сотрудников вашей группы.');
  return company.value?.covering?.length ? tt('Кампании сетей, за которыми вы закреплены, и сотрудников, которых вы замещаете.') : tt('Кампании сетей, за которыми вы закреплены.');
});

function setStage(s: string) { filters.stage = s; filters.overdue = false; }
function toggleOverdue() { filters.overdue = !filters.overdue; if (filters.overdue) filters.stage = ''; else filters.stage = 'ACTIVE'; }
function reset() { Object.assign(filters, defaults()); }

async function load() {
  const request = ++latestRequest;
  loading.value = true;
  try {
    const r = await api.get<{ items: Row[]; kpi: Kpi; facets: Facets }>(`${base()}/campaigns`, {
      q: filters.q, year: filters.year, stage: filters.stage, type: filters.type, network: filters.network, owner: filters.owner, brand: filters.brand, overdue: filters.overdue ? '1' : undefined,
    });
    if (request !== latestRequest) return;
    rows.value = r.items;
    kpi.value = r.kpi;
    facets.value = r.facets ?? null;
  } catch (e) {
    if (request === latestRequest) $q.notify({ type: 'negative', message: (e as Error).message });
  } finally {
    if (request === latestRequest) loading.value = false;
  }
}

function readFilters() {
  // Сохранённые фильтры — только этого пользователя: чужой отбор (вход под сотрудником, другой логин) не подхватываем.
  try {
    const saved = JSON.parse(sessionStorage.getItem('kam.portfolio') ?? '{}');
    return saved.user === state.me?.user_id && saved.filters ? { ...defaults(), ...saved.filters } : defaults();
  } catch { return defaults(); }
}
watch(filters, () => {
  try { sessionStorage.setItem('kam.portfolio', JSON.stringify({ user: state.me?.user_id, filters })); } catch { /* удобство */ }
  void load();
});

function onCreated(r: { id: string; warnings: { message: string }[] }) {
  createDlg.value = false;
  for (const w of r.warnings) $q.notify({ type: 'warning', message: w.message, timeout: 6000 });
  go('campaign', r.id);
}

onMounted(() => { announceTitle(''); void load(); });
</script>
