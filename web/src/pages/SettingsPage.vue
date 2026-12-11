<template>
  <div>
    <div class="pageHead">
      <div style="flex: 1">
        <div class="pageTitle">Настройки</div>
        <div class="note">Разделы настроек независимы, у каждого своё сохранение. Модель предложения, SKU и справочники цен действуют для новых кампаний.</div>
      </div>
    </div>
    <div class="tdTabs" role="tablist" aria-label="Разделы настроек" style="margin-bottom: 14px">
      <button v-for="t in TABS" :key="t.key" type="button" role="tab" :aria-selected="tab === t.key" :class="{ active: tab === t.key }" @click="tab = t.key">{{ t.label }}</button>
    </div>

    <div v-if="tab === 'highlights' && form" class="panel settingsPanel">
      <div class="panelTitle">Сравнение с прошлым годом</div>
      <div class="note" style="margin: 4px 0 12px">По каждому бренду в предложении условия сравниваются с фактом прошлого года. Бренд получает предупреждение, если:</div>
      <div class="ruleList">
        <div v-for="r in RULES" :key="r.on" class="ruleRow" :class="{ off: !form[r.on] }">
          <input :id="`rule-${r.on}`" v-model="form[r.on]" type="checkbox" />
          <label :for="`rule-${r.on}`">{{ r.text }}</label>
          <NumInput v-model="form[r.pct]" :decimals="1" suffix="%" :disable="!form[r.on]" :aria-label="`${r.text}, %`" :error="err.field === r.pct" style="width: 110px" />
          <span class="pill" :class="r.tone">{{ r.pill }}</span>
        </div>
      </div>
      <div class="note" style="margin-top: 8px">Порог ROI 0 % — предупреждение при любом снижении. Выключенное правило не проверяется.</div>
      <div class="note" style="margin-top: 12px">Предупреждения видят КАМ и согласующие. Отправить на согласование можно и с предупреждениями.</div>
      <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
      <div class="toolbar" style="margin-top: 14px"><button class="tdBtn primary" :disabled="busy" @click="save">Сохранить</button></div>
    </div>
    <OfferProfileSettings v-else-if="tab === 'offer'" />
    <SkuSettings v-else-if="tab === 'skus'" />
    <PriceListSettings v-else-if="tab === 'prices'" />
    <MailSettings v-else-if="tab === 'mail'" />
    <BackupStatus v-else-if="tab === 'backup'" />
  </div>
</template>

<script setup lang="ts">
import { cur } from '../store';
import { computed, onMounted, ref } from 'vue';
import type { Thresholds } from '../types';
import { useQuasar } from 'quasar';
import { api } from '../api';
import { base, announceTitle } from '../store';
import { useCommand } from '../command';
import MailSettings from '../components/MailSettings.vue';
import NumInput from '../components/NumInput.vue';
import BackupStatus from '../components/BackupStatus.vue';
import OfferProfileSettings from '../components/OfferProfileSettings.vue';
import SkuSettings from '../components/SkuSettings.vue';
import PriceListSettings from '../components/PriceListSettings.vue';

// ТЗ v0.3: модель предложения, SKU и справочники цен — настройки компании для администратора, без переписывания ядра.
const TABS = [{ key: 'highlights', label: 'Сравнение с прошлым годом' }, { key: 'offer', label: 'Модель предложения' }, { key: 'skus', label: 'SKU' },
  { key: 'prices', label: 'Справочники цен' }, { key: 'mail', label: 'Почта' }, { key: 'backup', label: 'Резервные копии' }] as const;
const tab = ref<(typeof TABS)[number]['key']>('highlights');

type T = Thresholds;
type OnKey = 'investment_growth_on' | 'execution_below_on' | 'roi_below_prior';
type PctKey = 'investment_growth_pct' | 'execution_below_pct' | 'roi_drop_pct';
const RULES = computed<{ on: OnKey; pct: PctKey; text: string; pill: string; tone: string }[]>(() => [
  { on: 'investment_growth_on', pct: 'investment_growth_pct', text: 'инвестиции выросли больше чем на', pill: 'Рост инвестиций', tone: 'amber' },
  { on: 'execution_below_on', pct: 'execution_below_pct', text: 'план по обороту в прошлом году выполнен меньше чем на', pill: 'План прошлого не выполнен', tone: 'red' },
  { on: 'roi_below_prior', pct: 'roi_drop_pct', text: `оборот на 1 ${cur.value.sign} инвестиций (ROI) снизился больше чем на`, pill: 'ROI ниже прошлого', tone: 'amber' },
]);
const $q = useQuasar();
const form = ref<T | null>(null);
const { err, busy, run } = useCommand();
async function save() {
  if (await run(() => api.put(`${base()}/settings/thresholds`, form.value))) $q.notify({ type: 'positive', message: 'Сохранено' });
}
onMounted(async () => { announceTitle('Настройки'); form.value = (await api.get<{ thresholds: T }>(`${base()}/settings`)).thresholds; });
</script>

<style scoped>
.settingsPanel { padding: 16px; }
.ruleList { display: grid; gap: 8px; }
.ruleRow { display: flex; align-items: center; gap: 10px; min-height: 30px; font-size: 12px; color: var(--text); flex-wrap: wrap; }
.ruleRow input[type=checkbox] { margin: 0; }
.ruleRow label { cursor: pointer; }
.ruleRow.off label { color: var(--muted); }
.ruleRow.off .pill { opacity: .45; }
.checkLine { display: flex; align-items: flex-start; gap: 8px; font-size: 12px; line-height: 18px; color: var(--text); font-weight: 500; cursor: pointer; }
.checkLine input { margin: 2px 0 0; flex: none; }
.checkLine .muted { font-weight: 400; }
</style>
