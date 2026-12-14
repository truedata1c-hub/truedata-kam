<template>
  <div>
    <div class="pageHead">
      <div style="flex: 1">
        <div class="pageTitle">{{ tt('Роли') }}</div>
        <div class="note">{{ tt('Роль — набор полномочий и область видимости. Заведите роли вашей компании (финансовый контролёр, коммерческий директор…) и назначьте их сотрудникам; затем роли используются в маршрутах согласования.') }}</div>
      </div>
      <button class="tdBtn primary" @click="open(null)"><Icon id="plus" :size="15" /><span>{{ tt('Новая роль') }}</span></button>
    </div>
    <q-table class="tdTable" flat row-key="id" :rows="rows" :columns="columns" :loading="loading" :pagination="{ rowsPerPage: 0 }" hide-pagination :no-data-label="tt('Ролей нет')" @row-click="(_: unknown, r: Role) => open(r)">
      <template #body-cell-name="p">
        <q-td :props="p">
          <div style="font-weight: 500">{{ p.row.name }}<span v-if="p.row.archived" class="pill red" style="margin-left: 6px">{{ tt('в архиве') }}</span></div>
          <div class="cellSub">{{ p.row.description }}</div>
        </q-td>
      </template>
      <template #body-cell-permissions="p">
        <q-td :props="p"><div class="chips">
          <span v-for="x in p.row.permissions" :key="x" class="pill" :class="x === 'ADMIN' ? 'purple' : 'gray'">{{ PERMISSION_LABEL[x] }}</span>
          <span v-if="!p.row.permissions.length" class="muted">{{ tt('только просмотр') }}</span>
        </div></q-td>
      </template>
      <template #body-cell-scope="p"><q-td :props="p">{{ SCOPE_LABEL[p.row.scope] }}</q-td></template>
    </q-table>

    <q-dialog v-if="editing" :model-value="true" persistent @hide="editing = null">
      <div class="q-card tdDialog">
        <div class="dlgHead">
          <div><div class="dlgTitle">{{ editing.id ? tt('Роль') : tt('Новая роль') }}</div><div class="dlgSub">{{ tt('Изменения действуют сразу для всех сотрудников с этой ролью.') }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button>
        </div>
        <form class="dlgBody" @submit.prevent="save">
          <div class="formGrid">
            <div class="full"><label class="fieldLabel" for="rl-name">{{ tt('Название') }}<span class="req">*</span></label>
              <q-input for="rl-name" v-model="editing.name" outlined dense maxlength="120" :aria-label="tt('Название')" hide-bottom-space autofocus :error="err.field === 'name'" /></div>
            <div class="full"><label class="fieldLabel" for="rl-desc">{{ tt('Описание') }}</label>
              <q-input for="rl-desc" v-model="editing.description" outlined dense maxlength="500" :aria-label="tt('Описание')" hide-bottom-space /></div>
            <div><label class="fieldLabel">{{ tt('Полномочия') }}</label>
              <div class="choiceGrid">
                <label v-for="x in PERMISSIONS" :key="x" class="choice" :class="{ on: editing.permissions.includes(x) }">
                  <input v-model="editing.permissions" type="checkbox" :value="x" /><span><b>{{ PERMISSION_LABEL[x] }}</b><small>{{ PERMISSION_HINT[x] }}</small></span>
                </label>
              </div></div>
            <div><label class="fieldLabel">{{ tt('Область видимости') }}<span class="req">*</span></label>
              <div class="choiceGrid">
                <label v-for="s in SCOPES" :key="s" class="choice" :class="{ on: editing.scope === s }">
                  <input v-model="editing.scope" type="radio" :value="s" name="scope" /><span><b>{{ SCOPE_LABEL[s] }}</b><small>{{ SCOPE_HINT[s] }}</small></span>
                </label>
              </div></div>
            <div v-if="editing.id" class="full">
              <label class="archiveLine"><input v-model="editing.archived" type="checkbox" />
                <span><b>{{ editing.archived ? tt('В архиве') : tt('Перенести в архив') }}</b><small>{{ editing.archived ? tt('Роль не действует и не предлагается при назначении. Снимите флажок, чтобы вернуть её.') : tt('Роль перестанет действовать у всех сотрудников и не будет предлагаться при назначении.') }}</small></span></label>
            </div>
          </div>
          <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
          <button type="submit" hidden />
        </form>
        <div class="dlgFoot">
          <button v-close-popup class="tdBtn">{{ tt('Отмена') }}</button>
          <button class="tdBtn primary" :disabled="busy || !editing.name.trim()" @click="save">{{ tt('Сохранить') }}</button>
        </div>
      </div>
    </q-dialog>
  </div>
</template>

<script setup lang="ts">
import { tt } from '../i18n';
import { onMounted, ref } from 'vue';
import { useQuasar } from 'quasar';
import { api } from '../api';
import { base, loadMe, announceTitle } from '../store';
import { useCommand } from '../command';
import { confirmAction } from '../confirm';
import { PERMISSION_HINT, PERMISSION_LABEL, SCOPE_HINT, SCOPE_LABEL, plural } from '../format';
import type { Role } from '../types';
import Icon from '../components/Icon.vue';

const PERMISSIONS = ['CAMPAIGN_EDIT', 'CAMPAIGN_EDIT_SUBORDINATES', 'APPROVE', 'ANALYTICS', 'ADMIN'];
const SCOPES = ['OWN', 'SUBORDINATES', 'ALL', 'BRANDS'];
const $q = useQuasar();
const rows = ref<Role[]>([]);
const loading = ref(false);
const editing = ref<{ id: string | null; name: string; description: string; permissions: string[]; scope: string; archived: boolean } | null>(null);
const { err, busy, run, reset: resetErr } = useCommand();

const columns = [
  { name: 'name', label: tt('Роль'), field: 'name', align: 'left' as const, sortable: true },
  { name: 'permissions', label: tt('Полномочия'), field: 'permissions', align: 'left' as const },
  { name: 'scope', label: tt('Видимость'), field: 'scope', align: 'left' as const },
  { name: 'users', label: tt('Сотрудников'), field: 'users', align: 'right' as const, sortable: true },
];

function open(r: Role | null) {
  resetErr();
  editing.value = r ? { id: r.id, name: r.name, description: r.description, permissions: [...r.permissions], scope: r.scope, archived: r.archived }
    : { id: null, name: '', description: '', permissions: [], scope: 'OWN', archived: false };
}
async function load() {
  loading.value = true;
  try { rows.value = (await api.get<{ items: Role[] }>(`${base()}/roles`)).items; } finally { loading.value = false; }
}
async function save() {
  const e = editing.value!;
  // Роль в архиве сразу перестаёт действовать у всех сотрудников — подтверждаем, если она кому-то выдана.
  const r0 = rows.value.find((x) => x.id === e.id);
  if (r0 && e.archived && !r0.archived && r0.users) {
    const lines = [tt('Роль перестанет действовать у {users} {p0} сразу после сохранения: они потеряют её полномочия и видимость кампаний.', { users: r0.users, p0: plural(r0.users, 'сотрудника', 'сотрудников', 'сотрудников') }),
      tt('Сотрудник, у которого это единственная роль, не сможет работать в модуле, пока ему не назначат другую.')];
    if (!(await confirmAction({ title: tt('Перенести роль «{name}» в архив?', { name: r0.name }), lines, ok: tt('Перенести в архив'), danger: true }))) return;
  }
  const body = { name: e.name, description: e.description, permissions: e.permissions, scope: e.scope, archived: e.archived };
  const r = await run(() => (e.id ? api.put(`${base()}/roles/${e.id}`, body) : api.post(`${base()}/roles`, body)));
  if (r) {
    editing.value = null;
    $q.notify({ type: 'positive', message: tt('Роль сохранена') });
    await Promise.all([load(), loadMe()]);
  }
}
onMounted(() => { announceTitle(tt('Роли')); void load(); });
</script>
