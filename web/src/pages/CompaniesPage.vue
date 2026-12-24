<template>
  <div>
    <div class="pageHead">
      <div style="flex: 1">
        <div class="pageTitle">{{ tt('Компании') }}</div>
        <div class="note">{{ tt('Компании модуля, их администраторы и способ входа. Данные компании видны только сотрудникам с ролью в ней — в том числе администратору {company}.', { company: state.brand.company }) }}</div>
      </div>
      <button class="tdBtn primary" @click="openNew"><Icon id="plus" :size="15" /><span>{{ tt('Новая компания') }}</span></button>
    </div>

    <q-table class="tdTable companiesTable" flat row-key="id" :rows="rows" :columns="columns" :pagination="{ rowsPerPage: 0 }" hide-pagination :no-data-label="tt('Компаний нет')"
      @row-click="(_: unknown, r: CompanyRow) => openCard(r)">
      <template #body-cell-name="p"><q-td :props="p">
        <span style="font-weight: 500">{{ p.row.name }}</span>
        <span v-if="p.row.demo" class="pill purple nw" style="margin-left: 6px">{{ tt('демо') }}</span>
        <span v-if="p.row.disabled" class="pill red" style="margin-left: 6px">{{ tt('отключена') }}</span>
        <div class="muted ident">{{ p.row.code }}</div>
      </q-td></template>
      <template #body-cell-brand="p"><q-td :props="p"><span class="nw">{{ BRAND_LABEL[(p.row as CompanyRow).brand] }}</span><div class="muted">{{ p.row.seller_entity || tt('юрлицо не указано') }}</div></q-td></template>
      <template #body-cell-country="p"><q-td :props="p">{{ COUNTRY_LABEL[(p.row as CompanyRow).country] }} · {{ p.row.currency }}<div class="muted nw">{{ LOGIN_LABEL[(p.row as CompanyRow).login_mode] }}</div></q-td></template>
      <template #body-cell-admins="p"><q-td :props="p">
        <div v-for="a in (p.row as CompanyRow).admins.slice(0, 2)" :key="a.id" class="adminEmail" :title="a.display_name">{{ a.email }}</div>
        <div v-if="(p.row as CompanyRow).admins.length > 2" class="muted">{{ tt('ещё {p0}', { p0: (p.row as CompanyRow).admins.length - 2 }) }}</div>
        <span v-if="!(p.row as CompanyRow).admins.length" class="muted">—</span>
      </q-td></template>
      <template #body-cell-size="p"><q-td :props="p">
        <span class="nw">{{ p.row.members }} {{ plural(p.row.members, 'сотрудник', 'сотрудника', 'сотрудников') }}</span>
        <div class="muted nw">{{ p.row.campaigns }} {{ plural(p.row.campaigns, 'кампания', 'кампании', 'кампаний') }}</div>
      </q-td></template>
    </q-table>

    <!-- Новая компания -->
    <q-dialog v-if="creating" :model-value="true" persistent @hide="creating = null">
      <div class="q-card tdDialog">
        <div class="dlgHead"><div><div class="dlgTitle">{{ tt('Новая компания') }}</div><div class="dlgSub">{{ tt('Компания получит стартовые роли, типы кампаний и маршрут по умолчанию — без данных.') }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button></div>
        <form class="dlgBody" @submit.prevent="create">
          <div class="formGrid">
            <div><label class="fieldLabel" for="co-code">{{ tt('Код') }}<span class="req">*</span></label>
              <q-input for="co-code" v-model="creating.code" outlined dense maxlength="32" :aria-label="tt('Код')" hide-bottom-space autofocus :error="err.field === 'code'" />
              <div class="fieldHint">{{ tt('Как код компании в платформе {company}, например DEMO_KZ. Хранится заглавными буквами, после создания не меняется.', { company: state.brand.company }) }}</div></div>
            <div><label class="fieldLabel" for="co-name">{{ tt('Название') }}<span class="req">*</span></label>
              <q-input for="co-name" v-model="creating.name" outlined dense maxlength="250" :aria-label="tt('Название')" hide-bottom-space :error="err.field === 'name'" /></div>
            <CompanyFields :form="creating" :sellers="sellers" :err="err" creating />
            <div class="full sectionLabel">{{ tt('Первый администратор компании') }}</div>
            <div><label class="fieldLabel" for="co-ae">{{ tt('Почта') }}<span class="req">*</span></label>
              <q-input for="co-ae" v-model="creating.admin_email" type="email" outlined dense :aria-label="tt('Почта администратора')" hide-bottom-space :error="err.field === 'email'" /></div>
            <div><label class="fieldLabel" for="co-an">{{ tt('Имя') }}</label>
              <q-input for="co-an" v-model="creating.admin_name" outlined dense maxlength="120" :aria-label="tt('Имя администратора')" hide-bottom-space :error="err.field === 'display_name'" />
              <div class="fieldHint">{{ tt('Нужно, если учётной записи ещё нет.') }}</div></div>
            <div v-if="creating.login_mode === 'PLATFORM_AND_PASSWORD'" class="full"><label class="choice" :class="{ on: creating.temporary_password }"><input v-model="creating.temporary_password" type="checkbox" />
              <span><b>{{ tt('Выдать временный пароль') }}</b><small>{{ tt('Покажется один раз. Без него администратор войдёт из платформы.') }}</small></span></label></div>
          </div>
          <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
          <button type="submit" hidden />
        </form>
        <div class="dlgFoot"><button v-close-popup class="tdBtn">{{ tt('Отмена') }}</button><button class="tdBtn primary" :disabled="busy" @click="create">{{ tt('Создать компанию') }}</button></div>
      </div>
    </q-dialog>

    <!-- Карточка компании -->
    <q-dialog v-if="card" :model-value="true" persistent @hide="card = null">
      <div class="q-card tdDialog wide tabbed">
        <div class="dlgHead"><div><div class="dlgTitle">{{ card.name }} <span class="muted ident">{{ card.code }}</span></div>
          <div class="dlgSub">{{ card.members }} {{ plural(card.members, 'сотрудник', 'сотрудника', 'сотрудников') }} · {{ card.campaigns }} {{ plural(card.campaigns, 'кампания', 'кампании', 'кампаний') }}{{ card.me_member ? tt(' · у вас есть роль в компании') : '' }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button></div>
        <!-- Вкладки над прокручиваемой областью, у области постоянная высота: окно не меняет размер при переключении. -->
        <div class="subTabs" role="tablist">
          <button v-for="t in cardTabs" :key="t.key" role="tab" :class="{ active: tab === t.key }" :aria-selected="tab === t.key" @click="tab = t.key">{{ t.label }}</button>
        </div>
        <div class="dlgBody" style="padding-top: 14px">
          <!-- Почему компании нет в списке справа вверху — по сохранённым данным (22.12.2026). -->
          <div v-if="hiddenWhy(card).length" class="banner warn" style="margin-bottom: 12px">
            <Icon id="alert-triangle" :size="15" />
            <div style="flex: 1"><b>{{ tt('Компании нет в вашем списке справа вверху') }}</b>
              <div v-for="w in hiddenWhy(card)" :key="w">{{ w }}</div></div>
            <button v-if="!card.me_member" class="tdBtn compact" :disabled="busy" @click="joinMe">{{ tt('Подключить меня') }}</button>
          </div>

          <form v-if="tab === 'main'" @submit.prevent="saveCard">
            <div class="formGrid">
              <div class="full"><label class="fieldLabel" for="cc-name">{{ tt('Название') }}<span class="req">*</span></label>
                <q-input for="cc-name" v-model="form.name" outlined dense maxlength="250" :aria-label="tt('Название')" hide-bottom-space :error="err.field === 'name'" /></div>
              <CompanyFields :form="form" :sellers="sellers" :err="err" :locked-currency="card.campaigns > 0 || card.has_prior" />
              <div class="full"><label class="choice" :class="{ on: form.disabled }"><input v-model="form.disabled" type="checkbox" />
                <span><b>{{ tt('Компания отключена') }}</b><small>{{ tt('Сессии сотрудников перестают действовать, вход из платформы отклоняется. Данные сохраняются.') }}</small></span></label></div>
            </div>
            <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
            <div class="row justify-end" style="margin-top: 12px"><button class="tdBtn primary" :disabled="busy" @click.prevent="saveCard">{{ tt('Сохранить') }}</button></div>
          </form>

          <div v-else-if="tab === 'admins'">
            <table class="miniTable" style="width: 100%; margin-bottom: 14px">
              <thead><tr><th>{{ tt('Администратор') }}</th><th>{{ tt('Почта') }}</th></tr></thead>
              <tbody>
                <tr v-for="a in card.admins" :key="a.id"><td>{{ a.display_name }}</td><td class="ident">{{ a.email }}</td></tr>
                <tr v-if="!card.admins.length"><td colspan="2" class="muted">{{ tt('Администраторов нет.') }}</td></tr>
              </tbody>
            </table>
            <div class="sectionLabel">{{ tt('Подключить учётную запись') }}</div>
            <div class="note" style="margin-bottom: 8px">{{ tt('Новая учётная запись привяжется по почте при первом входе из платформы. Сотрудника другой компании модуля подключает только администратор {company}.', { company: state.brand.company }) }}</div>
            <div class="formGrid">
              <div><label class="fieldLabel" for="cm-e">{{ tt('Почта') }}<span class="req">*</span></label><q-input for="cm-e" v-model="member.email" type="email" outlined dense :aria-label="tt('Почта')" hide-bottom-space :error="err.field === 'email'" /></div>
              <div><label class="fieldLabel" for="cm-n">{{ tt('Имя') }}</label><q-input for="cm-n" v-model="member.display_name" outlined dense maxlength="120" :aria-label="tt('Имя')" hide-bottom-space :error="err.field === 'display_name'" /></div>
              <div class="full"><label class="choice" :class="{ on: member.admin }"><input v-model="member.admin" type="checkbox" /><span><b>{{ tt('Администратор компании') }}</b><small>{{ tt('Без этой отметки — сотрудник без ролей: роли назначает администратор компании.') }}</small></span></label></div>
              <div v-if="card.login_mode === 'PLATFORM_AND_PASSWORD'" class="full"><label class="choice" :class="{ on: member.temporary_password }"><input v-model="member.temporary_password" type="checkbox" /><span><b>{{ tt('Выдать временный пароль') }}</b><small>{{ tt('Только для новой учётной записи; покажется один раз.') }}</small></span></label></div>
            </div>
            <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
            <div class="row justify-end" style="margin-top: 12px"><button class="tdBtn primary" :disabled="busy || !member.email.trim()" @click="addMember">{{ tt('Подключить') }}</button></div>
          </div>

          <div v-else-if="tab === 'mdm'">
            <!-- Подключение к MDM (решения Сергея 11–13.12.2026): реквизиты, справочники таблицей, действия кнопками;
                 форма — только при подключении и замене ключа. -->
            <template v-if="card.mdm_key_prefix && !mdmEditing">
              <div class="mdmHead"><div class="sectionLabel">{{ tt('Подключение') }}</div>
                <span v-if="card.mdm_status" class="pill" :class="card.mdm_status.ok ? 'green' : 'red'">{{ card.mdm_status.ok ? tt('Работает') : tt('Ошибка') }}</span>
                <span v-else class="pill gray">{{ tt('Не проверено') }}</span></div>
              <table class="miniTable kv">
                <tbody>
                  <tr><td>{{ tt('Адрес') }}</td><td class="ident">{{ card.mdm_url }}</td></tr>
                  <tr><td>{{ tt('Клиент MDM') }}</td><td>{{ card.mdm_status?.client ? `${card.mdm_status.client.name} · ${card.mdm_status.client.code}` : '—' }}</td></tr>
                  <tr><td>{{ tt('Ключ') }}</td><td class="ident">{{ card.mdm_key_prefix }}</td></tr>
                  <tr><td>{{ tt('Проверено') }}</td><td>{{ card.mdm_status ? fmtTime(card.mdm_status.at) : '—' }}<span v-if="card.mdm_status?.catalog" class="muted">{{ ' ' }}{{ tt('· справочник {p0}', { p0: card.mdm_status.catalog.state === 'PUBLISHED' ? `№${card.mdm_status.catalog.number ?? '—'}` : tt('не опубликован') }) }}</span></td></tr>
                </tbody>
              </table>
              <div v-if="card.mdm_status && !card.mdm_status.ok" class="banner warn" style="margin-top: 12px">
                <Icon id="alert-triangle" :size="15" />
                <div class="mdmLines"><div>{{ card.mdm_status.error }}</div>
                  <ul v-if="card.mdm_status.issues?.length" class="mdmIssues">
                    <li v-for="(i, n) in card.mdm_status.issues.slice(0, 15)" :key="n">{{ i }}</li>
                    <li v-if="card.mdm_status.issues.length > 15">{{ tt('…и ещё {p0}', { p0: card.mdm_status.issues.length - 15 }) }}</li>
                  </ul></div>
              </div>
              <template v-if="card.mdm_status?.totals">
                <div class="sectionLabel" style="margin-top: 16px">{{ tt('Справочники из MDM') }}</div>
                <table class="miniTable">
                  <thead><tr><th>{{ tt('Справочник') }}</th><th class="num" style="width: 90px">{{ tt('Записей') }}</th><th>{{ tt('Последнее обновление') }}</th></tr></thead>
                  <tbody>
                    <tr><td>{{ tt('Регионы') }}</td><td class="num">{{ card.mdm_status.totals.regions }}</td><td>{{ geoNote(card.mdm_status.geo) }}</td></tr>
                    <tr><td>{{ tt('Бренды') }}</td><td class="num">{{ card.mdm_status.totals.brands }}</td><td>{{ catNote(card.mdm_status, 'brands') }}</td></tr>
                    <tr><td>SKU</td><td class="num">{{ card.mdm_status.totals.skus }}</td><td>{{ catNote(card.mdm_status, 'skus') }}</td></tr>
                  </tbody>
                </table>
                <div v-if="card.mdm_status.geo?.missing?.length" class="fieldHint">{{ tt('Регионов сетей нет в MDM, оставлены как есть: {p0}.', { p0: card.mdm_status.geo.missing.join(', ') }) }}</div>
              </template>
              <div class="row items-center" style="margin-top: 16px; gap: 8px">
                <button class="tdBtn danger" :disabled="busy" @click="mdmOff">{{ tt('Отключить') }}</button>
                <div class="spacer" />
                <button class="tdBtn" :disabled="busy" @click="mdmEdit">{{ tt('Изменить') }}</button>
                <button class="tdBtn primary" :disabled="busy" @click="mdmCheck">{{ tt('Проверить подключение') }}</button>
              </div>
            </template>
            <template v-else>
              <div class="formGrid">
                <div class="full"><label class="fieldLabel" for="md-url">{{ tt('Адрес MDM') }}<span class="req">*</span></label>
                  <q-input for="md-url" v-model="mdmForm.url" outlined dense hide-bottom-space autocomplete="off" :aria-label="tt('Адрес MDM')" placeholder="https://mdm-app.demo.truedata.tech" :error="err.field === 'url'" /></div>
                <div class="full"><label class="fieldLabel" for="md-key">{{ tt('Ключ API') }}<span v-if="!card.mdm_key_prefix" class="req">*</span></label>
                  <q-input for="md-key" v-model="mdmForm.key" type="password" outlined dense hide-bottom-space autocomplete="new-password" :aria-label="tt('Ключ API MDM')"
                    :placeholder="card.mdm_key_prefix ? tt('Сохранён {mdm_key_prefix} — вставьте новый, чтобы заменить', { mdm_key_prefix: card.mdm_key_prefix }) : 'mdmk_…'" :error="err.field === 'key'" />
                  <div class="fieldHint">{{ tt('Выпускается в MDM: «Проверка и выпуск» → «Внешние системы». Хранится зашифрованным.') }}</div></div>
              </div>
              <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
              <div class="row items-center justify-end" style="margin-top: 16px; gap: 8px">
                <button v-if="card.mdm_key_prefix" class="tdBtn" :disabled="busy" @click="mdmEditing = false">{{ tt('Отмена') }}</button>
                <button class="tdBtn primary" :disabled="busy || !mdmForm.url.trim() || (!mdmForm.key.trim() && (!card.mdm_key_prefix || mdmForm.url.trim() === card.mdm_url))" @click="mdmSave">{{ card.mdm_key_prefix ? tt('Сохранить и проверить') : tt('Подключить') }}</button>
              </div>
            </template>
          </div>

          <div v-else-if="tab === 'demo'">
            <div v-if="card.demo_data" class="banner" style="margin-bottom: 12px">{{ tt('Демо-данные наполнены {p0}{p1}.', { p0: fmtDate(card.demo_data.filled_on), p1: card.demo_data.shifted_days ? tt(', даты сдвинуты на {shifted_days} дн.', { shifted_days: card.demo_data.shifted_days }) : '' }) }}</div>
            <template v-if="!card.campaigns">
              <div class="sectionLabel">{{ tt('Наполнить демо-данными') }}</div>
              <div class="note" style="margin-bottom: 8px">{{ tt('{p0} Суммы и пороги маршрутов — в валюте компании ({currency}). Под пятью ключевыми ролями пройдёт показ. Маршруты показа: КАМ → руководитель КАМ → финансовый директор. Остальные вымышленные сотрудники входа не имеют.', { p0: card.country === 'KZ'
                ? tt('Казахстанский набор: 12 сетей с БИН по регионам РК, факт прошлого года и около 40 кампаний на всех этапах.')
                : card.country === 'UA' ? tt('Украинский набор: 24 сети с ЄДРПОУ по регионам Украины, факт прошлого года и около 80 кампаний на всех этапах. Тексты — на языке компании.')
                : tt('Российский набор: 24 сети с ИНН, факт прошлого года и около 80 кампаний на всех этапах.'), currency: card.currency }) }}</div>
              <div class="note" style="margin-bottom: 8px">{{ form.login_mode === 'PLATFORM'
                ? tt('Почты уже подставлены, их можно изменить. Под тестовыми почтами из платформы не войти: открывайте роли кнопкой «Войти как сотрудник» или укажите почты учётных записей платформы.')
                : tt('Почты уже подставлены, их можно изменить. Роли на показе открываются кнопкой «Войти как сотрудник» в «Пользователях».') }}</div>
              <div class="formGrid">
                <div v-for="k in KEY_ROLES" :key="k.key"><label class="fieldLabel" :for="`kr-${k.key}`">{{ k.label }}<span class="req">*</span></label>
                  <q-input :for="`kr-${k.key}`" v-model="keyEmails[k.key]" type="email" outlined dense :aria-label="k.label" hide-bottom-space :placeholder="tt('почта в платформе')" :error="err.field === `key_emails.${k.key}`" /></div>
              </div>
              <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
              <div class="row justify-end" style="margin-top: 12px"><button class="tdBtn primary" :disabled="busy || KEY_ROLES.some((k) => !keyEmails[k.key]?.trim())" @click="fill">{{ tt('Наполнить демо-данными') }}</button></div>
            </template>
            <template v-else>
              <template v-if="card.demo_data && card.demo_accounts">
                <div class="sectionLabel">{{ tt('Учётные записи показа') }}</div>
                <div class="miniWrap" style="margin-bottom: 6px"><table class="miniTable"><tbody>
                  <tr v-for="k in KEY_ROLES" :key="k.key"><td class="muted" style="width: 200px">{{ k.label }}</td><td style="font-weight: 500">{{ card.demo_accounts[k.key] || '—' }}</td></tr>
                </tbody></table></div>
                <div class="note" style="margin-bottom: 18px">{{ tt('Открыть модуль под ролью: «Пользователи» → сотрудник → «Войти как сотрудник». После сброса эти почты подставятся снова.') }}</div>
              </template>
              <div class="sectionLabel">{{ tt('Сдвинуть даты к сегодняшнему дню') }}</div>
              <div class="note" style="margin-bottom: 8px">{{ tt('События, сроки шагов, контрольные даты и встречи сдвигаются на одинаковый интервал, чтобы показ не выглядел просроченным. Периоды условий и прошлый год не меняются.') }}</div>
              <div class="row justify-end" style="margin-bottom: 18px"><button class="tdBtn" :disabled="busy" @click="shift">{{ tt('Сдвинуть даты') }}</button></div>
              <div class="sectionLabel">{{ tt('Сбросить демо-данные') }}</div>
              <div class="note" style="margin-bottom: 8px">{{ tt('Удаляет кампании, версии, документы, переписку, уведомления и сети. Компания, её настройки, роли и привязки учётных записей остаются. Для подтверждения введите код компании.') }}</div>
              <div class="row items-center no-wrap" style="gap: 10px">
                <q-input v-model="confirmCode" outlined dense :placeholder="card.code" :aria-label="tt('Код компании для подтверждения')" hide-bottom-space style="width: 200px" :error="err.field === 'confirm_code'" />
                <button class="tdBtn danger" :disabled="busy || confirmCode !== card.code" @click="reset">{{ tt('Сбросить демо-данные') }}</button>
              </div>
              <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
            </template>
          </div>

          <div v-else-if="tab === 'log'">
            <table class="miniTable" style="width: 100%">
              <thead><tr><th style="width: 150px">{{ tt('Когда') }}</th><th>{{ tt('Действие') }}</th><th>{{ tt('Кто') }}</th></tr></thead>
              <tbody>
                <tr v-for="e in events" :key="e.id"><td>{{ fmtTime(e.recorded_at) }}</td><td>{{ EVENT_LABEL[e.action] ?? e.action }}{{ eventNote(e) }}</td><td>{{ e.actor_name }}</td></tr>
                <tr v-if="!events.length"><td colspan="3" class="muted">{{ tt('Записей нет.') }}</td></tr>
              </tbody>
            </table>
          </div>
        </div>
        <div class="dlgFoot"><button v-close-popup class="tdBtn">{{ tt('Закрыть') }}</button></div>
      </div>
    </q-dialog>

    <!-- Временный пароль показывается один раз -->
    <q-dialog v-if="shownPassword" :model-value="true" @hide="shownPassword = null">
      <div class="q-card tdDialog narrow">
        <div class="dlgHead"><div><div class="dlgTitle">{{ tt('Временный пароль') }}</div><div class="dlgSub">{{ tt('{email} — пароль показывается один раз, при первом входе его нужно сменить.', { email: shownPassword.email }) }}</div></div></div>
        <div class="dlgBody"><div class="mono" style="font-size: 15px; user-select: all">{{ shownPassword.password }}</div></div>
        <div class="dlgFoot"><button v-close-popup class="tdBtn primary">{{ tt('Готово') }}</button></div>
      </div>
    </q-dialog>
  </div>
</template>

<script setup lang="ts">
import { tt } from '../i18n';
import { computed, defineComponent, h, onMounted, reactive, ref, watch, type PropType } from 'vue';
import { useQuasar } from 'quasar';
import { api } from '../api';
import { announceTitle, refreshMe, state } from '../store';
import { useCommand } from '../command';
import { fmtDate, fmtTime, plural } from '../format';
import Icon from '../components/Icon.vue';
import TdSelect from '../components/TdSelect.vue';

type Country = 'RU' | 'KZ' | 'UA';
type Currency = 'RUB' | 'KZT' | 'UAH' | 'EUR' | 'USD';
type BrandCode = 'TRUEDATA' | 'OMNI';
type LoginMode = 'PLATFORM' | 'PLATFORM_AND_PASSWORD';
interface CompanyRow {
  id: string; code: string; name: string; country: Country; currency: Currency; seller_entity: string | null; brand: BrandCode;
  demo: boolean; login_mode: LoginMode; locale: 'ru' | 'en'; time_zone: string; disabled: boolean; offer_rows: OfferRows; offer_volume: OfferVolume; offer_invest: OfferInvest; members: number; campaigns: number; has_prior: boolean; me_member: boolean;
  demo_data: { filled_on: string; shifted_days?: number } | null; demo_accounts: Record<string, string> | null; admins: { id: string; email: string; display_name: string }[];
  mdm_url: string | null; mdm_key_prefix: string | null; mdm_status: MdmStatus | null;
}
interface MdmStatus { ok: boolean; at: string; error?: string; client?: { code: string; name: string }; catalog?: { state: string; number?: number }; regions?: number;
  geo?: { updated: boolean; renamed_networks: number; missing?: string[] };
  brands?: CatalogSync; issues?: string[]; totals?: { regions: number; brands: number; skus: number } }
interface CatalogSync { updated: boolean; brands?: Record<'added' | 'renamed' | 'archived' | 'restored', number>; skus?: Record<'added' | 'changed' | 'archived' | 'restored', number> }
type OfferRows = 'BRAND' | 'SKU'; type OfferVolume = 'MONEY' | 'QTY'; type OfferInvest = 'MONEY' | 'PCT';
interface Form { country: Country; currency: Currency; seller_entity: string; brand: BrandCode; demo: boolean; login_mode: LoginMode; locale: 'ru' | 'en'; time_zone: string; name: string; disabled?: boolean;
  offer_rows: OfferRows; offer_volume: OfferVolume; offer_invest: OfferInvest }
const SIGN: Record<Currency, string> = { RUB: '₽', KZT: '₸', UAH: '₴', EUR: '€', USD: '$' };
interface PlatformEvent { id: string; action: string; recorded_at: string; actor_name: string; after: Record<string, unknown> | null }

const BRAND_LABEL: Record<BrandCode, string> = { TRUEDATA: 'TrueData · PharmaCheck', OMNI: 'OMNI Digital · DataTrade' };
const COUNTRY_LABEL: Record<Country, string> = { RU: tt('Россия'), KZ: tt('Казахстан'), UA: tt('Украина') };
const LOGIN_LABEL: Record<LoginMode, string> = { PLATFORM: tt('Только через платформу'), PLATFORM_AND_PASSWORD: tt('Платформа и пароль') };
const DEFAULT_CURRENCY: Record<Country, Currency> = { RU: 'RUB', KZ: 'KZT', UA: 'UAH' };
// Часовой пояс компании (v0.10.0): «сегодня», сроки и просрочки считаются по нему. По умолчанию — по стране.
const DEFAULT_ZONE: Record<Country, string> = { RU: 'Europe/Moscow', KZ: 'Asia/Almaty', UA: 'Europe/Kyiv' };
const ZONES: { value: string; label: string }[] = [
  { value: 'Europe/Kaliningrad', label: tt('Калининград, UTC+2') }, { value: 'Europe/Moscow', label: tt('Москва, UTC+3') },
  { value: 'Europe/Samara', label: tt('Самара, UTC+4') }, { value: 'Asia/Yekaterinburg', label: tt('Екатеринбург, UTC+5') },
  { value: 'Asia/Omsk', label: tt('Омск, UTC+6') }, { value: 'Asia/Novosibirsk', label: tt('Новосибирск, UTC+7') },
  { value: 'Asia/Krasnoyarsk', label: tt('Красноярск, UTC+7') }, { value: 'Asia/Irkutsk', label: tt('Иркутск, UTC+8') },
  { value: 'Asia/Yakutsk', label: tt('Якутск, UTC+9') }, { value: 'Asia/Vladivostok', label: tt('Владивосток, UTC+10') },
  { value: 'Asia/Magadan', label: tt('Магадан, UTC+11') }, { value: 'Asia/Kamchatka', label: tt('Камчатка, UTC+12') },
  { value: 'Asia/Almaty', label: tt('Казахстан, UTC+5') }, { value: 'Europe/Kyiv', label: tt('Киев, UTC+2 / летом UTC+3') },
];
const KEY_ROLES = [
  { key: 'kam', label: tt('КАМ') }, { key: 'head', label: tt('Руководитель КАМ') }, { key: 'cfo', label: tt('Финансовый директор') },
  { key: 'brand', label: tt('Бренд-менеджер') }, { key: 'admin', label: tt('Администратор компании') },
];
const EVENT_LABEL: Record<string, string> = {
  'company.create': tt('Компания создана'), 'company.update': tt('Карточка изменена'), 'company.admin': tt('Назначен администратор'),
  'company.member': tt('Подключена учётная запись'), 'demo.fill': tt('Наполнены демо-данные'), 'demo.reset': tt('Сброшены демо-данные'), 'demo.shift': tt('Сдвинуты даты'),
  'company.mdm': tt('Изменено подключение к MDM'), 'company.mdm_check': tt('Проверено подключение к MDM'),
};

// Общие поля карточки и формы создания: страна, валюта, бренд, юрлицо-продавец, способ входа, демо.
const CompanyFields = defineComponent({
  props: { form: { type: Object as PropType<Form>, required: true }, sellers: { type: Array as PropType<{ brand: BrandCode; seller_entity: string }[]>, required: true },
    err: { type: Object as PropType<{ field: string | null }>, required: true }, lockedCurrency: Boolean, creating: Boolean },
  setup(props) {
    const field = (label: string, control: unknown, hint?: string, req = false) => h('div', [
      h('label', { class: 'fieldLabel' }, [label, req ? h('span', { class: 'req' }, '*') : null]), control as never, hint ? h('div', { class: 'fieldHint' }, hint) : null]);
    const sel = (key: keyof Form, options: { value: string; label: string }[], aria: string, onSet?: (v: string) => void) => h(TdSelect, {
      modelValue: props.form[key], options, style: 'width: 100%', 'aria-label': aria, error: props.err.field === key,
      'onUpdate:modelValue': (v: unknown) => { (props.form as unknown as Record<string, unknown>)[key] = v; onSet?.(v as string); },
    });
    const sellerOptions = () => [...new Set(props.sellers.filter((s) => s.brand === props.form.brand).map((s) => s.seller_entity))];
    const sellerShown = ref<string[]>(sellerOptions());
    // Единственное юрлицо бренда подставляется само; юрлицо другого бренда при смене бренда снимается (как в MDM).
    const fitSeller = () => {
      const own = sellerOptions(); const f = props.form;
      const foreign = props.sellers.some((s) => s.brand !== f.brand && s.seller_entity === f.seller_entity) && !own.includes(f.seller_entity);
      if (!f.seller_entity || foreign) f.seller_entity = own.length === 1 ? own[0]! : '';
      sellerShown.value = own;
    };
    watch(() => [props.form.brand, props.sellers], fitSeller, { immediate: true });
    return () => {
      const f = props.form;
      return [
        field(tt('Страна'), sel('country', [{ value: 'RU', label: tt('Россия — ИНН') }, { value: 'KZ', label: tt('Казахстан — БИН') }, { value: 'UA', label: tt('Украина — ЄДРПОУ') }], tt('Страна'),
          (v) => { if (!props.lockedCurrency) f.currency = DEFAULT_CURRENCY[v as Country]; f.time_zone = DEFAULT_ZONE[v as Country]; }), tt('Задаёт код юрлиц сетей, регионы, валюту и часовой пояс по умолчанию.'), true),
        field(tt('Валюта'), props.lockedCurrency
          ? h('div', { class: 'note', style: 'padding-top: 6px' }, tt('{currency} — не меняется: в компании уже есть суммы', { currency: f.currency }))
          : sel('currency', [{ value: 'RUB', label: 'RUB, ₽' }, { value: 'KZT', label: 'KZT, ₸' }, { value: 'UAH', label: 'UAH, ₴' }, { value: 'EUR', label: 'EUR, €' }, { value: 'USD', label: 'USD, $' }], tt('Валюта')), undefined, true),
        field(tt('Часовой пояс'), sel('time_zone', ZONES, tt('Часовой пояс')), tt('По нему считаются «сегодня», сроки шагов и просрочки.'), true),
        field(tt('Бренд публикации'), sel('brand', [{ value: 'TRUEDATA', label: BRAND_LABEL.TRUEDATA }, { value: 'OMNI', label: BRAND_LABEL.OMNI }], tt('Бренд публикации')),
          tt('Компания открывается только по адресу своего бренда.'), true),
        // Юрлица бренда — списком в стиле портала, новое можно вписать (вместо браузерного datalist, 14.12.2026).
        field(tt('Юрлицо-продавец'), h(TdSelect, {
          modelValue: f.seller_entity, options: sellerShown.value, style: 'width: 100%', 'aria-label': tt('Юрлицо-продавец'),
          error: props.err.field === 'seller_entity', placeholder: tt('Выберите или впишите юрлицо'), maxlength: 200,
          'use-input': true, 'fill-input': true, 'hide-selected': true, 'input-debounce': 0, 'new-value-mode': 'add-unique',
          onFilter: (val: string, update: (fn: () => void) => void) => update(() => {
            const q = val.trim().toLowerCase();
            sellerShown.value = sellerOptions().filter((s) => !q || s.toLowerCase().includes(q));
          }),
          'onInputValue': (v: string) => { f.seller_entity = v; },
          'onUpdate:modelValue': (v: unknown) => { f.seller_entity = String(v ?? ''); },
        }), tt('Юрлицо {company}, от имени которого продаём.', { company: state.brand.company }), true),
        field(tt('Язык модуля'), sel('locale', [{ value: 'ru', label: 'Русский' }, { value: 'en', label: 'English' }], tt('Язык модуля')),
          tt('Интерфейс, письма и файлы Excel. Администратор компании может сменить язык в настройках.')),
        field(tt('Демо'), h('label', { class: ['choice', { on: f.demo }] }, [
          h('input', { type: 'checkbox', checked: f.demo, onChange: (e: Event) => {
            f.demo = (e.target as HTMLInputElement).checked;
            // Новая демо-компания без входа по паролю бесполезна: на показ заходят по почте и паролю.
            if (props.creating) f.login_mode = f.demo ? 'PLATFORM_AND_PASSWORD' : 'PLATFORM';
          } }),
          h('span', [h('b', tt('Демонстрационная компания')), h('small', tt('Доступны наполнение и сброс демо-данных.'))]),
        ])),
        // Способ входа — двумя вариантами с пояснением, а не списком (решение Сергея 22.12.2026): из одних названий разница не видна.
        h('div', { class: 'full', role: 'radiogroup', 'aria-label': tt('Способ входа') }, [
          h('label', { class: 'fieldLabel' }, [tt('Способ входа'), h('span', { class: 'req' }, '*')]),
          h('div', { class: 'choiceGrid' }, ([
            ['PLATFORM_AND_PASSWORD', tt('Сотрудники входят по почте и паролю на странице модуля или переходят из платформы {product}. Для демо, проверок и клиентов без платформы.', { product: state.brand.product })],
            ['PLATFORM', tt('Сотрудники открывают модуль только из меню платформы {product}, пароля у модуля нет. Кто вошёл по почте и паролю, этой компании не увидит.', { product: state.brand.product })],
          ] as [LoginMode, string][]).map(([value, hint]) => h('label', { class: ['choice', { on: f.login_mode === value }], key: value }, [
            h('input', { type: 'radio', name: props.creating ? 'login-new' : 'login-card', value, checked: f.login_mode === value, onChange: () => { f.login_mode = value; } }),
            h('span', [h('b', LOGIN_LABEL[value]), h('small', hint)]),
          ]))),
        ]),
        // Структура условий — сразу при создании (решение Сергея 14.12.2026): демо-данные и первые кампании идут в ней.
        h('div', { class: 'full sectionLabel' }, tt('Структура условий')),
        // Названия — решение Сергея 16.12.2026: «Детализация предложения»; «Оборот считаем в» — деньгах или упаковках.
        field(tt('Детализация предложения'), sel('offer_rows', [{ value: 'BRAND', label: tt('Бренды') }, { value: 'SKU', label: 'SKU' }], tt('Детализация предложения'),
          (v) => { if (v !== 'SKU') f.offer_volume = 'MONEY'; }), tt('По SKU — строки по SKU внутри бренда; SKU и цены — в «Брендах и SKU» и «Справочниках цен».')),
        field(tt('Оборот считаем в'), sel('offer_volume', [{ value: 'MONEY', label: tt('Деньгах, {sign}', { sign: SIGN[f.currency] }) },
          ...(f.offer_rows === 'SKU' ? [{ value: 'QTY', label: tt('Упаковках') }] : [])], tt('Оборот считаем в')),
          f.offer_volume === 'QTY' ? tt('Оборот в деньгах = упаковки × цена основного справочника. У демо-компании справочник заводит наполнение.') : tt('Упаковки — только при детализации по SKU.')),
        field(tt('Инвестиции'), sel('offer_invest', [{ value: 'MONEY', label: tt('В {sign}', { sign: SIGN[f.currency] }) }, { value: 'PCT', label: tt('Процент от оборота') }], tt('Инвестиции'))),
        h('div', { class: 'fieldHint', style: 'align-self: end' }, tt('Действует для новых кампаний. Администратор компании может сменить структуру в настройках.')),
      ];
    };
  },
});

const $q = useQuasar();
const rows = ref<CompanyRow[]>([]);
const sellers = ref<{ brand: BrandCode; seller_entity: string }[]>([]);
const { err, busy, run, reset: resetErr } = useCommand();
const columns = [
  { name: 'name', label: tt('Компания'), field: 'name', align: 'left' as const },
  { name: 'brand', label: tt('Бренд и продавец'), field: 'brand', align: 'left' as const },
  { name: 'country', label: tt('Страна и вход'), field: 'country', align: 'left' as const },
  { name: 'admins', label: tt('Администраторы'), field: 'admins', align: 'left' as const },
  { name: 'size', label: tt('Состав'), field: 'campaigns', align: 'right' as const },
];

/** Почему компания не открывается у вошедшего — те же условия, что при проверке сессии на сервере (auth.principalFromToken). */
function hiddenWhy(c: CompanyRow): string[] {
  const out: string[] = [];
  if (c.disabled) out.push(tt('Компания отключена — снимите отметку на вкладке «Карточка».'));
  if (c.brand !== state.brand.code) out.push(tt('Бренд публикации — {p0}: компания открывается только по адресу этого бренда.', { p0: BRAND_LABEL[c.brand] }));
  if (c.login_mode === 'PLATFORM' && state.me?.via === 'PASSWORD') out.push(tt('Способ входа — «Только через платформу», а вы вошли по почте и паролю. Выберите «Платформа и пароль» на вкладке «Карточка».'));
  if (!c.me_member) out.push(tt('Вы не подключены к компании.'));
  return out;
}
async function load() {
  const r = await api.get<{ items: CompanyRow[]; sellers: { brand: BrandCode; seller_entity: string }[] }>('/platform/companies');
  rows.value = r.items;
  sellers.value = r.sellers;
  if (card.value) card.value = r.items.find((c) => c.id === card.value!.id) ?? null;
}
/** После изменений список компаний справа вверху обновляется сразу, без перезагрузки страницы. */
async function reloadAll() { await load(); await refreshMe(); }

// Создание
const creating = ref<(Form & { code: string; admin_email: string; admin_name: string; temporary_password: boolean }) | null>(null);
function openNew() {
  resetErr();
  creating.value = { code: '', name: '', country: 'RU', currency: 'RUB', time_zone: 'Europe/Moscow', seller_entity: '', brand: state.brand.code, demo: false, login_mode: 'PLATFORM', locale: 'ru', offer_rows: 'BRAND', offer_volume: 'MONEY', offer_invest: 'MONEY', admin_email: '', admin_name: '', temporary_password: false };
}
const shownPassword = ref<{ email: string; password: string } | null>(null);
async function create() {
  const c = creating.value!;
  const r = await run(() => api.post<{ id: string; admin: { email: string; temporary_password: string | null } }>('/platform/companies', { ...c, admin_name: c.admin_name || undefined }));
  if (!r) return;
  creating.value = null;
  $q.notify({ type: 'positive', message: tt('Компания создана') });
  if (r.data.admin.temporary_password) shownPassword.value = { email: r.data.admin.email, password: r.data.admin.temporary_password };
  await reloadAll();
  const made = rows.value.find((x) => x.id === r.data.id);
  // Компания создана, но вошедшему не видна: сразу открывается карточка с причиной (если не показан временный пароль).
  if (made && hiddenWhy(made).length && !shownPassword.value) await openCard(made);
}

// Карточка
const card = ref<CompanyRow | null>(null);
const tab = ref<'main' | 'admins' | 'mdm' | 'demo' | 'log'>('main');
const cardTabs = computed(() => [
  { key: 'main' as const, label: tt('Карточка') }, { key: 'admins' as const, label: tt('Администраторы') }, { key: 'mdm' as const, label: 'MDM' },
  ...(card.value?.demo ? [{ key: 'demo' as const, label: tt('Демо-данные') }] : []), { key: 'log' as const, label: tt('Журнал') },
]);
const form = reactive<Form>({ name: '', country: 'RU', currency: 'RUB', time_zone: 'Europe/Moscow', seller_entity: '', brand: 'TRUEDATA', demo: false, login_mode: 'PLATFORM', locale: 'ru', disabled: false, offer_rows: 'BRAND', offer_volume: 'MONEY', offer_invest: 'MONEY' });
const member = reactive({ email: '', display_name: '', admin: true, temporary_password: false });
const keyEmails = reactive<Record<string, string>>({});
const confirmCode = ref('');
const mdmForm = reactive({ url: '', key: '' });
const mdmEditing = ref(false);
const events = ref<PlatformEvent[]>([]);
const presetKeys = () => { for (const k of KEY_ROLES) keyEmails[k.key] = card.value?.demo_accounts?.[k.key] ?? ''; };
async function openCard(c: CompanyRow) {
  resetErr();
  card.value = c;
  tab.value = 'main';
  Object.assign(form, { name: c.name, country: c.country, currency: c.currency, time_zone: c.time_zone ?? DEFAULT_ZONE[c.country], seller_entity: c.seller_entity ?? '', brand: c.brand, demo: c.demo, login_mode: c.login_mode, locale: c.locale ?? 'ru', disabled: c.disabled,
    offer_rows: c.offer_rows ?? 'BRAND', offer_volume: c.offer_volume ?? 'MONEY', offer_invest: c.offer_invest ?? 'MONEY' });
  Object.assign(member, { email: '', display_name: '', admin: true, temporary_password: false });
  presetKeys();
  confirmCode.value = '';
  Object.assign(mdmForm, { url: c.mdm_url ?? 'https://mdm-app.demo.truedata.tech', key: '' });
  mdmEditing.value = false;
  events.value = (await api.get<{ items: PlatformEvent[] }>('/platform/events', { company: c.id })).items;
}
async function after(message: string, type: 'positive' | 'warning' = 'positive') {
  $q.notify({ type, message });
  await reloadAll();
  presetKeys();
  if (card.value) events.value = (await api.get<{ items: PlatformEvent[] }>('/platform/events', { company: card.value.id })).items;
}
async function saveCard() {
  const c = card.value!;
  const changed = Object.fromEntries(Object.entries(form).filter(([k, v]) => (c as unknown as Record<string, unknown>)[k] !== v && !(k === 'seller_entity' && !v && !c.seller_entity)));
  if (!Object.keys(changed).length) return;
  if (await run(() => api.patch(`/platform/companies/${c.id}`, changed))) await after(tt('Сохранено'));
}
async function joinMe() {
  const r = await run(() => api.post(`/platform/companies/${card.value!.id}/members`, { email: state.me!.email, admin: true }));
  if (r) await after(tt('Вы подключены как администратор компании'));
}
async function addMember() {
  const c = card.value!;
  const r = await run(() => api.post<{ email: string; temporary_password: string | null }>(`/platform/companies/${c.id}/members`, { ...member, display_name: member.display_name || undefined }));
  if (!r) return;
  if (r.data.temporary_password) shownPassword.value = { email: r.data.email, password: r.data.temporary_password };
  Object.assign(member, { email: '', display_name: '', admin: true, temporary_password: false });
  await after(tt('Учётная запись подключена'));
}
async function fill() {
  const c = card.value!;
  const r = await run(() => api.post<{ campaigns: number }>(`/platform/companies/${c.id}/demo/fill`, { key_emails: keyEmails }));
  if (r) await after(tt('Демо-данные наполнены: {campaigns} кампаний', { campaigns: r.data.campaigns }));
}
async function shift() {
  const r = await run(() => api.post<{ days: number }>(`/platform/companies/${card.value!.id}/demo/shift-dates`, {}));
  if (r) await after(r.data.days ? tt('Даты сдвинуты на {days} дн.', { days: r.data.days }) : tt('Даты уже актуальны'));
}
async function reset() {
  const r = await run(() => api.post(`/platform/companies/${card.value!.id}/demo/reset`, { confirm_code: confirmCode.value }));
  if (r) { confirmCode.value = ''; await after(tt('Демо-данные сброшены')); }
}
// Подключение к MDM: сохранить адрес и ключ, сразу проверить; ключ из поля стирается после сохранения.
async function mdmSave() {
  const c = card.value!;
  const r = await run(() => api.put(`/platform/companies/${c.id}/mdm`, { url: mdmForm.url.trim(), ...(mdmForm.key.trim() ? { key: mdmForm.key.trim() } : {}) }));
  if (!r) return;
  mdmForm.key = '';
  mdmEditing.value = false;
  await mdmCheck();
}
async function mdmCheck() {
  const r = await run(() => api.post<MdmStatus>(`/platform/companies/${card.value!.id}/mdm/check`, {}));
  if (r) await after(r.data.ok ? tt('Подключение к MDM работает') : tt('Подключение к MDM не прошло проверку'), r.data.ok ? 'positive' : 'warning');
}
async function mdmOff() {
  const r = await run(() => api.put(`/platform/companies/${card.value!.id}/mdm`, { key: null }));
  if (r) { mdmForm.key = ''; await after(tt('MDM отключён')); }
}
// Колонка «Последнее обновление» таблицы справочников MDM.
function geoNote(g: MdmStatus['geo']) {
  if (!g) return '—';
  if (!g.updated) return tt('совпадают с MDM');
  return g.renamed_networks ? tt('обновлены; новые названия у {renamed_networks} {p0}', { renamed_networks: g.renamed_networks, p0: plural(g.renamed_networks, 'сети', 'сетей', 'сетей') }) : tt('обновлены');
}
function catNote(st: MdmStatus, kind: 'brands' | 'skus') {
  const b = st.brands;
  if (!b) return st.ok ? '—' : tt('не обновлены');
  if (!b.updated) return tt('совпадают с MDM');
  const n: Record<string, number> = b[kind] ?? {};
  const parts = [[tt('новых'), n.added], [tt('изменено'), kind === 'brands' ? n.renamed : n.changed], [tt('в архив'), n.archived], [tt('из архива'), n.restored]]
    .filter(([, v]) => v).map(([w, v]) => `${w} ${v}`);
  return parts.length ? parts.join(', ') : tt('совпадают с MDM');
}
function mdmEdit() { resetErr(); mdmForm.key = ''; mdmForm.url = card.value?.mdm_url ?? mdmForm.url; mdmEditing.value = true; }
function eventNote(e: PlatformEvent) {
  const a = e.after ?? {};
  if (e.action === 'company.mdm_check') return a.ok ? tt(': работает') : `: ${String(a.error ?? tt('ошибка'))}`;
  if (e.action === 'company.mdm') return a.url ? tt(': {p0}, ключ {p1}', { p0: String(a.url), p1: String(a.key) }) : tt(': отключено');
  if (typeof a.email === 'string') return `: ${a.email}`;
  if (typeof a.days === 'number') return tt(': на {days} дн.', { days: a.days });
  if (typeof a.campaigns === 'number') return tt(': {campaigns} кампаний', { campaigns: a.campaigns });
  return '';
}

onMounted(() => { announceTitle(tt('Компании')); void load(); });
</script>
