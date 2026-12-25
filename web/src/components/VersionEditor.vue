<template>
  <q-dialog :model-value="true" persistent maximized transition-show="fade" transition-hide="fade" @hide="emit('close')">
    <div class="q-card editorCard">
      <div class="dlgHead">
        <div>
          <div class="dlgTitle">{{ tt('Новая версия предложения · {title}', { title: title }) }}</div>
          <div class="dlgSub">{{ tt('Инвестиции и ожидаемый оборот по брендам и периодам, {sign}. {p0}', { sign: cur.sign, p0: draft?.base_number ? tt('Основа — версия {base_number}; после сохранения версию нельзя изменить.', { base_number: draft.base_number }) : tt('После сохранения версию нельзя изменить.') }) }}</div>
        </div>
        <div class="spacer" />
        <button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button>
      </div>

      <div v-if="!draft" class="dlgBody"><q-spinner size="24px" /></div>
      <div v-else class="dlgBody editorBody">
        <div class="kpiGrid" style="grid-template-columns: repeat(4, minmax(0, 1fr))">
          <div class="kpi"><div class="kpiLabel">{{ tt('Инвестиции') }}</div><div class="kpiValue">{{ fmtShort(totals.investment) }}</div><div class="kpiSub">{{ priorSub('investment') }}</div></div>
          <div class="kpi"><div class="kpiLabel">{{ tt('Ожидаемый оборот') }}</div><div class="kpiValue">{{ fmtShort(totals.turnover) }}</div><div class="kpiSub">{{ priorSub('turnover') }}</div></div>
          <div class="kpi"><div class="kpiLabel">{{ tt('ROI (оборот на 1 {sign} инвестиций)', { sign: cur.sign }) }}</div><div class="kpiValue">{{ fmtRoi(roi(totals)) }}</div><div class="kpiSub">{{ priorTotal?.fact_roi ? tt('факт {prior_label}: {p0}', { prior_label: draft.prior_label, p0: fmtRoi(priorTotal.fact_roi) }) : tt('нет факта прошлого периода') }}</div></div>
          <div class="kpi"><div class="kpiLabel">{{ tt('Брендов в разбивке') }}</div><div class="kpiValue">{{ filledBrands }}</div><div class="kpiSub">{{ tt('бренды без сумм не сохраняются') }}</div></div>
        </div>

        <div class="toolbar" style="margin: 14px 0 10px">
          <div class="tdTabs" role="tablist" :aria-label="tt('Показатель')">
            <button role="tab" :class="{ active: metric === 'investment' }" @click="metric = 'investment'">{{ tt('Инвестиции, {sign}', { sign: cur.sign }) }}</button>
            <button role="tab" :class="{ active: metric === 'turnover' }" @click="metric = 'turnover'">{{ tt('Ожидаемый оборот, {sign}', { sign: cur.sign }) }}</button>
          </div>
          <TdSelect v-model="addBrand" :options="brandOptions" :placeholder="tt('Добавить бренд')" :aria-label="tt('Добавить бренд')" style="width: 220px" @update:model-value="onAddBrand" />
          <button class="tdBtn" @click="openSpread"><Icon id="layers-three-01" :size="15" /><span>{{ tt('Распределить итог') }}</span>
            <q-tooltip max-width="300px">{{ tt('Ввести общую сумму за период — система разложит её по брендам и периодам. Потом цифры можно поправить.') }}</q-tooltip></button>
          <div class="spacer" />
          <a class="tdBtn" :href="templateUrl" download><Icon id="download-01" :size="15" /><span>{{ tt('Шаблон Excel') }}</span></a>
          <button class="tdBtn" :disabled="parsing" @click="fileInput?.click()"><q-spinner v-if="parsing" size="14px" /><Icon v-else id="upload-01" :size="15" /><span>{{ tt('Загрузить из Excel') }}</span></button>
          <input ref="fileInput" type="file" accept=".xlsx" hidden @change="onFile" />
        </div>
        <div class="fieldHint" style="margin: -4px 0 8px">{{ tt('Можно вставить блок ячеек из Excel (Cmd+V) в любую ячейку таблицы — значения разложатся вправо и вниз.') }}</div>
        <div v-if="draft?.archived_brands.length" class="banner info" style="margin-bottom: 10px">
          <Icon id="info-circle" :size="15" />
          <span><b>{{ tt('Не подставлены бренды в архиве:') }}</b> {{ draft.archived_brands.map((b) => b.name).join(', ') }}.
            <template v-if="draft.archived_brands.some((b) => b.from_version)">{{ tt('{p0} в версии {base_number} — в новой версии {p1} не будет.', { p0: draft.archived_brands.length === 1 ? tt('Он был') : tt('Они были'), base_number: draft.base_number, p1: draft.archived_brands.length === 1 ? tt('его') : tt('их') }) }}</template>
            {{ tt('Если бренд нужен, его возвращает из архива администратор в справочнике «Бренды».') }}</span>
        </div>
        <div v-if="issues.length" class="banner error" style="margin-bottom: 10px">
          <Icon id="alert-triangle" :size="15" />
          <div><b>{{ tt('В файле есть ошибки — значения из этих ячеек не загружены:') }}</b>
            <div v-for="(i, n) in issues.slice(0, 8)" :key="n">{{ i.row ? tt('строка {row}{p0}: ', { row: i.row, p0: i.column ? tt(', столбец {column}', { column: i.column }) : '' }) : '' }}{{ i.message }}</div>
            <div v-if="issues.length > 8">{{ tt('…и ещё {p0}', { p0: issues.length - 8 }) }}</div></div>
        </div>

        <div class="miniWrap gridWrap">
          <table class="miniTable grid">
            <thead>
              <tr>
                <th class="sticky">{{ tt('Бренд') }}</th>
                <th v-for="p in draft.periods" :key="p.key" class="num">{{ p.label }}</th>
                <th class="num">{{ tt('Итого') }}</th>
                <th class="num">{{ tt('Факт {p0}', { p0: draft.prior_label || tt('прошлого') }) }}</th>
                <th>{{ tt('Комментарий к бренду') }}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <tr v-for="(b, ri) in rows" :key="b.id">
                <td class="sticky"><b>{{ b.name }}</b>
                  <!-- Предупреждения с расшифровкой цифрами в подсказке: насколько и относительно какого порога -->
                  <div v-if="highlightsOf(b.id).length" class="cellSub warnText">
                    <template v-for="(h, hi) in highlightsOf(b.id)" :key="h.code"><span v-if="hi"> · </span><span class="hl" tabindex="0">{{ h.label }}<q-tooltip max-width="320px">{{ h.detail }}</q-tooltip></span></template>
                  </div></td>
                <td v-for="(p, ci) in draft.periods" :key="p.key" class="cellIn">
                  <input :value="values[key(b.id, p.key)]?.[metric] ?? ''" inputmode="decimal" :aria-label="`${b.name}, ${p.label}`" :data-cell="`${b.id}|${ci}`"
                         @input="(e) => setVal(b.id, p.key, regroupInput(e.target as HTMLInputElement))" @blur="tidy(b.id, p.key)" @paste="(e) => onPaste(e, ri, ci)" />
                </td>
                <td class="num"><b>{{ fmtNum(rowTotal(b.id)[metric]) }}</b></td>
                <td class="num muted">{{ fmtNum(priorOf(b.id)) }}</td>
                <td class="noteIn"><input v-model="notes[b.id]" maxlength="1000" placeholder="—" :aria-label="tt('Комментарий: {name}', { name: b.name })" /></td>
                <td class="actionCell"><button class="iconBtn" :aria-label="tt('Убрать {name}', { name: b.name })" @click="removeRow(b.id)"><Icon id="trash-01" :size="15" /></button></td>
              </tr>
              <tr v-if="!rows.length"><td :colspan="draft.periods.length + 5" class="muted">{{ tt('Добавьте бренды кнопкой «Добавить бренд» или загрузите шаблон Excel.') }}</td></tr>
            </tbody>
            <tfoot v-if="rows.length">
              <tr>
                <td class="sticky"><b>{{ tt('Итого') }}</b></td>
                <td v-for="p in draft.periods" :key="p.key" class="num"><b>{{ fmtNum(colTotal(p.key)) }}</b></td>
                <td class="num"><b>{{ fmtNum(totals[metric]) }}</b></td>
                <td class="num muted">{{ fmtNum(priorTotal ? (metric === 'investment' ? priorTotal.fact_investment : priorTotal.fact_turnover) : null) }}</td>
                <td colspan="2" />
              </tr>
            </tfoot>
          </table>
        </div>

        <div class="formGrid" style="margin-top: 16px">
          <!-- ТЗ v0.3: чьё предложение — признак версии; ответ сети тоже можно отправить на согласование -->
          <div class="full">
            <label class="fieldLabel">{{ tt('Чьё предложение') }}<span class="req" aria-hidden="true">*</span></label>
            <div class="radioGroup">
              <label class="radioLine"><input v-model="side" type="radio" value="OUR" /><span>{{ tt('Наше предложение') }}</span></label>
              <label class="radioLine"><input v-model="side" type="radio" value="NETWORK" /><span>{{ tt('Ответ сети') }}<small>{{ tt('Цифры сети, которые вы вносите; согласующий увидит пометку «Согласуется ответ сети»') }}</small></span></label>
            </div>
          </div>
          <div class="full">
            <label class="fieldLabel" for="ve-just">{{ tt('Обоснование') }}<span class="req" aria-hidden="true">*</span></label>
            <q-input for="ve-just" v-model="justification" type="textarea" autogrow outlined dense maxlength="5000" :aria-label="tt('Обоснование')" aria-required="true" hide-bottom-space
                     :error="err.field === 'justification'" :placeholder="tt('Почему такие условия и как они соотносятся с результатами прошлого периода')" />
            <!-- Обоснование обязательно и пишется заново в каждой версии: скопированное из прошлой не перечитывали (решение Сергея 09.12.2026).
                 Прошлое обоснование — справкой под полем. -->
            <JustFacts :campaign-id="campaignId" :goal="goal" @insert="(t) => (justification = justification.trim() ? `${justification.trim()}\n${t}` : t)" />
            <div v-if="draft?.base_number && draft.justification" class="prevJust">
              <span class="prevJustLabel">{{ tt('Обоснование версии {base_number}:', { base_number: draft.base_number }) }}</span> {{ draft.justification }}
            </div>
            <div class="fieldHint">{{ tt('Согласующий увидит его рядом со сравнением с прошлым годом. После сохранения версию, вместе с обоснованием, изменить нельзя.') }}</div>
          </div>
          <div>
            <label class="fieldLabel" for="ve-comment">{{ tt('Комментарий к изменениям') }} <span class="muted">{{ tt('(необязательно)') }}</span></label>
            <q-input for="ve-comment" v-model="comment" outlined dense maxlength="2000" :aria-label="tt('Комментарий к изменениям')" hide-bottom-space :placeholder="tt('Например, учли встречное предложение сети')" />
            <div class="fieldHint">{{ tt('Почему версия изменилась. Сами изменения сумм, ROI и брендов система посчитает и покажет в таблице версий.') }}</div>
          </div>
          <div>
            <label class="fieldLabel">{{ tt('Документы версии') }}</label>
            <div v-if="docs.length" class="checkList" style="max-height: 140px">
              <label v-for="d in docs" :key="d.id"><input v-model="docIds" type="checkbox" :value="d.id" /><span style="flex: 1">{{ d.file_name }}</span><span class="sub">{{ DOC_KIND[d.kind] }}</span></label>
            </div>
            <div v-else class="fieldHint">{{ tt('В кампании пока нет документов — их можно загрузить в карточке.') }}</div>
          </div>
        </div>
        <div v-if="err.message && err.code !== 'APPROVAL_RESET_CONFIRM'" class="formError" role="alert">{{ err.message }}</div>
      </div>

      <div class="dlgFoot">
        <span class="note">{{ tt('Итог: {p0} инвестиций · {p1} оборота', { p0: fmtRub(totals.investment), p1: fmtRub(totals.turnover) }) }}</span>
        <div class="spacer" />
        <button v-close-popup class="tdBtn">{{ tt('Отмена') }}</button>
        <button class="tdBtn primary" :disabled="busy || !filledBrands || !justification.trim()" :title="!justification.trim() ? tt('Заполните обоснование') : undefined" @click="save()"><q-spinner v-if="busy" size="14px" /><span>{{ tt('Сохранить версию {p0}', { p0: (draft?.base_number ?? 0) + 1 }) }}</span></button>
      </div>
    </div>

    <!-- «Распределить итог»: общая сумма → бренды и периоды; дальше КАМ правит цифры в таблице -->
    <q-dialog v-if="resetAsk" :model-value="true" @hide="resetAsk = null">
      <div class="q-card tdDialog narrow">
        <div class="dlgHead"><div><div class="dlgTitle">{{ tt('Сбросить согласование?') }}</div>
          <div class="dlgSub">{{ tt('Изменения требуют повторного согласования версии {approved_number}', { approved_number: resetAsk.approved_number }) }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button></div>
        <div class="dlgBody">
          <p><b>{{ tt('Что изменится:') }}</b> {{ resetAsk.changes }}.</p>
          <p><b>{{ tt('Почему:') }}</b> {{ resetAsk.issues.join('; ') }}.</p>
          <p>{{ tt('Если сохранить версию, кампания вернётся на этап «Переговоры с сетью», а согласующие получат уведомление. Новую версию нужно будет отправить на согласование заново.') }}</p>
        </div>
        <div class="dlgFoot"><button v-close-popup class="tdBtn">{{ tt('Вернуться к правке') }}</button><button class="tdBtn primary" :disabled="busy" @click="save(true)">{{ tt('Сохранить и сбросить согласование') }}</button></div>
      </div>
    </q-dialog>
    <q-dialog v-if="spreadOpen" :model-value="true" @hide="spreadOpen = false">
      <div class="q-card tdDialog narrow">
        <div class="dlgHead"><div><div class="dlgTitle">{{ tt('Распределить итог') }}</div>
          <div class="dlgSub">{{ tt('Общая сумма за период раскладывается по брендам и периодам. Цифры этих брендов в таблице заменятся; потом их можно поправить.') }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button></div>
        <div class="dlgBody">
          <div class="formGrid">
            <div class="full"><label class="fieldLabel">{{ tt('Инвестиции за период') }}</label><NumInput v-model="spread.investment" :decimals="0" :suffix="cur.sign" :aria-label="tt('Инвестиции за период')" /></div>
            <div class="full"><label class="fieldLabel">{{ tt('Ожидаемый оборот за период') }}</label><NumInput v-model="spread.turnover" :decimals="0" :suffix="cur.sign" :aria-label="tt('Ожидаемый оборот за период')" /></div>
            <div class="full">
              <label class="fieldLabel">{{ tt('Как распределить') }}</label>
              <label class="radioLine"><input v-model="spread.basis" type="radio" value="prior" :disabled="!spreadHasPrior" />
                <span>{{ tt('Пропорционально факту {p0}', { p0: draft?.prior_label || tt('прошлого года') }) }}<small>{{ spreadHasPrior ? spreadPriorNote : tt('По этим брендам нет факта прошлого года') }}</small></span></label>
              <label class="radioLine"><input v-model="spread.basis" type="radio" value="even" /><span>{{ tt('Поровну') }}<small>{{ tt('Одинаково по брендам и периодам') }}</small></span></label>
            </div>
            <!-- Новые бренды (без факта прошлого года) при раскладке «по факту» не трогаются: их бюджет — отдельное решение КАМа -->
            <div v-if="spread.basis === 'prior' && spreadNew.length" class="full banner" :class="spreadNewEmpty ? 'warn' : 'info'">
              <Icon :id="spreadNewEmpty ? 'alert-triangle' : 'info-circle'" :size="15" />
              <span v-if="spreadNewEmpty"><b>{{ tt('Цифры новых брендов не введены:') }}</b> {{ tt('{p0} — без факта {prior_label} {p1}. Введите их в таблице, затем распределите итог.', { p0: spreadNew.map((b) => b.name).join(', '), prior_label: draft?.prior_label, p1: spreadNew.length === 1 ? tt('он останется пустым') : tt('они останутся пустыми') }) }}</span>
              <span v-else><b>{{ tt('Новые бренды без факта {prior_label}:', { prior_label: draft?.prior_label }) }}</b> {{ tt('{p0} — {p1} цифры не меняются (сейчас {fixedText}).', { p0: spreadNew.map((b) => b.name).join(', '), p1: spreadNew.length === 1 ? tt('его') : tt('их'), fixedText: fixedText }) }}</span>
            </div>
            <div class="full note">
              <template v-if="spread.basis === 'prior'">{{ tt('По {spreadOld} {p0} с фактом {prior_label} распределится: {restText}.', { spreadOld: spreadOld.length, p0: plural(spreadOld.length, 'бренду', 'брендам', 'брендам'), prior_label: draft?.prior_label, restText: restText }) }}</template>
              <template v-else>{{ tt('Бренды: {p0}.', { p0: spreadBrands.map((b) => b.name).join(', ') || '—' }) }}</template>
              {{ tt('Пустое поле — этот показатель не меняется.') }}</div>
          </div>
          <div v-if="spreadErr" class="formError" role="alert">{{ spreadErr }}</div>
        </div>
        <div class="dlgFoot"><button v-close-popup class="tdBtn">{{ tt('Отмена') }}</button><button class="tdBtn primary" @click="applySpread">{{ tt('Распределить') }}</button></div>
      </div>
    </q-dialog>
  </q-dialog>
</template>

<script setup lang="ts">
import { intlLocale, tt } from '../i18n';
import { cur } from '../store';
import { computed, nextTick, onMounted, reactive, ref } from 'vue';
import { useBackToClose } from '../backClose';
import { api } from '../api';
import { base, state } from '../store';
import { useCommand } from '../command';
import { DOC_KIND, explainHighlights, fmtRoi, fmtRub, fmtShort, groupNumberText, HIGHLIGHT, moneyText, plural, regroupInput, roiOfMoney, tidyMoneyText } from '../format';
import type { Doc, Draft, Money, PriorView } from '../types';
import JustFacts from './JustFacts.vue';
import Icon from './Icon.vue';
import TdSelect from './TdSelect.vue';
import NumInput from './NumInput.vue';
import { useLocalMoney } from '../store';
// Ввод сумм — в валюте компании, даже если суммы показываются в евро (v0.10.0).
useLocalMoney();

const props = defineProps<{ campaignId: string; etag: string; title: string; documents: Doc[]; goal?: string | null }>();
const emit = defineEmits<{ close: []; saved: [number: number, info: { stage: string; tolerance: { within: boolean; reason: string } | null }] }>();
// Редактор во весь экран: «Назад» в браузере закрывает его, как «Отмена», и оставляет в кампании.
useBackToClose(ref(true), () => emit('close'));
const { err, busy, run } = useCommand();
type Metric = 'investment' | 'turnover';
const metric = ref<Metric>('investment');
const draft = ref<Draft | null>(null);
const rows = ref<{ id: string; name: string }[]>([]);
const values = reactive<Record<string, { investment: string; turnover: string }>>({});
const notes = reactive<Record<string, string>>({});
const justification = ref('');
const comment = ref('');
const side = ref<'OUR' | 'NETWORK'>('OUR');
const docIds = ref<string[]>([]);
const addBrand = ref<string | null>(null);
const issues = ref<{ row: number; column: string; message: string }[]>([]);
const parsing = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);

const key = (b: string, p: string) => `${b}|${p}`;
const docs = computed(() => props.documents.filter((d) => !d.archived_at));
const templateUrl = computed(() => api.url(`${base()}/campaigns/${props.campaignId}/versions/template.xlsx`));
const brandName = (id: string) => state.ref?.brands.find((b) => b.id === id)?.name ?? tt('Бренд');
const brandOptions = computed(() => (state.ref?.brands ?? []).filter((b) => !rows.value.some((r) => r.id === b.id)).map((b) => ({ label: b.name, value: b.id })));

/** Число из поля ввода: пробелы и запятая допускаются; пустое — ноль; иначе NaN. */
const parseNum = (s: string | undefined) => {
  const t = (s ?? '').replace(/[\s ₽₸€$]/g, '').replace(',', '.');
  return t === '' ? 0 : Number(t);
};
const nf = new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 2 });
const fmtNum = (v: number | null | undefined) => (v === null || v === undefined || Number.isNaN(v) ? '—' : nf.format(v));
const roi = (m: Money) => roiOfMoney(m.investment, m.turnover);

function rowTotal(b: string): Money {
  return (draft.value?.periods ?? []).reduce((a, p) => ({ investment: a.investment + (parseNum(values[key(b, p.key)]?.investment) || 0), turnover: a.turnover + (parseNum(values[key(b, p.key)]?.turnover) || 0) }), { investment: 0, turnover: 0 });
}
const colTotal = (p: string) => rows.value.reduce((a, b) => a + (parseNum(values[key(b.id, p)]?.[metric.value]) || 0), 0);
const totals = computed<Money>(() => rows.value.reduce((a, b) => { const t = rowTotal(b.id); return { investment: a.investment + t.investment, turnover: a.turnover + t.turnover }; }, { investment: 0, turnover: 0 }));
const filledBrands = computed(() => rows.value.filter((b) => { const t = rowTotal(b.id); return t.investment > 0 || t.turnover > 0; }).length);
const prior = (b: string): PriorView | null => draft.value?.prior[b] ?? null;
const priorOf = (b: string) => { const p = prior(b); return p ? (metric.value === 'investment' ? p.fact_investment : p.fact_turnover) : null; };
const priorTotal = computed<PriorView | null>(() => {
  const ps = rows.value.map((b) => prior(b.id)).filter((p): p is PriorView => Boolean(p));
  if (!ps.length) return null;
  const fi = ps.reduce((a, p) => a + (p.fact_investment ?? 0), 0);
  const ft = ps.reduce((a, p) => a + (p.fact_turnover ?? 0), 0);
  return { plan_investment: null, plan_turnover: null, fact_investment: fi, fact_turnover: ft, plan_roi: null, fact_roi: fi ? ft / fi : null, execution_pct: null };
});
function priorSub(m: Metric) {
  const p = priorTotal.value;
  const base = p ? (m === 'investment' ? p.fact_investment : p.fact_turnover) : null;
  if (!base) return tt('нет факта прошлого периода');
  const d = ((totals.value[m] - base) / base) * 100;
  return tt('{p0}{p1} % к факту {prior_label}', { p0: d > 0 ? '+' : '', p1: d.toLocaleString(intlLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }), prior_label: draft.value?.prior_label });
}
// Те же правила, что у согласующего, — чтобы КАМ видел их до отправки; цифры — в подсказке.
const highlightsOf = (b: string) => explainHighlights(rowTotal(b), prior(b), draft.value!.thresholds, draft.value?.prior_label ?? '');

// «Распределить итог» -----------------------------------------------------------------
const spreadOpen = ref(false);
const spreadErr = ref('');
const spread = reactive<{ investment: number | null; turnover: number | null; basis: 'prior' | 'even' }>({ investment: null, turnover: null, basis: 'prior' });
// Бренды для раскладки: строки таблицы; если таблица пуста — бренды с фактом прошлого года.
const spreadBrands = computed(() => (rows.value.length ? rows.value : Object.keys(draft.value?.prior ?? {}).map((id) => ({ id, name: brandName(id) }))));
const spreadHasPrior = computed(() => spreadBrands.value.some((b) => (prior(b.id)?.fact_investment ?? 0) > 0 || (prior(b.id)?.fact_turnover ?? 0) > 0));
// Новый бренд — без факта прошлого года ни по инвестициям, ни по обороту.
const hasFact = (id: string) => (prior(id)?.fact_investment ?? 0) > 0 || (prior(id)?.fact_turnover ?? 0) > 0;
const spreadNew = computed(() => spreadBrands.value.filter((b) => !hasFact(b.id)));
const spreadOld = computed(() => spreadBrands.value.filter((b) => hasFact(b.id)));
// Цифры брендов без факта по показателю — остаются как есть и вычитаются из общей суммы.
const fixedSum = (m: Metric) => spreadBrands.value.filter((b) => !((m === 'investment' ? prior(b.id)?.fact_investment : prior(b.id)?.fact_turnover) ?? 0))
  .reduce((a, b) => a + rowTotal(b.id)[m], 0);
const spreadNewEmpty = computed(() => spreadNew.value.every((b) => !rowTotal(b.id).investment && !rowTotal(b.id).turnover));
const fixedText = computed(() => tt('инвестиции {p0}, оборот {p1}', { p0: fmtShort(fixedSum('investment')), p1: fmtShort(fixedSum('turnover')) }));
const restText = computed(() => [
  spread.investment ? tt('инвестиции {p0}', { p0: fmtShort(spread.investment - fixedSum('investment')) }) : '',
  spread.turnover ? tt('оборот {p0}', { p0: fmtShort(spread.turnover - fixedSum('turnover')) }) : '',
].filter(Boolean).join(', ') || '—');
const spreadPriorNote = computed(() => draft.value?.prior_periods ? tt('по брендам и периодам — как в прошлом году') : tt('по брендам; по периодам — поровну'));
function openSpread() {
  spreadErr.value = '';
  spread.investment = totals.value.investment || null;
  spread.turnover = totals.value.turnover || null;
  spread.basis = spreadHasPrior.value ? 'prior' : 'even';
  spreadOpen.value = true;
}
/** Разложить сумму по весам целыми рублями; остаток от округления — в самую крупную долю, чтобы итог совпал до рубля. */
function split(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, w) => a + w, 0);
  const w = sum > 0 ? weights : weights.map(() => 1);
  const ws = w.reduce((a, x) => a + x, 0);
  const parts = w.map((x) => Math.floor((total * x) / ws));
  const rest = Math.round(total - parts.reduce((a, x) => a + x, 0));
  const big = w.indexOf(Math.max(...w));
  parts[big] = (parts[big] ?? 0) + rest;
  return parts;
}
function applySpread() {
  const periods = draft.value!.periods;
  const brands = spreadBrands.value;
  if (!brands.length) { spreadErr.value = tt('Нет брендов для раскладки. Добавьте бренды кнопкой «Добавить бренд».'); return; }
  if (!spread.investment && !spread.turnover) { spreadErr.value = tt('Укажите инвестиции или оборот за период.'); return; }
  // «По факту»: бренды без факта по показателю сохраняют свои цифры, остаток делится между брендами с фактом.
  for (const m of ['investment', 'turnover'] as const) {
    const total = spread[m];
    if (!total || spread.basis !== 'prior') continue;
    const rest = total - fixedSum(m);
    if (rest < 0) { spreadErr.value = tt('Цифры новых брендов ({p0} {p1}) больше общей суммы. Увеличьте сумму или уменьшите цифры новых брендов.', { p0: m === 'investment' ? tt('инвестиции') : tt('оборот'), p1: fmtShort(fixedSum(m)) }); return; }
  }
  for (const b of brands) ensureRow(b.id);
  for (const m of ['investment', 'turnover'] as const) {
    const total = spread[m];
    if (!total) continue;
    const factOf = (id: string) => (m === 'investment' ? prior(id)?.fact_investment : prior(id)?.fact_turnover) ?? 0;
    const target = spread.basis === 'prior' ? brands.filter((b) => factOf(b.id) > 0) : brands;
    const amount = spread.basis === 'prior' ? total - fixedSum(m) : total;
    // Вес бренда — факт прошлого года по показателю; вес периода внутри бренда — факт квартала или поровну.
    const byBrand = split(amount, target.map((b) => (spread.basis === 'prior' ? factOf(b.id) : 1)));
    target.forEach((b, i) => {
      const pp = draft.value!.prior_periods?.[b.id];
      const periodW = periods.map((p) => (spread.basis === 'prior' && pp ? pp[p.key]?.[m] ?? 0 : 1));
      const byPeriod = split(byBrand[i] ?? 0, periodW);
      periods.forEach((p, j) => {
        const k = key(b.id, p.key);
        values[k] = { ...(values[k] ?? { investment: '', turnover: '' }), [m]: byPeriod[j] ? moneyText(byPeriod[j]!) : '' };
      });
    });
  }
  spreadOpen.value = false;
}

// При выходе из ячейки число приводится к виду денег: «200 000,00» → «200 000», «200 000,5» → «200 000,50».
function tidy(b: string, p: string) {
  const v = values[key(b, p)]?.[metric.value];
  if (v) setVal(b, p, tidyMoneyText(v));
}

// Строки брендов всегда по алфавиту: добавленный бренд встаёт на своё место, а не в конец.
function ensureRow(id: string) {
  if (rows.value.some((r) => r.id === id)) return;
  const row = { id, name: brandName(id) };
  const at = rows.value.findIndex((r) => r.name.localeCompare(row.name, 'ru') > 0);
  if (at < 0) rows.value.push(row); else rows.value.splice(at, 0, row);
}
function setVal(b: string, p: string, v: string) {
  const k = key(b, p);
  values[k] = { ...(values[k] ?? { investment: '', turnover: '' }), [metric.value]: v };
}
function onAddBrand(id: unknown) {
  addBrand.value = null;
  if (typeof id !== 'string') return;
  ensureRow(id);
  // Курсор — в первую ячейку добавленного бренда: строка могла встать в середину таблицы.
  void nextTick(() => {
    const el = document.querySelector<HTMLInputElement>(`input[data-cell="${id}|0"]`);
    el?.scrollIntoView({ block: 'nearest' });
    el?.focus();
  });
}
function removeRow(id: string) {
  rows.value = rows.value.filter((r) => r.id !== id);
  for (const p of draft.value?.periods ?? []) delete values[key(id, p.key)];
  delete notes[id];
}
function fill(cells: { brand_id: string; period_key: string; investment: number; turnover: number }[]) {
  for (const c of cells) {
    ensureRow(c.brand_id);
    values[key(c.brand_id, c.period_key)] = { investment: c.investment ? moneyText(c.investment) : '', turnover: c.turnover ? moneyText(c.turnover) : '' };
  }
}
// Вставка блока из Excel: строки — бренды вниз от текущей, столбцы — периоды вправо.
function onPaste(e: ClipboardEvent, ri: number, ci: number) {
  const text = e.clipboardData?.getData('text/plain') ?? '';
  if (!/[\t\n]/.test(text.trim())) return;
  e.preventDefault();
  const lines = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((l) => l.split('\t'));
  const periods = draft.value!.periods;
  lines.forEach((cols, dr) => {
    const row = rows.value[ri + dr];
    if (!row) return;
    cols.forEach((v, dc) => { const p = periods[ci + dc]; if (p) setVal(row.id, p.key, tidyMoneyText(groupNumberText(v.trim()))); });
  });
}

async function onFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  (e.target as HTMLInputElement).value = '';
  if (!f) return;
  parsing.value = true;
  issues.value = [];
  try {
    const form = new FormData();
    form.append('file', f);
    const r = await api.upload<{ cells: Draft['cells']; issues: typeof issues.value }>(`${base()}/campaigns/${props.campaignId}/versions/parse`, form);
    issues.value = r.data.issues;
    if (r.data.cells.length) {
      // Файл заменяет разбивку целиком: бренды из файла, остальные убираются.
      rows.value = [];
      for (const k of Object.keys(values)) delete values[k];
      fill(r.data.cells);
    }
  } catch (x) {
    issues.value = [{ row: 0, column: '', message: (x as Error).message }];
  } finally {
    parsing.value = false;
  }
}

/** Версия больше допусков согласования: сервер просит подтвердить сброс (APPROVAL_RESET_CONFIRM). */
const resetAsk = ref<{ issues: string[]; changes: string; approved_number: number } | null>(null);
async function save(confirmReset = false) {
  const cells: Draft['cells'] = [];
  for (const b of rows.value) {
    for (const p of draft.value!.periods) {
      const v = values[key(b.id, p.key)];
      const inv = parseNum(v?.investment);
      const turn = parseNum(v?.turnover);
      if (Number.isNaN(inv) || Number.isNaN(turn)) { err.message = tt('{name}, {label}: введите число.', { name: b.name, label: p.label }); return; }
      if (inv || turn) cells.push({ brand_id: b.id, period_key: p.key, investment: inv, turnover: turn });
    }
  }
  const brand_notes = Object.fromEntries(Object.entries(notes).filter(([id, n]) => n?.trim() && cells.some((c) => c.brand_id === id)));
  const r = await run(() => api.post<{ number: number; stage: string; tolerance: { within: boolean; reason: string } | null }>(`${base()}/campaigns/${props.campaignId}/versions`,
    { cells, side: side.value, justification: justification.value, comment: comment.value, brand_notes, document_ids: docIds.value, confirm_reset: confirmReset || undefined }, props.etag));
  if (r) { resetAsk.value = null; emit('saved', r.data.number, { stage: r.data.stage, tolerance: r.data.tolerance ?? null }); return; }
  if (err.code === 'APPROVAL_RESET_CONFIRM') resetAsk.value = err.details as unknown as NonNullable<typeof resetAsk.value>;
}

onMounted(async () => {
  const d = await api.get<Draft>(`${base()}/campaigns/${props.campaignId}/versions/draft`);
  draft.value = d;
  justification.value = '';
  fill(d.cells);
  // Новая кампания: строки брендов, по которым у сети был прошлый период.
  if (!d.cells.length) for (const id of Object.keys(d.prior)) ensureRow(id);
  rows.value.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
});
</script>

<style scoped>
.editorCard { display: flex; flex-direction: column; background: #fff; }
.editorBody { flex: 1; overflow-y: auto; max-width: 1400px; width: 100%; margin: 0 auto; }
.gridWrap { overflow-x: auto; }
.grid th, .grid td { white-space: nowrap; }
.grid .num { text-align: right; font-variant-numeric: tabular-nums; }
.grid .sticky { position: sticky; left: 0; background: #fff; z-index: 1; min-width: 160px; white-space: normal; }
.grid thead .sticky { background: var(--subtle); }
.grid tfoot td { background: var(--surface); border-top: 1px solid var(--line); }
.cellIn input, .noteIn input { width: 112px; height: 28px; border: 1px solid var(--control); border-radius: 6px; padding: 0 8px; font: inherit; text-align: right; font-variant-numeric: tabular-nums; }
.noteIn input { width: 200px; text-align: left; }
.cellIn input:focus, .noteIn input:focus { outline: none; border-color: var(--purple); }
.warnText { color: var(--amber-text); }
.hl { text-decoration: underline dotted; text-underline-offset: 3px; cursor: help; }
.hl:focus-visible { outline: none; background: var(--amber-soft); border-radius: 3px; }
.dlgFoot { border-top: 1px solid var(--line); }
.prevJust { margin-top: 6px; padding: 8px 10px; border-radius: 6px; background: var(--subtle); color: var(--muted); font-size: 12px; line-height: 18px; white-space: pre-wrap; max-height: 90px; overflow-y: auto; }
.prevJustLabel { color: var(--text); font-weight: 500; }
</style>
