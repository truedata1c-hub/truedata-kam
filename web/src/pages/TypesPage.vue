<template>
  <div>
    <div class="pageHead">
      <div style="flex: 1">
        <div class="pageTitle">{{ tt('Типы кампаний') }}</div>
        <div class="note">{{ tt('Тип кампании определяет, как КАМ вносит суммы в предложение — по месяцам, кварталам, полугодиям или за весь период, и к какому сроку условия должны быть согласованы. Этот срок — контрольная дата: при создании кампании она ставится автоматически, КАМ может её изменить. Не согласовали к сроку — кампания попадает в «Просрочены». Тип также используется в правилах выбора маршрута согласования.') }}</div>
      </div>
      <button class="tdBtn primary" @click="open(null)"><Icon id="plus" :size="15" /><span>{{ tt('Новый тип') }}</span></button>
    </div>
    <q-table class="tdTable" flat row-key="id" :rows="rows" :columns="columns" :pagination="{ rowsPerPage: 0 }" hide-pagination :no-data-label="tt('Типов нет')" @row-click="(_: unknown, r: CType) => open(r)">
      <template #body-cell-name="p"><q-td :props="p"><span style="font-weight: 500">{{ p.row.name }}</span><span v-if="p.row.archived" class="pill red" style="margin-left: 6px">{{ tt('в архиве') }}</span><div v-if="p.row.one_per_period" class="cellSub">{{ tt('одна кампания на сеть и период') }}</div><div v-if="p.row.link_mode !== 'STANDALONE'" class="cellSub">{{ LINK_LABEL[p.row.link_mode] }}</div></q-td></template>
      <template #body-cell-split="p"><q-td :props="p">{{ SPLIT_LABEL[p.row.period_split]?.toLowerCase() }}</q-td></template>
      <template #body-cell-order="p"><q-td :props="p" class="actionCell">
        <template v-if="!p.row.archived">
          <button class="iconBtn" :disabled="busy || activeIndex(p.row) === 0" :aria-label="tt('Выше в списках')" :title="tt('Выше в списках')" @click.stop="move(p.row, -1)"><Icon id="arrow-up" :size="14" /></button>
          <button class="iconBtn" :disabled="busy || activeIndex(p.row) === activeRows.length - 1" :aria-label="tt('Ниже в списках')" :title="tt('Ниже в списках')" @click.stop="move(p.row, 1)"><Icon id="arrow-up" :size="14" style="transform: rotate(180deg)" /></button>
        </template>
      </q-td></template>
      <template #body-cell-used="p"><q-td :props="p">
        <template v-if="p.row.campaigns">{{ p.row.campaigns }}<span class="cellSub" style="display: inline; margin-left: 6px">{{ p.row.active ? tt('в работе {active}', { active: p.row.active }) : tt('все завершены') }}</span></template>
        <span v-else class="muted">{{ tt('не используется') }}</span>
      </q-td></template>
      <template #body-cell-days="p"><q-td :props="p">{{ tt('за {control_days} {p0} до начала периода', { control_days: p.row.control_days, p0: plural(p.row.control_days, 'день', 'дня', 'дней') }) }}</q-td></template>
    </q-table>

    <q-dialog v-if="editing" :model-value="true" persistent @hide="editing = null">
      <div class="q-card tdDialog narrow">
        <div class="dlgHead"><div><div class="dlgTitle">{{ editing.id ? tt('Тип кампании') : tt('Новый тип кампании') }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button></div>
        <form class="dlgBody" @submit.prevent="save">
          <div class="formGrid">
            <div class="full"><label class="fieldLabel" for="tp-name">{{ tt('Название') }}<span class="req">*</span></label>
              <q-input for="tp-name" v-model="editing.name" outlined dense maxlength="120" :aria-label="tt('Название')" hide-bottom-space autofocus /></div>
            <div class="full"><label class="fieldLabel">{{ tt('Суммы в предложении') }}<span class="req">*</span></label>
              <TdSelect v-model="editing.period_split" :options="splitOptions" style="width: 100%" :aria-label="tt('Суммы в предложении')" :error="err.field === 'period_split'" />
              <div class="fieldHint">{{ tt('Сколько колонок в таблице сумм версии: 12 месяцев, 4 квартала, 2 полугодия и т. д. Нельзя менять у типа, который уже используется в кампаниях.') }}</div></div>
            <div class="full"><label class="fieldLabel" for="tp-days">{{ tt('Срок согласования, дней до начала периода') }}</label>
              <NumInput for="tp-days" v-model="editing.control_days" :decimals="0" :aria-label="tt('Срок согласования, дней до начала периода')" /></div>
            <!-- Решение Сергея 09.12.2026: для годовых условий вторую кампанию той же сети на пересекающийся период не создать. -->
            <!-- ТЗ v0.3, этап 4: поведение типа — связь с годовыми условиями -->
            <div class="full"><label class="fieldLabel">{{ tt('Связь с другими кампаниями') }}</label>
              <label v-for="m in LINK_MODES" :key="m.value" class="radioLine" :class="{ off: editing.id && used }"><input v-model="editing.link_mode" type="radio" :value="m.value" :disabled="!!editing.id && used" /><span>{{ m.label }}<small>{{ m.hint }}</small></span></label>
              <div v-if="editing.id && used" class="fieldHint">{{ tt('Тип уже используется в кампаниях — поведение менять нельзя.') }}</div></div>
            <div class="full"><label class="archiveLine"><input v-model="editing.one_per_period" type="checkbox" /><span><b>{{ tt('Одна кампания на сеть и период') }}</b><small>{{ tt('Вторую открытую кампанию этого типа для той же сети на пересекающийся период создать нельзя — система предложит продолжить имеющуюся. Подходит для годовых условий; для разовых акций и дополнительных условий обычно выключено.') }}</small></span></label></div>
            <div v-if="editing.id" class="full"><label class="archiveLine"><input v-model="editing.archived" type="checkbox" /><span><b>{{ editing.archived ? tt('В архиве') : tt('Перенести в архив') }}</b><small>{{ editing.archived ? tt('Тип не предлагается для новых кампаний. Снимите флажок, чтобы вернуть его.') : tt('Тип перестанет предлагаться для новых кампаний; существующие кампании сохранятся.') }}</small></span></label></div>
          </div>
          <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
          <button type="submit" hidden />
        </form>
        <div class="dlgFoot"><button v-close-popup class="tdBtn">{{ tt('Отмена') }}</button><button class="tdBtn primary" :disabled="busy || !editing.name.trim()" @click="save">{{ tt('Сохранить') }}</button></div>
      </div>
    </q-dialog>
  </div>
</template>

<script setup lang="ts">
import { tt } from '../i18n';
import { computed, onMounted, ref } from 'vue';
import { useQuasar } from 'quasar';
import { api } from '../api';
import { base, loadRef, announceTitle } from '../store';
import { useCommand } from '../command';
import { confirmAction } from '../confirm';
import { SPLIT_LABEL, plural } from '../format';
import Icon from '../components/Icon.vue';
import NumInput from '../components/NumInput.vue';
import TdSelect from '../components/TdSelect.vue';

const LINK_MODES = [
  { value: 'STANDALONE', label: tt('Самостоятельная'), hint: tt('Годовые условия, разовая акция — базовая кампания не выбирается') },
  { value: 'ADDS', label: tt('Дополняет'), hint: tt('Дополнительные условия к согласованной кампании сети: суммы складываются') },
  { value: 'REVISES', label: tt('Пересматривает'), hint: tt('Заменяет условия согласованной кампании с начала выбранного периода — только изменяемые позиции') },
];
const LINK_LABEL: Record<string, string> = { ADDS: tt('дополняет согласованную кампанию'), REVISES: tt('пересматривает согласованную кампанию') };
const used = computed(() => !!rows.value.find((r) => r.id === editing.value?.id)?.campaigns);
interface CType { id: string; name: string; period_split: string; control_days: number; archived: boolean; sort_order: number; one_per_period: boolean; link_mode: string; campaigns?: number; active?: number }
const $q = useQuasar();
const rows = ref<CType[]>([]);
const editing = ref<(Omit<CType, 'id'> & { id: string | null }) | null>(null);
const { err, busy, run, reset: resetErr } = useCommand();
const splitOptions = Object.entries(SPLIT_LABEL).map(([value, label]) => ({ value, label }));
const columns = [
  { name: 'name', label: tt('Тип'), field: 'name', align: 'left' as const },
  { name: 'split', label: tt('Суммы в предложении'), field: 'period_split', align: 'left' as const },
  { name: 'days', label: tt('Срок согласования (контрольная дата)'), field: 'control_days', align: 'left' as const },
  { name: 'used', label: tt('Кампаний'), field: 'campaigns', align: 'left' as const },
  { name: 'order', label: '', field: 'sort_order', align: 'right' as const },
];
function open(t: CType | null) {
  resetErr();
  editing.value = t ? { ...t } : { id: null, name: '', period_split: 'QUARTER', control_days: 14, archived: false, one_per_period: false, link_mode: 'STANDALONE', sort_order: rows.value.length };
}
// Порядок типов — как в этой таблице: так же они идут в списках выбора типа (новая кампания, фильтры, правила маршрутов).
// Меняется стрелками; номера порядка пересчитываются подряд, чтобы не зависеть от прежних значений.
const activeRows = computed(() => rows.value.filter((t) => !t.archived));
const activeIndex = (t: CType) => activeRows.value.findIndex((x) => x.id === t.id);
async function move(t: CType, d: number) {
  const list = [...activeRows.value];
  const i = list.findIndex((x) => x.id === t.id);
  const [x] = list.splice(i, 1); list.splice(i + d, 0, x!);
  const changed = list.map((y, k) => ({ y, k })).filter(({ y, k }) => y.sort_order !== k);
  const ok = await run(async () => {
    for (const { y, k } of changed) await api.put(`${base()}/campaign-types/${y.id}`, { name: y.name, period_split: y.period_split, control_days: y.control_days, sort_order: k, archived: y.archived });
    return true;
  });
  if (ok) { await load(); void loadRef(); } else if (err.message) $q.notify({ type: 'negative', message: err.message });
}
async function load() { rows.value = (await api.get<{ items: CType[] }>(`${base()}/campaign-types`)).items; }
async function save() {
  const e = editing.value!;
  const t0 = rows.value.find((x) => x.id === e.id);
  if (t0 && e.archived && !t0.archived && t0.active) {
    const lines = [tt('Тип перестанет предлагаться для новых кампаний и в правилах маршрутов.'), tt('{active} {p0} этого типа в работе продолжат работу.', { active: t0.active, p0: plural(t0.active, 'кампания', 'кампании', 'кампаний') })];
    if (!(await confirmAction({ title: tt('Перенести тип «{name}» в архив?', { name: t0.name }), lines, ok: tt('Перенести в архив'), danger: true }))) return;
  }
  const body = { name: e.name, period_split: e.period_split, control_days: e.control_days, sort_order: e.sort_order, archived: e.archived, one_per_period: e.one_per_period, link_mode: e.link_mode };
  if (await run(() => (e.id ? api.put(`${base()}/campaign-types/${e.id}`, body) : api.post(`${base()}/campaign-types`, body)))) {
    editing.value = null;
    $q.notify({ type: 'positive', message: tt('Сохранено') });
    await load();
    void loadRef();
  }
}
onMounted(() => { announceTitle(tt('Типы кампаний')); void load(); });
</script>

<style scoped>
</style>
