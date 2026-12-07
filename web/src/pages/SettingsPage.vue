<template>
  <div>
    <div class="pageHead">
      <div style="flex: 1">
        <div class="pageTitle">Настройки</div>
        <div class="note">Предупреждения в предложениях, почтовый канал уведомлений и резервные копии — независимые разделы, у каждого своё сохранение.</div>
      </div>
    </div>
    <div class="tdTabs" role="tablist" aria-label="Разделы настроек" style="margin-bottom: 14px">
      <button v-for="t in TABS" :key="t.key" type="button" role="tab" :aria-selected="tab === t.key" :class="{ active: tab === t.key }" @click="tab = t.key">{{ t.label }}</button>
    </div>

    <div v-if="tab === 'highlights' && form" class="panel settingsPanel">
      <div class="panelTitle">Предупреждения в предложении</div>
      <div class="note" style="margin: 4px 0 12px">Бренд в версии предложения помечается предупреждением, если условия заметно хуже прошлого периода. Предупреждения видят КАМ и согласующие; отправку на согласование они не запрещают.</div>
      <div class="thrGrid">
        <div>
          <label class="fieldLabel" for="st-growth">Рост инвестиций бренда к факту прошлого периода</label>
          <NumInput for="st-growth" v-model="form.investment_growth_pct" :decimals="1" suffix="%" aria-label="Порог роста инвестиций" :error="err.field === 'investment_growth_pct'" style="width: 140px" />
          <div class="fieldHint">Выше порога — предупреждение «Рост инвестиций».</div>
        </div>
        <div>
          <label class="fieldLabel" for="st-exec">Выполнение плана оборота прошлого периода ниже</label>
          <NumInput for="st-exec" v-model="form.execution_below_pct" :decimals="1" suffix="%" aria-label="Порог выполнения плана" :error="err.field === 'execution_below_pct'" style="width: 140px" />
          <div class="fieldHint">Ниже порога — предупреждение «План прошлого не выполнен».</div>
        </div>
      </div>
      <label class="checkLine" style="margin-top: 12px"><input v-model="form.roi_below_prior" type="checkbox" />
        <span>Предупреждать, если ROI ниже факта прошлого периода <span class="muted">— ожидаемый оборот на 1 {{ cur.sign }} инвестиций меньше фактического прошлого года</span></span></label>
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

const TABS = [{ key: 'highlights', label: 'Предупреждения' }, { key: 'mail', label: 'Почта' }, { key: 'backup', label: 'Резервные копии' }] as const;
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
.thrGrid { display: grid; grid-template-columns: repeat(2, minmax(0, 320px)); gap: 14px 24px; }
.checkLine { display: flex; align-items: flex-start; gap: 8px; font-size: 12px; line-height: 18px; color: var(--text); font-weight: 500; cursor: pointer; }
.checkLine input { margin: 2px 0 0; flex: none; }
.checkLine .muted { font-weight: 400; }
@media (max-width: 800px) { .thrGrid { grid-template-columns: 1fr; } }
</style>
