<template>
  <div>
    <div class="pageHead">
      <div style="flex: 1">
        <div class="pageTitle">{{ tt('Бренды и SKU') }}</div>
        <div class="note">{{ tt('Бренды — строки предложения и область бренд-менеджера. SKU — позиции внутри бренда: используются, если в «Настройки → Структура условий» выбраны строки по SKU, и в данных прошлого года по SKU.') }}</div>
      </div>
      <!-- ТЗ v0.3 (решение Сергея 11.12.2026): SKU — данные, а не настройка; живут рядом с брендами, как юрлица рядом с сетями. -->
      <button v-if="!mdm" class="tdBtn" :disabled="uploading" @click="fileInput?.click()"><q-spinner v-if="uploading" size="14px" /><Icon v-else id="upload-01" :size="15" /><span>{{ tt('Загрузить SKU из Excel') }}</span>
        <q-tooltip max-width="320px">{{ tt('Столбцы: Бренд, SKU, Код. Новые SKU добавятся, найденные по коду (или по бренду и названию) обновятся, остальные не меняются.') }}</q-tooltip></button>
      <input ref="fileInput" type="file" accept=".xlsx" hidden @change="onFile" />
      <button v-if="!mdm" class="tdBtn primary" @click="open(null)"><Icon id="plus" :size="15" /><span>{{ tt('Новый бренд') }}</span></button>
    </div>
    <!-- Компания с MDM (решение Сергея 12.12.2026, ТЗ §14): бренды и SKU только из MDM, в модуле — просмотр. -->
    <div v-if="mdm" class="banner" style="margin-bottom: 12px"><Icon id="info-circle" :size="15" />
      <div>{{ tt('Бренды и SKU ведутся в MDM, обновлены {p0}. Изменения вносятся в MDM и после выпуска справочника приходят сюда при проверке подключения или ночью. Права бренд-менеджеров и справочники цен настраиваются в модуле.', { p0: fmtTime(mdm.synced_at) }) }}</div></div>
    <div v-if="issues.length" class="banner error" style="margin-bottom: 12px">
      <Icon id="alert-triangle" :size="15" />
      <div><b>{{ issuesTitle }}</b>
        <div v-for="(i, n) in issues.slice(0, 15)" :key="n">{{ i.row ? tt('строка {row}{p0}: ', { row: i.row, p0: i.column ? tt(', столбец {column}', { column: i.column }) : '' }) : '' }}{{ i.message }}</div>
        <div v-if="issues.length > 15">{{ tt('…и ещё {p0}', { p0: issues.length - 15 }) }}</div></div>
    </div>
    <q-table class="tdTable" flat row-key="id" :rows="rows" :columns="columns" :pagination="{ rowsPerPage: 0 }" hide-pagination :no-data-label="tt('Брендов нет')" @row-click="(_: unknown, r: Brand) => open(r)">
      <template #body-cell-name="p"><q-td :props="p"><span style="font-weight: 500">{{ p.row.name }}</span><span v-if="p.row.archived" class="pill red" style="margin-left: 6px">{{ tt('в архиве') }}</span></q-td></template>
      <template #body-cell-skus="p"><q-td :props="p">{{ p.row.skus || '—' }}</q-td></template>
      <template #body-cell-used="p"><q-td :props="p">
        <template v-if="p.row.campaigns">{{ p.row.campaigns }}<span class="cellSub" style="display: inline; margin-left: 6px">{{ p.row.active ? tt('в работе {active}', { active: p.row.active }) : tt('все завершены') }}</span></template>
        <span v-else class="muted">{{ tt('не используется') }}</span>
      </q-td></template>
    </q-table>

    <q-dialog v-if="editing" :model-value="true" persistent @hide="editing = null">
      <div class="q-card tdDialog" :class="editing.id ? 'wide' : 'narrow'">
        <div class="dlgHead"><div><div class="dlgTitle">{{ editing.id ? tt('Бренд') : tt('Новый бренд') }}</div><div v-if="mdm" class="dlgSub">{{ tt('Из MDM — только просмотр') }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button></div>
        <form class="dlgBody" @submit.prevent="mdm ? undefined : save()">
          <label class="fieldLabel" for="br-name">{{ tt('Название') }}<span v-if="!mdm" class="req">*</span></label>
          <q-input for="br-name" v-model="editing.name" outlined dense maxlength="120" :aria-label="tt('Название')" hide-bottom-space :autofocus="!mdm" :readonly="!!mdm" :error="err.field === 'name'" />
          <template v-if="editing.id">
            <div class="panelTitle" style="margin: 18px 0 8px">{{ tt('SKU бренда') }}</div>
            <div class="miniWrap skuBox">
              <table class="miniTable">
                <thead><tr><th>SKU</th><th style="width: 140px">{{ tt('Код') }}</th><th v-if="!mdm" style="width: 200px"></th></tr></thead>
                <tbody>
                  <tr v-for="k in brandSkus" :key="k.id" :class="{ inactive: k.archived }">
                    <td class="mid">{{ k.name }}</td><td class="ident mid">{{ k.code || '—' }}</td>
                    <td v-if="!mdm" class="actionCell">
                      <button type="button" class="tdBtn compact" :disabled="busy || k.archived" @click="editSku(k)">{{ tt('Изменить') }}</button>
                      <button type="button" class="tdBtn compact" :disabled="busy" @click="toggleSku(k)">{{ k.archived ? tt('Вернуть') : tt('В архив') }}</button>
                    </td>
                  </tr>
                  <tr v-if="!brandSkus.length"><td :colspan="mdm ? 2 : 3" class="muted">{{ mdm ? tt('В MDM у бренда нет SKU.') : tt('SKU нет. Добавьте их ниже или загрузите из Excel на странице брендов.') }}</td></tr>
                </tbody>
              </table>
            </div>
            <div v-if="!mdm" class="addRow" style="margin-top: 10px">
              <q-input v-model="sku.name" outlined dense maxlength="200" class="grow" :placeholder="tt('Название SKU, например «Нейроспан капс. 300 мг №30»')" :aria-label="tt('Название SKU')" hide-bottom-space :error="skuErr.field === 'name'" />
              <q-input v-model="sku.code" outlined dense maxlength="64" style="width: 140px" :placeholder="tt('Код')" :aria-label="tt('Код SKU')" hide-bottom-space :error="skuErr.field === 'code'" />
              <button type="button" class="tdBtn" :disabled="busy || !sku.name.trim()" @click="saveSku"><Icon :id="sku.id ? 'check' : 'plus'" :size="15" /><span>{{ sku.id ? tt('Сохранить SKU') : tt('Добавить') }}</span></button>
              <button v-if="sku.name || sku.code || sku.id" class="iconBtn" type="button" :aria-label="tt('Очистить строку')" :title="tt('Очистить строку')" @click="clearSku"><Icon id="x-close" :size="16" /></button>
            </div>
            <div v-if="skuErr.message" class="fieldError" role="alert">{{ skuErr.message }}</div>
          </template>
          <div v-if="editing.id && !mdm" style="margin-top: 16px">
            <label class="archiveLine"><input v-model="editing.archived" type="checkbox" />
              <span><b>{{ editing.archived ? tt('В архиве') : tt('Перенести в архив') }}</b><small>{{ editing.archived ? tt('Бренд не предлагается в новых версиях. Снимите флажок, чтобы вернуть его.') : tt('Бренд перестанет предлагаться в новых версиях; существующие версии сохранятся.') }}</small></span></label>
          </div>
          <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
        </form>
        <div class="dlgFoot">
          <button v-close-popup class="tdBtn">{{ editing.id ? tt('Закрыть') : tt('Отмена') }}</button>
          <button v-if="!mdm" class="tdBtn primary" :disabled="busy || !editing.name.trim()" @click="save">{{ tt('Сохранить') }}</button>
        </div>
      </div>
    </q-dialog>
  </div>
</template>

<script setup lang="ts">
import { tt } from '../i18n';
import { computed, onMounted, reactive, ref } from 'vue';
import { useQuasar } from 'quasar';
import { api, type ApiError } from '../api';
import { base, loadRef, announceTitle } from '../store';
import { useCommand } from '../command';
import { confirmAction } from '../confirm';
import { plural, fmtTime } from '../format';
import Icon from '../components/Icon.vue';

// Как «Типы кампаний» и «Аптечные сети»: «Новый бренд» в шапке, таблица без кнопок в строках, клик по строке — окно бренда.
interface Brand { id: string; name: string; archived: boolean; campaigns?: number; active?: number; skus?: number }
interface Sku { id: string; brand_id: string; brand: string; code: string | null; name: string; archived: boolean }
const $q = useQuasar();
const rows = ref<Brand[]>([]);
const mdm = ref<{ synced_at: string } | null>(null);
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
    $q.notify({ type: 'positive', message: tt('SKU: добавлено {added}, обновлено {updated}', { added: r.data.added, updated: r.data.updated }) });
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
  { name: 'name', label: tt('Бренд'), field: 'name', align: 'left' as const, sortable: true },
  { name: 'skus', label: 'SKU', field: 'skus', align: 'left' as const, sortable: true },
  { name: 'used', label: tt('Кампаний'), field: 'campaigns', align: 'left' as const, sortable: true },
];

function open(b: Brand | null) {
  resetErr();
  clearSku();
  editing.value = b ? { id: b.id, name: b.name, archived: b.archived } : { id: null, name: '', archived: false };
}
async function load() {
  const r = await api.get<{ items: Brand[]; mdm: { synced_at: string } | null }>(`${base()}/brands`);
  rows.value = r.items; mdm.value = r.mdm ?? null;
}
async function save() {
  const e = editing.value!;
  const b0 = rows.value.find((x) => x.id === e.id);
  if (b0 && e.archived && !b0.archived && b0.active) {
    const lines = [tt('Бренд перестанет предлагаться в новых версиях предложения.'), tt('Он есть в {active} {p0} в работе — их версии сохранятся.', { active: b0.active, p0: plural(b0.active, 'кампании', 'кампаниях', 'кампаниях') })];
    if (!(await confirmAction({ title: tt('Перенести бренд «{name}» в архив?', { name: b0.name }), lines, ok: tt('Перенести в архив'), danger: true }))) return;
  }
  const body = { name: e.name, archived: e.archived };
  if (await run(() => (e.id ? api.put(`${base()}/brands/${e.id}`, body) : api.post(`${base()}/brands`, body)))) {
    editing.value = null;
    $q.notify({ type: 'positive', message: tt('Сохранено') });
    await load();
    void loadRef();
  }
}
onMounted(() => { announceTitle(tt('Бренды и SKU')); void load(); void loadSkus(); });
</script>

<style scoped>
.skuBox { max-height: 320px; overflow-y: auto; }
.miniTable td.mid { vertical-align: middle; }
</style>
