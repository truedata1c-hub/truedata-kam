<template>
  <!-- ТЗ v0.3: модель предложения задаётся на компанию; новая кампания запоминает её снимок, созданные кампании не меняются. -->
  <div v-if="form" class="panel settingsPanel">
    <div class="panelTitle">Структура условий</div>
    <div class="note" style="margin: 4px 0 14px">Как КАМ заполняет версию предложения: по брендам или по SKU, в рублях или в упаковках, инвестиции суммой или процентом. Действует для новых кампаний; созданные кампании сохраняют структуру, с которой их завели.</div>

    <div class="optGrid">
      <div>
        <div class="fieldLabel">Строки предложения</div>
        <label class="radioLine"><input v-model="form.rows" type="radio" value="BRAND" @change="onRows" /><span>Бренды<small>Одна строка на бренд — как сейчас</small></span></label>
        <label class="radioLine"><input v-model="form.rows" type="radio" value="SKU" /><span>SKU<small>Строки по SKU внутри бренда. Справочник — вкладка «SKU»</small></span></label>
      </div>
      <div>
        <div class="fieldLabel">Объём</div>
        <label class="radioLine"><input v-model="form.volume" type="radio" value="MONEY" /><span>Оборот в {{ cur.sign }}<small>КАМ вводит ожидаемый оборот</small></span></label>
        <label class="radioLine" :class="{ off: form.rows !== 'SKU' }"><input v-model="form.volume" type="radio" value="QTY" :disabled="form.rows !== 'SKU'" />
          <span>Упаковки<small>{{ form.rows !== 'SKU' ? 'Только при строках по SKU: цены заданы для SKU' : 'Оборот = упаковки × цена справочника цен' }}</small></span></label>
      </div>
      <div>
        <div class="fieldLabel">Инвестиции</div>
        <label class="radioLine"><input v-model="form.invest" type="radio" value="MONEY" /><span>В {{ cur.sign }}<small>КАМ вводит сумму по периодам</small></span></label>
        <label class="radioLine"><input v-model="form.invest" type="radio" value="PCT" /><span>Процент от оборота<small>Один процент на строку; сумма считается</small></span></label>
      </div>
    </div>

    <div v-if="form.volume === 'QTY' && !mainList" class="banner warn" style="margin-top: 12px">
      <Icon id="alert-triangle" :size="15" /><span>Для упаковок нужен основной справочник цен. Загрузите его на вкладке «Справочники цен».</span>
    </div>
    <div v-else-if="form.volume === 'QTY'" class="note" style="margin-top: 12px">Новые кампании получат основной справочник «{{ mainList }}»; КАМ может выбрать другой при создании кампании — согласующий увидит пометку.</div>
    <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
    <div class="toolbar" style="margin-top: 14px"><button class="tdBtn primary" :disabled="busy || !changed" @click="save">Сохранить</button></div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useQuasar } from 'quasar';
import { api } from '../api';
import { base, cur } from '../store';
import { useCommand } from '../command';
import type { OfferProfile, PriceListRef } from '../types';
import Icon from './Icon.vue';

const $q = useQuasar();
const form = ref<OfferProfile | null>(null);
const saved = ref<string>('');
const lists = ref<PriceListRef[]>([]);
const { err, busy, run } = useCommand();
const mainList = computed(() => lists.value.find((l) => l.is_main)?.name ?? null);
const changed = computed(() => JSON.stringify(form.value) !== saved.value);
// Бренды и упаковки несовместимы: при возврате к брендам объём — в деньгах.
function onRows() { if (form.value && form.value.rows === 'BRAND') form.value.volume = 'MONEY'; }
async function load() {
  const r = await api.get<{ profile: OfferProfile; price_lists: PriceListRef[] }>(`${base()}/offer-setup`);
  form.value = { ...r.profile };
  saved.value = JSON.stringify(r.profile);
  lists.value = r.price_lists;
}
async function save() {
  if (await run(() => api.put(`${base()}/settings/offer-profile`, form.value))) {
    saved.value = JSON.stringify(form.value);
    $q.notify({ type: 'positive', message: 'Сохранено. Структура применится к новым кампаниям.' });
  }
}
onMounted(load);
</script>

<style scoped>
.settingsPanel { padding: 16px; }
.optGrid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px 24px; }
.radioLine { display: flex; align-items: flex-start; gap: 8px; padding: 4px 0; cursor: pointer; font-size: 12px; color: var(--text); }
.radioLine input { margin-top: 1px; }
.radioLine small { display: block; color: var(--muted); font-size: 11px; line-height: 15px; }
.radioLine.off { color: var(--muted); cursor: default; }
@media (max-width: 1100px) { .optGrid { grid-template-columns: 1fr; } }
</style>
