<template>
  <div v-if="loading && !c" class="panel emptyState"><q-spinner size="24px" /></div>
  <div v-else-if="error" class="panel emptyState"><Icon id="alert-circle" :size="28" /><br />{{ error }}<br /><button class="tdBtn" style="margin-top: 12px" @click="go('portfolio')">{{ tt('К портфелю') }}</button></div>
  <div v-else-if="c">
    <div class="headPanel">
      <!-- Название и действия — одной строкой, плашки — под ними (решение Сергея 08.12.2026). -->
      <div class="headTop">
        <div class="headTitle">{{ c.network.name }} — {{ c.title }}</div>
        <div class="headActions">
          <!-- КАМу «Отменить кампанию» — на виду; руководителю — в меню «⋯»: он открывает кампанию чаще, чтобы посмотреть или решить (09.12.2026). -->
          <button v-if="has('CANCEL') && isOwner" class="tdBtn danger" @click="cancelDlg = true">{{ tt('Отменить кампанию') }}</button>
          <button v-if="has('EDIT')" class="tdBtn" @click="editDlg = true"><Icon id="edit-05" :size="15" /><span>{{ tt('Изменить') }}</span></button>
          <button v-if="has('CANCEL') && !isOwner" class="iconBtn moreBtn" :aria-label="tt('Ещё действия')"><Icon id="dots-vertical" :size="18" />
            <q-menu anchor="bottom right" self="top right"><q-list dense style="min-width: 200px">
              <q-item v-close-popup clickable class="dangerItem" @click="cancelDlg = true"><q-item-section>{{ tt('Отменить кампанию…') }}</q-item-section></q-item>
            </q-list></q-menu>
          </button>
          <button v-if="has('CONFIRM')" class="tdBtn primary" @click="stageDoc = 'CONFIRM'"><Icon id="check-done-01" :size="15" /><span>{{ tt('Подтверждено сетью') }}</span></button>
          <button v-if="has('FINALIZE')" class="tdBtn primary" @click="stageDoc = 'FINALIZE'"><Icon id="file-05" :size="15" /><span>{{ tt('Финальные условия') }}</span></button>
          <button v-if="has('CLOSE')" class="tdBtn primary" :disabled="busy" @click="move('CLOSE')">{{ tt('Завершить кампанию') }}</button>
          <button v-if="c.transfer_url" class="tdBtn primary" @click="transfer"><Icon id="file-05" :size="15" /><span>{{ tt('Передать в договоры') }}</span></button>
        </div>
      </div>
      <div class="metaTags">
        <span class="metaTag">{{ campaignNo(c.number) }}</span>
        <span class="metaTag">{{ c.type.name }}</span>
        <span v-if="c.goal" class="metaTag purple"><Icon id="check-circle" :size="12" />{{ tt('Цель: {p0}', { p0: GOAL_LABEL[c.goal] ?? c.goal }) }}</span>
        <!-- ТЗ v0.3: справочник цен кампании; не основной — заметно (видят КАМ и согласующие) -->
        <span v-if="c.price_list" class="metaTag" :class="{ amber: !c.price_list.is_main }"><Icon id="tag-01" :size="12" />{{ c.price_list.name }}{{ c.price_list.is_main ? '' : tt(' · не основной') }}</span>
        <span class="metaTag"><Icon id="calendar" :size="12" />{{ fmtPeriod(c.period_from, c.period_to) }}</span>
        <span class="metaTag" data-focus="deadline" :class="{ red: c.overdue }"><Icon id="clock" :size="12" />{{ tt('Согласовать до {p0}{p1}', { p0: fmtDate(c.control_date), p1: c.overdue ? tt(' · просрочено') : '' }) }}</span>
        <span class="metaTag"><Icon id="user-01" :size="12" />{{ c.owner.name }}</span>
        <span v-if="covering" class="metaTag purple"><Icon id="users-01" :size="12" />{{ tt('замещаю до {p0}', { p0: fmtDate(covering.to) }) }}</span>
        <!-- Своя кампания, пока сотрудника замещают: напоминание, что с ней работает и заместитель (решение Сергея 11.12.2026). -->
        <span v-for="x in coveredMe" :key="x.id" class="metaTag purple"><Icon id="users-01" :size="12" />{{ tt('замещает {name} до {p0}', { name: x.name, p0: fmtDate(x.to) }) }}</span>
        <!-- ТЗ v0.3, этап 4: связь дополнения или пересмотра с базовой — в обеих карточках -->
        <button v-if="c.link?.base" type="button" class="metaTag link" @click="go('campaign', c.link.base.id)"><Icon id="link-03" :size="12" />{{ c.link.link_mode === 'ADDS' ? tt('Дополняет') : tt('Пересматривает') }} {{ campaignNo(c.link.base.number) }}, {{ c.link.base.title }}{{ c.link.revise_from ? tt(' с {p0}', { p0: fmtDate(c.link.revise_from) }) : '' }}</button>
        <button v-for="l in c.link?.linked ?? []" :key="l.id" type="button" class="metaTag link" @click="go('campaign', l.id)"><Icon id="link-03" :size="12" />{{ l.mode === 'ADDS' ? tt('Дополнительные условия') : tt('Пересмотр') }}: {{ campaignNo(l.number) }} ({{ l.stage_label }})</button>
        <span class="metaTag"><Icon id="building-07" :size="12" />{{ selectedEntities.length }} {{ plural(selectedEntities.length, 'юрлицо', 'юрлица', 'юрлиц') }}</span>
      </div>
      <div class="steps" data-focus="stage" :class="{ halted: c.stage === 'CANCELLED' }" :aria-label="tt('Этапы кампании')">
        <div v-for="(s, i) in STAGES" :key="s" class="step" :class="{ done: i < currentIndex, current: i === currentIndex }" :aria-current="i === currentIndex ? 'step' : undefined">
          <span class="num"><Icon v-if="i < currentIndex" id="check" :size="12" /><template v-else>{{ i + 1 }}</template></span>
          <span class="txt">{{ STAGE_LABEL[s] }}</span>
        </div>
      </div>
      <div v-if="c.confirmation || c.final_terms || c.contract" class="stageDocs">
        <span v-if="c.confirmation"><Icon id="check-done-01" :size="14" />{{ tt('Подтверждение сети:') }} <a :href="docUrl(c.confirmation.id)" class="docLink">{{ c.confirmation.file_name }}</a> · {{ fmtDate(c.confirmation.at) }}<template v-if="c.confirmation.version">{{ ' ' }}{{ tt('· версия {version}', { version: c.confirmation.version }) }}</template></span>
        <span v-if="c.final_terms"><Icon id="file-05" :size="14" />{{ tt('Финальные условия:') }} <a :href="docUrl(c.final_terms.id)" class="docLink">{{ c.final_terms.file_name }}</a> · {{ fmtDate(c.final_terms.at) }}<template v-if="c.final_terms.version">{{ ' ' }}{{ tt('· версия {version}', { version: c.final_terms.version }) }}</template></span>
        <span v-if="c.contract"><Icon id="check-done-01" :size="14" />{{ tt('Договор № {contract_number} в {product}:', { contract_number: c.contract.contract_number, product: cur.product }) }}
          <a :href="c.contract.contract_url" target="_top" class="docLink" @click.prevent="openInPlatform(c.contract.contract_url)">{{ tt('открыть') }}</a> {{ tt('· {p0} · файл «{file_name}»', { p0: fmtDate(c.contract.linked_at), file_name: c.contract.file_name }) }}</span>
      </div>
      <div v-if="c.not_started" class="banner info" style="margin-top: 10px"><Icon id="info-circle" :size="15" /><span><b>{{ tt('Работа ещё не начата:') }}</b> {{ tt('нет версии предложения, документов и встреч. Отметка снимется сама, когда появится первое из них.') }}</span></div>
      <div v-if="c.stage === 'CANCELLED'" class="banner error" style="margin-top: 10px"><Icon id="x-circle" :size="15" /><span><b>{{ tt('Кампания отменена.') }}</b> {{ c.cancel_reason }}</span></div>
      <div v-else-if="c.stage === 'CLOSED'" class="banner info" style="margin-top: 10px"><Icon id="check-circle" :size="15" /><span>{{ tt('Кампания завершена: переговоры проведены, условия зафиксированы.') }}</span></div>
    </div>

    <!-- Предложение: текущая или выбранная версия -->
    <!-- KPI версии — три строки: название, значение, сравнение с прошлым годом (решение Сергея 15.12.2026: иерархия плашки
         остаётся, компактнее — за счёт отступов и межстрочных интервалов, а не за счёт строк). -->
    <div v-if="version" class="kpiGrid tight" style="margin-top: 10px">
      <div class="kpi"><div class="kpiLabel">{{ tt('План инвестиций') }}</div><div class="kpiValue">{{ fmtShort(version.totals.investment) }}</div><div class="kpiSub">{{ vsPrior('investment') }}</div></div>
      <div class="kpi"><div class="kpiLabel">{{ tt('Ожидаемый оборот') }}</div><div class="kpiValue">{{ fmtShort(version.totals.turnover) }}</div><div class="kpiSub">{{ vsPrior('turnover') }}</div></div>
      <div class="kpi"><div class="kpiLabel">ROI<q-tooltip>{{ tt('Ожидаемый оборот на 1 {sign} инвестиций; это не окупаемость.', { sign: cur.sign }) }}</q-tooltip></div><div class="kpiValue">{{ fmtRoi(roiOfMoney(version.totals.investment, version.totals.turnover)) }}</div>
        <div class="kpiSub">{{ version.totals.prior?.fact_roi ? tt('факт {prior_label}: {p0}', { prior_label: version.prior_label, p0: fmtRoi(version.totals.prior.fact_roi) }) : tt('нет факта прошлого периода') }}</div></div>
      <div class="kpi"><div class="kpiLabel">{{ tt('Версия предложения') }}</div><div class="kpiValue">v{{ version.number }}<span v-if="version.number !== version.latest" class="muted" style="font-size: 12px; font-weight: 500">{{ ' ' }}{{ tt('· не текущая') }}</span></div>
        <div class="kpiSub">{{ version.author }}, {{ fmtDate(version.created_at) }}</div></div>
    </div>

    <!-- Предложение — на всю ширину карточки: широкая таблица с предупреждениями не помещается в левую колонку (решение 08.12.2026). -->
    <div class="panel offerPanel" data-focus="offer">
      <div class="panelHead offerHead">
        <!-- Главный блок кампании: условия, которые согласуют. Номер — показанной версии; старая версия помечена. -->
        <div class="panelTitle">{{ tt('Предложение') }}<template v-if="version">{{ ' ' }}{{ tt('· версия {number}', { number: version.number }) }}</template></div>
        <span v-if="version && versions.length && version.number !== versions[0]!.number" class="pill amber">{{ tt('не текущая') }}</span>
        <span v-if="version?.brand_limited" class="pill gray">{{ tt('ваши бренды подробно, остальные — итогом') }}</span>
        <span v-if="version?.side === 'NETWORK' && view === 'version'" class="pill amber">{{ tt('ответ сети') }}</span>
        <div class="spacer" />
        <!-- ТЗ v0.3, этап 3: сравнение всех версий одной таблицей -->
        <div v-if="versions.length > 1" class="subTabs headTabs" role="tablist" :aria-label="tt('Вид')">
          <button role="tab" :class="{ active: view === 'version' }" @click="view = 'version'">{{ tt('Версия') }}</button>
          <button role="tab" :class="{ active: view === 'compare' }" @click="view = 'compare'">{{ tt('Сравнение версий') }}</button>
        </div>
        <button v-if="has('NEW_VERSION')" class="tdBtn primary" @click="editorOpen = true"><Icon id="plus" :size="15" /><span>{{ tt('Новая версия') }}</span></button>
      </div>
      <div class="panelBody">
        <div v-if="!version" class="placeholder">
          <Icon id="layers-three-01" :size="20" />
          <div><div style="color: var(--text); font-weight: 600">{{ tt('Версий пока нет') }}</div>
            {{ tt('Версия — это инвестиции и ожидаемый оборот по брендам и {splitText}. Её можно ввести вручную, вставить из Excel или загрузить по шаблону.', { splitText: splitText }) }}</div>
        </div>
        <VersionCompare v-else-if="view === 'compare' && versions.length > 1" :campaign-id="c.id" :reload-key="versions[0]!.number" />
        <template v-else>
          <div v-if="nt" class="banner info" style="margin-bottom: 10px">
            <Icon id="info-circle" :size="15" />
            <span><b>{{ nt.mode === 'ADDS' ? tt('Вместе с {p0}', { p0: campaignNo(c.link!.base!.number) }) : tt('Условия сети после пересмотра {p0}', { p0: campaignNo(c.link!.base!.number) }) }}:</b>
              {{ tt('инвестиции {p0}, оборот {p1}, ROI {p2} (было {p3}, ROI {p4}).', { p0: fmtShort(nt.after.investment), p1: fmtShort(nt.after.turnover), p2: fmtRoi(nt.after.roi), p3: fmtShort(nt.before.investment), p4: fmtRoi(nt.before.roi) }) }}
              <template v-if="nt.replaced">{{ ' ' }}{{ tt('Заменяются условия базовой на {p0} инвестиций с {p1}.', { p0: fmtShort(nt.replaced.investment), p1: fmtDate(c.link!.revise_from) }) }}</template>
              {{ tt('Пороги маршрута считаются по цифрам этой кампании.') }}</span>
          </div>
          <div v-if="version.compare_with" class="note" style="margin-bottom: 6px">{{ tt('Факт {prior_label} и колонка «К факту» — для {p0} вместе с этим дополнением.', { prior_label: version.prior_label, p0: campaignNo(version.compare_with.number) }) }}</div>
          <BreakdownTable v-model:metric="metric" :version="version" :metrics="metrics" :has-qty="hasQty" :sign="cur.sign" />
          <div v-if="version.totals.highlights.length && version.totals.highlights[0] !== 'NO_PRIOR'" class="banner warn" style="margin-top: 10px">
            <Icon id="alert-triangle" :size="15" /><span><b>{{ tt('Для согласующего:') }}</b> {{ tt('{p0} по кампании в целом.', { p0: version.totals.highlights.map((h) => HIGHLIGHT[h]?.label).join(', ') }) }}<template v-if="warnedBrands">{{ ' ' }}{{ tt('Ещё {n} {brands} с предупреждениями — в таблице.', { n: warnedBrands, brands: plural(warnedBrands, 'бренд', 'бренда', 'брендов') }) }}</template></span>
          </div>
          <!-- Обоснование — рядом с цифрами своей версии: при открытии старой версии видно и её обоснование (решение Сергея 09.12.2026). -->
          <div class="justBlock">
            <div class="justTitle">{{ tt('Обоснование КАМа') }}</div>
            <div v-if="version.justification" class="justText">{{ version.justification }}</div>
            <div v-else class="muted">{{ tt('Обоснование не заполнено — версию не отправить на согласование, нужна новая версия с обоснованием.') }}</div>
            <div v-if="version.documents.length" class="chips" style="margin-top: 8px">
              <span v-for="d in version.documents" :key="d.id" class="pill gray"><Icon id="file-05" :size="12" />{{ d.file_name }}</span>
            </div>
          </div>
        </template>
      </div>
    </div>

    <div class="twoCol">
      <div class="stack">
        <div v-if="versions.length" class="panel">
          <div class="panelHead"><div class="panelTitle">{{ tt('Версии предложения') }}</div></div>
          <div class="panelBody">
            <div class="miniWrap">
              <table class="miniTable">
                <thead><tr><th style="width: 92px">{{ tt('Версия') }}</th><th>{{ tt('Автор и дата') }}</th><th class="num">{{ tt('Инвестиции') }}</th><th class="num">{{ tt('Оборот') }}</th><th class="num">ROI</th><th>{{ tt('Что изменилось') }}</th></tr></thead>
                <tbody>
                  <!-- Версия открывается кликом по строке (как документ); показанная — подсвечена. -->
                  <tr v-for="v in versions" :key="v.number" class="verRow" :class="{ current: version?.number === v.number }"
                      :tabindex="version?.number === v.number ? -1 : 0" :aria-current="version?.number === v.number ? 'true' : undefined"
                      :title="version?.number === v.number ? tt('Эта версия показана выше') : tt('Показать версию {number}', { number: v.number })"
                      @click="version?.number !== v.number && openVersion(v.number)" @keydown.enter="version?.number !== v.number && openVersion(v.number)">
                    <td><b>v{{ v.number }}</b><div v-if="v.side === 'NETWORK'" class="cellSub sideNet nowrap">{{ tt('ответ сети') }}</div><div v-if="v.number === versions[0]!.number" class="cellSub verCurrent">{{ tt('текущая') }}</div></td>
                    <td class="nowrap">{{ v.author }}<div class="cellSub">{{ fmtTime(v.created_at) }}</div></td>
                    <td class="num nowrap">{{ fmtShort(v.investment) }}</td>
                    <td class="num nowrap">{{ v.turnover ? fmtShort(v.turnover) : '—' }}</td>
                    <td class="num nowrap">{{ fmtRoi(roiOfMoney(v.investment, v.turnover)) }}</td>
                    <td class="changeCell">
                      <div v-for="(l, i) in changeLines(v)" :key="i">{{ l }}</div>
                      <div v-if="v.comment" class="cellSub">{{ v.comment }}</div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <!-- «О сети» (24.12.2026): динамика и пробелы портфеля — на чём строится предложение. Нет истории — нет блока. -->
        <NetworkProfile :url="`/campaigns/${c.id}/network-profile`" panel />

        <!-- Документы — сразу за версиями: это бумажная сторона тех же цифр; встречи и контакты — ниже (решение 08.12.2026). -->
        <DocumentsPanel :campaign-id="c.id" :documents="documents" :can-upload="has('UPLOAD')" @changed="onDocsChanged" />

        <NetworkWorkPanel data-focus="network" :campaign-id="c.id" :network-id="c.network.id" :network-name="c.network.name" @changed="load" />

        <div class="panel">
          <div class="panelHead">
            <div class="panelTitle">{{ tt('Юрлица кампании') }}</div>
            <div class="spacer" />
            <span class="note">{{ tt('Исполнение в {product} отслеживается по этим {tax}', { product: cur.product, tax: cur.tax }) }}</span>
          </div>
          <div class="panelBody">
            <div class="miniWrap">
              <table class="miniTable">
                <thead><tr><th>{{ tt('Юрлицо') }}</th><th style="width: 140px">{{ cur.tax }}</th><th style="width: 120px">{{ tt('В кампании') }}</th></tr></thead>
                <tbody>
                  <tr v-for="e in c.legal_entities" :key="e.id" :class="{ inactive: !e.selected }">
                    <td>{{ e.name }}<span v-if="!e.active" class="pill red" style="margin-left: 6px">{{ tt('неактивно') }}</span></td>
                    <td class="ident">{{ e.inn }}</td>
                    <td><span v-if="e.selected" class="pill green">{{ tt('включено') }}</span><span v-else class="muted">{{ tt('не включено') }}</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <div class="stack">
      <ApprovalPanel data-focus="approval" :campaign-id="c.id" :etag="etag" :view="approval" :price-list="c.price_list ?? null" :network-totals="c.network_totals ?? null" :base-no="c.link?.base ? campaignNo(c.link.base.number) : ''" @changed="onApprovalChanged" @new-version="editorOpen = true" />
      <CommentsPanel data-focus="comments" :campaign-id="c.id" />
      <div class="panel">
        <div class="panelHead"><div class="panelTitle">{{ tt('История') }}</div></div>
        <div class="panelBody">
          <!-- Последние события, остальное — по кнопке, без прокрутки внутри блока (решение Сергея 10.12.2026). -->
          <ul class="timeline">
            <template v-for="(e, i) in shownEvents" :key="e.id">
              <!-- Встреча, звонок, письмо: итог уже есть в «Работе с сетью» — здесь строка без повтора текста, клик ведёт к ней. -->
              <li v-if="e.kind === 'ACTIVITY_DONE'" class="clickRow" :class="{ first: i === 0 }" role="button" tabindex="0"
                  :title="tt('Итог — в «Работе с сетью»')" @click="toNetwork" @keydown.enter.prevent="toNetwork" @keydown.space.prevent="toNetwork">
                <time>{{ fmtTime(e.at) }}</time>
                <strong>{{ eventTitle(e) }}</strong>
                <span>{{ tt('{p0} · итог в «Работе с сетью»', { p0: e.actor_name ?? tt('Система') }) }}</span>
              </li>
              <li v-else :class="{ first: i === 0 }">
                <time>{{ fmtTime(e.at) }}</time>
                <strong>{{ eventTitle(e) }}</strong>
                <span>{{ e.actor_name ?? tt('Система') }}</span>
                <span v-if="e.comment" class="comment">{{ e.comment }}</span>
              </li>
            </template>
          </ul>
          <button v-if="c.events.length > HISTORY_SHOWN" class="tdBtn compact historyMore" :class="{ open: historyOpen }" :aria-expanded="historyOpen" @click="historyOpen = !historyOpen">
            <Icon id="chevron-down" :size="15" />
            <span>{{ historyOpen ? tt('Свернуть историю') : tt('Вся история · {events}', { events: c.events.length }) }}</span>
          </button>
        </div>
      </div>
      </div>
    </div>

    <!-- ТЗ v0.3: «бренд в деньгах» — прежний редактор; другой профиль кампании — редактор позиций -->
    <VersionEditor v-if="editorOpen && isDefaultProfile(c.offer_profile)" :campaign-id="c.id" :etag="etag" :title="`${c.network.name} — ${c.title}`" :documents="documents" :goal="c.goal ?? null" @close="editorOpen = false" @saved="afterVersion" />
    <PositionEditor v-if="editorOpen && !isDefaultProfile(c.offer_profile)" :campaign-id="c.id" :etag="etag" :title="`${c.network.name} — ${c.title}`" :documents="documents" :goal="c.goal ?? null" @close="editorOpen = false" @saved="afterVersion" />
    <StageDocDialog v-if="stageDoc" :action="stageDoc" :campaign-id="c.id" :etag="etag" :documents="documents" :version="versions[0] ?? null" :approved-number="approval?.rounds.find((r) => r.status === 'APPROVED')?.version ?? null" @close="stageDoc = null" @uploaded="loadDocs" @done="afterStageDoc" />
    <EditCampaignDialog v-if="editDlg" :campaign="c" :etag="etag" @close="editDlg = false" @saved="afterSave" />
    <q-dialog v-if="cancelDlg" :model-value="true" persistent @hide="cancelDlg = false">
      <div class="q-card tdDialog narrow">
        <div class="dlgHead">
          <div><div class="dlgTitle">{{ tt('Отменить кампанию') }}</div><div class="dlgSub">{{ tt('Кампания останется в истории со статусом «Отменена». Восстановить её нельзя — при необходимости создайте новую.') }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button>
        </div>
        <div class="dlgBody">
          <label class="fieldLabel" for="cn-reason">{{ tt('Причина') }}<span class="req">*</span></label>
          <q-input for="cn-reason" v-model="reason" type="textarea" autogrow outlined dense maxlength="2000" :aria-label="tt('Причина отмены')" hide-bottom-space autofocus />
          <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
        </div>
        <div class="dlgFoot">
          <button v-close-popup class="tdBtn">{{ tt('Не отменять') }}</button>
          <button class="tdBtn primary" :disabled="busy || !reason.trim()" @click="move('CANCEL', reason)">{{ tt('Отменить кампанию') }}</button>
        </div>
      </div>
    </q-dialog>
  </div>
</template>

<script setup lang="ts">
import { intlLocale, tt } from '../i18n';
import { cur } from '../store';
import { computed, inject, nextTick, onMounted, ref, watch } from 'vue';
import { useQuasar } from 'quasar';
import { api, ApiError } from '../api';
import { base, coveredBy, coveringOf, go, announceTitle, refreshPending, openInPlatform, state, useMoneyYear } from '../store';
import { useCommand } from '../command';
import { GOAL_LABEL, HIGHLIGHT, STAGES, STAGE_LABEL, campaignNo, deltaPct, fmtDate, fmtDelta, fmtPeriod, fmtRoi, fmtShort, fmtTime, plural, roiOfMoney } from '../format';
import Icon from '../components/Icon.vue';
import EditCampaignDialog from '../components/EditCampaignDialog.vue';
import type { ApprovalView, Campaign, Doc, Version, VersionSummary } from '../types';
import { isDefaultProfile } from '../types';
import BreakdownTable, { type BreakdownMetric } from '../components/BreakdownTable.vue';
import VersionEditor from '../components/VersionEditor.vue';
import PositionEditor from '../components/PositionEditor.vue';
import VersionCompare from '../components/VersionCompare.vue';
import DocumentsPanel from '../components/DocumentsPanel.vue';
import ApprovalPanel from '../components/ApprovalPanel.vue';
import CommentsPanel from '../components/CommentsPanel.vue';
import NetworkProfile from '../components/NetworkProfile.vue';
import NetworkWorkPanel from '../components/NetworkWorkPanel.vue';
import StageDocDialog from '../components/StageDocDialog.vue';

const props = defineProps<{ id: string }>();
const $q = useQuasar();
const setCrumb = inject<(t: string) => void>('setCrumb', () => undefined);
const c = ref<Campaign | null>(null);
// Евро по бюджетному курсу (v0.10.0): суммы кампании — по курсу года начала периода условий.
useMoneyYear(() => (c.value?.period_from ? Number(c.value.period_from.slice(0, 4)) : null));
const etag = ref('');
const loading = ref(true);
const error = ref('');
const editDlg = ref(false);
const cancelDlg = ref(false);
const reason = ref('');
const { err, busy, run } = useCommand();
const versions = ref<VersionSummary[]>([]);
const version = ref<Version | null>(null);
const documents = ref<Doc[]>([]);
const editorOpen = ref(false);
const view = ref<'version' | 'compare'>('version');
const nt = computed(() => (c.value?.network_totals?.own ? c.value.network_totals : null));
const approval = ref<ApprovalView | null>(null);
const stageDoc = ref<'CONFIRM' | 'FINALIZE' | null>(null);
const docUrl = (id: string) => api.url(`${base()}/campaigns/${props.id}/documents/${id}/file`);
async function afterStageDoc(stage: string) {
  stageDoc.value = null;
  $q.notify({ type: 'positive', message: tt('Этап: {p0}', { p0: STAGE_LABEL[stage] }) });
  await Promise.all([load(), loadDocs()]);
}
async function loadApproval() {
  approval.value = await api.get<ApprovalView>(`${base()}/campaigns/${props.id}/approval`);
}
const onApprovalChanged = () => Promise.all([load(), loadApproval(), refreshPending()]);
type Metric = BreakdownMetric;
const metric = ref<Metric>('investment');
/** Бренды с предупреждениями (кроме «нет факта») — для баннера под таблицей: он про кампанию, плашки в строках — про бренды. */
const warnedBrands = computed(() => (version.value?.brands ?? []).filter((b) => b.highlights.some((h) => h !== 'NO_PRIOR')).length);
// Показатель «Оборот» один, единица — переключателем (₽ или упаковки) в кампаниях с упаковками (решение Сергея 16.12.2026).
// Порядок — как считается версия: оборот → инвестиции → ROI.
const metrics = computed<{ key: Metric; label: string }[]>(() => [
  { key: 'turnover', label: tt('Оборот') }, { key: 'investment', label: tt('Инвестиции') }, { key: 'roi', label: 'ROI' }]);
const hasQty = computed(() => version.value?.profile?.volume === 'QTY');
watch(hasQty, (q) => { if (!q && metric.value === 'qty') metric.value = 'turnover'; });
function vsPrior(m: 'investment' | 'turnover') {
  const p = version.value?.totals.prior;
  const base = p ? (m === 'investment' ? p.fact_investment : p.fact_turnover) : null;
  if (!base) return tt('нет факта прошлого периода');
  const cw = version.value!.compare_with;
  const cur = version.value!.totals.compare ?? version.value!.totals;
  return tt('{p0} к факту {p1}{p2}', { p0: fmtDelta(deltaPct(cur[m], base)), p1: version.value!.prior_label, p2: cw ? tt(' вместе с {p0}', { p0: campaignNo(cw.number) }) : '' });
}
async function loadVersions() {
  versions.value = (await api.get<{ items: VersionSummary[] }>(`${base()}/campaigns/${props.id}/versions`)).items;
  version.value = versions.value.length ? await api.get<Version>(`${base()}/campaigns/${props.id}/versions/current`) : null;
}
async function openVersion(n: number) {
  version.value = await api.get<Version>(`${base()}/campaigns/${props.id}/versions/${n}`);
}
async function loadDocs() {
  documents.value = (await api.get<{ items: Doc[] }>(`${base()}/campaigns/${props.id}/documents`)).items;
}
const onDocsChanged = () => Promise.all([loadDocs(), load(), loadApproval()]);
async function afterVersion(n: number, info?: { stage: string; tolerance: { within: boolean; reason: string } | null }) {
  editorOpen.value = false;
  $q.notify({ type: 'positive', message: tt('Версия {n} сохранена', { n: n }) });
  if (info?.tolerance) $q.notify({ type: info.tolerance.within ? 'info' : 'warning', timeout: 8000, message: info.tolerance.within
    ? tt('Версия {n} сохранена. Изменения в пределах допусков — кампания осталась согласованной, согласующие получили уведомление.', { n: n })
    : tt('Версия {n} сохранена, согласование сброшено. Отправьте кампанию на согласование заново.', { n: n }) });
  await Promise.all([load(), loadVersions(), loadDocs(), loadApproval()]);
}

const has = (a: string) => c.value?.actions.includes(a) ?? false;
// Ответственный КАМ (или ведущий кампанию, пока сеть без КАМа) — для него «Отменить кампанию» на виду.
const covering = computed(() => coveringOf(c.value?.owner.id));
const coveredMe = computed(() => (c.value && c.value.owner.id === state.me?.user_id ? coveredBy() : []));

/** «Что изменилось» к предыдущей версии: суммы, ROI и бренды — считает сервер, здесь только текст. */
const signedPct = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toLocaleString(intlLocale(), { maximumFractionDigits: 1 })} %`;
function changeLines(v: VersionSummary): string[] {
  if (v.first || !v.changes) return [tt('первая версия')];
  const ch = v.changes, sums: string[] = [], out: string[] = [];
  if (ch.investment_pct) sums.push(tt('инвестиции {p0}', { p0: signedPct(ch.investment_pct) }));
  if (ch.turnover_pct === -100) sums.push(tt('оборот не указан'));
  else if (ch.turnover_pct) sums.push(tt('оборот {p0}', { p0: signedPct(ch.turnover_pct) }));
  if (sums.length) out.push(sums.join(' · '));
  if (ch.roi_from !== null && ch.roi_to !== null && fmtRoi(ch.roi_from) !== fmtRoi(ch.roi_to)) out.push(`ROI ${fmtRoi(ch.roi_from)} → ${fmtRoi(ch.roi_to)}`);
  // Длинный список брендов сокращается: три названия и «ещё N».
  const brands = (label: string, names: string[], hidden: number) => {
    const total = names.length + hidden;
    if (!total) return;
    const shown = names.slice(0, 3), rest = total - shown.length;
    out.push(`${label}: ${[...shown, ...(rest ? [`${shown.length ? tt('ещё ') : ''}${rest} ${plural(rest, 'бренд', 'бренда', 'брендов')}`] : [])].join(', ')}`);
  };
  brands(tt('добавлены'), ch.added, ch.hidden_added);
  brands(tt('убраны'), ch.removed, ch.hidden_removed);
  return out.length ? out : [tt('суммы и бренды без изменений')];
}
// Кнопка отмены в шапке — тому, кто действует за КАМа: самому КАМу, его заместителю, а пока сеть без КАМа — ведущему.
const isOwner = computed(() => !!c.value && (c.value.owner.id === state.me?.user_id || !c.value.owner.id || Boolean(covering.value)));
const selectedEntities = computed(() => c.value?.legal_entities.filter((e) => e.selected) ?? []);
const currentIndex = computed(() => {
  const s = c.value?.stage ?? '';
  if (s === 'CLOSED') return STAGES.length;
  if (s === 'CANCELLED') {
    const last = c.value!.events.find((e) => e.to_stage === 'CANCELLED')?.from_stage ?? 'NEGOTIATION';
    return STAGES.indexOf(last as never);
  }
  return STAGES.indexOf(s as never);
});
const splitText = computed(() => ({ MONTH: tt('месяцам'), QUARTER: tt('кварталам'), FOUR_MONTHS: tt('периодам по четыре месяца'), HALF_YEAR: tt('полугодиям'), WHOLE: tt('периоду') } as Record<string, string>)[c.value?.type.period_split ?? 'QUARTER']);

const CHANGE_TEXT = (p: any) => (p?.changes?.length ? tt('Изменены: {p0}', { p0: p.changes.join(', ') }) : tt('Изменены реквизиты'));
/** «Передать в договоры» (§6.5): мастер импорта основной системы открывается в той же вкладке или переходом платформы. */
function transfer() {
  const url = c.value?.transfer_url;
  if (url) openInPlatform(url, { campaign_id: c.value!.id });
}

/** История: последние события сразу, остальные — по кнопке «Вся история» (решение Сергея 10.12.2026). */
const HISTORY_SHOWN = 6;
const historyOpen = ref(false);
const shownEvents = computed(() => (historyOpen.value ? c.value?.events ?? [] : (c.value?.events ?? []).slice(0, HISTORY_SHOWN)));
watch(() => props.id, () => { historyOpen.value = false; });
function toNetwork() {
  if (c.value) state.focus = { campaignId: c.value.id, target: 'network', seq: Date.now() };
}

function eventTitle(e: Campaign['events'][number]) {
  if (e.kind === 'CREATED') return tt('Кампания создана');
  if (e.kind === 'UPDATED') return CHANGE_TEXT(e.payload);
  if (e.kind === 'VERSION_CREATED') return tt('Версия {number}{p0}: {p1} инвестиций', { number: e.payload?.number, p0: e.payload?.side === 'NETWORK' ? tt(' (ответ сети)') : '', p1: fmtShort(e.payload?.total_investment) });
  if (e.kind === 'DOCUMENT_UPLOADED') return tt('Загружен документ «{file_name}»', { file_name: e.payload?.file_name });
  if (e.kind === 'CONTRACT_LINKED') return tt('Создан договор{p0} из файла «{file_name}»', { p0: e.payload?.number ? ` № ${e.payload.number}` : '', file_name: e.payload?.file_name });
  if (e.kind === 'CONTRACT_UNLINKED') return tt('Связь с договором{p0} отменена', { p0: e.payload?.number ? ` № ${e.payload.number}` : '' });
  if (e.kind === 'DOCUMENT_ARCHIVED') return tt('Документ «{file_name}» в архиве', { file_name: e.payload?.file_name });
  if (e.kind === 'APPROVAL_SUBMITTED') return tt('Отправлено на согласование: версия {p0}, маршрут «{template}»', { p0: e.payload?.number ?? e.payload?.version, template: e.payload?.template });
  if (e.kind === 'APPROVAL_DECISION' && e.payload?.at_submit) return tt('Согласовано при отправке: шаг «{title}»', { title: e.payload?.title });
  if (e.kind === 'APPROVAL_DECISION') return tt('{p0}: шаг «{title}»{p1}', { p0: e.payload?.decision === 'REJECT' ? tt('Отклонено') : tt('Согласовано'), title: e.payload?.title, p1: e.payload?.for_user_name ? tt(' (за {for_user_name})', { for_user_name: e.payload.for_user_name }) : '' });
  if (e.kind === 'APPROVAL_WITHDRAWN') return tt('Отправка отозвана с согласования');
  if (e.kind === 'DECISION_REVOKED') return tt('Согласование шага «{step}» отменено — шаг снова на решении', { step: e.payload?.step });
  if (e.kind === 'VERSION_WITHIN_TOLERANCE') return tt('Версия {number} после согласования — в пределах допусков, кампания осталась согласованной', { number: e.payload?.number });
  if (e.kind === 'PRICE_LIST_CHANGED') return tt('Справочник цен с версии {number}: «{to}»{p0}{p1}', { number: e.payload?.number, to: e.payload?.to, p0: e.payload?.to_main ? '' : tt(' (не основной)'), p1: e.payload?.from ? tt(', был «{from}»', { from: e.payload.from }) : '' });
  if (e.kind === 'ACTIVITY_DONE') return tt('{p0} с сетью', { p0: tt(String(e.payload?.kind_label ?? 'Активность')) });
  if (e.kind === 'STAGE') return `${STAGE_LABEL[e.from_stage ?? ''] ?? ''} → ${STAGE_LABEL[e.to_stage ?? ''] ?? ''}`;
  return e.kind;
}

async function load() {
  loading.value = true;
  try {
    const r = await api.getWithEtag<Campaign>(`${base()}/campaigns/${props.id}`);
    c.value = r.data;
    etag.value = r.etag ?? '';
    setCrumb(`${r.data.network.name} — ${r.data.title}`);
    announceTitle(`${r.data.network.name} — ${r.data.title}`);
  } catch (e) {
    error.value = e instanceof ApiError && e.status === 404 ? tt('Кампания не найдена или недоступна в вашей роли.') : (e as Error).message;
  } finally {
    loading.value = false;
  }
}

async function move(action: string, comment?: string) {
  const r = await run(() => api.post(`${base()}/campaigns/${props.id}/transitions`, { action, comment }, etag.value));
  if (r) {
    cancelDlg.value = false;
    $q.notify({ type: 'positive', message: action === 'CANCEL' ? tt('Кампания отменена') : tt('Этап: {p0}', { p0: STAGE_LABEL[r.data.stage] }) });
    await Promise.all([load(), loadApproval()]);
  } else if (err.message && !cancelDlg.value) {
    $q.notify({ type: 'negative', message: err.message });
    if (err.code === 'STALE_REVISION') await load();
  }
}

async function afterSave(warnings: { message: string }[]) {
  editDlg.value = false;
  for (const w of warnings) $q.notify({ type: 'warning', message: w.message, timeout: 6000 });
  $q.notify({ type: 'positive', message: tt('Изменения сохранены') });
  await load();
}

onMounted(async () => { await load(); if (c.value) await Promise.all([loadVersions(), loadDocs(), loadApproval()]); showFocus(); });
// Переход из уведомления: прокрутить к месту события и подсветить его на пару секунд.
// Нет такого места (панель не показана) — к началу карточки. Та же кампания — без перезагрузки.
let flashTimer: ReturnType<typeof setTimeout> | undefined;
async function showFocus() {
  const f = state.focus;
  if (!f || !c.value || f.campaignId !== c.value.id) return;
  state.focus = null;
  await nextTick();
  const el = document.querySelector<HTMLElement>(`[data-focus="${f.target}"]`) ?? document.querySelector<HTMLElement>('.headPanel');
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: f.target === 'deadline' || f.target === 'stage' ? 'center' : 'start' });
  document.querySelectorAll('.focusFlash').forEach((x) => x.classList.remove('focusFlash'));
  void el.offsetWidth;
  el.classList.add('focusFlash');
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => el.classList.remove('focusFlash'), 2400);
}
watch(() => state.focus?.seq, () => { void showFocus(); });
</script>
