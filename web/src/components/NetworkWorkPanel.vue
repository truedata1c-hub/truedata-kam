<template>
  <div class="panel">
    <div class="panelHead">
      <div class="panelTitle">{{ tt('Работа с сетью') }}</div>
      <div class="tdTabs small" role="tablist" :aria-label="tt('Работа с сетью')" style="margin-left: 10px">
        <button role="tab" :class="{ active: tab === 'activities' }" :aria-selected="tab === 'activities'" @click="tab = 'activities'">{{ tt('Активности · {activities}', { activities: activities.length }) }}</button>
        <button role="tab" :class="{ active: tab === 'contacts' }" :aria-selected="tab === 'contacts'" @click="tab = 'contacts'">{{ tt('Контакты сети · {activeContacts}', { activeContacts: activeContacts.length }) }}</button>
      </div>
      <div class="spacer" />
      <button v-if="tab === 'activities' && canEditActivities" class="tdBtn" @click="openActivity(null)"><Icon id="plus" :size="15" /><span>{{ tt('Активность') }}</span></button>
      <button v-if="tab === 'contacts' && canEditContacts" class="tdBtn" @click="openContact(null)"><Icon id="plus" :size="15" /><span>{{ tt('Контакт') }}</span></button>
    </div>
    <div class="panelBody">
      <template v-if="tab === 'activities'">
        <div v-if="!activities.length" class="muted">{{ tt('Встреч, звонков и писем пока нет. Завершённые активности попадают в историю кампании.') }}</div>
        <!-- Лента, а не таблица: активности читают как хронику, главное — цель и итог (решение Сергея 09.12.2026,
             как в Salesforce/Dynamics/HubSpot). Сверху запланированные по возрастанию даты, ниже прошедшие по убыванию. -->
        <template v-else>
          <section v-for="g in groups" :key="g.key" class="actGroup">
            <div class="actGroupTitle">{{ g.title }} · {{ g.items.length }}</div>
            <article v-for="a in g.items" :key="a.id" class="actItem" :class="{ inactive: a.status === 'CANCELLED', clickRow: canEditActivities }"
                     @click="canEditActivities && openActivity(a)">
              <!-- Тип активности — значком; слово в подсказке и для экранного диктора, в тексте не повторяется (решение Сергея 09.12.2026). -->
              <span class="actIcon" :class="a.kind" role="img" :aria-label="KIND[a.kind]" :title="KIND[a.kind]"><Icon :id="KIND_ICON[a.kind] ?? 'calendar'" :size="16" /></span>
              <div class="actMain">
                <div class="actHead">
                  <div class="actTitle">{{ a.purpose || KIND[a.kind] }}</div>
                  <span class="pill" :class="STATUS[a.status].tone">{{ STATUS[a.status].label }}</span>
                  <button v-if="canEditActivities" class="iconBtn" :aria-label="tt('Действия: {p0} {p1}', { p0: KIND[a.kind], p1: fmtTime(a.at) })" @click.stop><Icon id="dots-vertical" :size="16" />
                    <q-menu anchor="bottom right" self="top right"><q-list dense style="min-width: 170px">
                      <q-item v-if="a.status === 'PLANNED'" v-close-popup clickable @click="openActivity(a)"><q-item-section>{{ tt('Записать итог') }}</q-item-section></q-item>
                      <q-item v-close-popup clickable @click="openActivity(a)"><q-item-section>{{ tt('Изменить') }}</q-item-section></q-item>
                    </q-list></q-menu>
                  </button>
                </div>
                <div class="actMeta">{{ fmtTime(a.at) }}<template v-if="a.contact_name"> · {{ a.contact_name }}<template v-if="a.contact_position">, {{ a.contact_position.toLowerCase() }}</template></template></div>
                <template v-if="a.outcome">
                  <div :ref="(el) => watchClamp(a.id, el as HTMLElement | null)" class="actOutcome" :class="{ open: expanded.has(a.id) }"><b>{{ tt('Итог:') }}</b> {{ a.outcome }}</div>
                  <button v-if="clamped.has(a.id) || expanded.has(a.id)" class="actMore" @click.stop="toggleOutcome(a.id)">{{ expanded.has(a.id) ? tt('Свернуть') : tt('Показать полностью') }}</button>
                </template>
                <div v-else-if="a.status === 'PLANNED'" class="actMeta">{{ tt('Итог запишите после {p0}.', { p0: a.kind === 'EMAIL' ? tt('ответа сети') : a.kind === 'CALL' ? tt('звонка') : tt('встречи') }) }}</div>
              </div>
            </article>
          </section>
        </template>
      </template>
      <template v-else>
        <div v-if="!contacts.length" class="muted">{{ tt('Контактов сети пока нет.') }}</div>
        <!-- Список, а не таблица: на половине экрана колонкам не хватает места (решение Сергея 09.12.2026, как связанные
             списки Salesforce и карточки HubSpot). Ключевые сверху, остальные по алфавиту, архивные — под ссылкой. -->
        <template v-else>
          <article v-for="c in contactList" :key="c.id" class="ctItem" :class="{ inactive: c.archived_at, clickRow: canEditContacts && !c.archived_at }"
                   @click="canEditContacts && !c.archived_at && openContact(c)">
            <div class="actHead">
              <div class="actTitle">{{ c.name }}<span v-if="c.is_key" class="pill purple" style="margin-left: 8px">{{ tt('ключевой') }}</span><span v-if="c.archived_at" class="pill gray" style="margin-left: 8px">{{ tt('архив') }}</span></div>
              <button v-if="canEditContacts && !c.archived_at" class="iconBtn" :aria-label="tt('Действия: {name}', { name: c.name })" @click.stop><Icon id="dots-vertical" :size="16" />
                <q-menu anchor="bottom right" self="top right"><q-list dense style="min-width: 170px">
                  <q-item v-close-popup clickable @click="openContact(c)"><q-item-section>{{ tt('Изменить') }}</q-item-section></q-item>
                  <q-item v-close-popup clickable @click="archiveContact(c)"><q-item-section>{{ tt('Убрать в архив') }}</q-item-section></q-item>
                </q-list></q-menu>
              </button>
            </div>
            <div v-if="c.position" class="ctPosition">{{ c.position }}</div>
            <div class="ctReach">
              <a v-if="c.phone" class="ctLink phone" :href="`tel:${c.phone.replace(/[^\d+]/g, '')}`" @click.stop><Icon id="phone" :size="14" />{{ c.phone }}</a>
              <span v-else class="ctNone">{{ tt('телефон не указан') }}</span>
              <a v-if="c.email" class="ctLink mail" :href="`mailto:${c.email}`" :title="c.email" @click.stop><Icon id="mail-01" :size="14" /><span class="ctMail">{{ c.email }}</span></a>
              <span v-else class="ctNone">{{ tt('почта не указана') }}</span>
            </div>
            <div v-if="c.note" class="ctNote">{{ c.note }}</div>
          </article>
          <button v-if="archivedContacts.length" class="actMore" style="margin-top: 8px" @click="showArchived = !showArchived">
            {{ showArchived ? tt('Скрыть архивные') : tt('Показать архивные · {archivedContacts}', { archivedContacts: archivedContacts.length }) }}</button>
        </template>
      </template>
    </div>

    <q-dialog v-if="actDlg" :model-value="true" @hide="actDlg = false">
      <div class="q-card tdDialog narrow">
        <div class="dlgHead"><div><div class="dlgTitle">{{ actId ? tt('Активность') : tt('Новая активность') }}</div><div class="dlgSub">{{ tt('Встреча, звонок или письмо по кампании. Итог завершённой активности виден в истории.') }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button></div>
        <div class="dlgBody">
          <div class="formGrid">
            <div><label class="fieldLabel">{{ tt('Формат') }}</label><TdSelect v-model="act.kind" :options="kindOptions" :aria-label="tt('Формат')" style="width: 100%" /></div>
            <div><label class="fieldLabel" for="ac-at">{{ tt('Дата и время') }}</label>
              <!-- Дата — TdDate, время — TdTime: без браузерного datetime-local (решение Сергея 11.12.2026). -->
              <div class="dateTime"><TdDate for="ac-at" v-model="actDate" :aria-label="tt('Дата')" :error="err.field === 'at'" /><TdTime v-model="actTime" :aria-label="tt('Время')" :error="err.field === 'at'" /></div></div>
            <div class="full"><label class="fieldLabel">{{ tt('Контакт') }}</label><TdSelect v-model="act.contact_id" :options="contactOptions" clearable :placeholder="tt('Без контакта')" :aria-label="tt('Контакт')" style="width: 100%" /></div>
            <div class="full"><label class="fieldLabel" for="ac-p">{{ tt('Цель') }}</label><q-input for="ac-p" v-model="act.purpose" type="textarea" autogrow outlined dense maxlength="1000" hide-bottom-space :aria-label="tt('Цель')" :error="err.field === 'purpose'" /></div>
            <div class="full"><label class="fieldLabel">{{ tt('Статус') }}</label>
              <div class="tdTabs small" role="radiogroup" :aria-label="tt('Статус')">
                <button v-for="s in ['PLANNED', 'DONE', 'CANCELLED']" :key="s" role="radio" :aria-checked="act.status === s" :class="{ active: act.status === s }" @click="act.status = s">{{ STATUS[s]!.label }}</button>
              </div></div>
            <div v-if="act.status === 'DONE'" class="full"><label class="fieldLabel" for="ac-o">{{ tt('Итог') }}<span class="req">*</span></label><q-input for="ac-o" v-model="act.outcome" type="textarea" autogrow outlined dense maxlength="2000" hide-bottom-space :aria-label="tt('Итог')" :error="err.field === 'outcome'" /></div>
          </div>
          <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
        </div>
        <div class="dlgFoot"><button v-close-popup class="tdBtn">{{ tt('Отмена') }}</button><button class="tdBtn primary" :disabled="busy" @click="saveActivity">{{ tt('Сохранить') }}</button></div>
      </div>
    </q-dialog>

    <q-dialog v-if="conDlg" :model-value="true" @hide="conDlg = false">
      <div class="q-card tdDialog narrow">
        <div class="dlgHead"><div><div class="dlgTitle">{{ conId ? tt('Контакт сети') : tt('Новый контакт сети') }}</div><div class="dlgSub">{{ tt('Контакты общие для всех кампаний сети {networkName}.', { networkName: networkName }) }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button></div>
        <div class="dlgBody">
          <div class="formGrid">
            <div class="full"><label class="fieldLabel" for="cn-n">{{ tt('Имя') }}<span class="req">*</span></label><q-input for="cn-n" v-model="con.name" outlined dense maxlength="120" hide-bottom-space :aria-label="tt('Имя')" :error="err.field === 'name'" /></div>
            <div class="full"><label class="fieldLabel" for="cn-p">{{ tt('Должность в сети') }}</label><q-input for="cn-p" v-model="con.position" outlined dense maxlength="120" hide-bottom-space :aria-label="tt('Должность')" /></div>
            <div><label class="fieldLabel" for="cn-t">{{ tt('Телефон') }}</label><q-input for="cn-t" v-model="con.phone" outlined dense maxlength="40" hide-bottom-space :aria-label="tt('Телефон')" /></div>
            <div><label class="fieldLabel" for="cn-e">{{ tt('Почта') }}</label><q-input for="cn-e" v-model="con.email" outlined dense maxlength="320" hide-bottom-space :aria-label="tt('Почта')" :error="err.field === 'email'" /></div>
            <div class="full"><label class="fieldLabel" for="cn-no">{{ tt('Заметка') }}</label><q-input for="cn-no" v-model="con.note" outlined dense maxlength="500" hide-bottom-space :aria-label="tt('Заметка')" /></div>
            <div class="full"><label class="choice" :class="{ on: con.is_key }"><input v-model="con.is_key" type="checkbox" /><span><b>{{ tt('Ключевой контакт') }}</b><small>{{ tt('Принимает решения по условиям.') }}</small></span></label></div>
          </div>
          <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
        </div>
        <div class="dlgFoot"><button v-close-popup class="tdBtn">{{ tt('Отмена') }}</button><button class="tdBtn primary" :disabled="busy" @click="saveContact">{{ tt('Сохранить') }}</button></div>
      </div>
    </q-dialog>
  </div>
</template>

<script setup lang="ts">
import { tt } from '../i18n';
import { computed, onMounted, reactive, ref } from 'vue';
import { useQuasar } from 'quasar';
import { api } from '../api';
import { base } from '../store';
import { useCommand } from '../command';
import { fmtTime } from '../format';
import Icon from './Icon.vue';
import TdTime from './TdTime.vue';
import TdDate from './TdDate.vue';
import TdSelect from './TdSelect.vue';

const props = defineProps<{ campaignId: string; networkId: string; networkName: string }>();
const emit = defineEmits<{ changed: [] }>();
const $q = useQuasar();
const { err, busy, run } = useCommand();
interface Activity { id: string; kind: string; at: string; status: 'PLANNED' | 'DONE' | 'CANCELLED'; purpose: string; outcome: string; contact_id: string | null; contact_name: string | null; contact_position: string | null }
interface Contact { id: string; name: string; position: string; phone: string; email: string; note: string; is_key: boolean; archived_at: string | null }
const KIND: Record<string, string> = { MEETING: tt('Встреча'), CALL: tt('Звонок'), EMAIL: tt('Письмо') };
const KIND_ICON: Record<string, string> = { MEETING: 'users-01', CALL: 'phone', EMAIL: 'mail-01' };
const groups = computed(() => {
  const planned = activities.value.filter((a) => a.status === 'PLANNED').sort((x, y) => x.at.localeCompare(y.at));
  const past = activities.value.filter((a) => a.status !== 'PLANNED').sort((x, y) => y.at.localeCompare(x.at));
  return [{ key: 'planned', title: tt('Запланировано'), items: planned }, { key: 'past', title: tt('Прошедшие'), items: past }].filter((g) => g.items.length);
});
// Итог сворачивается до трёх строк; «Показать полностью» — только если текст действительно не поместился.
const expanded = reactive(new Set<string>());
const clamped = reactive(new Set<string>());
function watchClamp(id: string, el: HTMLElement | null) {
  if (!el || expanded.has(id)) return;
  requestAnimationFrame(() => { if (el.scrollHeight > el.clientHeight + 1) clamped.add(id); else clamped.delete(id); });
}
function toggleOutcome(id: string) { if (expanded.has(id)) expanded.delete(id); else expanded.add(id); }
const STATUS: Record<string, { label: string; tone: string }> = { PLANNED: { label: tt('запланирована'), tone: 'amber' }, DONE: { label: tt('завершена'), tone: 'green' }, CANCELLED: { label: tt('отменена'), tone: 'gray' } };
const kindOptions = Object.entries(KIND).map(([value, label]) => ({ value, label }));
const tab = ref<'activities' | 'contacts'>('activities');
const activities = ref<Activity[]>([]);
const contacts = ref<Contact[]>([]);
const canEditActivities = ref(false);
const canEditContacts = ref(false);
const activeContacts = computed(() => contacts.value.filter((c) => !c.archived_at));
const archivedContacts = computed(() => contacts.value.filter((c) => c.archived_at));
const showArchived = ref(false);
const byKeyThenName = (x: Contact, y: Contact) => Number(y.is_key) - Number(x.is_key) || x.name.localeCompare(y.name, 'ru');
const contactList = computed(() => [...[...activeContacts.value].sort(byKeyThenName), ...(showArchived.value ? [...archivedContacts.value].sort(byKeyThenName) : [])]);
const contactOptions = computed(() => activeContacts.value.map((c) => ({ label: c.position ? `${c.name} · ${c.position}` : c.name, value: c.id })));

async function load() {
  const [a, c] = await Promise.all([
    api.get<{ items: Activity[]; can_edit: boolean }>(`${base()}/campaigns/${props.campaignId}/activities`),
    api.get<{ items: Contact[]; can_edit: boolean }>(`${base()}/networks/${props.networkId}/contacts`),
  ]);
  activities.value = a.items; canEditActivities.value = a.can_edit;
  contacts.value = c.items; canEditContacts.value = c.can_edit;
}

const actDlg = ref(false);
const actId = ref<string | null>(null);
const act = reactive({ kind: 'MEETING', at: '', contact_id: null as string | null, purpose: '', outcome: '', status: 'PLANNED' });
/** act.at — «ГГГГ-ММ-ДДTЧЧ:ММ» по местному времени; в форме дата и время — отдельными полями. */
const actDate = computed({ get: () => act.at.slice(0, 10), set: (d: string) => { act.at = d ? `${d}T${act.at.slice(11, 16) || '10:00'}` : ''; } });
const actTime = computed({ get: () => act.at.slice(11, 16), set: (t: string) => { if (act.at.slice(0, 10)) act.at = `${act.at.slice(0, 10)}T${t}`; } });
const localInput = (iso: string) => { const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
function openActivity(a: Activity | null) {
  actId.value = a?.id ?? null;
  const next = new Date(); next.setDate(next.getDate() + 1); next.setHours(11, 0, 0, 0);
  Object.assign(act, a ? { kind: a.kind, at: localInput(a.at), contact_id: a.contact_id, purpose: a.purpose, outcome: a.outcome, status: a.status === 'PLANNED' ? 'DONE' : a.status }
    : { kind: 'MEETING', at: localInput(next.toISOString()), contact_id: activeContacts.value.find((c) => c.is_key)?.id ?? null, purpose: '', outcome: '', status: 'PLANNED' });
  err.message = ''; err.field = null;
  actDlg.value = true;
}
async function saveActivity() {
  const body = { ...act, at: new Date(act.at).toISOString() };
  const path = `${base()}/campaigns/${props.campaignId}/activities${actId.value ? `/${actId.value}` : ''}`;
  if (await run(() => (actId.value ? api.put(path, body) : api.post(path, body)))) {
    actDlg.value = false;
    $q.notify({ type: 'positive', message: tt('Активность сохранена') });
    await load();
    emit('changed');
  }
}

const conDlg = ref(false);
const conId = ref<string | null>(null);
const con = reactive({ name: '', position: '', phone: '', email: '', note: '', is_key: false });
function openContact(c: Contact | null) {
  conId.value = c?.id ?? null;
  Object.assign(con, c ? { name: c.name, position: c.position, phone: c.phone, email: c.email, note: c.note, is_key: c.is_key } : { name: '', position: '', phone: '', email: '', note: '', is_key: false });
  err.message = ''; err.field = null;
  conDlg.value = true;
}
async function saveContact() {
  const r = await run(() => (conId.value ? api.put(`${base()}/contacts/${conId.value}`, con) : api.post(`${base()}/networks/${props.networkId}/contacts`, con)));
  if (r) { conDlg.value = false; $q.notify({ type: 'positive', message: tt('Контакт сохранён') }); await load(); }
}
async function archiveContact(c: Contact) {
  const r = await run(() => api.put(`${base()}/contacts/${c.id}`, { archived: true }));
  if (r) { $q.notify({ type: 'positive', message: tt('{name} — в архиве', { name: c.name }) }); await load(); } else if (err.message) $q.notify({ type: 'negative', message: err.message });
}
onMounted(load);
</script>

<style scoped>
.actGroup + .actGroup { margin-top: 16px; }
.actGroupTitle { font-size: 12px; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: 0.03em; margin-bottom: 4px; }
.actItem { display: grid; grid-template-columns: 32px minmax(0, 1fr); column-gap: 12px; padding: 12px 8px; border-bottom: 1px solid var(--line); border-radius: 6px; }
.actItem:last-child { border-bottom: 0; }
.actItem.clickRow { cursor: pointer; }
.actItem.clickRow:hover { background: var(--hover); }
.actItem.inactive { opacity: 0.6; }
.actIcon { width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; background: var(--purple-soft); color: var(--purple); }
.actIcon.CALL { background: var(--green-soft); color: var(--green); }
.actIcon.EMAIL { background: var(--blue-soft); color: var(--blue); }
.actHead { display: flex; align-items: center; gap: 8px; min-height: 24px; }
.actTitle { font-weight: 600; color: var(--ink); flex: 1; min-width: 0; line-height: 20px; }
.actMeta { color: var(--muted); font-size: 12px; line-height: 18px; margin-top: 2px; }
.actOutcome { margin-top: 6px; color: var(--text); line-height: 20px; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; white-space: pre-wrap; }
.actOutcome b { font-weight: 500; color: var(--ink); }
.actOutcome.open { display: block; -webkit-line-clamp: unset; }
.actMore { margin-top: 4px; padding: 0; border: 0; background: none; color: var(--purple); font: inherit; font-size: 12px; font-weight: 500; cursor: pointer; }
.actMore:hover { text-decoration: underline; }
.ctItem { padding: 12px 8px; border-bottom: 1px solid var(--line); border-radius: 6px; }
.ctItem:last-of-type { border-bottom: 0; }
.ctItem.clickRow { cursor: pointer; }
.ctItem.clickRow:hover { background: var(--hover); }
.ctItem.inactive { opacity: 0.6; }
.ctPosition { color: var(--text); line-height: 20px; margin-top: 2px; }
.ctReach { display: flex; flex-wrap: wrap; column-gap: 18px; row-gap: 4px; margin-top: 6px; font-size: 12px; line-height: 20px; min-width: 0; }
.ctLink { display: inline-flex; align-items: center; gap: 6px; color: var(--text); text-decoration: none; min-width: 0; max-width: 100%; }
.ctLink :deep(svg) { color: var(--muted); flex: none; }
.ctLink:hover { color: var(--purple); }
.ctLink.phone { white-space: nowrap; }
.ctMail { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ctNone { color: var(--muted); }
.ctNote { margin-top: 6px; color: var(--muted); font-size: 12px; line-height: 18px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.outcome { white-space: normal; max-width: none; }
</style>
