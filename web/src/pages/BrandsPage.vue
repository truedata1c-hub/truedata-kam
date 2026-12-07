<template>
  <div>
    <div class="pageHead">
      <div style="flex: 1">
        <div class="pageTitle">Бренды</div>
        <div class="note">Бренды — строки в таблице сумм предложения; по ним же бренд-менеджеру назначаются бренды, которые он видит. Позже список будет приходить из MDM.</div>
      </div>
      <button class="tdBtn primary" @click="open(null)"><Icon id="plus" :size="15" /><span>Новый бренд</span></button>
    </div>
    <q-table class="tdTable" flat row-key="id" :rows="rows" :columns="columns" :pagination="{ rowsPerPage: 0 }" hide-pagination no-data-label="Брендов нет" @row-click="(_: unknown, r: Brand) => open(r)">
      <template #body-cell-name="p"><q-td :props="p"><span style="font-weight: 500">{{ p.row.name }}</span><span v-if="p.row.archived" class="pill red" style="margin-left: 6px">в архиве</span></q-td></template>
      <template #body-cell-used="p"><q-td :props="p">
        <template v-if="p.row.campaigns">{{ p.row.campaigns }}<span class="cellSub" style="display: inline; margin-left: 6px">{{ p.row.active ? `в работе ${p.row.active}` : 'все завершены' }}</span></template>
        <span v-else class="muted">не используется</span>
      </q-td></template>
    </q-table>

    <q-dialog v-if="editing" :model-value="true" persistent @hide="editing = null">
      <div class="q-card tdDialog narrow">
        <div class="dlgHead"><div><div class="dlgTitle">{{ editing.id ? 'Бренд' : 'Новый бренд' }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" aria-label="Закрыть"><Icon id="x-close" :size="18" /></button></div>
        <form class="dlgBody" @submit.prevent="save">
          <label class="fieldLabel" for="br-name">Название<span class="req">*</span></label>
          <q-input for="br-name" v-model="editing.name" outlined dense maxlength="120" aria-label="Название" hide-bottom-space autofocus :error="err.field === 'name'" />
          <div v-if="editing.id" style="margin-top: 16px">
            <label class="archiveLine"><input v-model="editing.archived" type="checkbox" />
              <span><b>{{ editing.archived ? 'В архиве' : 'Перенести в архив' }}</b><small>{{ editing.archived ? 'Бренд не предлагается в новых версиях. Снимите флажок, чтобы вернуть его.' : 'Бренд перестанет предлагаться в новых версиях; существующие версии сохранятся.' }}</small></span></label>
          </div>
          <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
        </form>
        <div class="dlgFoot">
          <button v-close-popup class="tdBtn">Отмена</button>
          <button class="tdBtn primary" :disabled="busy || !editing.name.trim()" @click="save">Сохранить</button>
        </div>
      </div>
    </q-dialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useQuasar } from 'quasar';
import { api } from '../api';
import { base, loadRef, announceTitle } from '../store';
import { useCommand } from '../command';
import { confirmAction } from '../confirm';
import { plural } from '../format';
import Icon from '../components/Icon.vue';

// Как «Типы кампаний» и «Аптечные сети»: «Новый бренд» в шапке, таблица без кнопок в строках, клик по строке — окно бренда.
interface Brand { id: string; name: string; archived: boolean; campaigns?: number; active?: number }
const $q = useQuasar();
const rows = ref<Brand[]>([]);
const editing = ref<{ id: string | null; name: string; archived: boolean } | null>(null);
const { err, busy, run, reset: resetErr } = useCommand();
const columns = [
  { name: 'name', label: 'Бренд', field: 'name', align: 'left' as const, sortable: true },
  { name: 'used', label: 'Кампаний', field: 'campaigns', align: 'left' as const, sortable: true },
];

function open(b: Brand | null) {
  resetErr();
  editing.value = b ? { id: b.id, name: b.name, archived: b.archived } : { id: null, name: '', archived: false };
}
async function load() { rows.value = (await api.get<{ items: Brand[] }>(`${base()}/brands`)).items; }
async function save() {
  const e = editing.value!;
  const b0 = rows.value.find((x) => x.id === e.id);
  if (b0 && e.archived && !b0.archived && b0.active) {
    const lines = ['Бренд перестанет предлагаться в новых версиях предложения.', `Он есть в ${b0.active} ${plural(b0.active, 'кампании', 'кампаниях', 'кампаниях')} в работе — их версии сохранятся.`];
    if (!(await confirmAction({ title: `Перенести бренд «${b0.name}» в архив?`, lines, ok: 'Перенести в архив', danger: true }))) return;
  }
  const body = { name: e.name, archived: e.archived };
  if (await run(() => (e.id ? api.put(`${base()}/brands/${e.id}`, body) : api.post(`${base()}/brands`, body)))) {
    editing.value = null;
    $q.notify({ type: 'positive', message: 'Сохранено' });
    await load();
    void loadRef();
  }
}
onMounted(() => { announceTitle('Бренды'); void load(); });
</script>
