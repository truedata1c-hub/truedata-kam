<template>
  <!-- Редактор версии для профиля, отличного от «бренд в деньгах» (ТЗ v0.3): строки по SKU или брендам,
       объём в упаковках или деньгах, инвестиции в % от оборота или в деньгах. Оборот и инвестиции считаются так же, как на сервере. -->
  <q-dialog :model-value="true" persistent maximized transition-show="fade" transition-hide="fade" @hide="emit('close')">
    <div class="q-card editorCard">
      <div class="dlgHead">
        <div>
          <div class="dlgTitle">Новая версия предложения · {{ title }}</div>
          <div class="dlgSub">{{ subtitle }} {{ draft?.base_number ? `Основа — версия ${draft.base_number}; после сохранения версию нельзя изменить.` : 'После сохранения версию нельзя изменить.' }}</div>
        </div>
        <div class="spacer" />
        <button v-close-popup class="iconBtn" aria-label="Закрыть"><Icon id="x-close" :size="18" /></button>
      </div>

      <div v-if="!draft" class="dlgBody"><q-spinner size="24px" /></div>
      <div v-else class="dlgBody editorBody">
        <div class="kpiGrid" style="grid-template-columns: repeat(4, minmax(0, 1fr))">
          <div class="kpi"><div class="kpiLabel">Инвестиции</div><div class="kpiValue">{{ fmtShort(totals.investment) }}</div><div class="kpiSub">{{ priorSub('investment') }}</div></div>
          <div class="kpi"><div class="kpiLabel">Ожидаемый оборот</div><div class="kpiValue">{{ fmtShort(totals.turnover) }}</div><div class="kpiSub">{{ priorSub('turnover') }}</div></div>
          <div class="kpi"><div class="kpiLabel">ROI (оборот на 1 {{ cur.sign }} инвестиций)</div><div class="kpiValue">{{ fmtRoi(roiOfMoney(totals.investment, totals.turnover)) }}</div><div class="kpiSub">{{ priorTotal?.fact_roi ? `факт ${draft.prior_label}: ${fmtRoi(priorTotal.fact_roi)}` : 'нет факта прошлого периода' }}</div></div>
          <div class="kpi">
            <template v-if="isQty"><div class="kpiLabel">Упаковок</div><div class="kpiValue">{{ fmtInt(totalQty) }}</div><div class="kpiSub">{{ filledRows }} {{ plural(filledRows, 'SKU', 'SKU', 'SKU') }} в разбивке</div></template>
            <template v-else><div class="kpiLabel">{{ bySku ? 'SKU в разбивке' : 'Брендов в разбивке' }}</div><div class="kpiValue">{{ filledRows }}</div><div class="kpiSub">строки без сумм не сохраняются</div></template>
          </div>
        </div>

        <div class="toolbar" style="margin: 14px 0 10px">
          <div v-if="!isPct" class="tdTabs" role="tablist" aria-label="Показатель">
            <button role="tab" :class="{ active: metric === 'volume' }" @click="metric = 'volume'">{{ volumeLabel }}</button>
            <button role="tab" :class="{ active: metric === 'investment' }" @click="metric = 'investment'">Инвестиции, {{ cur.sign }}</button>
          </div>
          <TdSelect v-model="addPick" :options="addOptions" :placeholder="bySku ? 'Добавить SKU' : 'Добавить бренд'" :aria-label="bySku ? 'Добавить SKU' : 'Добавить бренд'" style="width: 280px" @update:model-value="onAdd" />
          <div class="spacer" />
          <a class="tdBtn" :href="templateUrl" download><Icon id="download-01" :size="15" /><span>Шаблон Excel</span></a>
          <button class="tdBtn" :disabled="parsing" @click="fileInput?.click()"><q-spinner v-if="parsing" size="14px" /><Icon v-else id="upload-01" :size="15" /><span>Загрузить из Excel</span></button>
          <input ref="fileInput" type="file" accept=".xlsx" hidden @change="onFile" />
          <template v-if="isQty">
            <span class="note">Справочник цен</span>
            <TdSelect v-model="priceListId" :options="priceListOptions" aria-label="Справочник цен" style="width: 240px" @update:model-value="onPriceList" />
            <span v-if="draft.price_list && !draft.price_list.is_main" class="pill amber">не основной<q-tooltip max-width="300px">Согласующий увидит, что цены взяты не из основного справочника.</q-tooltip></span>
          </template>
        </div>
        <div class="fieldHint" style="margin: -4px 0 8px">
          <template v-if="isQty">Оборот = упаковки × цена справочника. </template>
          <template v-if="isPct">Инвестиции = процент × оборот строки. </template>
          Можно вставить блок ячеек из Excel (Cmd+V) в любую ячейку — значения разложатся вправо и вниз.
        </div>
        <div v-if="issues.length" class="banner error" style="margin-bottom: 10px">
          <Icon id="alert-triangle" :size="15" />
          <div><b>В файле есть ошибки — значения из этих ячеек не загружены:</b>
            <div v-for="(i, n) in issues.slice(0, 8)" :key="n">{{ i.row ? `строка ${i.row}${i.column ? `, столбец ${i.column}` : ''}: ` : '' }}{{ i.message }}</div>
            <div v-if="issues.length > 8">…и ещё {{ issues.length - 8 }}</div></div>
        </div>
        <div v-if="priceListChanged" class="banner info" style="margin-bottom: 10px">
          <Icon id="info-circle" :size="15" />
          <span>Справочник цен сменится на «{{ draft.price_list?.name }}» вместе с этой версией; смена попадёт в историю кампании. Оборот пересчитан по его ценам.</span>
        </div>
        <div v-if="noPriceRows.length" class="banner error" style="margin-bottom: 10px">
          <Icon id="alert-triangle" :size="15" />
          <span><b>Нет цены в справочнике «{{ draft.price_list?.name }}»:</b> {{ noPriceRows.map((r) => r.name).join(', ') }}.
            Без цены нельзя посчитать оборот — уберите строку или попросите администратора добавить цену.</span>
        </div>

        <div class="miniWrap gridWrap">
          <table class="miniTable grid">
            <thead>
              <tr>
                <th class="sticky">{{ bySku ? 'Бренд / SKU' : 'Бренд' }}</th>
                <th v-if="isQty" class="num">Цена, {{ cur.sign }}</th>
                <th v-for="p in draft.periods" :key="p.key" class="num">{{ p.label }}</th>
                <th class="num">{{ isQty ? 'Упаковок' : 'Итого' }}</th>
                <th v-if="isQty || isPct" class="num">Оборот, {{ cur.sign }}</th>
                <th v-if="isPct" class="num">Инвестиции, %</th>
                <th v-if="isPct" class="num">Инвестиции, {{ cur.sign }}</th>
                <th class="num">Факт {{ draft.prior_label || 'прошлого' }}</th>
                <th>Комментарий к бренду</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <template v-for="g in groups" :key="g.brand_id">
                <tr v-if="bySku" class="brandRow">
                  <td class="sticky"><b>{{ g.name }}</b>
                    <div v-if="highlightsOf(g.brand_id).length" class="cellSub warnText">
                      <template v-for="(h, hi) in highlightsOf(g.brand_id)" :key="h.code"><span v-if="hi"> · </span><span class="hl" tabindex="0">{{ h.label }}<q-tooltip max-width="320px">{{ h.detail }}</q-tooltip></span></template>
                    </div></td>
                  <td v-if="isQty" />
                  <td v-for="p in draft.periods" :key="p.key" class="num muted">{{ fmtCell(brandPeriod(g.brand_id, p.key)) }}</td>
                  <td class="num"><b>{{ fmtCell(brandShown(g.brand_id)) }}</b></td>
                  <td v-if="isQty || isPct" class="num"><b>{{ fmtNum(brandTotal(g.brand_id).turnover) }}</b></td>
                  <td v-if="isPct" class="num muted">{{ fmtPctVal(pctOfMoney(brandTotal(g.brand_id))) }}</td>
                  <td v-if="isPct" class="num"><b>{{ fmtNum(brandTotal(g.brand_id).investment) }}</b></td>
                  <td class="num muted">{{ fmtNum(priorOf(g.brand_id)) }}</td>
                  <td class="noteIn"><input v-model="notes[g.brand_id]" maxlength="1000" placeholder="—" :aria-label="`Комментарий: ${g.name}`" /></td>
                  <td />
                </tr>
                <tr v-for="r in g.rows" :key="r.id" :class="{ skuRow: bySku }">
                  <td class="sticky">
                    <template v-if="bySku"><span class="skuName">{{ r.name }}</span><div v-if="r.code" class="cellSub muted">{{ r.code }}</div></template>
                    <template v-else><b>{{ r.name }}</b>
                      <div v-if="highlightsOf(r.brand_id).length" class="cellSub warnText">
                        <template v-for="(h, hi) in highlightsOf(r.brand_id)" :key="h.code"><span v-if="hi"> · </span><span class="hl" tabindex="0">{{ h.label }}<q-tooltip max-width="320px">{{ h.detail }}</q-tooltip></span></template>
                      </div></template>
                  </td>
                  <td v-if="isQty" class="num" :class="{ errText: r.price === null }">{{ r.price === null ? 'нет цены' : fmtNum(r.price) }}</td>
                  <td v-for="(p, ci) in draft.periods" :key="p.key" class="cellIn">
                    <input :value="cellText(r.id, p.key)" inputmode="decimal" :aria-label="`${r.name}, ${p.label}`" :data-cell="`${r.id}|${ci}`"
                           @input="(e) => setCell(r.id, p.key, regroupInput(e.target as HTMLInputElement, cellDecimals))" @blur="tidy(r.id, p.key)"
                           @paste="(e) => onPaste(e, r.id, ci)" />
                  </td>
                  <td class="num"><b>{{ fmtCell(rowShown(r)) }}</b></td>
                  <td v-if="isQty || isPct" class="num">{{ fmtNum(rowTotal(r).turnover) }}</td>
                  <td v-if="isPct" class="cellIn pctIn"><input :value="pct[r.id] ?? ''" inputmode="decimal" :aria-label="`${r.name}, инвестиции в процентах`"
                         @input="(e) => (pct[r.id] = groupNumberText((e.target as HTMLInputElement).value, 4))" /></td>
                  <td v-if="isPct" class="num">{{ fmtNum(rowTotal(r).investment) }}</td>
                  <td class="num muted">{{ bySku ? skuPriorText(r.id) : fmtNum(priorOf(r.brand_id)) }}</td>
                  <td :class="{ noteIn: !bySku }"><input v-if="!bySku" v-model="notes[r.brand_id]" maxlength="1000" placeholder="—" :aria-label="`Комментарий: ${r.name}`" /></td>
                  <td class="actionCell"><button class="iconBtn" :aria-label="`Убрать ${r.name}`" @click="removeRow(r.id)"><Icon id="trash-01" :size="15" /></button></td>
                </tr>
              </template>
              <tr v-if="!rows.length"><td :colspan="colCount" class="muted">{{ bySku ? 'Добавьте SKU кнопкой «Добавить SKU».' : 'Добавьте бренды кнопкой «Добавить бренд».' }}</td></tr>
            </tbody>
            <tfoot v-if="rows.length">
              <tr>
                <td class="sticky"><b>Итого</b></td>
                <td v-if="isQty" />
                <td v-for="p in draft.periods" :key="p.key" class="num"><b>{{ fmtCell(colTotal(p.key)) }}</b></td>
                <td class="num"><b>{{ fmtCell(isQty ? totalQty : metric === 'investment' && !isPct ? totals.investment : totals.turnover) }}</b></td>
                <td v-if="isQty || isPct" class="num"><b>{{ fmtNum(totals.turnover) }}</b></td>
                <td v-if="isPct" class="num muted">{{ fmtPctVal(pctOfMoney(totals)) }}</td>
                <td v-if="isPct" class="num"><b>{{ fmtNum(totals.investment) }}</b></td>
                <td class="num muted">{{ fmtNum(priorTotal ? (shownMoney === 'investment' ? priorTotal.fact_investment : priorTotal.fact_turnover) : null) }}</td>
                <td colspan="2" />
              </tr>
            </tfoot>
          </table>
        </div>

        <div class="formGrid" style="margin-top: 16px">
          <!-- ТЗ v0.3: чьё предложение — признак версии; ответ сети тоже можно отправить на согласование -->
          <div class="full">
            <label class="fieldLabel">Чьё предложение<span class="req" aria-hidden="true">*</span></label>
            <div class="sideLine">
              <label class="radioLine"><input v-model="side" type="radio" value="OUR" /><span>Наше предложение</span></label>
              <label class="radioLine"><input v-model="side" type="radio" value="NETWORK" /><span>Ответ сети<small>Цифры сети, которые вы вносите; согласующий увидит пометку «Согласуется ответ сети»</small></span></label>
            </div>
          </div>
          <div class="full">
            <label class="fieldLabel" for="pe-just">Обоснование<span class="req" aria-hidden="true">*</span></label>
            <q-input for="pe-just" v-model="justification" type="textarea" autogrow outlined dense maxlength="5000" aria-label="Обоснование" aria-required="true" hide-bottom-space
                     :error="err.field === 'justification'" placeholder="Почему такие условия и как они соотносятся с результатами прошлого периода" />
            <div v-if="draft?.base_number && draft.justification" class="prevJust">
              <span class="prevJustLabel">Обоснование версии {{ draft.base_number }}:</span> {{ draft.justification }}
            </div>
            <div class="fieldHint">Согласующий увидит его рядом со сравнением с прошлым годом. После сохранения версию, вместе с обоснованием, изменить нельзя.</div>
          </div>
          <div>
            <label class="fieldLabel" for="pe-comment">Комментарий к изменениям <span class="muted">(необязательно)</span></label>
            <q-input for="pe-comment" v-model="comment" outlined dense maxlength="2000" aria-label="Комментарий к изменениям" hide-bottom-space placeholder="Например, учли встречное предложение сети" />
            <div class="fieldHint">Почему версия изменилась. Изменения сумм и ROI система посчитает сама.</div>
          </div>
          <div>
            <label class="fieldLabel">Документы версии</label>
            <div v-if="docs.length" class="checkList" style="max-height: 140px">
              <label v-for="d in docs" :key="d.id"><input v-model="docIds" type="checkbox" :value="d.id" /><span style="flex: 1">{{ d.file_name }}</span><span class="sub">{{ DOC_KIND[d.kind] }}</span></label>
            </div>
            <div v-else class="fieldHint">В кампании пока нет документов — их можно загрузить в карточке.</div>
          </div>
        </div>
        <div v-if="err.message && err.code !== 'APPROVAL_RESET_CONFIRM'" class="formError" role="alert">{{ err.message }}</div>
      </div>

      <div class="dlgFoot">
        <span class="note">Итог: {{ fmtRub(totals.investment) }} инвестиций · {{ fmtRub(totals.turnover) }} оборота<template v-if="isQty"> · {{ fmtInt(totalQty) }} уп.</template></span>
        <div class="spacer" />
        <button v-close-popup class="tdBtn">Отмена</button>
        <button class="tdBtn primary" :disabled="busy || !filledRows || !justification.trim() || noPriceRows.length > 0" :title="saveHint" @click="save()">
          <q-spinner v-if="busy" size="14px" /><span>Сохранить версию {{ (draft?.base_number ?? 0) + 1 }}</span></button>
      </div>
    </div>

    <q-dialog v-if="resetAsk" :model-value="true" @hide="resetAsk = null">
      <div class="q-card tdDialog narrow">
        <div class="dlgHead"><div><div class="dlgTitle">Сбросить согласование?</div>
          <div class="dlgSub">Изменения требуют повторного согласования версии {{ resetAsk.approved_number }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" aria-label="Закрыть"><Icon id="x-close" :size="18" /></button></div>
        <div class="dlgBody">
          <p><b>Что изменится:</b> {{ resetAsk.changes }}.</p>
          <p><b>Почему:</b> {{ resetAsk.issues.join('; ') }}.</p>
          <p>Если сохранить версию, кампания вернётся на этап «Переговоры с сетью», а согласующие получат уведомление. Новую версию нужно будет отправить на согласование заново.</p>
        </div>
        <div class="dlgFoot"><button v-close-popup class="tdBtn">Вернуться к правке</button><button class="tdBtn primary" :disabled="busy" @click="save(true)">Сохранить и сбросить согласование</button></div>
      </div>
    </q-dialog>
  </q-dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref } from 'vue';
import { useBackToClose } from '../backClose';
import { api } from '../api';
import { base, cur, state } from '../store';
import { useCommand } from '../command';
import { DOC_KIND, explainHighlights, fmtRoi, fmtRub, fmtShort, groupNumberText, moneyText, parseNumberText, plural, regroupInput, roiOfMoney, tidyMoneyText } from '../format';
import type { Doc, Draft, Money, PriorView } from '../types';
import Icon from './Icon.vue';
import TdSelect from './TdSelect.vue';

const props = defineProps<{ campaignId: string; etag: string; title: string; documents: Doc[] }>();
const emit = defineEmits<{ close: []; saved: [number: number, info: { stage: string; tolerance: { within: boolean; reason: string } | null }] }>();
useBackToClose(ref(true), () => emit('close'));
const { err, busy, run } = useCommand();

interface Row { id: string; brand_id: string; name: string; code: string | null; price: number | null }
const draft = ref<Draft | null>(null);
const rows = ref<Row[]>([]);
/** Ввод по ячейке: объём (упаковки или оборот в деньгах) и инвестиции в деньгах (если не в %). */
const values = reactive<Record<string, { volume: string; investment: string }>>({});
/** Процент инвестиций на строку (ТЗ v0.3: «% на строку»). */
const pct = reactive<Record<string, string>>({});
const notes = reactive<Record<string, string>>({});
const justification = ref('');
const comment = ref('');
const side = ref<'OUR' | 'NETWORK'>('OUR');
const docIds = ref<string[]>([]);
const addPick = ref<string | null>(null);
const metric = ref<'volume' | 'investment'>('volume');
const priceListId = ref<string | null>(null);
const priceListOptions = computed(() => (draft.value?.price_lists ?? []).map((l) => ({ label: l.is_main ? `${l.name} (основной)` : l.name, value: l.id })));
const priceListChanged = computed(() => isQty.value && !!draft.value?.price_list && draft.value.price_list.id !== draft.value.campaign_price_list_id);

const profile = computed(() => draft.value?.profile ?? { rows: 'BRAND', volume: 'MONEY', invest: 'MONEY' } as const);
const bySku = computed(() => profile.value.rows === 'SKU');
const isQty = computed(() => profile.value.volume === 'QTY');
const isPct = computed(() => profile.value.invest === 'PCT');
const volumeLabel = computed(() => (isQty.value ? 'Упаковки' : `Ожидаемый оборот, ${cur.value.sign}`));
const subtitle = computed(() => [
  bySku.value ? 'Разбивка по SKU и периодам' : 'Разбивка по брендам и периодам',
  isQty.value ? 'объём в упаковках' : `оборот в ${cur.value.sign}`,
  isPct.value ? 'инвестиции в % от оборота.' : `инвестиции в ${cur.value.sign}.`,
].join(', '));
/** Что показывают ячейки периодов: упаковки, оборот или инвестиции (вкладка). */
const editing = computed<'qty' | 'turnover' | 'investment'>(() => (metric.value === 'investment' && !isPct.value ? 'investment' : isQty.value ? 'qty' : 'turnover'));
const cellDecimals = computed(() => (editing.value === 'qty' ? 0 : 2));
const shownMoney = computed<'investment' | 'turnover'>(() => (editing.value === 'investment' ? 'investment' : 'turnover'));
const colCount = computed(() => (draft.value?.periods.length ?? 0) + 4 + (isQty.value ? 1 : 0) + (isQty.value || isPct.value ? 1 : 0) + (isPct.value ? 2 : 0));

const key = (r: string, p: string) => `${r}|${p}`;
const docs = computed(() => props.documents.filter((d) => !d.archived_at));
const brandName = (id: string) => state.ref?.brands.find((b) => b.id === id)?.name ?? draft.value?.skus?.find((s) => s.brand_id === id)?.brand ?? 'Бренд';

const num = (s: string | undefined) => { const n = parseNumberText((s ?? '').replace(/[₽₸€$]/g, '')); return s?.trim() ? n ?? NaN : 0; };
const money = (v: number) => Math.round(v * 100) / 100;
const nf = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const fmtNum = (v: number | null | undefined) => (v === null || v === undefined || Number.isNaN(v) ? '—' : nf.format(v));
const fmtInt = (v: number) => nf0.format(v);
const fmtCell = (v: number) => (editing.value === 'qty' ? fmtInt(v) : fmtNum(v));
const fmtPctVal = (v: number | null) => (v === null ? '—' : `${nf.format(v)} %`);
const pctOfMoney = (m: Money) => (m.turnover > 0 ? (m.investment / m.turnover) * 100 : null);

/** Расчёт ячейки — как на сервере (normalizePositions): оборот = упаковки × цена; инвестиции = оборот × % / 100; округление до копеек. */
function cellMoney(r: Row, p: string): Money & { qty: number } {
  const v = values[key(r.id, p)];
  const qty = isQty.value ? num(v?.volume) || 0 : 0;
  const turnover = isQty.value ? (r.price === null ? 0 : money(qty * r.price)) : money(num(v?.volume) || 0);
  const investment = isPct.value ? money((turnover * (num(pct[r.id]) || 0)) / 100) : money(num(v?.investment) || 0);
  return { qty, turnover, investment };
}
function rowTotal(r: Row) {
  return (draft.value?.periods ?? []).reduce((a, p) => { const c = cellMoney(r, p.key); return { qty: a.qty + c.qty, turnover: a.turnover + c.turnover, investment: a.investment + c.investment }; }, { qty: 0, turnover: 0, investment: 0 });
}
const cellShown = (r: Row, p: string) => { const c = cellMoney(r, p); return editing.value === 'qty' ? c.qty : c[shownMoney.value]; };
const rowShown = (r: Row) => { const t = rowTotal(r); return editing.value === 'qty' ? t.qty : t[shownMoney.value]; };
const rowsOf = (brand: string) => rows.value.filter((r) => r.brand_id === brand);
const brandTotal = (brand: string): Money => rowsOf(brand).reduce((a, r) => { const t = rowTotal(r); return { investment: a.investment + t.investment, turnover: a.turnover + t.turnover }; }, { investment: 0, turnover: 0 });
const brandPeriod = (brand: string, p: string) => rowsOf(brand).reduce((a, r) => a + cellShown(r, p), 0);
const brandShown = (brand: string) => rowsOf(brand).reduce((a, r) => a + rowShown(r), 0);
const colTotal = (p: string) => rows.value.reduce((a, r) => a + cellShown(r, p), 0);
const totals = computed<Money>(() => rows.value.reduce((a, r) => { const t = rowTotal(r); return { investment: a.investment + t.investment, turnover: a.turnover + t.turnover }; }, { investment: 0, turnover: 0 }));
const totalQty = computed(() => rows.value.reduce((a, r) => a + rowTotal(r).qty, 0));
const filled = (r: Row) => { const t = rowTotal(r); return t.qty > 0 || t.turnover > 0 || t.investment > 0; };
const filledRows = computed(() => rows.value.filter(filled).length);
const noPriceRows = computed(() => (isQty.value ? rows.value.filter((r) => r.price === null && rowTotal(r).qty > 0) : []));
const saveHint = computed(() => (!justification.value.trim() ? 'Заполните обоснование' : noPriceRows.value.length ? 'Есть SKU без цены' : undefined));

// Группы по брендам: бренды по алфавиту, внутри — SKU по алфавиту.
const groups = computed(() => {
  const ids = [...new Set(rows.value.map((r) => r.brand_id))];
  return ids.map((id) => ({ brand_id: id, name: brandName(id), rows: rowsOf(id) })).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
});

const prior = (b: string): PriorView | null => draft.value?.prior[b] ?? null;
// Факт прошлого года по SKU: в упаковках, когда ячейки — упаковки; иначе в деньгах.
function skuPriorText(id: string) {
  const p = draft.value?.prior_sku?.[id];
  if (!p) return '—';
  if (editing.value === 'qty') return p.fact_qty === null ? '—' : `${fmtInt(p.fact_qty)} уп.`;
  return fmtNum(shownMoney.value === 'investment' ? p.fact_investment : p.fact_turnover);
}
const priorOf = (b: string) => { const p = prior(b); return p ? (shownMoney.value === 'investment' ? p.fact_investment : p.fact_turnover) : null; };
const priorTotal = computed<PriorView | null>(() => {
  const ps = [...new Set(rows.value.map((r) => r.brand_id))].map(prior).filter((p): p is PriorView => Boolean(p));
  if (!ps.length) return null;
  const fi = ps.reduce((a, p) => a + (p.fact_investment ?? 0), 0);
  const ft = ps.reduce((a, p) => a + (p.fact_turnover ?? 0), 0);
  return { plan_investment: null, plan_turnover: null, fact_investment: fi, fact_turnover: ft, plan_roi: null, fact_roi: fi ? ft / fi : null, execution_pct: null };
});
function priorSub(m: 'investment' | 'turnover') {
  const p = priorTotal.value;
  const b = p ? (m === 'investment' ? p.fact_investment : p.fact_turnover) : null;
  if (!b) return 'нет факта прошлого периода';
  const d = ((totals.value[m] - b) / b) * 100;
  return `${d > 0 ? '+' : ''}${d.toFixed(1).replace('.', ',')} % к факту ${draft.value?.prior_label}`;
}
const highlightsOf = (b: string) => explainHighlights(brandTotal(b), prior(b), draft.value!.thresholds, draft.value?.prior_label ?? '');

// Добавление строк ------------------------------------------------------------------------
const addOptions = computed(() => {
  const has = new Set(rows.value.map((r) => r.id));
  if (bySku.value) {
    return (draft.value?.skus ?? []).filter((s) => !has.has(s.id))
      .map((s) => ({ label: `${s.brand} · ${s.name}${isQty.value && s.price === null ? ' — нет цены' : ''}`, value: s.id }));
  }
  return (state.ref?.brands ?? []).filter((b) => !has.has(b.id)).map((b) => ({ label: b.name, value: b.id }));
});
function rowFor(id: string): Row | null {
  if (bySku.value) {
    const s = draft.value?.skus?.find((x) => x.id === id);
    return s ? { id: s.id, brand_id: s.brand_id, name: s.name, code: s.code, price: s.price === null ? null : Number(s.price) } : null;
  }
  return { id, brand_id: id, name: brandName(id), code: null, price: null };
}
function ensureRow(id: string) {
  if (rows.value.some((r) => r.id === id)) return true;
  const r = rowFor(id);
  if (!r) return false;
  rows.value.push(r);
  rows.value.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  return true;
}
function onAdd(id: unknown) {
  addPick.value = null;
  if (typeof id !== 'string' || !ensureRow(id)) return;
  void nextTick(() => {
    const el = document.querySelector<HTMLInputElement>(`input[data-cell="${id}|0"]`);
    el?.scrollIntoView({ block: 'nearest' });
    el?.focus();
  });
}
function removeRow(id: string) {
  const r = rows.value.find((x) => x.id === id);
  rows.value = rows.value.filter((x) => x.id !== id);
  for (const p of draft.value?.periods ?? []) delete values[key(id, p.key)];
  delete pct[id];
  if (r && !rows.value.some((x) => x.brand_id === r.brand_id)) delete notes[r.brand_id];
}

// Ввод ------------------------------------------------------------------------------------
const field = () => (editing.value === 'investment' ? 'investment' : 'volume');
const cellText = (r: string, p: string) => values[key(r, p)]?.[field()] ?? '';
function setCell(r: string, p: string, v: string) {
  const k = key(r, p);
  values[k] = { ...(values[k] ?? { volume: '', investment: '' }), [field()]: v };
}
function tidy(r: string, p: string) {
  const v = values[key(r, p)]?.[field()];
  if (!v) return;
  if (editing.value === 'qty') { const n = num(v); if (Number.isFinite(n)) setCell(r, p, n ? groupNumberText(String(Math.round(n)), 0) : ''); }
  else setCell(r, p, tidyMoneyText(v));
}
// Вставка блока из Excel: строки — вниз по порядку таблицы, столбцы — периоды вправо.
function onPaste(e: ClipboardEvent, rowId: string, ci: number) {
  const text = e.clipboardData?.getData('text/plain') ?? '';
  if (!/[\t\n]/.test(text.trim())) return;
  e.preventDefault();
  const order = groups.value.flatMap((g) => g.rows);
  const ri = order.findIndex((r) => r.id === rowId);
  const lines = text.replace(/\r/g, '').replace(/\n$/, '').split('\n').map((l) => l.split('\t'));
  const periods = draft.value!.periods;
  lines.forEach((cols, dr) => {
    const row = order[ri + dr];
    if (!row) return;
    cols.forEach((v, dc) => { const p = periods[ci + dc]; if (p) { setCell(row.id, p.key, groupNumberText(v.trim(), cellDecimals.value)); tidy(row.id, p.key); } });
  });
}

// Excel: шаблон по профилю кампании; загрузка заменяет разбивку целиком.
const templateUrl = computed(() => api.url(`${base()}/campaigns/${props.campaignId}/versions/template.xlsx`));
const issues = ref<{ row: number; column: string; message: string }[]>([]);
const parsing = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);
async function onFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  (e.target as HTMLInputElement).value = '';
  if (!f) return;
  parsing.value = true;
  issues.value = [];
  try {
    const form = new FormData();
    form.append('file', f);
    const r = await api.upload<{ cells: { row_id: string; period_key: string; volume: number; investment: number | null; invest_pct: number | null }[]; issues: typeof issues.value }>(
      `${base()}/campaigns/${props.campaignId}/versions/parse`, form);
    issues.value = r.data.issues;
    if (r.data.cells.length) {
      rows.value = [];
      for (const k of Object.keys(values)) delete values[k];
      for (const k of Object.keys(pct)) delete pct[k];
      for (const c of r.data.cells) {
        if (!ensureRow(c.row_id)) continue;
        values[key(c.row_id, c.period_key)] = {
          volume: isQty.value ? (c.volume ? groupNumberText(String(c.volume), 0) : '') : moneyText(c.volume),
          investment: c.investment ? moneyText(c.investment) : '',
        };
        if (isPct.value && c.invest_pct !== null && pct[c.row_id] === undefined) pct[c.row_id] = groupNumberText(String(c.invest_pct).replace('.', ','), 4);
      }
    }
  } catch (x) {
    issues.value = [{ row: 0, column: '', message: (x as Error).message }];
  } finally {
    parsing.value = false;
  }
}

// Сохранение ------------------------------------------------------------------------------
const resetAsk = ref<{ issues: string[]; changes: string; approved_number: number } | null>(null);
async function save(confirmReset = false) {
  const cells: Record<string, unknown>[] = [];
  for (const r of rows.value) {
    const rowPct = num(pct[r.id]);
    if (isPct.value && (Number.isNaN(rowPct) || rowPct < 0 || rowPct > 100)) { err.message = `${r.name}: процент инвестиций — от 0 до 100.`; return; }
    for (const p of draft.value!.periods) {
      const v = values[key(r.id, p.key)];
      const vol = num(v?.volume);
      const inv = isPct.value ? 0 : num(v?.investment);
      if (Number.isNaN(vol) || Number.isNaN(inv)) { err.message = `${r.name}, ${p.label}: введите число.`; return; }
      if (isQty.value && !Number.isInteger(vol)) { err.message = `${r.name}, ${p.label}: упаковки — целое число.`; return; }
      if (!vol && !inv) continue;
      cells.push({
        ...(bySku.value ? { sku_id: r.id } : { brand_id: r.id }), period_key: p.key,
        ...(isQty.value ? { qty: vol } : { turnover: vol }),
        ...(isPct.value ? { invest_pct: rowPct || 0 } : { investment: inv }),
      });
    }
  }
  const brands = new Set(rows.value.filter(filled).map((r) => r.brand_id));
  const brand_notes = Object.fromEntries(Object.entries(notes).filter(([id, n]) => n?.trim() && brands.has(id)));
  const r = await run(() => api.post<{ number: number; stage: string; tolerance: { within: boolean; reason: string } | null }>(`${base()}/campaigns/${props.campaignId}/versions`,
    { cells, side: side.value, justification: justification.value, comment: comment.value, brand_notes, document_ids: docIds.value, confirm_reset: confirmReset || undefined,
      price_list_id: isQty.value ? draft.value?.price_list?.id : undefined }, props.etag));
  if (r) { resetAsk.value = null; emit('saved', r.data.number, { stage: r.data.stage, tolerance: r.data.tolerance ?? null }); return; }
  if (err.code === 'APPROVAL_RESET_CONFIRM') resetAsk.value = err.details as unknown as NonNullable<typeof resetAsk.value>;
}

// Другой справочник цен: цены строк из него, введённые упаковки сохраняются; применится с новой версией.
async function onPriceList(id: unknown) {
  if (typeof id !== 'string' || id === draft.value?.price_list?.id) return;
  const d = await api.get<Draft>(`${base()}/campaigns/${props.campaignId}/versions/draft`, { price_list_id: id });
  draft.value = { ...draft.value!, skus: d.skus, price_list: d.price_list };
  const prices = new Map((d.skus ?? []).map((x) => [x.id, x.price === null ? null : Number(x.price)]));
  for (const r of rows.value) r.price = prices.get(r.id) ?? null;
}

onMounted(async () => {
  const d = await api.get<Draft>(`${base()}/campaigns/${props.campaignId}/versions/draft`);
  draft.value = d;
  priceListId.value = d.price_list?.id ?? null;
  justification.value = '';
  // Основа — прошлая версия: значения по строкам; процент строки — из первой ячейки с процентом.
  for (const c of d.cells) {
    const id = bySku.value ? c.sku_id : c.brand_id;
    if (!id || !ensureRow(id)) continue;
    values[key(id, c.period_key)] = {
      volume: isQty.value ? (c.qty ? groupNumberText(String(c.qty), 0) : '') : (c.turnover ? moneyText(c.turnover) : ''),
      investment: !isPct.value && c.investment ? moneyText(c.investment) : '',
    };
    if (isPct.value && c.invest_pct !== null && c.invest_pct !== undefined && pct[id] === undefined) pct[id] = groupNumberText(String(c.invest_pct).replace('.', ','), 4);
  }
  // Новая кампания по брендам — строки брендов с прошлым периодом сети.
  if (!d.cells.length && !bySku.value) for (const id of Object.keys(d.prior)) ensureRow(id);
});
</script>

<style scoped>
.editorCard { display: flex; flex-direction: column; background: #fff; }
.editorBody { flex: 1; overflow-y: auto; max-width: 1400px; width: 100%; margin: 0 auto; }
.gridWrap { overflow-x: auto; }
.grid th, .grid td { white-space: nowrap; }
.grid .num { text-align: right; font-variant-numeric: tabular-nums; }
.grid .sticky { position: sticky; left: 0; background: #fff; z-index: 1; min-width: 200px; max-width: 280px; white-space: normal; }
.grid thead .sticky { background: var(--subtle); }
.grid tfoot td { background: var(--surface); border-top: 1px solid var(--line); }
.brandRow td, .brandRow .sticky { background: var(--surface); }
.skuRow .sticky { padding-left: 22px; }
.skuName { color: var(--text); }
.cellIn input, .noteIn input { width: 104px; height: 28px; border: 1px solid var(--control); border-radius: 6px; padding: 0 8px; font: inherit; text-align: right; font-variant-numeric: tabular-nums; }
.pctIn input { width: 72px; }
.noteIn input { width: 200px; text-align: left; }
.cellIn input:focus, .noteIn input:focus { outline: none; border-color: var(--purple); }
.warnText { color: var(--amber-text); }
.errText { color: var(--red); }
.hl { text-decoration: underline dotted; text-underline-offset: 3px; cursor: help; }
.hl:focus-visible { outline: none; background: var(--amber-soft); border-radius: 3px; }
.dlgFoot { border-top: 1px solid var(--line); }
.prevJust { margin-top: 6px; padding: 8px 10px; border-radius: 6px; background: var(--subtle); color: var(--muted); font-size: 12px; line-height: 18px; white-space: pre-wrap; max-height: 90px; overflow-y: auto; }
.prevJustLabel { color: var(--text); font-weight: 500; }
.sideLine { display: flex; gap: 24px; flex-wrap: wrap; }
.radioLine { display: flex; align-items: flex-start; gap: 8px; padding: 4px 0; cursor: pointer; }
.radioLine input { margin-top: 1px; }
.radioLine small { display: block; color: var(--muted); font-size: 11px; line-height: 15px; }
</style>
