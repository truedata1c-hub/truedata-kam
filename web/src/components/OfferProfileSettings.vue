<template>
  <!-- ТЗ v0.3: модель предложения задаётся на компанию; новая кампания запоминает её снимок, созданные кампании не меняются. -->
  <div v-if="form" class="panel settingsPanel">
    <div class="panelTitle">{{ tt('Структура условий') }}</div>
    <div class="note" style="margin: 4px 0 14px">{{ tt('Как КАМ заполняет версию предложения: по брендам или по SKU, в рублях или в упаковках, инвестиции суммой или процентом. Действует для новых кампаний; созданные кампании сохраняют структуру, с которой их завели.') }}</div>

    <div class="optGrid">
      <div>
        <div class="fieldLabel">{{ tt('Детализация предложения') }}</div>
        <label class="radioLine"><input v-model="form.rows" type="radio" value="BRAND" @change="onRows" /><span>{{ tt('Бренды') }}<small>{{ tt('Одна строка на бренд — как сейчас') }}</small></span></label>
        <label class="radioLine"><input v-model="form.rows" type="radio" value="SKU" /><span>SKU<small>{{ tt('Строки по SKU внутри бренда. SKU ведутся в «Брендах и SKU»') }}</small></span></label>
      </div>
      <div>
        <!-- Решение Сергея 16.12.2026: показатель один — оборот; настройка выбирает, в чём его вводят. -->
        <div class="fieldLabel">{{ tt('Оборот считаем в') }}</div>
        <label class="radioLine"><input v-model="form.volume" type="radio" value="MONEY" /><span>{{ tt('Деньгах, {sign}', { sign: cur.sign }) }}<small>{{ tt('КАМ вводит ожидаемый оборот') }}</small></span></label>
        <label class="radioLine" :class="{ off: form.rows !== 'SKU' }"><input v-model="form.volume" type="radio" value="QTY" :disabled="form.rows !== 'SKU'" />
          <span>{{ tt('Упаковках') }}<small>{{ form.rows !== 'SKU' ? tt('Только при детализации по SKU: цены заданы для SKU') : tt('Оборот в деньгах = упаковки × цена справочника цен') }}</small></span></label>
      </div>
      <div>
        <div class="fieldLabel">{{ tt('Инвестиции') }}</div>
        <label class="radioLine"><input v-model="form.invest" type="radio" value="MONEY" /><span>{{ tt('В {sign}', { sign: cur.sign }) }}<small>{{ tt('КАМ вводит сумму по периодам') }}</small></span></label>
        <label class="radioLine"><input v-model="form.invest" type="radio" value="PCT" /><span>{{ tt('Процент от оборота') }}<small>{{ tt('Один процент на строку; сумма считается') }}</small></span></label>
      </div>
    </div>

    <div v-if="form.volume === 'QTY' && !mainList" class="banner warn" style="margin-top: 12px">
      <Icon id="alert-triangle" :size="15" /><span>{{ tt('Для упаковок нужен основной справочник цен.') }} <button type="button" class="tdBtn compact" style="margin-left: 8px" @click="go('prices')">{{ tt('Открыть «Справочники цен»') }}</button></span>
    </div>
    <div v-else-if="form.volume === 'QTY'" class="note" style="margin-top: 12px">{{ tt('Новые кампании получат основной справочник «{mainList}»; КАМ может выбрать другой при создании кампании — согласующий увидит пометку.', { mainList: mainList }) }}</div>
    <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
    <div class="toolbar" style="margin-top: 14px"><button class="tdBtn primary" :disabled="busy || !changed" @click="save">{{ tt('Сохранить') }}</button></div>
  </div>
</template>

<script setup lang="ts">
import { tt } from '../i18n';
import { computed, onMounted, ref } from 'vue';
import { useQuasar } from 'quasar';
import { api } from '../api';
import { base, cur, go } from '../store';
import { useCommand } from '../command';
import type { OfferProfile, PriceListRef } from '../types';
import Icon from './Icon.vue';
import { useLocalMoney } from '../store';
// Ввод сумм — в валюте компании, даже если суммы показываются в евро (v0.10.0).
useLocalMoney();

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
    $q.notify({ type: 'positive', message: tt('Сохранено. Структура применится к новым кампаниям.') });
  }
}
onMounted(load);
</script>

<style scoped>
.settingsPanel { padding: 16px; }
.optGrid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px 24px; }
@media (max-width: 1100px) { .optGrid { grid-template-columns: 1fr; } }
</style>
