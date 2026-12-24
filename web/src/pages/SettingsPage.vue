<template>
  <div>
    <div class="pageHead">
      <div style="flex: 1">
        <div class="pageTitle">{{ tt('Настройки') }}</div>
        <div class="note">{{ tt('Разделы настроек независимы, у каждого своё сохранение. Структура условий действует для новых кампаний.') }}</div>
      </div>
    </div>
    <div class="tdTabs" role="tablist" :aria-label="tt('Разделы настроек')" style="margin-bottom: 14px">
      <button v-for="t in TABS" :key="t.key" type="button" role="tab" :aria-selected="tab === t.key" :class="{ active: tab === t.key }" @click="tab = t.key">{{ t.label }}</button>
    </div>

    <div v-if="tab === 'highlights' && form" class="panel settingsPanel">
      <div class="panelTitle">{{ tt('Сравнение с прошлым годом') }}</div>
      <div class="note" style="margin: 4px 0 12px">{{ tt('По каждому бренду в предложении условия сравниваются с фактом прошлого года. Бренд получает предупреждение, если:') }}</div>
      <div class="ruleList">
        <div v-for="r in RULES" :key="r.on" class="ruleRow" :class="{ off: !form[r.on] }">
          <input :id="`rule-${r.on}`" v-model="form[r.on]" type="checkbox" />
          <label :for="`rule-${r.on}`">{{ r.text }}</label>
          <NumInput v-model="form[r.pct]" :decimals="1" suffix="%" :disable="!form[r.on]" :aria-label="`${r.text}, %`" :error="err.field === r.pct" style="width: 110px" />
          <span class="pill" :class="r.tone">{{ r.pill }}</span>
        </div>
      </div>
      <div class="note" style="margin-top: 8px">{{ tt('Порог ROI 0 % — предупреждение при любом снижении. Выключенное правило не проверяется.') }}</div>
      <div class="note" style="margin-top: 12px">{{ tt('Предупреждения видят КАМ и согласующие. Отправить на согласование можно и с предупреждениями.') }}</div>
      <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
      <div class="toolbar" style="margin-top: 14px"><button class="tdBtn primary" :disabled="busy" @click="save">{{ tt('Сохранить') }}</button></div>
    </div>
    <OfferProfileSettings v-else-if="tab === 'offer'" />
    <MailSettings v-else-if="tab === 'mail'" />
    <BackupStatus v-else-if="tab === 'backup'" />
    <div v-else-if="tab === 'eur'" class="panel settingsPanel">
      <div class="panelTitle">{{ tt('Бюджетный курс евро') }}</div>
      <div class="note" style="margin: 4px 0 12px">{{ tt('Условия с сетями ведутся в {sign}. Чтобы смотреть суммы и итоги в евро, задайте курс по годам: сумма кампании пересчитывается по курсу года начала периода условий, аналитика — по курсу выбранного года. Переключатель «{sign} | €» — в шапке модуля.', { sign: cur.local }) }}</div>
      <table class="rateTable">
        <thead><tr><th>{{ tt('Год') }}</th><th>{{ tt('{sign} за 1 €', { sign: cur.local }) }}</th><th /></tr></thead>
        <tbody>
          <tr v-for="(r, i) in rates" :key="i">
            <td><q-input v-model.number="r.year" outlined dense hide-bottom-space maxlength="4" inputmode="numeric" :aria-label="tt('Год')" :error="err.field === `rates.${r.year}`" style="width: 90px" /></td>
            <td><NumInput v-model="r.rate" :decimals="4" :aria-label="tt('Курс на {year}', { year: r.year ?? '' })" :error="err.field === `rates.${r.year}`" style="width: 140px" /></td>
            <td><button class="tdBtn compact danger" type="button" :aria-label="tt('Удалить')" @click="rates.splice(i, 1)"><Icon id="trash-01" :size="14" /></button></td>
          </tr>
          <tr v-if="!rates.length"><td colspan="3" class="muted">{{ tt('Курс не задан — суммы показываются только в {sign}.', { sign: cur.local }) }}</td></tr>
        </tbody>
      </table>
      <div class="addRow"><button class="tdBtn compact" type="button" @click="addRate"><Icon id="plus" :size="14" />{{ tt('Добавить год') }}</button></div>
      <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
      <div class="toolbar" style="margin-top: 14px"><button class="tdBtn primary" :disabled="busy" @click="saveRates">{{ tt('Сохранить') }}</button></div>
    </div>
    <div v-else-if="tab === 'planning' && plan" class="panel settingsPanel">
      <div class="panelTitle">{{ tt('Планирование') }}</div>
      <div class="note" style="margin: 4px 0 12px">{{ tt('Страница, где КАМ до переговоров сравнивает свои сети: оборот, инвестиции, отдача, пробелы в портфеле. Это необязательный шаг: кампанию можно создать и без него. При выключении данные сохраняются, пункт меню скрывается.') }}</div>
      <div class="ruleList">
        <div class="ruleRow"><input id="plan-on" v-model="plan.enabled" type="checkbox" /><label for="plan-on">{{ tt('Показывать «Планирование» в меню') }}</label></div>
        <div class="ruleRow" :class="{ off: !plan.enabled }"><span>{{ tt('Подсказывать, если доля сети в инвестициях и её доля в обороте расходятся на') }}</span>
          <NumInput v-model="plan.imbalance_pct" :decimals="1" suffix="%" :disable="!plan.enabled" :aria-label="tt('Порог расхождения, %')" :error="err.field === 'imbalance_pct'" style="width: 110px" /></div>
      </div>
      <div class="note" style="margin-top: 8px">{{ tt('Порог невыполнения плана — тот же, что во вкладке «Сравнение с прошлым годом».') }}</div>
      <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
      <div class="toolbar" style="margin-top: 14px"><button class="tdBtn primary" :disabled="busy" @click="savePlan">{{ tt('Сохранить') }}</button></div>
    </div>
    <div v-else-if="tab === 'language'" class="panel settingsPanel">
      <div class="panelTitle">{{ tt('Язык модуля') }}</div>
      <div class="note" style="margin: 4px 0 12px">{{ tt('Язык интерфейса, писем и файлов Excel для всех сотрудников компании. Названия сетей, брендов и комментарии не переводятся.') }}</div>
      <div class="ruleList">
        <label v-for="l in LANGS" :key="l.value" class="ruleRow">
          <input v-model="lang" type="radio" name="lang" :value="l.value" />
          <span>{{ l.label }}</span>
        </label>
      </div>
      <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
      <div class="toolbar" style="margin-top: 14px"><button class="tdBtn primary" :disabled="busy || lang === savedLang" @click="saveLang">{{ tt('Сохранить') }}</button></div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { tt } from '../i18n';
import { cur } from '../store';
import { computed, onMounted, ref } from 'vue';
import type { Thresholds } from '../types';
import { useQuasar } from 'quasar';
import { api } from '../api';
import { base, announceTitle, refreshMe, company, loadRef } from '../store';
import Icon from '../components/Icon.vue';
import { useCommand } from '../command';
import MailSettings from '../components/MailSettings.vue';
import NumInput from '../components/NumInput.vue';
import BackupStatus from '../components/BackupStatus.vue';
import OfferProfileSettings from '../components/OfferProfileSettings.vue';

// ТЗ v0.3: модель предложения, SKU и справочники цен — настройки компании для администратора, без переписывания ядра.
// «Настройки» — только поведение модуля; SKU и справочники цен — данные, они в меню рядом с брендами (решение Сергея 11.12.2026).
const ALL_TABS = [{ key: 'highlights', label: tt('Сравнение с прошлым годом') }, { key: 'offer', label: tt('Структура условий') }, { key: 'planning', label: tt('Планирование') }, { key: 'eur', label: tt('Курс евро') }, { key: 'mail', label: tt('Почта') }, { key: 'backup', label: tt('Резервные копии') }, { key: 'language', label: tt('Язык') }] as const;
// Курс евро — только у компаний, которые ведут суммы не в евро (v0.10.0).
const TABS = computed(() => ALL_TABS.filter((t) => t.key !== 'eur' || company.value?.currency !== 'EUR'));
// Язык — по названию на самом языке, чтобы его нашёл тот, кто не читает текущий.
const LANGS = [{ value: 'ru', label: 'Русский' }, { value: 'en', label: 'English' }] as const;
const lang = ref<'ru' | 'en'>('ru');
const savedLang = ref<'ru' | 'en'>('ru');
const tab = ref<(typeof ALL_TABS)[number]['key']>('highlights');
const rates = ref<{ year: number | null; rate: number | null }[]>([]);
function addRate() {
  const last = Math.max(new Date().getFullYear(), ...rates.value.map((r) => r.year ?? 0));
  rates.value.push({ year: rates.value.length ? last + 1 : last, rate: null });
}
async function saveRates() {
  const body = Object.fromEntries(rates.value.filter((r) => r.year).map((r) => [String(r.year), r.rate]));
  if (!(await run(() => api.put(`${base()}/settings/eur-rates`, { rates: body })))) return;
  $q.notify({ type: 'positive', message: tt('Сохранено') });
  await loadRef();
}

type T = Thresholds;
type OnKey = 'investment_growth_on' | 'execution_below_on' | 'roi_below_prior';
type PctKey = 'investment_growth_pct' | 'execution_below_pct' | 'roi_drop_pct';
const RULES = computed<{ on: OnKey; pct: PctKey; text: string; pill: string; tone: string }[]>(() => [
  { on: 'investment_growth_on', pct: 'investment_growth_pct', text: tt('инвестиции выросли больше чем на'), pill: tt('Рост инвестиций'), tone: 'amber' },
  { on: 'execution_below_on', pct: 'execution_below_pct', text: tt('план по обороту в прошлом году выполнен меньше чем на'), pill: tt('План прошлого не выполнен'), tone: 'red' },
  { on: 'roi_below_prior', pct: 'roi_drop_pct', text: tt('оборот на 1 {sign} инвестиций (ROI) снизился больше чем на', { sign: cur.value.sign }), pill: tt('ROI ниже прошлого'), tone: 'amber' },
]);
const $q = useQuasar();
const form = ref<T | null>(null);
const { err, busy, run } = useCommand();
async function save() {
  if (await run(() => api.put(`${base()}/settings/thresholds`, form.value))) $q.notify({ type: 'positive', message: tt('Сохранено') });
}
const plan = ref<{ enabled: boolean; imbalance_pct: number | null } | null>(null);
async function savePlan() {
  if (!(await run(() => api.put(`${base()}/settings/planning`, plan.value)))) return;
  $q.notify({ type: 'positive', message: tt('Сохранено') });
  await loadRef(); // пункт меню появляется и исчезает сразу
}
async function saveLang() {
  if (!(await run(() => api.put(`${base()}/settings/locale`, { locale: lang.value })))) return;
  savedLang.value = lang.value;
  // Страница перезагружается на новом языке; остальным сотрудникам язык сменится при следующем открытии.
  await refreshMe();
}
onMounted(async () => {
  announceTitle(tt('Настройки'));
  const r = await api.get<{ thresholds: T; locale: 'ru' | 'en'; eur_rates?: Record<string, number>; planning: { enabled: boolean; imbalance_pct: number } }>(`${base()}/settings`);
  form.value = r.thresholds;
  plan.value = r.planning;
  rates.value = Object.entries(r.eur_rates ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([y, v]) => ({ year: Number(y), rate: v }));
  lang.value = savedLang.value = r.locale ?? 'ru';
});
</script>

<style scoped>
.settingsPanel { padding: 16px; }
.ruleList { display: grid; gap: 8px; }
.rateTable { border-collapse: collapse; font-size: 12px; }
.rateTable th { text-align: left; color: var(--muted); font-weight: 500; padding: 0 12px 6px 0; }
.rateTable td { padding: 3px 12px 3px 0; }
.rateTable .num { text-align: right; }
.ruleRow { display: flex; align-items: center; gap: 10px; min-height: 30px; font-size: 12px; color: var(--text); flex-wrap: wrap; }
.ruleRow input[type=checkbox] { margin: 0; }
.ruleRow label { cursor: pointer; }
.ruleRow.off label { color: var(--muted); }
.ruleRow.off .pill { opacity: .45; }
.checkLine { display: flex; align-items: flex-start; gap: 8px; font-size: 12px; line-height: 18px; color: var(--text); font-weight: 500; cursor: pointer; }
.checkLine input { margin: 2px 0 0; flex: none; }
.checkLine .muted { font-weight: 400; }
</style>
