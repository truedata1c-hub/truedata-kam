<template>
  <!-- ТЗ v0.3: справочник SKU модуля — строки предложения по SKU. Вкусы и дозировки клиент заводит одним SKU, если цена единая. -->
  <div>
    <div class="toolbar" style="margin-bottom: 10px">
      <q-input v-model="search" outlined dense clearable placeholder="Поиск по бренду, SKU или коду" aria-label="Поиск SKU" style="width: 300px" />
      <label class="checkInline"><input v-model="showArchived" type="checkbox" /><span>Показать архив</span></label>
      <div class="spacer" />
      <button class="tdBtn" :disabled="uploading" @click="fileInput?.click()"><q-spinner v-if="uploading" size="14px" /><Icon v-else id="upload-01" :size="15" /><span>Загрузить из Excel</span>
        <q-tooltip max-width="320px">Столбцы: Бренд, SKU, Код. Новые SKU добавятся, найденные по коду (или по бренду и названию) обновятся. Остальные не меняются.</q-tooltip></button>
      <input ref="fileInput" type="file" accept=".xlsx" hidden @change="onFile" />
      <button class="tdBtn primary" @click="open(null)"><Icon id="plus" :size="15" /><span>Новый SKU</span></button>
    </div>
    <div v-if="issues.length" class="banner error" style="margin-bottom: 12px">
      <Icon id="alert-triangle" :size="15" />
      <div><b>{{ issuesTitle }}</b>
        <div v-for="(i, n) in issues.slice(0, 15)" :key="n">{{ i.row ? `строка ${i.row}${i.column ? `, столбец ${i.column}` : ''}: ` : '' }}{{ i.message }}</div>
        <div v-if="issues.length > 15">…и ещё {{ issues.length - 15 }}</div></div>
    </div>
    <q-table class="tdTable" flat row-key="id" :rows="shown" :columns="columns" :pagination="{ rowsPerPage: 50 }" no-data-label="SKU нет. Добавьте их кнопкой «Новый SKU» или загрузите из Excel."
             @row-click="(_: unknown, r: Sku) => open(r)">
      <template #body-cell-name="p"><q-td :props="p"><span style="font-weight: 500">{{ p.row.name }}</span><span v-if="p.row.archived" class="pill red" style="margin-left: 6px">в архиве</span></q-td></template>
      <template #body-cell-code="p"><q-td :props="p">{{ p.row.code || '—' }}</q-td></template>
    </q-table>

    <q-dialog v-if="editing" :model-value="true" persistent @hide="editing = null">
      <div class="q-card tdDialog narrow">
        <div class="dlgHead"><div><div class="dlgTitle">{{ editing.id ? 'SKU' : 'Новый SKU' }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" aria-label="Закрыть"><Icon id="x-close" :size="18" /></button></div>
        <form class="dlgBody" @submit.prevent="save">
          <div class="formGrid">
            <div class="full"><label class="fieldLabel">Бренд<span class="req">*</span></label>
              <TdSelect v-model="editing.brand_id" :options="brandOptions" placeholder="Выберите бренд" aria-label="Бренд" /></div>
            <div class="full"><label class="fieldLabel" for="sku-name">Название<span class="req">*</span></label>
              <q-input for="sku-name" v-model="editing.name" outlined dense maxlength="200" aria-label="Название" hide-bottom-space :error="err.field === 'name'" placeholder="Например, Нейроспан капс. 20 мг №30" /></div>
            <div class="full"><label class="fieldLabel" for="sku-code">Код <span class="muted">(необязательно)</span></label>
              <q-input for="sku-code" v-model="editing.code" outlined dense maxlength="64" aria-label="Код" hide-bottom-space :error="err.field === 'code'" />
              <div class="fieldHint">По коду загружаются цены из Excel. Код уникален в компании.</div></div>
          </div>
          <div v-if="editing.id" style="margin-top: 16px">
            <label class="archiveLine"><input v-model="editing.archived" type="checkbox" />
              <span><b>{{ editing.archived ? 'В архиве' : 'Перенести в архив' }}</b><small>{{ editing.archived ? 'SKU не предлагается в новых версиях. Снимите флажок, чтобы вернуть его.' : 'SKU перестанет предлагаться в новых версиях; существующие версии сохранятся.' }}</small></span></label>
          </div>
          <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
        </form>
        <div class="dlgFoot">
          <button v-close-popup class="tdBtn">Отмена</button>
          <button class="tdBtn primary" :disabled="busy || !editing.name.trim() || !editing.brand_id" @click="save">Сохранить</button>
        </div>
      </div>
    </q-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useQuasar } from 'quasar';
import { api, type ApiError } from '../api';
import { base, state } from '../store';
import { useCommand } from '../command';
import Icon from './Icon.vue';
import TdSelect from './TdSelect.vue';

interface Sku { id: string; brand_id: string; brand: string; code: string | null; name: string; archived: boolean }
const $q = useQuasar();
const rows = ref<Sku[]>([]);
const search = ref<string | null>('');
const showArchived = ref(false);
const editing = ref<{ id: string | null; brand_id: string | null; name: string; code: string; archived: boolean } | null>(null);
const { err, busy, run, reset: resetErr } = useCommand();
const uploading = ref(false);
const issues = ref<{ row: number; column: string; message: string }[]>([]);
const issuesTitle = ref('');
const fileInput = ref<HTMLInputElement | null>(null);
const columns = [
  { name: 'brand', label: 'Бренд', field: 'brand', align: 'left' as const, sortable: true },
  { name: 'name', label: 'SKU', field: 'name', align: 'left' as const, sortable: true },
  { name: 'code', label: 'Код', field: 'code', align: 'left' as const, sortable: true },
];
const brandOptions = computed(() => (state.ref?.brands ?? []).map((b) => ({ label: b.name, value: b.id })));
const shown = computed(() => {
  const q = (search.value ?? '').trim().toLowerCase();
  return rows.value.filter((r) => (showArchived.value || !r.archived) && (!q || `${r.brand} ${r.name} ${r.code ?? ''}`.toLowerCase().includes(q)));
});
function open(s: Sku | null) {
  resetErr();
  editing.value = s ? { id: s.id, brand_id: s.brand_id, name: s.name, code: s.code ?? '', archived: s.archived } : { id: null, brand_id: null, name: '', code: '', archived: false };
}
async function load() { rows.value = (await api.get<{ items: Sku[] }>(`${base()}/skus`)).items; }
async function save() {
  const e = editing.value!;
  const body = { brand_id: e.brand_id, name: e.name, code: e.code, archived: e.archived };
  if (await run(() => (e.id ? api.put(`${base()}/skus/${e.id}`, body) : api.post(`${base()}/skus`, body)))) {
    editing.value = null;
    $q.notify({ type: 'positive', message: 'Сохранено' });
    await load();
  }
}
async function onFile(ev: Event) {
  const f = (ev.target as HTMLInputElement).files?.[0];
  (ev.target as HTMLInputElement).value = '';
  if (!f) return;
  uploading.value = true;
  issues.value = [];
  try {
    const form = new FormData();
    form.append('file', f);
    const r = await api.upload<{ added: number; updated: number; rows: number }>(`${base()}/skus/import`, form);
    $q.notify({ type: 'positive', message: `Добавлено: ${r.data.added}, обновлено: ${r.data.updated}` });
    await load();
  } catch (x) {
    const e = x as ApiError;
    issuesTitle.value = e.message;
    issues.value = (e.details?.issues as typeof issues.value) ?? [{ row: 0, column: '', message: e.message }];
  } finally {
    uploading.value = false;
  }
}
onMounted(load);
</script>

<style scoped>
.checkInline { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text); cursor: pointer; }
</style>
