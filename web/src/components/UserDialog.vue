<template>
  <q-dialog :model-value="true" @hide="emit('close')">
    <div class="q-card tdDialog wide tabbed">
      <div class="dlgHead">
        <div><div class="dlgTitle">{{ user.display_name }}</div>
          <div class="dlgSub">{{ user.email }}{{ user.sso ? ' · входит из платформы' : '' }}</div>
        </div>
        <div class="spacer" />
        <button v-if="canImpersonate" class="tdBtn compact" :disabled="busy" @click="impersonate">
          <Icon id="user-01" :size="14" /> Войти как сотрудник
          <q-tooltip max-width="280px">Только в демо-компании. Откроется модуль глазами сотрудника; вернуться к своей учётной записи — кнопкой в полосе сверху.</q-tooltip>
        </button>
        <button v-close-popup class="iconBtn" aria-label="Закрыть"><Icon id="x-close" :size="18" /></button>
      </div>
      <div class="subTabs" role="tablist">
        <button v-for="t in tabs" :key="t.key" role="tab" :aria-selected="tab === t.key" :class="{ active: tab === t.key }" @click="tab = t.key">{{ t.label }}</button>
      </div>
      <div class="dlgBody" style="padding-top: 14px">
        <form v-if="tab === 'profile'" id="employee-profile" class="formGrid" @submit.prevent="saveProfile">
          <div class="full">
            <label class="fieldLabel" for="employee-name">Фамилия, имя, отчество<span class="req">*</span></label>
            <q-input for="employee-name" v-model="displayName" outlined dense maxlength="120" hide-bottom-space
              :disable="busy" :error="err.field === 'display_name'" aria-describedby="employee-name-hint" />
            <div class="fieldHint" id="employee-name-hint">Отчество можно пропустить.</div>
          </div>
          <div class="full">
            <label class="fieldLabel" for="employee-email">Почта для входа</label>
            <q-input for="employee-email" :model-value="user.email" type="email" outlined dense readonly hide-bottom-space />
            <div v-if="user.sso" class="fieldHint">Сотрудник входит через платформу TrueData.</div>
          </div>
        </form>

        <!-- Роли и бренды -->
        <template v-else-if="tab === 'roles'">
          <div class="choiceGrid">
            <label v-for="r in activeRoles" :key="r.id" class="choice" :class="{ on: roleIds.includes(r.id) }">
              <input v-model="roleIds" type="checkbox" :value="r.id" />
              <span><b>{{ r.name }}</b><small>{{ r.permissions.map((p) => PERMISSION_LABEL[p]).join(', ') || 'без полномочий' }} · {{ SCOPE_LABEL[r.scope] }}</small></span>
            </label>
          </div>
          <div v-if="needsBrands" style="margin-top: 14px">
            <label class="fieldLabel">Бренды сотрудника</label>
            <div class="fieldHint" style="margin: -2px 0 8px">Для области «Свои бренды»: суммы этих брендов видны полностью, остальных — только итогом.</div>
            <div class="checkList">
              <label v-for="b in state.ref?.brands ?? []" :key="b.id"><input v-model="brandIds" type="checkbox" :value="b.id" /><span>{{ b.name }}</span></label>
            </div>
          </div>
        </template>

        <!-- Руководитель -->
        <template v-else-if="tab === 'manager'">
          <div class="note" style="margin-bottom: 12px">Текущий руководитель: <b>{{ user.manager?.name ?? 'не назначен' }}</b><span v-if="user.manager"> · с {{ fmtDate(user.manager.from) }}</span>.
            Руководитель видит все кампании сотрудника и согласует их на шаге «Руководитель ответственного», если такой шаг есть в маршруте.</div>
          <div class="formGrid">
            <div><label class="fieldLabel">Новый руководитель</label>
              <TdSelect v-model="managerId" clearable :options="managerOptions" placeholder="Без руководителя" style="width: 100%" aria-label="Руководитель" /></div>
            <div><label class="fieldLabel" for="mg-from">Действует с</label>
              <TdDate for="mg-from" v-model="managerFrom" aria-label="Действует с" /></div>
          </div>
        </template>

        <!-- Сети -->
        <template v-else-if="tab === 'networks'">
          <div class="miniWrap">
            <table class="miniTable">
              <thead><tr><th>Сеть</th><th style="width: 150px">Период</th><th style="width: 110px"></th></tr></thead>
              <tbody>
                <tr v-for="a in user.assignments" :key="a.id">
                  <td>{{ a.network_name }}</td>
                  <td>с {{ fmtDate(a.from) }}{{ a.to ? ` по ${fmtDate(a.to)}` : '' }}</td>
                  <td class="actionCell"><button class="tdBtn compact" :disabled="busy" @click="chooseEnd(a)">Открепить</button></td>
                </tr>
                <tr v-if="!user.assignments.length"><td colspan="3" class="muted">Сотрудник не закреплён ни за одной сетью.</td></tr>
              </tbody>
            </table>
          </div>
          <div v-if="ending" class="panel" style="margin-top: 12px">
            <label class="fieldLabel" for="release-from">Открепить сеть «{{ ending.network_name }}» с даты</label>
            <div class="toolbar">
              <TdDate for="release-from" v-model="releaseFrom" :min="today" class="dateIn" />
              <button class="tdBtn" :disabled="busy" @click="ending = null">Отмена</button>
              <button class="tdBtn primary" :disabled="busy || !releaseFrom" @click="endAssignment">Подтвердить</button>
            </div>
            <div class="fieldHint">С этого дня сеть можно закрепить за другим КАМом. Ему станут доступны все её кампании.</div>
          </div>
          <div class="addRow">
            <TdSelect v-model="newNetwork" :disable="busy" :options="networkOptions" placeholder="Сеть" aria-label="Сеть" class="grow" />
            <TdDate v-model="newFrom" :disable="busy" class="dateIn" aria-label="С даты" />
            <button class="tdBtn" :disabled="busy || !newNetwork" @click="addAssignment"><Icon id="plus" :size="15" /><span>Закрепить</span></button>
          </div>
        </template>

        <!-- Доступ -->
        <template v-else>
          <div class="stack">
            <label class="choice" :class="{ on: active }"><input v-model="active" type="checkbox" :disabled="user.me" />
              <span><b>Доступ к модулю включён</b><small>Отключённый сотрудник не может войти ни из платформы, ни по паролю. Перед отключением откроется окно передачи подчинённых, сетей и шагов согласования.</small></span></label>
            <div v-if="!user.me && !user.sso" class="toolbar">
              <button class="tdBtn" :disabled="busy" @click="resetPassword"><Icon id="lock-01" :size="15" /><span>Выдать временный пароль</span></button>
              <span v-if="tempPassword" class="mono panel" style="padding: 6px 10px">{{ tempPassword }}</span>
            </div>
            <div class="fieldHint">Временный пароль нужен только для входа напрямую в модуль; при входе из платформы пароль не используется.</div>
          </div>
        </template>
        <div v-if="err.message" :class="err.code === 'NETWORK_ALREADY_ASSIGNED' ? 'banner warn' : 'formError'" role="alert">{{ err.message }}</div>
      </div>
      <div class="dlgFoot">
        <button v-close-popup class="tdBtn">Закрыть</button>
        <button v-if="tab === 'profile'" form="employee-profile" type="submit" class="tdBtn primary" :disabled="busy || !nameChanged">Сохранить</button>
        <button v-if="tab === 'roles' || tab === 'access'" class="tdBtn primary" :class="{ danger: user.active && !active }" :disabled="busy" @click="saveMain">{{ user.active && !active ? 'Отключить…' : 'Сохранить' }}</button>
        <button v-if="tab === 'manager'" class="tdBtn primary" :disabled="busy" @click="saveManager">Назначить</button>
      </div>
    </div>
    <OffboardDialog v-if="offboarding" :user="user" :users="users" @close="offboarding = false" @done="offboarded" />
  </q-dialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useQuasar } from 'quasar';
import { api } from '../api';
import { base, company, loadMe, reloadTo, resetWorkFilters, state } from '../store';
import { useCommand } from '../command';
import { PERMISSION_LABEL, SCOPE_LABEL, fmtDate } from '../format';
import type { Role, User } from '../types';
import Icon from './Icon.vue';
import TdDate from './TdDate.vue';
import TdSelect from './TdSelect.vue';
import OffboardDialog from './OffboardDialog.vue';

const props = defineProps<{ user: User; users: User[]; roles: Role[] }>();
const emit = defineEmits<{ close: []; changed: [] }>();
const $q = useQuasar();
const { err, busy, run } = useCommand();
// Вход под сотрудником (§13.5.1): демо-компания, не сам себя, не другой администратор, сотрудник действует.
const targetAdmin = computed(() => props.user.role_ids.some((id) => props.roles.find((r) => r.id === id)?.permissions.includes('ADMIN')));
const canImpersonate = computed(() => Boolean(company.value?.demo) && !state.me?.impersonator && !props.user.me
  && props.user.active && !props.user.disabled && !targetAdmin.value);
async function impersonate() {
  const r = await run(() => api.post<{ client_id: string }>(`${base()}/users/${props.user.id}/impersonate`, {}));
  if (r) { resetWorkFilters(); reloadTo(`/?client=${r.data.client_id}#/portfolio`); }
}
const tabs = [{ key: 'profile', label: 'Профиль' }, { key: 'roles', label: 'Роли' }, { key: 'manager', label: 'Руководитель' }, { key: 'networks', label: 'Сети' }, { key: 'access', label: 'Доступ' }];
const tab = ref('profile');
const displayName = ref(props.user.display_name);
const normalizedName = computed(() => displayName.value.trim().replace(/\s+/g, ' '));
const nameChanged = computed(() => Boolean(normalizedName.value && normalizedName.value !== props.user.display_name));
const today = new Intl.DateTimeFormat('en-CA', { timeZone: state.ref?.time_zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

const roleIds = ref([...props.user.role_ids]);
const brandIds = ref([...props.user.brand_ids]);
const active = ref(props.user.active);
const managerId = ref<string | null>(props.user.manager?.manager_id ?? null);
const managerFrom = ref(today);
const newNetwork = ref<string | null>(null);
const newFrom = ref(today);
const ending = ref<User['assignments'][number] | null>(null);
const releaseFrom = ref(today);
const tempPassword = ref('');

const activeRoles = computed(() => props.roles.filter((r) => !r.archived || props.user.role_ids.includes(r.id)));
const needsBrands = computed(() => props.roles.some((r) => roleIds.value.includes(r.id) && r.scope === 'BRANDS'));
const managerOptions = computed(() => props.users.filter((u) => u.id !== props.user.id && u.active).map((u) => ({ label: u.display_name, value: u.id })));
const networkOptions = computed(() => {
  const taken = new Set(props.user.assignments.filter((a) => !a.to || a.to >= (newFrom.value || today)).map((a) => a.network_id));
  return (state.ref?.networks ?? []).filter((n) => !taken.has(n.id)).map((n) => ({ label: n.name, value: n.id }));
});

watch([newNetwork, newFrom, tab], () => {
  if (err.field === 'network_id') err.message = '';
});

const done = (msg: string) => { $q.notify({ type: 'positive', message: msg }); emit('changed'); };

async function saveProfile() {
  if (busy.value || !nameChanged.value) return;
  const name = normalizedName.value;
  const r = await run(() => api.patch(`${base()}/users/${props.user.id}`, { display_name: name }));
  if (!r) return;
  displayName.value = name;
  done('ФИО сохранено');
  if (props.user.me) await loadMe(state.companyId);
}
// Отключение — через окно передачи: подчинённые, сети, открытые шаги и шаблоны не должны повиснуть (решение Сергея 11.12.2026).
const offboarding = ref(false);
async function saveMain() {
  const disabling = props.user.active && !active.value;
  const r = await run(() => api.patch(`${base()}/users/${props.user.id}`, { role_ids: roleIds.value, brand_ids: brandIds.value, active: disabling ? true : active.value }));
  if (!r) return;
  if (disabling) offboarding.value = true;
  else done('Сохранено');
}
function offboarded() { offboarding.value = false; done('Сотрудник отключён'); }
async function saveManager() {
  const r = await run(() => api.put(`${base()}/users/${props.user.id}/manager`, { manager_id: managerId.value, from: managerFrom.value }));
  if (r) done('Руководитель назначен');
}
async function addAssignment() {
  const r = await run(() => api.post(`${base()}/users/${props.user.id}/assignments`, { network_id: newNetwork.value, from: newFrom.value }));
  if (r) { newNetwork.value = null; done('Сотрудник закреплён за сетью'); }
}
function chooseEnd(assignment: User['assignments'][number]) {
  ending.value = assignment;
  releaseFrom.value = today;
}
async function endAssignment() {
  const assignment = ending.value;
  if (!assignment) return;
  const r = await run(() => api.post(`${base()}/assignments/${assignment.id}/end`, { from: releaseFrom.value }));
  if (r) { ending.value = null; done('Закрепление обновлено'); }
}
async function resetPassword() {
  const r = await run(() => api.post<{ temporary_password: string }>(`${base()}/users/${props.user.id}/password-reset`, {}));
  if (r) tempPassword.value = r.data.temporary_password;
}
</script>
