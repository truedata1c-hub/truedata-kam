<template>
  <!-- ТЗ v0.3: справочники цен — как в «Договорах»: несколько, один основной. Основной подставляется в новую кампанию,
       другой КАМ выбирает сам — согласующий видит пометку. Загрузка из Excel заменяет цены справочника целиком. -->
  <div>
    <div class="toolbar" style="margin-bottom: 10px">
      <div class="note" style="flex: 1">Цена фиксируется в каждой версии предложения — изменение справочника сохранённые версии не меняет.</div>
      <button class="tdBtn primary" @click="open(null)"><Icon id="plus" :size="15" /><span>Новый справочник</span></button>
    </div>
    <q-table class="tdTable" flat row-key="id" :rows="rows" :columns="columns" :pagination="{ rowsPerPage: 0 }" hide-pagination no-data-label="Справочников цен нет. Создайте справочник и загрузите в него цены из Excel."
             @row-click="(_: unknown, r: PriceList) => open(r)">
      <template #body-cell-name="p"><q-td :props="p"><span style="font-weight: 500">{{ p.row.name }}</span>
        <span v-if="p.row.is_main" class="pill purple" style="margin-left: 6px">основной</span>
        <span v-if="p.row.archived" class="pill red" style="margin-left: 6px">в архиве</span></q-td></template>
      <template #body-cell-items="p"><q-td :props="p">{{ p.row.items || '—' }}</q-td></template>
      <template #body-cell-campaigns="p"><q-td :props="p">{{ p.row.campaigns || '—' }}</q-td></template>
    </q-table>

    <q-dialog v-if="editing" :model-value="true" persistent @hide="editing = null">
      <div class="q-card tdDialog" :class="editing.id ? '' : 'narrow'">
        <div class="dlgHead"><div><div class="dlgTitle">{{ editing.id ? 'Справочник цен' : 'Новый справочник цен' }}</div>
          <div v-if="editing.id" class="dlgSub">{{ items.length }} {{ plural(items.length, 'цена', 'цены', 'цен') }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" aria-label="Закрыть"><Icon id="x-close" :size="18" /></button></div>
        <form class="dlgBody" @submit.prevent="save">
          <label class="fieldLabel" for="pl-name">Название<span class="req">*</span></label>
          <q-input for="pl-name" v-model="editing.name" outlined dense maxlength="120" aria-label="Название" hide-bottom-space :error="err.field === 'name'" placeholder="Например, Учётные цены 2027" />
          <template v-if="editing.id">
            <label class="archiveLine" style="margin-top: 14px"><input v-model="editing.is_main" type="checkbox" :disabled="editing.was_main || editing.archived" />
              <span><b>Основной справочник</b><small>{{ editing.was_main ? 'Подставляется в новые кампании. Чтобы снять отметку, отметьте основным другой справочник.' : 'Будет подставляться в новые кампании вместо текущего основного.' }}</small></span></label>
            <label class="archiveLine" style="margin-top: 8px"><input v-model="editing.archived" type="checkbox" :disabled="editing.was_main" />
              <span><b>{{ editing.archived ? 'В архиве' : 'Перенести в архив' }}</b><small>{{ editing.was_main ? 'Основной справочник нельзя перенести в архив.' : 'Справочник нельзя будет выбрать в новой кампании; кампании, где он выбран, сохранятся.' }}</small></span></label>

            <div class="toolbar" style="margin: 16px 0 8px">
              <div class="panelTitle" style="flex: 1">Цены</div>
              <button type="button" class="tdBtn" :disabled="uploading || editing.archived" @click="fileInput?.click()"><q-spinner v-if="uploading" size="14px" /><Icon v-else id="upload-01" :size="15" /><span>Загрузить из Excel</span>
                <q-tooltip max-width="320px">Столбцы: Код (или SKU) и Цена. Файл заменяет все цены справочника.</q-tooltip></button>
              <input ref="fileInput" type="file" accept=".xlsx" hidden @change="onFile" />
            </div>
            <div v-if="issues.length" class="banner error" style="margin-bottom: 10px">
              <Icon id="alert-triangle" :size="15" />
              <div><b>{{ issuesTitle }}</b>
                <div v-for="(i, n) in issues.slice(0, 10)" :key="n">{{ i.row ? `строка ${i.row}${i.column ? `, столбец ${i.column}` : ''}: ` : '' }}{{ i.message }}</div>
                <div v-if="issues.length > 10">…и ещё {{ issues.length - 10 }}</div></div>
            </div>
            <div class="miniWrap priceWrap">
              <table class="miniTable">
                <thead><tr><th>Бренд</th><th>SKU</th><th>Код</th><th class="num">Цена, {{ cur.sign }}</th></tr></thead>
                <tbody>
                  <tr v-for="i in items" :key="i.sku_id"><td>{{ i.brand }}</td><td>{{ i.name }}</td><td>{{ i.code || '—' }}</td><td class="num">{{ fmtPrice(i.price) }}</td></tr>
                  <tr v-if="!items.length"><td colspan="4" class="muted">Цен нет — загрузите их из Excel.</td></tr>
                </tbody>
              </table>
            </div>
          </template>
          <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
        </form>
        <div class="dlgFoot">
          <button v-close-popup class="tdBtn">{{ editing.id ? 'Закрыть' : 'Отмена' }}</button>
          <button class="tdBtn primary" :disabled="busy || !editing.name.trim() || !dirty" @click="save">Сохранить</button>
        </div>
      </div>
    </q-dialog>
  </div>
</template>

<script setup lang="ts">
import { intlLocale } from '../i18n';
import { computed, onMounted, ref } from 'vue';
import { useQuasar } from 'quasar';
import { api, type ApiError } from '../api';
import { base, cur } from '../store';
import { useCommand } from '../command';
import { confirmAction } from '../confirm';
import { plural } from '../format';
import Icon from './Icon.vue';

interface PriceList { id: string; name: string; is_main: boolean; archived: boolean; items: number; campaigns: number }
interface Item { sku_id: string; code: string | null; name: string; brand: string; price: number }
const $q = useQuasar();
const rows = ref<PriceList[]>([]);
const items = ref<Item[]>([]);
const editing = ref<{ id: string | null; name: string; is_main: boolean; was_main: boolean; archived: boolean; orig: string } | null>(null);
const { err, busy, run, reset: resetErr } = useCommand();
const uploading = ref(false);
const issues = ref<{ row: number; column: string; message: string }[]>([]);
const issuesTitle = ref('');
const fileInput = ref<HTMLInputElement | null>(null);
const columns = [
  { name: 'name', label: 'Справочник', field: 'name', align: 'left' as const, sortable: true },
  { name: 'items', label: 'Цен', field: 'items', align: 'left' as const, sortable: true },
  { name: 'campaigns', label: 'Кампаний', field: 'campaigns', align: 'left' as const, sortable: true },
];
const nf = new Intl.NumberFormat(intlLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtPrice = (v: number) => nf.format(v);
const snap = (e: NonNullable<typeof editing.value>) => JSON.stringify([e.name.trim(), e.is_main, e.archived]);
const dirty = computed(() => !!editing.value && (!editing.value.id || snap(editing.value) !== editing.value.orig));

async function open(p: PriceList | null) {
  resetErr();
  issues.value = [];
  items.value = [];
  const e = p ? { id: p.id, name: p.name, is_main: p.is_main, was_main: p.is_main, archived: p.archived, orig: '' } : { id: null, name: '', is_main: false, was_main: false, archived: false, orig: '' };
  e.orig = snap(e);
  editing.value = e;
  if (p) items.value = (await api.get<{ items: Item[] }>(`${base()}/price-lists/${p.id}/items`)).items;
}
async function load() { rows.value = (await api.get<{ items: PriceList[] }>(`${base()}/price-lists`)).items; }
async function save() {
  const e = editing.value!;
  const r0 = rows.value.find((x) => x.id === e.id);
  if (r0 && e.is_main && !r0.is_main) {
    const cur0 = rows.value.find((x) => x.is_main);
    if (!(await confirmAction({ title: `Сделать «${e.name}» основным справочником?`, lines: [
      `Он будет подставляться в новые кампании${cur0 ? ` вместо «${cur0.name}»` : ''}.`, 'Созданные кампании и сохранённые версии не изменятся.'], ok: 'Сделать основным' }))) return;
  }
  const body = { name: e.name, is_main: e.is_main, archived: e.archived };
  const r = await run(() => (e.id ? api.put<{ id: string }>(`${base()}/price-lists/${e.id}`, body) : api.post<{ id: string }>(`${base()}/price-lists`, body)));
  if (!r) return;
  $q.notify({ type: 'positive', message: 'Сохранено' });
  await load();
  // Новый справочник сразу открывается: следующий шаг — загрузить цены.
  const next = rows.value.find((x) => x.id === (e.id ?? r.data.id));
  if (!e.id && next) await open(next); else editing.value = null;
}
async function onFile(ev: Event) {
  const f = (ev.target as HTMLInputElement).files?.[0];
  (ev.target as HTMLInputElement).value = '';
  const e = editing.value;
  if (!f || !e?.id) return;
  if (items.value.length && !(await confirmAction({ title: 'Заменить цены справочника?', lines: [`Сейчас в справочнике ${items.value.length} ${plural(items.value.length, 'цена', 'цены', 'цен')}. Файл заменит их целиком.`, 'Сохранённые версии предложений не изменятся.'], ok: 'Заменить цены' }))) return;
  uploading.value = true;
  issues.value = [];
  try {
    const form = new FormData();
    form.append('file', f);
    const r = await api.upload<{ items: number }>(`${base()}/price-lists/${e.id}/import`, form);
    $q.notify({ type: 'positive', message: `Загружено цен: ${r.data.items}` });
    items.value = (await api.get<{ items: Item[] }>(`${base()}/price-lists/${e.id}/items`)).items;
    await load();
  } catch (x) {
    const er = x as ApiError;
    issuesTitle.value = er.message;
    issues.value = (er.details?.issues as typeof issues.value) ?? [{ row: 0, column: '', message: er.message }];
  } finally {
    uploading.value = false;
  }
}
onMounted(load);
</script>

<style scoped>
.priceWrap { max-height: 320px; overflow-y: auto; }
.priceWrap .num { text-align: right; font-variant-numeric: tabular-nums; }
</style>
