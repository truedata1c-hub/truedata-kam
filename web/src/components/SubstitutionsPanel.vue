<template>
  <div class="panel">
    <div class="panelHead">
      <div class="panelTitle">{{ admin ? tt('Замещения') : tt('Замещение на время отсутствия') }}</div>
      <div class="spacer" />
      <button class="tdBtn" @click="open"><Icon id="plus" :size="15" /><span>{{ admin ? tt('Назначить замещение') : tt('Назначить заместителя') }}</span></button>
    </div>
    <div class="panelBody">
      <div class="note" style="margin-bottom: 8px">{{ tt('Заместитель на эти даты ведёт кампании отсутствующего КАМа (версии, документы, работа с сетью, переписка, отправка на согласование) и решает его шаги согласования. В истории кампании — «заместитель за отсутствующего». Назначить и завершить замещение может сам сотрудник, его руководитель или администратор.') }}</div>
      <div class="miniWrap">
        <table class="miniTable">
          <thead><tr><th>{{ tt('Отсутствует') }}</th><th>{{ tt('Заместитель') }}</th><th>{{ tt('Даты') }}</th><th>{{ tt('Комментарий') }}</th><th style="width: 110px"></th></tr></thead>
          <tbody>
            <tr v-for="s in items" :key="s.id" :class="{ inactive: s.past }">
              <td>{{ s.user_name }}</td>
              <td>{{ s.deputy_name }}</td>
              <td>{{ fmtDate(s.from) }} – {{ fmtDate(s.to) }} <span v-if="s.active" class="pill green">{{ tt('сейчас') }}</span></td>
              <td><span class="cellSub">{{ s.comment || '—' }}</span></td>
              <td class="actionCell"><button v-if="!s.past && s.can_manage" class="tdBtn compact" @click="askEnd(s)">{{ s.active ? tt('Завершить') : tt('Удалить') }}</button></td>
            </tr>
            <tr v-if="!items.length"><td colspan="5" class="muted">{{ tt('Замещений нет.') }}</td></tr>
          </tbody>
        </table>
      </div>
    </div>

    <q-dialog v-if="dlg" :model-value="true" @hide="dlg = false">
      <div class="q-card tdDialog narrow">
        <div class="dlgHead"><div><div class="dlgTitle">{{ tt('Замещение') }}</div><div class="dlgSub">{{ tt('Действует включительно по дату окончания.') }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button></div>
        <div class="dlgBody">
          <div class="formGrid">
            <div v-if="pickAbsentee" class="full">
              <label class="fieldLabel">{{ tt('Кто отсутствует') }}<span class="req">*</span></label>
              <TdSelect v-model="form.user_id" :options="absenteeOptions" :aria-label="tt('Кто отсутствует')" :error="err.field === 'user_id'" />
            </div>
            <div class="full">
              <label class="fieldLabel">{{ tt('Заместитель') }}<span class="req">*</span></label>
              <TdSelect v-model="form.deputy_id" :options="peopleOptions.filter((p) => p.value !== form.user_id)" :aria-label="tt('Заместитель')" :error="err.field === 'deputy_id'" />
            </div>
            <div><label class="fieldLabel" for="sb-from">{{ tt('С') }}<span class="req">*</span></label><TdDate for="sb-from" v-model="form.from" :error="err.field === 'from'" :aria-label="tt('С')" /></div>
            <div><label class="fieldLabel" for="sb-to">{{ tt('По') }}<span class="req">*</span></label><TdDate for="sb-to" v-model="form.to" :error="err.field === 'to'" :aria-label="tt('По')" /></div>
            <div class="full"><label class="fieldLabel" for="sb-c">{{ tt('Комментарий') }}</label><q-input for="sb-c" v-model="form.comment" outlined dense maxlength="500" hide-bottom-space :placeholder="tt('Например, отпуск')" :aria-label="tt('Комментарий')" /></div>
          </div>
          <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
        </div>
        <div class="dlgFoot"><button v-close-popup class="tdBtn">{{ tt('Отмена') }}</button><button class="tdBtn primary" :disabled="busy || !form.deputy_id" @click="save">{{ tt('Сохранить') }}</button></div>
      </div>
    </q-dialog>

    <q-dialog v-if="ending" :model-value="true" @hide="ending = null">
      <div class="q-card tdDialog narrow">
        <div class="dlgHead"><div><div class="dlgTitle">{{ ending.active ? tt('Завершить замещение?') : tt('Удалить замещение?') }}</div>
          <div class="dlgSub">{{ tt('{user_name} · заместитель {deputy_name} · {p0} – {p1}', { user_name: ending.user_name, deputy_name: ending.deputy_name, p0: fmtDate(ending.from), p1: fmtDate(ending.to) }) }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button></div>
        <div class="dlgBody">
          <template v-if="ending.active">
            <p>{{ tt('С сегодняшнего дня кампании и шаги согласования снова ведёт {user_name}. У заместителя доступ к ним по замещению закроется.', { user_name: ending.user_name }) }}</p>
            <p>{{ tt('Сделанное за время замещения остаётся: версии, документы, отправки и решения сохранены в истории с пометкой «за» и именем отсутствующего. Заместитель и отсутствующий получат уведомление.') }}</p>
          </template>
          <p v-else>{{ tt('Замещение ещё не началось — оно будет удалено. Заместитель получит уведомление об отмене.') }}</p>
          <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
        </div>
        <div class="dlgFoot"><button v-close-popup class="tdBtn">{{ tt('Отмена') }}</button><button class="tdBtn danger" :disabled="busy" @click="end">{{ ending.active ? tt('Завершить') : tt('Удалить') }}</button></div>
      </div>
    </q-dialog>
  </div>
</template>

<script setup lang="ts">
import { tt } from '../i18n';
import { computed, onMounted, reactive, ref } from 'vue';
import { useQuasar } from 'quasar';
import { api } from '../api';
import { base, refreshMe, refreshPending, state } from '../store';
import { useCommand } from '../command';
import { fmtDate } from '../format';
import Icon from './Icon.vue';
import TdDate from './TdDate.vue';
import TdSelect from './TdSelect.vue';

const props = defineProps<{ admin?: boolean }>();
interface Sub { id: string; user_id: string; user_name: string; deputy_id: string; deputy_name: string; from: string; to: string; comment: string; active: boolean; past: boolean; can_manage: boolean }
const $q = useQuasar();
const items = ref<Sub[]>([]);
const people = ref<{ id: string; name: string }[]>([]);
const absentees = ref<{ id: string; name: string }[]>([]);
const ending = ref<Sub | null>(null);
/** Выбор отсутствующего — администратору и руководителю (себя или подчинённого); КАМ назначает заместителя себе. */
const pickAbsentee = computed(() => props.admin || absentees.value.length > 1);
const absenteeOptions = computed(() => absentees.value.map((p) => ({ label: p.id === myId.value ? tt('{name} (я)', { name: p.name }) : p.name, value: p.id })));
const dlg = ref(false);
const myId = computed(() => state.me?.user_id ?? '');
/** Сегодня по часовому поясу компании (сервер проверяет даты по нему же): в 00:00–03:00 МСК дата в UTC ещё вчерашняя. */
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: state.ref?.time_zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const form = reactive({ user_id: '' as string | null, deputy_id: null as string | null, from: today(), to: today(), comment: '' });
const { err, busy, run, reset: resetErr } = useCommand();
const peopleOptions = computed(() => people.value.map((p) => ({ label: p.name, value: p.id })));

async function load() {
  const r = await api.get<{ items: Sub[]; people: { id: string; name: string }[]; absentees: { id: string; name: string }[] }>(`${base()}/substitutions`);
  items.value = r.items;
  people.value = r.people;
  absentees.value = r.absentees;
}
function open() {
  Object.assign(form, { user_id: myId.value, deputy_id: null, from: today(), to: today(), comment: '' });
  resetErr();
  dlg.value = true;
}
async function save() {
  const body = { ...form, user_id: pickAbsentee.value ? form.user_id : undefined };
  if (await run(() => api.post(`${base()}/substitutions`, body))) {
    dlg.value = false;
    $q.notify({ type: 'positive', message: tt('Замещение назначено') });
    await reloadAll();
  }
}
/** После назначения или завершения обновляем и профиль: плашки «Вас замещает» / «Замещение: …», строки в карточке
 *  и на «Согласовании», счётчик решений берутся из /me и иначе остаются прежними до перезагрузки (замечание Сергея 11.12.2026). */
async function reloadAll() { await Promise.all([load(), refreshMe(), refreshPending()]); }
function askEnd(s: Sub) { resetErr(); ending.value = s; }
async function end() {
  const s = ending.value;
  if (!s) return;
  const r = await run(() => api.post(`${base()}/substitutions/${s.id}/end`, {}));
  if (r) { ending.value = null; $q.notify({ type: 'positive', message: s.active ? tt('Замещение завершено') : tt('Замещение удалено') }); await reloadAll(); }
}
onMounted(load);
</script>
