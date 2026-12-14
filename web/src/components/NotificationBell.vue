<template>
  <button class="iconBtn bell" :aria-label="unread ? tt('Уведомления: {unread} новых', { unread: unread }) : tt('Уведомления')">
    <Icon id="inbox-01" :size="18" />
    <span v-if="unread" class="bellBadge">{{ unread > 99 ? '99+' : unread }}</span>
    <q-menu anchor="bottom right" self="top right" :offset="[0, 6]" max-height="560px" @show="load">
      <div class="bellMenu">
        <div class="bellHead">
          <b>{{ tt('Уведомления') }}</b><div class="spacer" />
          <button v-if="unread" class="tdBtn compact" @click="readAll">{{ tt('Прочитать все') }}</button>
        </div>
        <div class="bellList">
          <!-- Клик по уведомлению открывает кампанию и показывает место события; галочка — отметить прочитанным, не уходя. -->
          <div v-for="n in items" :key="n.id" class="bellItem" :class="{ unread: !n.read_at }">
            <button v-close-popup class="bellMain" :title="n.campaign_id ? tt('Открыть кампанию') : n.kind === 'SUBSTITUTION' ? tt('Открыть кампании') : undefined" @click="open(n)">
              <span class="dot" />
              <span class="txt"><span class="t">{{ n.title }}</span><span v-if="n.body" class="b" :title="n.body">{{ n.body }}</span><time>{{ KIND_LABEL[n.kind] ?? '' }} · {{ fmtTime(n.created_at) }}</time></span>
              <Icon v-if="n.campaign_id || n.kind === 'SUBSTITUTION'" id="chevron-right" :size="16" class="go" />
            </button>
            <button v-if="!n.read_at" class="bellRead" :aria-label="tt('Отметить прочитанным')" :title="tt('Отметить прочитанным')" @click="markRead(n)"><Icon id="check" :size="14" /></button>
          </div>
          <div v-if="!items.length" class="muted" style="padding: 16px">{{ tt('Уведомлений нет.') }}</div>
        </div>
        <div class="bellFoot"><button v-close-popup class="tdBtn compact" @click="prefsOpen = true">{{ tt('Настроить письма') }}</button></div>
      </div>
    </q-menu>
  </button>

  <q-dialog v-if="prefsOpen" :model-value="true" @hide="prefsOpen = false">
    <div class="q-card tdDialog narrow">
      <div class="dlgHead"><div><div class="dlgTitle">{{ tt('Письма о событиях') }}</div>
        <div class="dlgSub">{{ tt('В системе уведомления приходят всегда. Письмом — только отмеченные события{p0}.', { p0: prefs?.email ? tt(', на {email}', { email: prefs.email }) : '' }) }}</div></div>
        <div class="spacer" /><button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button></div>
      <div class="dlgBody">
        <div v-if="prefs && !prefs.channel_configured" class="banner info" style="margin-bottom: 10px"><Icon id="info-circle" :size="15" /><span>{{ tt('Почтовый сервер ещё не подключён: письма копятся и уйдут после подключения.') }}</span></div>
        <div class="prefList">
          <label v-for="p in prefs?.items ?? []" :key="p.kind" class="choice" :class="{ on: p.email }"><input v-model="p.email" type="checkbox" /><span>{{ p.label }}</span></label>
        </div>
        <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
      </div>
      <div class="dlgFoot"><button v-close-popup class="tdBtn">{{ tt('Отмена') }}</button><button class="tdBtn primary" :disabled="busy" @click="savePrefs">{{ tt('Сохранить') }}</button></div>
    </div>
  </q-dialog>
</template>

<script setup lang="ts">
import { tt } from '../i18n';
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useQuasar } from 'quasar';
import { api } from '../api';
import { base, go, goFocus, refreshMe, state, refreshPending } from '../store';
import { useCommand } from '../command';
import { fmtTime } from '../format';
import Icon from './Icon.vue';

interface N { id: string; kind: string; title: string; body: string; campaign_id: string | null; created_at: string; read_at: string | null }
const KIND_LABEL: Record<string, string> = {
  STEP_ASSIGNED: tt('Согласование'), STEP_REMINDER: tt('Напоминание'), STEP_OVERDUE: tt('Просрочка'), DECISION: tt('Решение'), APPROVED: tt('Согласовано'), RETURNED: tt('Возврат'),
  VERSION_CHANGED: tt('Новая версия'), CONTROL_OVERDUE: tt('Контрольная дата'), MENTION: tt('Переписка'), CONFIRMED: tt('Подтверждение сети'), CANCELLED: tt('Отмена кампании'), SUBSTITUTION: tt('Замещение'), WITHDRAWN: tt('Отзыв отправки'), DECISION_REVOKED: tt('Отмена согласования'),
};
const $q = useQuasar();
const items = ref<N[]>([]);
const unread = ref(0);
const prefsOpen = ref(false);
const prefs = ref<{ channel_configured: boolean; email: string; items: { kind: string; label: string; email: boolean }[] } | null>(null);
const { err, busy, run } = useCommand();

async function load() {
  if (!state.companyId) return;
  try {
    const r = await api.get<{ items: N[]; unread: number }>(`${base()}/notifications`);
    items.value = r.items;
    unread.value = r.unread;
  } catch { /* значок не критичен */ }
}
// Место в карточке кампании, к которому относится событие.
const FOCUS: Record<string, string> = {
  STEP_ASSIGNED: 'approval', STEP_REMINDER: 'approval', STEP_OVERDUE: 'approval', DECISION: 'approval', APPROVED: 'approval', RETURNED: 'approval',
  VERSION_CHANGED: 'offer', CONTROL_OVERDUE: 'deadline', MENTION: 'comments', CONFIRMED: 'stage', CANCELLED: 'stage', WITHDRAWN: 'approval', DECISION_REVOKED: 'approval',
};
async function markRead(n: N) {
  if (n.read_at) return;
  n.read_at = new Date().toISOString();
  unread.value = Math.max(0, unread.value - 1);
  try { await api.post(`${base()}/notifications/read`, { ids: [n.id] }); } catch { n.read_at = null; unread.value++; }
}
async function open(n: N) {
  void markRead(n);
  if (n.campaign_id) goFocus(n.campaign_id, FOCUS[n.kind] ?? 'top');
  // Замещение: обновить список замещаемых и открыть портфель, где видны их кампании.
  else if (n.kind === 'SUBSTITUTION') { await refreshMe(); go('portfolio'); }
}
async function readAll() {
  await api.post(`${base()}/notifications/read`, { all: true });
  await load();
}
async function savePrefs() {
  const email = Object.fromEntries((prefs.value?.items ?? []).map((p) => [p.kind, p.email]));
  if (await run(() => api.put(`${base()}/notification-prefs`, { email }))) { prefsOpen.value = false; $q.notify({ type: 'positive', message: tt('Настройки писем сохранены') }); }
}
watch(prefsOpen, async (v) => { if (v) prefs.value = await api.get(`${base()}/notification-prefs`); });
let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => { void load(); timer = setInterval(() => { void load(); void refreshPending(); }, 60_000); });
onBeforeUnmount(() => clearInterval(timer));
watch(() => [state.companyId, state.page, state.campaignId], () => { void load(); });
</script>

<style scoped>
.bell { position: relative; }
.bellBadge { position: absolute; top: -3px; right: -4px; min-width: 16px; height: 16px; padding: 0 4px; border-radius: 8px; background: var(--red); color: #fff; font-size: 10.5px; font-weight: 600; display: grid; place-items: center; line-height: 1; }
.bellMenu { width: 380px; max-width: 92vw; }
.bellHead { display: flex; align-items: center; padding: 10px 14px; border-bottom: 1px solid var(--line); }
.bellMenu { display: flex; flex-direction: column; max-height: 540px; }
.bellList { flex: 1 1 auto; min-height: 0; max-height: 440px; overflow-y: auto; }
.bellItem { position: relative; border-bottom: 1px solid var(--line); }
.bellItem:hover, .bellItem:focus-within { background: var(--hover); }
.bellMain { all: unset; box-sizing: border-box; display: grid; grid-template-columns: 8px 1fr 16px; gap: 10px; width: 100%; padding: 10px 14px; cursor: pointer; }
.bellMain:focus-visible { outline: none; }
.bellMain .go { align-self: center; color: var(--muted); opacity: 0; transition: opacity 0.12s; }
.bellItem:hover .go, .bellMain:focus-visible .go { opacity: 1; }
/* Галочка «прочитано» — при наведении, слева от стрелки «открыть». */
.bellRead { all: unset; position: absolute; top: 50%; transform: translateY(-50%); right: 36px; width: 24px; height: 24px; border-radius: 6px; display: grid; place-items: center;
  color: var(--text-2); background: #fff; border: 1px solid var(--line); cursor: pointer; opacity: 0; transition: opacity 0.12s; }
.bellItem:hover .bellRead, .bellRead:focus-visible { opacity: 1; }
.bellRead:hover { color: var(--purple); border-color: var(--purple); }
.bellRead:focus-visible { background: var(--hover); color: var(--purple); border-color: var(--purple); }
.bellItem .dot { width: 8px; height: 8px; border-radius: 50%; margin-top: 5px; background: transparent; }
.bellItem.unread .dot { background: var(--purple); }
.bellItem .txt { display: grid; gap: 2px; min-width: 0; }
.bellItem .t { color: var(--ink); font-size: 12px; line-height: 17px; }
.bellItem.unread .t { font-weight: 600; }
.bellItem .b { color: var(--text-2); font-size: 12px; overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; }
.bellItem time { color: var(--muted); font-size: 11px; }
.bellFoot { flex: none; padding: 8px 14px; border-top: 1px solid var(--line); background: #fff; }
.prefList { display: grid; gap: 6px; }
</style>
