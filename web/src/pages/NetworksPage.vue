<template>
  <div>
    <div class="pageHead">
      <div style="flex: 1">
        <div class="pageTitle">{{ tt('Аптечные сети и юрлица') }}</div>
        <div class="note">{{ tt('Юрлица ({tax}) сети определяют, по каким организациям {product} отслеживает исполнение условий. Позже справочник будет приходить из MDM.', { tax: cur.tax, product: cur.product }) }}</div>
      </div>
      <button class="tdBtn" @click="groupDlg = true"><Icon id="plus" :size="15" /><span>{{ tt('Группа сетей') }}</span></button>
      <button class="tdBtn primary" @click="open(null)"><Icon id="plus" :size="15" /><span>{{ tt('Новая сеть') }}</span></button>
    </div>
    <div class="tableTools">
      <q-input v-model="search" outlined dense clearable :placeholder="tt('Сеть, {tax} или регион', { tax: cur.tax })" class="searchCtl" style="width: 260px" :aria-label="tt('Поиск')" hide-bottom-space>
        <template #prepend><Icon id="search-sm" :size="15" class="muted" /></template>
      </q-input>
      <TdSelect v-model="groupFilter" clearable :options="groupOptions" :placeholder="tt('Все группы')" :aria-label="tt('Группа')" />
    </div>
    <q-table class="tdTable" flat row-key="id" :rows="filtered" :columns="columns" :loading="loading" :pagination="{ rowsPerPage: 0 }" hide-pagination :no-data-label="tt('Сетей нет')" @row-click="(_: unknown, r: Network) => open(r)">
      <template #body-cell-name="p">
        <q-td :props="p">
          <div style="font-weight: 600">{{ p.row.name }}<span v-if="p.row.archived" class="pill red" style="margin-left: 6px">{{ tt('в архиве') }}</span></div>
          <div class="cellSub">{{ p.row.regions.join(', ') || tt('регионы не указаны') }}</div>
        </q-td>
      </template>
      <template #body-cell-entities="p">
        <q-td :props="p">
          <div v-for="e in p.row.legal_entities.slice(0, 3)" :key="e.id" :class="{ muted: !e.active }"><span class="ident">{{ e.inn }}</span> · {{ e.name }}</div>
          <div v-if="p.row.legal_entities.length > 3" class="cellSub">{{ tt('и ещё {p0}', { p0: p.row.legal_entities.length - 3 }) }}</div>
          <span v-if="!p.row.legal_entities.length" class="pill amber">{{ tt('нет {tax}', { tax: cur.tax }) }}</span>
        </q-td>
      </template>
      <template #body-cell-kams="p"><q-td :props="p">{{ (p.row as Network).kams.map((k) => k.name).join(', ') || '—' }}</q-td></template>
    </q-table>

    <!-- Сеть -->
    <q-dialog v-if="editing" :model-value="true" persistent @hide="editing = null">
      <div class="q-card tdDialog wide">
        <div class="dlgHead">
          <div><div class="dlgTitle">{{ editing.id ? editing.name : tt('Новая сеть') }}</div><div class="dlgSub">{{ tt('Закрепление КАМ за сетью настраивается в карточке сотрудника.') }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button>
        </div>
        <div class="dlgBody">
          <div class="formGrid">
            <div><label class="fieldLabel" for="nw-name">{{ tt('Название') }}<span class="req">*</span></label>
              <q-input for="nw-name" v-model="editing.name" outlined dense maxlength="200" :aria-label="tt('Название')" hide-bottom-space :error="err.field === 'name'" /></div>
            <div><label class="fieldLabel">{{ tt('Группа') }}</label>
              <TdSelect v-model="editing.group_id" clearable :options="groupOptions" :placeholder="tt('Без группы')" style="width: 100%" :aria-label="tt('Группа')" /></div>
            <div class="full"><label class="fieldLabel" for="nw-reg">{{ tt('Регионы') }}</label>
              <q-select for="nw-reg" v-model="editing.regions" :options="regionOptions" multiple use-chips use-input input-debounce="0" outlined dense hide-bottom-space
                :aria-label="tt('Регионы')" :placeholder="editing.regions.length ? '' : tt('Начните вводить: Москва, Татарстан…')" :error="err.field === 'regions'" @filter="filterRegions">
                <template #selected-item="sc">
                  <q-chip dense removable :tabindex="sc.tabindex" class="regionChip" :class="{ unknown: !knownRegion(sc.opt) }" @remove="sc.removeAtIndex(sc.index)">
                    {{ sc.opt }}<q-tooltip v-if="!knownRegion(sc.opt)">{{ tt('Нет в справочнике регионов — удалите и выберите регион из списка') }}</q-tooltip></q-chip>
                </template>
                <template #no-option><div class="q-pa-sm muted">{{ tt('Регион не найден') }}</div></template>
              </q-select>
              <div class="fieldHint">{{ tt('Регионы — из справочника страны компании, названия как в MDM.') }}</div></div>
          </div>
          <template v-if="editing.id">
            <div class="panelTitle" style="margin: 18px 0 8px">{{ tt('Юрлица сети') }}</div>
            <div class="miniWrap">
              <table class="miniTable">
                <thead><tr><th style="width: 130px">{{ cur.tax }}</th><th>{{ tt('Наименование') }}</th><th style="width: 130px"></th></tr></thead>
                <tbody>
                  <tr v-for="e in current?.legal_entities ?? []" :key="e.id" :class="{ inactive: !e.active }">
                    <td class="ident mid">{{ e.inn }}</td><td class="mid">{{ e.name }}</td>
                    <td class="actionCell"><button class="tdBtn compact" :disabled="busy" @click="toggleEntity(e)">{{ e.active ? tt('Сделать неактивным') : tt('Вернуть') }}</button></td>
                  </tr>
                  <tr v-if="!current?.legal_entities.length"><td colspan="3" class="muted">{{ tt('Юрлиц нет. Добавьте {tax} — без них кампанию по сети создать нельзя.', { tax: cur.tax }) }}</td></tr>
                </tbody>
              </table>
            </div>
            <div class="toolbar" style="margin-top: 10px">
              <q-input v-model="entity.inn" outlined dense maxlength="12" style="width: 140px" :placeholder="cur.tax" :aria-label="cur.tax" hide-bottom-space :error="entityErr.field === 'inn'" />
              <q-input v-model="entity.name" outlined dense maxlength="250" style="flex: 1; min-width: 220px" :placeholder="tt('ООО «…»')" :aria-label="tt('Наименование юрлица')" hide-bottom-space :error="entityErr.field === 'name'" />
              <button class="tdBtn" :disabled="busy || !entity.inn || !entity.name" @click="addEntity"><Icon id="plus" :size="15" /><span>{{ tt('Добавить') }}</span></button>
              <button v-if="entity.inn || entity.name" class="iconBtn" type="button" :aria-label="tt('Очистить строку')" :title="tt('Очистить строку')" @click="clearEntity"><Icon id="x-close" :size="16" /></button>
            </div>
            <!-- Ошибка добавления юрлица — прямо под строкой; исчезает, как только поле начинают исправлять. -->
            <div v-if="entityErr.message" class="fieldError" role="alert">{{ entityErr.message }}</div>
          </template>
          <div v-if="editing.id" style="margin-top: 16px">
              <label class="archiveLine"><input v-model="editing.archived" type="checkbox" />
                <span><b>{{ editing.archived ? tt('В архиве') : tt('Перенести в архив') }}</b><small>{{ editing.archived ? tt('Сеть не предлагается для новых кампаний. Снимите флажок, чтобы вернуть её.') : tt('Сеть перестанет предлагаться для новых кампаний; существующие кампании сохранятся.') }}</small></span></label>
            </div>
          <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
        </div>
        <div class="dlgFoot">
          <button v-close-popup class="tdBtn">{{ tt('Закрыть') }}</button>
          <button class="tdBtn primary" :disabled="busy || !editing.name.trim()" @click="save">{{ editing.id ? tt('Сохранить') : tt('Создать и добавить {tax}', { tax: cur.tax }) }}</button>
        </div>
      </div>
    </q-dialog>

    <q-dialog v-if="groupDlg" :model-value="true" @hide="groupDlg = false">
      <div class="q-card tdDialog narrow">
        <div class="dlgHead"><div><div class="dlgTitle">{{ tt('Новая группа сетей') }}</div><div class="dlgSub">{{ tt('Группы используются в фильтрах и правилах выбора маршрута согласования.') }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button></div>
        <div class="dlgBody"><q-input v-model="groupName" outlined dense maxlength="120" :aria-label="tt('Название группы')" hide-bottom-space autofocus :placeholder="tt('Например, Федеральные сети')" />
          <div v-if="err.message" class="formError">{{ err.message }}</div></div>
        <div class="dlgFoot"><button v-close-popup class="tdBtn">{{ tt('Отмена') }}</button><button class="tdBtn primary" :disabled="busy || !groupName.trim()" @click="addGroup">{{ tt('Создать') }}</button></div>
      </div>
    </q-dialog>
  </div>
</template>

<script setup lang="ts">
import { tt } from '../i18n';
import { cur, state } from '../store';
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { useQuasar } from 'quasar';
import { api } from '../api';
import { base, loadRef, announceTitle } from '../store';
import { useCommand } from '../command';
import { confirmAction } from '../confirm';
import { plural } from '../format';
import type { Network } from '../types';
import Icon from '../components/Icon.vue';
import TdSelect from '../components/TdSelect.vue';

const $q = useQuasar();
const rows = ref<Network[]>([]);
const groups = ref<{ id: string; name: string }[]>([]);
const loading = ref(false);
const search = ref('');
const groupFilter = ref<string | null>(null);
const editing = ref<{ id: string | null; name: string; regions: string[]; group_id: string | null; archived: boolean } | null>(null);
// Регионы — из справочника страны компании; поиск по подстроке без «г.» и регистра.
const allRegions = computed(() => state.ref?.regions ?? []);
const regionOptions = ref<string[]>([]);
const knownRegion = (r: string) => allRegions.value.includes(r);
function filterRegions(val: string, update: (fn: () => void) => void) {
  update(() => { const q = val.trim().toLowerCase(); regionOptions.value = q ? allRegions.value.filter((r) => r.toLowerCase().includes(q)) : allRegions.value; });
}
const entity = reactive({ inn: '', name: '' });
const groupDlg = ref(false);
const groupName = ref('');
const { err, busy, run, reset: resetErr } = useCommand();

const columns = [
  { name: 'name', label: tt('Сеть'), field: 'name', align: 'left' as const, sortable: true },
  { name: 'group', label: tt('Группа'), field: (r: Network) => r.group_name ?? '—', align: 'left' as const, sortable: true },
  { name: 'entities', label: tt('Юрлица ({tax})', { tax: cur.value.tax }), field: (r: Network) => r.legal_entities.length, align: 'left' as const },
  { name: 'kams', label: tt('КАМ'), field: (r: Network) => r.kams.map((k) => k.name).join(', '), align: 'left' as const, sortable: true },
  { name: 'campaigns', label: tt('Кампаний'), field: 'campaigns', align: 'right' as const, sortable: true },
];
const groupOptions = computed(() => groups.value.map((g) => ({ label: g.name, value: g.id })));
const current = computed(() => rows.value.find((r) => r.id === editing.value?.id));
const filtered = computed(() => {
  const q = search.value?.toLowerCase() ?? '';
  return rows.value.filter((n) => (!groupFilter.value || n.group_id === groupFilter.value)
    && (!q || n.name.toLowerCase().includes(q) || n.regions.some((r) => r.toLowerCase().includes(q)) || n.legal_entities.some((e) => e.inn.includes(q))));
});

function open(n: Network | null) {
  resetErr();
  clearEntity();
  editing.value = n ? { id: n.id, name: n.name, regions: [...n.regions], group_id: n.group_id, archived: n.archived } : { id: null, name: '', regions: [], group_id: null, archived: false };
}
async function load() {
  loading.value = true;
  try {
    const r = await api.get<{ items: Network[]; groups: { id: string; name: string }[] }>(`${base()}/networks`);
    rows.value = r.items;
    groups.value = r.groups;
  } finally { loading.value = false; }
}
async function save() {
  const e = editing.value!;
  // Перенос используемой сети в архив — с подтверждением и последствиями; неиспользуемую не переспрашиваем.
  const n = current.value;
  if (n && e.archived && !n.archived && (n.campaigns || n.kams.length)) {
    const lines = [tt('Сеть перестанет предлагаться для новых кампаний и для закрепления КАМ.')];
    if (n.kams.length) lines.push(tt('Закреплена за: {p0} — закрепление сохранится.', { p0: n.kams.map((k) => k.name).join(', ') }));
    if (n.campaigns) lines.push(tt('{campaigns} {p0} по сети продолжат работу.', { campaigns: n.campaigns, p0: plural(n.campaigns, 'кампания', 'кампании', 'кампаний') }));
    if (!(await confirmAction({ title: tt('Перенести «{name}» в архив?', { name: n.name }), lines, ok: tt('Перенести в архив'), danger: true }))) return;
  }
  const body = { name: e.name, regions: e.regions, group_id: e.group_id, archived: e.archived };
  const r = await run(() => (e.id ? api.put(`${base()}/networks/${e.id}`, body) : api.post<{ id: string }>(`${base()}/networks`, body)));
  if (!r) return;
  await load();
  void loadRef();
  if (!e.id) { e.id = (r.data as { id: string }).id; $q.notify({ type: 'positive', message: tt('Сеть создана — добавьте {tax}', { tax: cur.value.tax }) }); }
  else { editing.value = null; $q.notify({ type: 'positive', message: tt('Сохранено') }); }
}
// Ошибка строки добавления юрлица живёт отдельно от ошибки формы сети: показывается под строкой и не красит поля сети.
const entityErr = reactive({ field: null as string | null, message: '' });
watch(() => [entity.inn, entity.name], () => { entityErr.field = null; entityErr.message = ''; });
function clearEntity() { entity.inn = ''; entity.name = ''; }
async function addEntity() {
  const r = await run(() => api.post(`${base()}/networks/${editing.value!.id}/legal-entities`, { inn: entity.inn.trim(), name: entity.name }));
  if (!r) { entityErr.field = err.field === 'name' ? 'name' : 'inn'; entityErr.message = err.message; resetErr(); return; }
  entity.inn = ''; entity.name = ''; await load(); void loadRef();
}
async function toggleEntity(e: { id: string; name: string; active: boolean }) {
  const r = await run(() => api.put(`${base()}/networks/${editing.value!.id}/legal-entities/${e.id}`, { name: e.name, active: !e.active }));
  if (r) await load();
}
async function addGroup() {
  const r = await run(() => api.post(`${base()}/network-groups`, { name: groupName.value }));
  if (r) { groupDlg.value = false; groupName.value = ''; await load(); }
}
onMounted(() => { announceTitle(tt('Сети и юрлица')); void load(); });
</script>

<style scoped>
.miniTable td.mid { vertical-align: middle; }
</style>
