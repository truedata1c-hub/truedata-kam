<template>
  <div>
    <div class="pageHead">
      <div style="flex: 1">
        <div class="pageTitle">Бренды и SKU</div>
        <div class="note">Бренды — строки предложения и область бренд-менеджера. SKU — позиции внутри бренда: используются, если в «Настройки → Структура условий» выбраны строки по SKU, и в данных прошлого года по SKU. Позже справочник будет приходить из MDM.</div>
      </div>
      <!-- ТЗ v0.3 (решение Сергея 11.12.2026): SKU — данные, а не настройка; живут рядом с брендами, как юрлица рядом с сетями. -->
      <button class="tdBtn" :disabled="uploading" @click="fileInput?.click()"><q-spinner v-if="uploading" size="14px" /><Icon v-else id="upload-01" :size="15" /><span>Загрузить SKU из Excel</span>
        <q-tooltip max-width="320px">Столбцы: Бренд, SKU, Код. Новые SKU добавятся, найденные по коду (или по бренду и названию) обновятся, остальные не меняются.</q-tooltip></button>
      <input ref="fileInput" type="file" accept=".xlsx" hidden @change="onFile" />
      <button class="tdBtn primary" @click="open(null)"><Icon id="plus" :size="15" /><span>Новый бренд</span></button>
    </div>
    <div v-if="issues.length" class="banner error" style="margin-bottom: 12px">
      <Icon id="alert-triangle" :size="15" />
      <div><b>{{ issuesTitle }}</b>
        <div v-for="(i, n) in issues.slice(0, 15)" :key="n">{{ i.row ? `строка ${i.row}${i.column ? `, столбец ${i.column}` : ''}: ` : '' }}{{ i.message }}</div>
        <div v-if="issues.length > 15">…и ещё {{ issues.length - 15 }}</div></div>
    </div>
    <q-table class="tdTable" flat row-key="id" :rows="rows" :columns="columns" :pagination="{ rowsPerPage: 0 }" hide-pagination no-data-label="Брендов нет" @row-click="(_: unknown, r: Brand) => open(r)">
      <template #body-cell-name="p"><q-td :props="p"><span style="font-weight: 500">{{ p.row.name }}</span><span v-if="p.row.archived" class="pill red" style="margin-left: 6px">в архиве</span></q-td></template>
      <template #body-cell-skus="p"><q-td :props="p">{{ p.row.skus || '—' }}</q-td></template>
      <template #body-cell-used="p"><q-td :props="p">
        <template v-if="p.row.campaigns">{{ p.row.campaigns }}<span class="cellSub" style="display: inline; margin-left: 6px">{{ p.row.active ? `в работе ${p.row.active}` : 'все завершены' }}</span></template>
        <span v-else class="muted">не используется</span>
      </q-td></template>
    </q-table>

    <q-dialog v-if="editing" :model-value="true" persistent @hide="editing = null">
      <div class="q-card tdDialog" :class="editing.id ? 'wide' : 'narrow'">
        <div class="dlgHead"><div><div class="dlgTitle">{{ editing.id ? 'Бренд' : 'Новый бренд' }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" aria-label="Закрыть"><Icon id="x-close" :size="18" /></button></div>
        <form class="dlgBody" @submit.prevent="save">
          <label class="fieldLabel" for="br-name">Название<span class="req">*</span></label>
          <q-input for="br-name" v-model="editing.name" outlined dense maxlength="120" aria-label="Название" hide-bottom-space autofocus :error="err.field === 'name'" />
          <template v-if="editing.id">
            <div class="panelTitle" style="margin: 18px 0 8px">SKU бренда</div>
            <div class="miniWrap skuBox">
              <table class="miniTable">
                <thead><tr><th>SKU</th><th style="width: 140px">Код</th><th style="width: 200px"></th></tr></thead>
                <tbody>
                  <tr v-for="k in brandSkus" :key="k.id" :class="{ inactive: k.archived }">
                    <td class="mid">{{ k.name }}</td><td class="ident mid">{{ k.code || '—' }}</td>
                    <td class="actionCell">
                      <button type="button" class="tdBtn compact" :disabled="busy || k.archived" @click="editSku(k)">Изменить</button>
                      <button type="button" class="tdBtn compact" :disabled="busy" @click="toggleSku(k)">{{ k.archived ? 'Вернуть' : 'В архив' }}</button>
                    </td>
                  </tr>
                  <tr v-if="!brandSkus.length"><td colspan="3" class="muted">SKU нет. Добавьте их ниже или загрузите из Excel на странице брендов.</td></tr>
                </tbody>
              </table>
            </div>
            <div class="addRow" style="margin-top: 10px">
              <q-input v-model="sku.name" outlined dense maxlength="200" class="grow" placeholder="Название SKU, например «Нейроспан капс. 300 мг №30»" aria-label="Название SKU" hide-bottom-space :error="skuErr.field === 'name'" />
              <q-input v-model="sku.code" outlined dense maxlength="64" style="width: 140px" placeholder="Код" aria-label="Код SKU" hide-bottom-space :error="skuErr.field === 'code'" />
              <button type="button" class="tdBtn" :disabled="busy || !sku.name.trim()" @click="saveSku"><Icon :id="sku.id ? 'check' : 'plus'" :size="15" /><span>{{ sku.id ? 'Сохранить SKU' : 'Добавить' }}</span></button>
              <button v-if="sku.name || sku.code || sku.id" class="iconBtn" type="button" aria-label="Очистить строку" title="Очистить строку" @click="clearSku"><Icon id="x-close" :size="16" /></button>
            </div>
            <div v-if="skuErr.message" class="fieldError" role="alert">{{ skuErr.message }}</div>
          </template>
          <div v-if="editing.id" style="margin-top: 16px">
            <label class="archiveLine"><input v-model="editing.archived" type="checkbox" />
              <span><b>{{ editing.archived ? 'В архиве' : 'Перенести в архив' }}</b><small>{{ editing.archived ? 'Бренд не предлагается в новых версиях. Снимите флажок, чтобы вернуть его.' : 'Бренд перестанет предлагаться в новых версиях; существующие версии сохранятся.' }}</small></span></label>
          </div>
          <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
        </form>
        <div class="dlgFoot">
          <button v-close-popup class="tdBtn">{{ editing.id ? 'Закрыть' : 'Отмена' }}</button>
          <button class="tdBtn primary" :disabled="busy || !editing.name.trim()" @click="save">Сохранить</button>
        </div>
      </div>
    </q-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useQuasar } from 'quasar';
import { api, type ApiError } from '../api';
import { base, loadRef, announceTitle } from '../store';
import { useCommand } from '../command';
import { confirmAction } from '../confirm';
import { plural } from '../format';
import Icon from '../components/Icon.vue';

// Как «Типы кампаний» и «Аптечные сети»: «Новый бренд» в шапке, таблица без кнопок в строках, клик по строке — окно бренда.
interface Brand { id: string; name: string; archived: boolean; campaigns?: number; active?: number; skus?: number }
interface Sku { id: string; brand_id: string; brand: string; code: string | null; name: string; archived: boolean }
const $q = useQuasar();
const rows = ref<Brand[]>([]);
const editing = ref<{ id: string | null; name: string; archived: boolean } | null>(null);
const { err, busy, run, reset: resetErr } = useCommand();
// SKU бренда — в окне бренда, как юрлица в окне сети; добавление и правка — строкой под таблицей.
const skus = ref<Sku[]>([]);
const brandSkus = computed(() => skus.value.filter((k) => k.brand_id === editing.value?.id).sort((a, b) => Number(a.archived) - Number(b.archived) || a.name.localeCompare(b.name, 'ru')));
const sku = reactive<{ id: string | null; name: string; code: string }>({ id: null, name: '', code: '' });
const { err: skuErr, run: runSku, reset: resetSkuErr } = useCommand();
function clearSku() { sku.id = null; sku.name = ''; sku.code = ''; resetSkuErr(); }
function editSku(k: Sku) { sku.id = k.id; sku.name = k.name; sku.code = k.code ?? ''; resetSkuErr(); }
async function saveSku() {
  const body = { brand_id: editing.value!.id, name: sku.name, code: sku.code };
  const r = await runSku(() => (sku.id ? api.put(`${base()}/skus/${sku.id}`, body) : api.post(`${base()}/skus`, body)));
  if (!r) return;
  clearSku();
  await Promise.all([loadSkus(), load()]);
}
async function toggleSku(k: Sku) {
  const r = await runSku(() => api.put(`${base()}/skus/${k.id}`, { brand_id: k.brand_id, name: k.name, code: k.code ?? '', archived: !k.archived }));
  if (r) await Promise.all([loadSkus(), load()]);
}
async function loadSkus() { skus.value = (await api.get<{ items: Sku[] }>(`${base()}/skus`)).items; }
const uploading = ref(false);
const issues = ref<{ row: number; column: string; message: string }[]>([]);
const issuesTitle = ref('');
const fileInput = ref<HTMLInputElement | null>(null);
async function onFile(ev: Event) {
  const f = (ev.target as HTMLInputElement).files?.[0];
  (ev.target as HTMLInputElement).value = '';
  if (!f) return;
  uploading.value = true;
  issues.value = [];
  try {
    const form = new FormData();
    form.append('file', f);
    const r = await api.upload<{ added: number; updated: number }>(`${base()}/skus/import`, form);
    $q.notify({ type: 'positive', message: `SKU: добавлено ${r.data.added}, обновлено ${r.data.updated}` });
    await Promise.all([loadSkus(), load()]);
  } catch (x) {
    const e = x as ApiError;
    issuesTitle.value = e.message;
    issues.value = (e.details?.issues as typeof issues.value) ?? [{ row: 0, column: '', message: e.message }];
  } finally {
    uploading.value = false;
  }
}
const columns = [
  { name: 'name', label: 'Бренд', field: 'name', align: 'left' as const, sortable: true },
  { name: 'skus', label: 'SKU', field: 'skus', align: 'left' as const, sortable: true },
  { name: 'used', label: 'Кампаний', field: 'campaigns', align: 'left' as const, sortable: true },
];

function open(b: Brand | null) {
  resetErr();
  clearSku();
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
onMounted(() => { announceTitle('Бренды и SKU'); void load(); void loadSkus(); });
</script>

<style scoped>
.skuBox { max-height: 320px; overflow-y: auto; }
.miniTable td.mid { vertical-align: middle; }
</style>
