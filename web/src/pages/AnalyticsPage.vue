<template>
  <div class="analytics">
    <div class="pageHead">
      <div style="flex: 1">
        <div class="pageTitle">{{ tt('Аналитика переговоров') }}</div>
        <div class="note">{{ tt('Кампании {year} года в вашей области видимости. Суммы — доля текущих версий предложений, приходящаяся на {year2} год, {statusScope}; прошлый период — факт {p0} года по тем же сетям в тех же месяцах.', { year: year, year2: year, statusScope: statusScope, p0: Number(year) - 1 }) }}</div>
      </div>
    </div>
    <div class="toolbar filters">
      <TdSelect v-model="year" :options="yearOptions" :aria-label="tt('Год')" style="width: 130px" />
      <TdSelect v-model="type" :options="typeOptions" clearable :placeholder="tt('Все типы')" :aria-label="tt('Тип кампании')" style="width: 200px" />
      <TdSelect v-model="group" :options="groupOptions" clearable :placeholder="tt('Все группы сетей')" :aria-label="tt('Группа сетей')" style="width: 200px" />
      <TdSelect v-model="network" :options="networkOptions" clearable :placeholder="tt('Все сети')" :aria-label="tt('Сеть')" style="width: 200px" />
      <TdSelect v-model="status" :options="statusOptions" clearable :placeholder="tt('Все статусы')" :aria-label="tt('Статус кампаний')" style="width: 200px" />
      <TdSelect v-if="ownerOptions.length > 1" v-model="owner" :options="ownerOptions" clearable :placeholder="tt('Все КАМ')" :aria-label="tt('КАМ')" style="width: 200px" />
      <q-spinner v-if="loading" size="18px" color="primary" />
    </div>
    <div v-if="d?.brand_limited" class="banner info" style="margin-bottom: 12px"><Icon id="info-circle" :size="15" /><span>{{ tt('Вы видите подробно свои бренды; суммы по остальным брендам показаны одной строкой «Прочие бренды».') }}</span></div>

    <template v-if="d">
      <div class="kpiGrid kpiRow">
        <div class="kpiTile">
          <div class="kLabel">{{ tt('План инвестиций') }}</div>
          <div class="kValue">{{ fmtShort(d.kpi.investment) }}</div>
          <div class="kSub" :class="tone(d.kpi.growth_pct, 15)">{{ d.kpi.growth_pct === null ? tt('нет факта прошлого года') : tt('{p0} % к факту {prev} ({p1})', { p0: sign(d.kpi.growth_pct), prev: prev, p1: fmtShort(d.kpi.prior_fact_investment, Number(prev)) }) }}</div>
        </div>
        <div class="kpiTile">
          <div class="kLabel">{{ tt('Ожидаемый оборот · ROI') }}</div>
          <div class="kValue">{{ fmtShort(d.kpi.turnover) }} <span class="kSmall">· {{ fmtRoi(d.kpi.roi) }}</span></div>
          <div class="kSub" :class="{ warnText: d.kpi.roi !== null && d.kpi.prior_roi !== null && d.kpi.roi < d.kpi.prior_roi }">{{ tt('ROI факт {prev}: {p0}', { prev: prev, p0: fmtRoi(d.kpi.prior_roi) }) }}</div>
        </div>
        <div class="kpiTile">
          <div class="kLabel">{{ tt('Согласовано') }}</div>
          <div class="kValue">{{ d.kpi.approved }} <span class="kSmall">{{ tt('из {p0} {p1}', { p0: d.kpi.campaigns - d.kpi.cancelled, p1: plural(d.kpi.campaigns - d.kpi.cancelled, 'кампании', 'кампаний', 'кампаний') }) }}</span></div>
          <div class="kSub">{{ tt('{p0} % плана инвестиций · {p1}', { p0: d.kpi.approved_share_pct ?? 0, p1: fmtShort(d.kpi.approved_investment) }) }}</div>
        </div>
        <div class="kpiTile">
          <div class="kLabel">{{ tt('С первого раунда') }}</div>
          <div class="kValue">{{ d.kpi.first_pass_pct === null ? '—' : `${d.kpi.first_pass_pct} %` }}</div>
          <div class="kSub">{{ tt('отклонено раундов: {rejected_rounds} из {rounds}', { rejected_rounds: d.kpi.rejected_rounds, rounds: d.kpi.rounds }) }}</div>
        </div>
        <div class="kpiTile" :class="{ alert: d.kpi.overdue_control + d.kpi.overdue_steps > 0 }">
          <div class="kLabel">{{ tt('Просрочено') }}</div>
          <div class="kValue">{{ d.kpi.overdue_control + d.kpi.overdue_steps }}</div>
          <div class="kSub">{{ tt('контрольных дат: {overdue_control} · шагов согласования: {overdue_steps}', { overdue_control: d.kpi.overdue_control, overdue_steps: d.kpi.overdue_steps }) }}</div>
        </div>
      </div>

      <div class="grid2">
        <div class="panel">
          <div class="panelHead"><div class="panelTitle">{{ tt('Воронка этапов') }}</div><div class="spacer" /><span class="note">{{ tt('кампаний · инвестиции') }}</span></div>
          <div class="panelBody">
            <div v-for="f in funnelRows" :key="f.stage" class="barRow">
              <div class="barLabel">{{ STAGE_LABEL[f.stage] }}</div>
              <div class="barTrack"><div class="bar" :class="{ muted: f.stage === 'CANCELLED' }" :style="{ width: pct(f.count, maxFunnel) }"><q-tooltip>{{ tt('{p0}: {count} {p1}, {p2} инвестиций', { p0: STAGE_LABEL[f.stage], count: f.count, p1: plural(f.count, 'кампания', 'кампании', 'кампаний'), p2: fmtShort(f.investment) }) }}</q-tooltip></div></div>
              <div class="barVal"><b>{{ f.count }}</b><span class="cellSub">{{ f.investment ? fmtShort(f.investment) : '—' }}</span></div>
            </div>
            <div class="note" style="margin-top: 6px">{{ tt('Цель указана у {p0} из {p1} кампаний.', { p0: d.kpi.with_goal, p1: d.kpi.campaigns - d.kpi.cancelled }) }}</div>
          </div>
        </div>
        <div class="panel">
          <div class="panelHead"><div class="panelTitle">{{ tt('Сколько длятся этапы') }}</div><div class="spacer" /><span class="note">{{ tt('дней, среднее · медиана') }}</span></div>
          <div class="panelBody">
            <div v-for="t in d.timing" :key="t.stage" class="barRow">
              <div class="barLabel">{{ STAGE_LABEL[t.stage] }}</div>
              <div class="barTrack"><div class="bar" :style="{ width: pct(t.avg_days ?? 0, maxTiming) }"><q-tooltip>{{ tt('{p0}: в среднем {p1} дн., медиана {p2} дн.; прошли этап {finished} из {n}', { p0: STAGE_LABEL[t.stage], p1: ru(t.avg_days), p2: ru(t.median_days), finished: t.finished, n: t.n }) }}</q-tooltip></div></div>
              <div class="barVal"><b>{{ ru(t.avg_days) }}</b><span class="cellSub">{{ tt('медиана {p0}', { p0: ru(t.median_days) }) }}</span></div>
            </div>
            <div class="note" style="margin-top: 6px">{{ tt('Для кампаний, которые ещё на этапе, считается время до сегодня.') }}</div>
          </div>
        </div>
      </div>

      <div class="panel" style="margin-top: 12px">
        <div class="panelHead"><div class="panelTitle">{{ tt('Узкие места согласования') }}</div><div class="spacer" /><span class="note">{{ tt('по шагам маршрутов') }}</span></div>
        <div class="panelBody">
          <div class="miniWrap">
            <table class="miniTable">
              <thead><tr><th>{{ tt('Шаг') }}</th><th class="num">{{ tt('Решений') }}</th><th class="num">{{ tt('Среднее время, дн.') }}</th><th class="num">{{ tt('С опозданием') }}</th><th class="num">{{ tt('Отклонено') }}</th><th class="num">{{ tt('Ждут сейчас') }}</th><th class="num">{{ tt('Просрочено') }}</th></tr></thead>
              <tbody>
                <tr v-for="s in d.steps" :key="s.title">
                  <td style="font-weight: 500">{{ s.title }}</td>
                  <td class="num">{{ s.decided }}</td>
                  <td class="num">{{ ru(s.avg_days) }}</td>
                  <td class="num">{{ s.late || '—' }}</td>
                  <td class="num">{{ s.rejected || '—' }}</td>
                  <td class="num">{{ s.active || '—' }}</td>
                  <td class="num" :class="{ redText: s.overdue }">{{ s.overdue || '—' }}</td>
                </tr>
                <tr v-if="!d.steps.length"><td colspan="7" class="muted">{{ tt('Согласований пока не было.') }}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="panel" style="margin-top: 12px">
        <div class="panelHead">
          <div class="panelTitle">{{ tt('Инвестиции по брендам') }}</div><div class="spacer" />
          <span class="legend"><span class="swatch" /> {{ tt('план {year}', { year: year }) }}</span><span class="legend"><span class="tick" /> {{ tt('факт {prev}', { prev: prev }) }}</span>
        </div>
        <div class="panelBody">
          <div class="miniWrap">
            <table class="miniTable">
              <thead><tr><th style="width: 160px">{{ tt('Бренд') }}</th><th style="min-width: 220px"></th><th class="num">{{ tt('План {year}', { year: year }) }}</th><th class="num">{{ tt('Факт {prev}', { prev: prev }) }}</th><th class="num">{{ tt('Изменение') }}</th><th class="num">{{ tt('ROI план') }}</th><th class="num">{{ tt('ROI факт {prev}', { prev: prev }) }}</th><th class="num">{{ tt('Выполнение плана {prev}', { prev: prev }) }}</th></tr></thead>
              <tbody>
                <tr v-for="b in d.by_brand" :key="b.brand_id ?? 'other'" :class="{ otherRow: !b.brand_id }">
                  <td style="font-weight: 500">{{ b.name }}</td>
                  <td><BarCell :value="b.investment" :prior="b.prior_fact_investment" :max="maxBrand" :label="tt('{name}: план {p0}, факт {prev} {p1}', { name: b.name, p0: fmtShort(b.investment), prev: prev, p1: fmtShort(b.prior_fact_investment, Number(prev)) })" /></td>
                  <td class="num">{{ fmtShort(b.investment) }}</td>
                  <td class="num">{{ fmtShort(b.prior_fact_investment, Number(prev)) }}</td>
                  <td class="num" :class="tone(b.growth_pct, 15)">{{ b.growth_pct === null ? '—' : `${sign(b.growth_pct)} %` }}</td>
                  <td class="num" :class="{ warnText: b.roi !== null && b.prior_roi !== null && b.roi < b.prior_roi }">{{ fmtRoi(b.roi) }}</td>
                  <td class="num">{{ fmtRoi(b.prior_roi) }}</td>
                  <td class="num" :class="{ warnText: b.prior_execution_pct !== null && b.prior_execution_pct < 90 }">{{ b.prior_execution_pct === null ? '—' : `${ru(b.prior_execution_pct)} %` }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="note" style="margin-top: 6px">{{ tt('Оранжевым — рост инвестиций выше 15 %, ROI ниже прошлого года, план прошлого года выполнен меньше чем на 90 %.') }}</div>
        </div>
      </div>

      <!-- Кварталы — полосой из четырёх карточек на всю ширину: сравниваются слева направо, без пустого места (решение Сергея 11.12.2026).
           Циклы по четыре месяца — тремя карточками (Украина, решение Сергея 21.12.2026); по умолчанию — разрез, которым идут кампании года. -->
      <div class="panel" style="margin-top: 12px">
        <div class="panelHead"><div class="panelTitle">{{ periodView === 'CYCLE' ? tt('По циклам') : tt('По кварталам') }}</div>
          <TdSeg :model-value="periodView" :options="periodOptions" :aria-label="tt('Периоды')" style="margin-left: 12px" @update:model-value="(v) => (periodChoice = v as 'QUARTER' | 'CYCLE')" />
          <div class="spacer" /><span class="legend"><span class="swatch" /> {{ tt('план') }}</span><span class="legend"><span class="tick" /> {{ tt('факт {prev}', { prev: prev }) }}</span></div>
        <div class="panelBody">
          <div class="qStrip" :style="{ gridTemplateColumns: `repeat(${periodCards.length}, minmax(0, 1fr))` }">
            <div v-for="qq in periodCards" :key="qq.label" class="qCard">
              <div class="qLabel">{{ qq.label }}</div>
              <div class="qValue">{{ fmtShort(qq.investment) }}</div>
              <BarCell :value="qq.investment" :prior="qq.prior_fact_investment" :max="maxQuarter" :label="tt('{label}: план {p0}, факт {prev} {p1}, ROI {p2}', { label: qq.label, p0: fmtShort(qq.investment), prev: prev, p1: fmtShort(qq.prior_fact_investment, Number(prev)), p2: fmtRoi(qq.roi) })" />
              <div class="cellSub">{{ tt('ROI {p0} · факт {p1}', { p0: fmtRoi(qq.roi), p1: fmtRoi(qq.prior_roi) }) }}</div>
            </div>
          </div>
          <div class="note" style="margin-top: 8px">{{ periodView === 'CYCLE' ? tt('Суммы кампаний, разбитых по кварталам, месяцам или на весь срок, распределены по циклам равномерно по месяцам. Факт прошлого года — по кварталам, поровну на месяцы.') : tt('Суммы акций, разбитых по месяцам или на весь срок, распределены по кварталам равномерно по месяцам.') }}</div>
        </div>
      </div>

      <!-- По КАМ — на всю ширину, те же колонки, что «По сетям»; факт прошлого года — по сетям, закреплённым за КАМом сейчас. -->
      <div class="panel" style="margin-top: 12px">
        <div class="panelHead"><div class="panelTitle">{{ tt('По КАМ') }}</div><div class="spacer" /><span class="note">{{ tt('факт {prev} — по сетям, закреплённым за КАМом', { prev: prev }) }}</span></div>
        <div class="panelBody">
          <div class="miniWrap" style="max-height: 420px; overflow-y: auto">
            <table class="miniTable">
              <thead><tr><th>{{ tt('КАМ') }}</th><th class="num">{{ tt('Кампаний') }}</th><th class="num">{{ tt('Согласовано') }}</th><th class="num">{{ tt('План инвестиций') }}</th><th class="num">{{ tt('Факт {prev}', { prev: prev }) }}</th><th class="num">{{ tt('Изменение') }}</th><th class="num">ROI</th><th class="num">{{ tt('ROI факт {prev}', { prev: prev }) }}</th><th class="num">{{ tt('Доля: инвестиции / оборот') }}</th><th class="num">{{ tt('Отдача прироста') }}<q-tooltip max-width="320px">{{ incHint }}</q-tooltip></th><th class="num">{{ tt('Просрочено') }}</th></tr></thead>
              <tbody>
                <tr v-for="o in d.by_owner" :key="o.owner_id ?? 'none'" :class="{ clickRow: o.owner_id }" @click="o.owner_id && openOwner(o.owner_id)">
                  <td style="font-weight: 500">{{ o.name }}</td><td class="num">{{ o.campaigns }}</td><td class="num">{{ o.approved }}</td>
                  <td class="num">{{ fmtShort(o.investment) }}</td><td class="num">{{ fmtShort(o.prior_fact_investment, Number(prev)) }}</td>
                  <td class="num" :class="tone(o.growth_pct, 15)">{{ o.growth_pct === null ? '—' : `${sign(o.growth_pct)} %` }}</td>
                  <td class="num" :class="{ warnText: o.roi !== null && o.prior_roi !== null && o.roi < o.prior_roi }">{{ fmtRoi(o.roi) }}</td>
                  <td class="num">{{ fmtRoi(o.prior_roi) }}</td><td class="num nowrap">{{ pctText(o.share_investment_pct) }} / {{ pctText(o.share_turnover_pct) }}</td><td class="num" :class="{ warnText: o.increment !== null && o.increment <= 0 }">{{ o.increment === null ? '—' : ru(o.increment) }}</td><td class="num" :class="{ redText: o.overdue }">{{ o.overdue || '—' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="panel" style="margin-top: 12px">
        <div class="panelHead"><div class="panelTitle">{{ tt('По сетям') }}</div><div class="spacer" /><span class="note">{{ d.by_network.length }} {{ plural(d.by_network.length, 'сеть', 'сети', 'сетей') }}</span></div>
        <div class="panelBody">
          <div class="miniWrap" style="max-height: 420px; overflow-y: auto">
            <table class="miniTable">
              <thead><tr><th>{{ tt('Сеть') }}</th><th class="num">{{ tt('Кампаний') }}</th><th class="num">{{ tt('План инвестиций') }}</th><th class="num">{{ tt('Факт {prev}', { prev: prev }) }}</th><th class="num">{{ tt('Изменение') }}</th><th class="num">ROI</th><th class="num">{{ tt('ROI факт {prev}', { prev: prev }) }}</th><th class="num">{{ tt('Доля: инвестиции / оборот') }}</th><th class="num">{{ tt('Отдача прироста') }}<q-tooltip max-width="320px">{{ incHint }}</q-tooltip></th><th class="num">{{ tt('Просрочено') }}</th></tr></thead>
              <tbody>
                <tr v-for="n in d.by_network" :key="n.network_id" class="clickRow" @click="openNetwork(n.network_id)">
                  <td style="font-weight: 500">{{ n.name }}</td><td class="num">{{ n.campaigns }}</td>
                  <td class="num">{{ fmtShort(n.investment) }}</td><td class="num">{{ fmtShort(n.prior_fact_investment, Number(prev)) }}</td>
                  <td class="num" :class="tone(n.growth_pct, 15)">{{ n.growth_pct === null ? '—' : `${sign(n.growth_pct)} %` }}</td>
                  <td class="num" :class="{ warnText: n.roi !== null && n.prior_roi !== null && n.roi < n.prior_roi }">{{ fmtRoi(n.roi) }}</td>
                  <td class="num">{{ fmtRoi(n.prior_roi) }}</td><td class="num nowrap">{{ pctText(n.share_investment_pct) }} / {{ pctText(n.share_turnover_pct) }}</td><td class="num" :class="{ warnText: n.increment !== null && n.increment <= 0 }">{{ n.increment === null ? '—' : ru(n.increment) }}</td><td class="num" :class="{ redText: n.overdue }">{{ n.overdue || '—' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <!-- ТЗ v0.3, этап 3: сколько уступили сети — первое наше предложение против согласованной версии -->
      <div v-if="d.concessions?.by_network.length" class="panel" style="margin-top: 12px">
        <div class="panelHead"><div class="panelTitle">{{ tt('Уступки сети') }}</div>
          <div class="spacer" /><span class="note">{{ tt('первое наше предложение → согласованная версия, по кампании целиком') }}</span>
          <TdSeg v-model="consBy" :aria-label="tt('Разрез')" style="margin-left: 12px"
            :options="[{ value: 'network', label: tt('По сетям') }, { value: 'owner', label: tt('По КАМ') }]" /></div>
        <div class="panelBody">
          <div class="miniWrap" style="max-height: 420px; overflow-y: auto">
            <table class="miniTable">
              <thead><tr><th>{{ consBy === 'network' ? tt('Сеть') : tt('КАМ') }}</th><th class="num">{{ tt('Кампаний') }}</th><th class="num">{{ tt('Инвестиции: первое → согласовано') }}</th><th class="num">{{ tt('Изменение') }}</th>
                <th class="num">{{ tt('Оборот: первое → согласовано') }}</th><th class="num">{{ tt('Изменение') }}</th><th class="num">{{ tt('Инвестиции, % оборота') }}</th><th v-if="consQty" class="num">{{ tt('Упаковки') }}</th></tr></thead>
              <tbody>
                <tr v-for="r in consRows" :key="r.key ?? 'none'">
                  <td style="font-weight: 500">{{ r.name }}</td><td class="num">{{ r.campaigns }}</td>
                  <td class="num nowrap">{{ fmtShort(r.first_investment) }} → {{ fmtShort(r.approved_investment) }}</td>
                  <td class="num" :class="tone(r.investment_change_pct, 0)">{{ r.investment_change_pct === null ? '—' : `${sign(r.investment_change_pct)} %` }}</td>
                  <td class="num nowrap">{{ fmtShort(r.first_turnover) }} → {{ fmtShort(r.approved_turnover) }}</td>
                  <td class="num" :class="{ warnText: (r.turnover_change_pct ?? 0) < 0 }">{{ r.turnover_change_pct === null ? '—' : `${sign(r.turnover_change_pct)} %` }}</td>
                  <td class="num nowrap">{{ pctText(r.first_invest_pct) }} → {{ pctText(r.approved_invest_pct) }}</td>
                  <td v-if="consQty" class="num nowrap">{{ r.first_qty === null ? '—' : `${intText(r.first_qty)} → ${intText(r.approved_qty ?? 0)}` }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="grid2" style="margin-top: 12px">
        <div class="panel">
          <div class="panelHead"><div class="panelTitle">{{ tt('Пульс переговоров') }}</div><div class="spacer" /><span class="note">{{ tt('последние встречи, звонки и письма') }}</span></div>
          <div class="panelBody">
            <div v-for="a in d.pulse" :key="a.id" class="pulseItem" @click="go('campaign', a.campaign_id)">
              <div class="pulseHead"><b>{{ a.network }}</b> · {{ KIND[a.kind] }}{{ a.contact ? tt(' с {contact}', { contact: a.contact }) : '' }}<time>{{ fmtTime(a.at) }}</time></div>
              <div class="cellSub">{{ a.title }} · {{ a.owner }}</div>
              <div class="pulseText">{{ a.outcome }}</div>
            </div>
            <div v-if="!d.pulse.length" class="muted">{{ tt('Завершённых активностей пока нет.') }}</div>
          </div>
        </div>
        <div class="panel">
          <div class="panelHead"><div class="panelTitle">{{ tt('Запланировано') }}</div></div>
          <div class="panelBody">
            <div v-for="a in d.upcoming" :key="a.id" class="pulseItem" @click="go('campaign', a.campaign_id)">
              <div class="pulseHead"><b>{{ a.network }}</b> · {{ KIND[a.kind] }}{{ a.contact ? tt(' с {contact}', { contact: a.contact }) : '' }}<time>{{ fmtTime(a.at) }}</time></div>
              <div class="cellSub">{{ a.title }} · {{ a.owner }}</div>
              <div class="pulseText">{{ a.purpose }}</div>
            </div>
            <div v-if="!d.upcoming.length" class="muted">{{ tt('Запланированных активностей нет.') }}</div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { intlLocale, tt } from '../i18n';
import { computed, defineComponent, h, onMounted, ref, watch } from 'vue';
import { QTooltip } from 'quasar';
import { api } from '../api';
import { base, cur, go, state, announceTitle, useMoneyYear } from '../store';
import { STAGE_LABEL, fmtRoi, fmtShort, fmtTime, plural } from '../format';
import Icon from '../components/Icon.vue';
import TdSeg from '../components/TdSeg.vue';
import TdSelect from '../components/TdSelect.vue';

/* eslint-disable @typescript-eslint/no-explicit-any */
const d = ref<any>(null);
const consBy = ref<'network' | 'owner'>('network');
const consRows = computed<any[]>(() => (consBy.value === 'network' ? d.value?.concessions?.by_network : d.value?.concessions?.by_owner) ?? []);
const consQty = computed(() => consRows.value.some((r) => r.first_qty !== null));
const nfPctA = new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 1 });
const pctText = (v: number | null) => (v === null ? '—' : `${nfPctA.format(v)} %`);
const intText = (v: number) => new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 0 }).format(v);
const incHint = computed(() => tt('Сколько дополнительного оборота ожидается на каждый дополнительный 1 {sign} инвестиций к факту {prev} года за те же месяцы. Прочерк — инвестиции не растут или нет факта.', { sign: cur.value.sign, prev: prev.value }));
const loading = ref(false);
const thisYear = new Date().getFullYear();
const year = ref(String(thisYear + 1));
const type = ref<string | null>(null);
const status = ref<string | null>(null);
const statusOptions = [{ label: tt('Согласованные'), value: 'APPROVED' }, { label: tt('В работе'), value: 'IN_WORK' }];
// Что сложено в суммах — в подписи под заголовком (вопрос клиента 11.12.2026).
const statusScope = computed(() => status.value === 'APPROVED' ? tt('только согласованные кампании (от «Согласовано внутри» и дальше)')
  : status.value === 'IN_WORK' ? tt('только кампании в работе (переговоры с сетью и внутреннее согласование)')
  : tt('согласованные и в работе вместе, без отменённых'));
const group = ref<string | null>(null);
const network = ref<string | null>(null);
const owner = ref<string | null>(null);
const prev = computed(() => String(Number(year.value) - 1));
const yearOptions = [thisYear - 1, thisYear, thisYear + 1].map((y) => ({ label: tt('{y} год', { y: y }), value: String(y) }));
const typeOptions = computed(() => (state.ref?.types ?? []).map((t) => ({ label: t.name, value: t.id })));
const groupOptions = computed(() => (state.ref?.groups ?? []).map((g) => ({ label: g.name, value: g.id })));
const networkOptions = computed(() => (state.ref?.networks ?? []).map((n) => ({ label: n.name, value: n.id })));
const ownerOptions = computed(() => (state.ref?.owners ?? []).map((o) => ({ label: o.name, value: o.id })));
const KIND: Record<string, string> = { MEETING: tt('встреча'), CALL: tt('звонок'), EMAIL: tt('письмо') };

const funnelRows = computed(() => (d.value?.funnel ?? []).filter((f: any) => f.stage !== 'CLOSED' || f.count));
const maxFunnel = computed(() => Math.max(1, ...funnelRows.value.map((f: any) => f.count)));
const maxTiming = computed(() => Math.max(1, ...(d.value?.timing ?? []).map((t: any) => t.avg_days ?? 0)));
const maxBrand = computed(() => Math.max(1, ...(d.value?.by_brand ?? []).filter((b: any) => b.brand_id).flatMap((b: any) => [b.investment, b.prior_fact_investment])));
// Разрез по периодам (v0.10.2): выбор пользователя или разрез, которым идут кампании года.
const periodChoice = ref<'QUARTER' | 'CYCLE' | null>(null);
const periodView = computed<'QUARTER' | 'CYCLE'>(() => periodChoice.value ?? d.value?.period_view ?? 'QUARTER');
const periodOptions = computed(() => [{ value: 'QUARTER' as const, label: tt('Кварталы') }, { value: 'CYCLE' as const, label: tt('Циклы') }]);
const periodCards = computed<any[]>(() => (periodView.value === 'CYCLE' ? d.value?.by_cycle : d.value?.by_quarter) ?? []);
const maxQuarter = computed(() => Math.max(1, ...periodCards.value.flatMap((q: any) => [q.investment, q.prior_fact_investment])));
const pct = (v: number, max: number) => `${Math.max(0, Math.min(100, (v / max) * 100))}%`;
const ru = (v: number | null | undefined) => (v === null || v === undefined ? '—' : v.toLocaleString(intlLocale()));
const sign = (v: number) => (v > 0 ? `+${v.toLocaleString(intlLocale())}` : v.toLocaleString(intlLocale()));
const tone = (g: number | null, limit: number) => ({ warnText: g !== null && g > limit });

// Полоса плана и отметка факта прошлого года на одной шкале.
const BarCell = defineComponent({
  props: { value: { type: Number, required: true }, prior: { type: Number, required: true }, max: { type: Number, required: true }, label: { type: String, required: true } },
  setup(p) {
    return () => h('div', { class: 'barTrack' }, [
      h('div', { class: 'bar', style: { width: pct(p.value, p.max) } }),
      p.prior > 0 ? h('div', { class: 'priorTick', style: { left: `calc(${pct(Math.min(p.prior, p.max), p.max)} - 1px)` } }) : null,
      h(QTooltip, null, () => p.label),
    ]);
  },
});

function openNetwork(id: string) { network.value = id; }
function openOwner(id: string) { owner.value = id; }

async function load() {
  loading.value = true;
  try {
    d.value = await api.get(`${base()}/analytics`, { year: year.value, type: type.value ?? '', group: group.value ?? '', network: network.value ?? '', owner: owner.value ?? '', status: status.value ?? '' });
  } finally { loading.value = false; }
}
watch([year, type, group, network, owner, status], load);
onMounted(() => { announceTitle(tt('Аналитика')); void load(); });
// Евро по бюджетному курсу (v0.10.0): суммы года — по курсу выбранного года, факт прошлого — по курсу прошлого года.
useMoneyYear(() => Number(year.value));
</script>

<style scoped>
.filters { flex-wrap: wrap; margin-bottom: 12px; }
.kpiRow { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; margin-bottom: 12px; }
.kpiTile { border: 1px solid var(--line); border-radius: 10px; background: #fff; padding: 12px 14px; }
.kpiTile.alert { border-color: var(--red-line); }
.kLabel { color: var(--text-2); font-size: 12px; }
.kValue { color: var(--ink); font-size: 18px; font-weight: 700; margin-top: 4px; }
.kSmall { font-size: 13px; font-weight: 500; color: var(--text-2); }
.kSub { color: var(--muted); font-size: 12px; margin-top: 2px; }
.grid2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; }
.grid2 > * { min-width: 0; }
.barRow { display: grid; grid-template-columns: 170px minmax(0, 1fr) 150px; gap: 10px; align-items: center; padding: 5px 0; }
.barLabel { color: var(--text); font-size: 12px; }
.qStrip { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.qCard { display: grid; gap: 6px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 9px; }
.qLabel { font-size: 12px; color: var(--muted); }
.qValue { font-size: 15px; font-weight: 600; color: var(--ink); font-variant-numeric: tabular-nums; }
.barVal { display: grid; text-align: right; font-variant-numeric: tabular-nums; }
.analytics :deep(.barTrack) { position: relative; height: 14px; border-radius: 4px; background: var(--head); }
.analytics :deep(.bar) { height: 100%; border-radius: 0 4px 4px 0; background: var(--purple); min-width: 2px; }
.analytics :deep(.bar.muted) { background: var(--neutral); }
.analytics :deep(.priorTick) { position: absolute; top: -3px; bottom: -3px; width: 2px; border-radius: 1px; background: var(--text); }
.legend { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--text-2); margin-left: 12px; }
.legend .swatch { width: 12px; height: 8px; border-radius: 2px; background: var(--purple); }
.legend .tick { width: 2px; height: 12px; border-radius: 1px; background: var(--text); }
.analytics :deep(.miniTable td.num) { white-space: nowrap; }
.otherRow td { color: var(--text-2); font-style: italic; }
.clickRow { cursor: pointer; }
.clickRow:hover td { background: var(--hover); }
.redText { color: var(--red); }
.warnText { color: var(--amber-text); }
.pulseItem { padding: 8px 0; border-bottom: 1px solid var(--line); cursor: pointer; }
.pulseItem:last-child { border-bottom: 0; }
.pulseItem:hover { background: var(--hover); }
.pulseHead { display: flex; gap: 6px; align-items: baseline; font-size: 12px; color: var(--ink); }
.pulseHead time { margin-left: auto; color: var(--muted); font-size: 11px; white-space: nowrap; }
.pulseText { color: var(--text); margin-top: 2px; font-size: 12px; }
@media (max-width: 1200px) { .kpiRow { grid-template-columns: repeat(3, minmax(0, 1fr)); } .grid2 { grid-template-columns: 1fr; } .qStrip { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; } }
</style>
