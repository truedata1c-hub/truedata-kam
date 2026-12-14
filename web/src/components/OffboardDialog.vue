<template>
  <!-- Отключение сотрудника одним действием (решение Сергея 11.12.2026): сначала передать то, что он ведёт, чтобы ничего не повисло. -->
  <q-dialog :model-value="true" persistent @hide="emit('close')">
    <div class="q-card tdDialog wide">
      <div class="dlgHead">
        <div><div class="dlgTitle">{{ tt('Отключить сотрудника · {display_name}', { display_name: user.display_name }) }}</div>
          <div class="dlgSub">{{ tt('До отключения передайте то, что он ведёт. Всё выполнится одним действием и попадёт в журнал изменений.') }}</div></div>
        <div class="spacer" /><button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button>
      </div>
      <div v-if="!info" class="dlgBody"><q-spinner size="20px" /></div>
      <div v-else class="dlgBody">
        <div v-if="nothing" class="banner info"><Icon id="info-circle" :size="15" /><span>{{ tt('Подчинённых, сетей, открытых шагов согласования и замещений у сотрудника нет — передавать ничего не нужно.') }}</span></div>

        <section v-if="info.subordinates.length" class="obSection">
          <div class="panelTitle">{{ tt('Подчинённые · {subordinates}', { subordinates: info.subordinates.length }) }}</div>
          <div class="note">{{ info.subordinates.map((s) => s.name).join(', ') }}</div>
          <div class="obRow"><span class="fieldLabel">{{ tt('Новый руководитель') }}<span class="req">*</span></span>
            <TdSelect v-model="subordinatesTo" :options="[{ label: tt('Без руководителя'), value: NONE }, ...people]" :aria-label="tt('Новый руководитель')" style="width: 280px" /></div>
          <div class="fieldHint">{{ tt('С сегодняшнего дня. Маршруты согласования их кампаний пойдут через нового руководителя.') }}</div>
        </section>

        <section v-if="info.networks.length" class="obSection">
          <div class="panelTitle">{{ tt('Сети · {networks}', { networks: info.networks.length }) }}</div>
          <div class="obRow"><span class="fieldLabel">{{ tt('Передать все сети') }}</span>
            <TdSelect :model-value="null" :options="networkPeople" :placeholder="tt('Выберите КАМа для всех')" :aria-label="tt('КАМ для всех сетей')" style="width: 280px" @update:model-value="setAll" /></div>
          <div class="miniWrap" style="margin-top: 8px">
            <table class="miniTable">
              <thead><tr><th>{{ tt('Сеть') }}</th><th style="width: 150px">{{ tt('Кампаний в работе') }}</th><th style="width: 300px">{{ tt('Кто ведёт дальше') }}</th></tr></thead>
              <tbody>
                <tr v-for="n in info.networks" :key="n.assignment_id">
                  <td class="mid">{{ n.name }}</td><td class="mid">{{ n.campaigns || '—' }}</td>
                  <td><TdSelect v-model="networks[n.assignment_id]" :options="networkPeople" :placeholder="tt('Выберите КАМа')" :aria-label="tt('КАМ сети {name}', { name: n.name })" style="width: 100%" /></td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="fieldHint">{{ tt('Кампании сети переходят вместе с ней. «Оставить без КАМа» — кампании видит руководитель, пока сеть не закрепят.') }}</div>
        </section>

        <section v-if="info.steps.length" class="obSection">
          <div class="panelTitle">{{ tt('Открытые шаги согласования · {steps}', { steps: info.steps.length }) }}</div>
          <div class="obList"><div v-for="s in info.steps" :key="s.step_id">{{ tt('{p0} · {title} — шаг «{step_title}»{p1}', { p0: campaignNo(s.number), title: s.title, step_title: s.step_title, p1: s.status === 'WAITING' ? tt(' (ещё не наступил)') : '' }) }}</div></div>
          <div class="obRow"><span class="fieldLabel">{{ tt('Кому передать') }}<span class="req">*</span></span>
            <TdSelect v-model="stepsTo" :options="people" :placeholder="tt('Выберите согласующего')" :aria-label="tt('Кому передать шаги')" style="width: 280px" /></div>
          <div class="fieldHint">{{ tt('Новый согласующий получит уведомление по наступившим шагам; в маршруте будет пометка «Передан от … (отключён)».') }}</div>
        </section>

        <section v-if="info.templates.length" class="obSection">
          <div class="panelTitle">{{ tt('Шаблоны маршрутов, где сотрудник назван по имени · {templates}', { templates: info.templates.length }) }}</div>
          <div class="note">{{ info.templates.map((t) => t.name).join(', ') }}</div>
          <div class="obRow"><span class="fieldLabel">{{ tt('Кто согласует вместо него') }}<span class="req">*</span></span>
            <TdSelect v-model="templatesTo" :options="people" :placeholder="tt('Выберите сотрудника')" :aria-label="tt('Кто согласует в шаблонах')" style="width: 280px" /></div>
        </section>

        <section v-if="info.deputy_for.length" class="obSection">
          <div class="panelTitle">{{ tt('Замещения · {deputy_for}', { deputy_for: info.deputy_for.length }) }}</div>
          <div class="note">{{ tt('Закончатся сегодня: {p0}. Назначить другого заместителя можно в «Замещениях».', { p0: info.deputy_for.map((d) => tt('замещает {name} до {p0}', { name: d.name, p0: fmtDate(d.to) })).join('; ') }) }}</div>
        </section>

        <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
      </div>
      <div class="dlgFoot">
        <button v-close-popup class="tdBtn">{{ tt('Отмена') }}</button>
        <button class="tdBtn primary danger" :disabled="busy || !info || !ready" :title="ready ? undefined : tt('Выберите, кому передать')" @click="submit">
          <q-spinner v-if="busy" size="14px" /><span>{{ nothing ? tt('Отключить') : tt('Передать и отключить') }}</span></button>
      </div>
    </div>
  </q-dialog>
</template>

<script setup lang="ts">
import { tt } from '../i18n';
import { computed, onMounted, reactive, ref } from 'vue';
import { api } from '../api';
import { base } from '../store';
import { useCommand } from '../command';
import { campaignNo, fmtDate } from '../format';
import type { User } from '../types';
import Icon from './Icon.vue';
import TdSelect from './TdSelect.vue';

interface Info {
  manager: { id: string; name: string } | null;
  subordinates: { id: string; name: string }[];
  networks: { assignment_id: string; network_id: string; name: string; campaigns: number }[];
  steps: { step_id: string; campaign_id: string; number: number; title: string; step_title: string; status: string }[];
  templates: { id: string; name: string }[];
  deputy_for: { id: string; name: string; to: string }[];
}
const props = defineProps<{ user: User; users: User[] }>();
const emit = defineEmits<{ close: []; done: [] }>();
const { err, busy, run } = useCommand();
const NONE = '__none__';
const info = ref<Info | null>(null);
const subordinatesTo = ref<string | null>(null);
const stepsTo = ref<string | null>(null);
const templatesTo = ref<string | null>(null);
const networks = reactive<Record<string, string | null>>({});
const people = computed(() => props.users.filter((u) => u.active && u.id !== props.user.id).map((u) => ({ label: u.display_name, value: u.id })));
const networkPeople = computed(() => [...people.value, { label: tt('Оставить без КАМа'), value: NONE }]);
const nothing = computed(() => !!info.value && !info.value.subordinates.length && !info.value.networks.length && !info.value.steps.length && !info.value.templates.length && !info.value.deputy_for.length);
const ready = computed(() => !!info.value
  && (!info.value.subordinates.length || !!subordinatesTo.value)
  && info.value.networks.every((n) => !!networks[n.assignment_id])
  && (!info.value.steps.length || !!stepsTo.value)
  && (!info.value.templates.length || !!templatesTo.value));
const val = (v: string | null) => (v === NONE ? null : v);
function setAll(v: unknown) { if (typeof v === 'string') for (const n of info.value?.networks ?? []) networks[n.assignment_id] = v; }

async function submit() {
  const i = info.value!;
  const r = await run(() => api.post(`${base()}/users/${props.user.id}/offboard`, {
    ...(i.subordinates.length ? { subordinates_to: val(subordinatesTo.value) } : {}),
    networks: Object.fromEntries(i.networks.map((n) => [n.assignment_id, val(networks[n.assignment_id] ?? null)])),
    steps_to: i.steps.length ? stepsTo.value : undefined,
    templates_to: i.templates.length ? templatesTo.value : undefined,
  }));
  if (r) emit('done');
}
onMounted(async () => {
  const d = await api.get<Info>(`${base()}/users/${props.user.id}/offboarding`);
  info.value = d;
  // По умолчанию — руководитель отключаемого: он и так видит его зону.
  const m = d.manager && props.users.some((u) => u.id === d.manager!.id && u.active) ? d.manager.id : null;
  subordinatesTo.value = m;
  stepsTo.value = m;
  templatesTo.value = m;
  for (const n of d.networks) networks[n.assignment_id] = null;
});
</script>

<style scoped>
.obSection { padding: 14px 0; border-top: 1px solid var(--line); }
.obSection:first-of-type { border-top: 0; padding-top: 0; }
.obRow { display: flex; align-items: center; gap: 12px; margin-top: 8px; }
.obRow .fieldLabel { margin: 0; min-width: 190px; }
.obList { margin-top: 4px; font-size: 12px; line-height: 18px; color: var(--text); max-height: 140px; overflow-y: auto; }
.miniTable td.mid { vertical-align: middle; }
</style>
