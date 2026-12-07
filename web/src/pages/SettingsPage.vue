<template>
  <div>
    <div class="pageHead">
      <div style="flex: 1">
        <div class="pageTitle">Настройки</div>
        <div class="note">Сравнение с прошлым годом, почтовый канал уведомлений и резервные копии — независимые разделы, у каждого своё сохранение.</div>
      </div>
    </div>
    <div class="tdTabs" role="tablist" aria-label="Разделы настроек" style="margin-bottom: 14px">
      <button v-for="t in TABS" :key="t.key" type="button" role="tab" :aria-selected="tab === t.key" :class="{ active: tab === t.key }" @click="tab = t.key">{{ t.label }}</button>
    </div>

    <div v-if="tab === 'highlights' && form" class="panel settingsPanel">
      <div class="panelTitle">Сравнение с прошлым годом</div>
      <div class="note" style="margin: 4px 0 12px">По каждому бренду в предложении условия сравниваются с фактом прошлого года. Бренд получает предупреждение, если:</div>
      <div class="ruleList">
        <div class="ruleRow">
          <span>инвестиции выросли больше чем на</span>
          <NumInput v-model="form.investment_growth_pct" :decimals="1" suffix="%" aria-label="Рост инвестиций больше чем на, %" :error="err.field === 'investment_growth_pct'" style="width: 110px" />
          <span class="pill amber">Рост инвестиций</span>
        </div>
        <div class="ruleRow">
          <span>план по обороту в прошлом году выполнен меньше чем на</span>
          <NumInput v-model="form.execution_below_pct" :decimals="1" suffix="%" aria-label="План прошлого года выполнен меньше чем на, %" :error="err.field === 'execution_below_pct'" style="width: 110px" />
          <span class="pill red">План прошлого не выполнен</span>
        </div>
        <label class="ruleRow">
          <input v-model="form.roi_below_prior" type="checkbox" />
          <span>оборот на 1 {{ cur.sign }} инвестиций (ROI) ниже, чем в прошлом году</span>
          <span class="pill amber">ROI ниже прошлого</span>
        </label>
      </div>
      <div class="note" style="margin-top: 12px">Предупреждения видят КАМ и согласующие. Отправить на согласование можно и с предупреждениями.</div>
      <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
      <div class="toolbar" style="margin-top: 14px"><button class="tdBtn primary" :disabled="busy" @click="save">Сохранить</button></div>
    </div>
    <MailSettings v-else-if="tab === 'mail'" />
    <BackupStatus v-else-if="tab === 'backup'" />
  </div>
</template>

<script setup lang="ts">
import { cur } from '../store';
import { onMounted, ref } from 'vue';
import { useQuasar } from 'quasar';
import { api } from '../api';
import { base, announceTitle } from '../store';
import { useCommand } from '../command';
import MailSettings from '../components/MailSettings.vue';
import NumInput from '../components/NumInput.vue';
import BackupStatus from '../components/BackupStatus.vue';

const TABS = [{ key: 'highlights', label: 'Сравнение с прошлым годом' }, { key: 'mail', label: 'Почта' }, { key: 'backup', label: 'Резервные копии' }] as const;
const tab = ref<(typeof TABS)[number]['key']>('highlights');

interface T { investment_growth_pct: number; execution_below_pct: number; roi_below_prior: boolean }
const $q = useQuasar();
const form = ref<T | null>(null);
const { err, busy, run } = useCommand();
async function save() {
  if (await run(() => api.put(`${base()}/settings/thresholds`, form.value))) $q.notify({ type: 'positive', message: 'Сохранено' });
}
onMounted(async () => { announceTitle('Настройки'); form.value = (await api.get<{ thresholds: T }>(`${base()}/settings`)).thresholds; });
</script>

<style scoped>
.settingsPanel { padding: 16px; max-width: 980px; }
.ruleList { display: grid; gap: 8px; }
.ruleRow { display: flex; align-items: center; gap: 10px; min-height: 30px; font-size: 12px; color: var(--text); flex-wrap: wrap; }
.ruleRow input[type=checkbox] { margin: 0; }
label.ruleRow { cursor: pointer; }
.checkLine { display: flex; align-items: flex-start; gap: 8px; font-size: 12px; line-height: 18px; color: var(--text); font-weight: 500; cursor: pointer; }
.checkLine input { margin: 2px 0 0; flex: none; }
.checkLine .muted { font-weight: 400; }
</style>
