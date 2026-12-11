<template>
  <!-- Отключение сотрудника одним действием (решение Сергея 11.12.2026): сначала передать то, что он ведёт, чтобы ничего не повисло. -->
  <q-dialog :model-value="true" persistent @hide="emit('close')">
    <div class="q-card tdDialog wide">
      <div class="dlgHead">
        <div><div class="dlgTitle">Отключить сотрудника · {{ user.display_name }}</div>
          <div class="dlgSub">До отключения передайте то, что он ведёт. Всё выполнится одним действием и попадёт в журнал изменений.</div></div>
        <div class="spacer" /><button v-close-popup class="iconBtn" aria-label="Закрыть"><Icon id="x-close" :size="18" /></button>
      </div>
      <div v-if="!info" class="dlgBody"><q-spinner size="20px" /></div>
      <div v-else class="dlgBody">
        <div v-if="nothing" class="banner info"><Icon id="info-circle" :size="15" /><span>Подчинённых, сетей, открытых шагов согласования и замещений у сотрудника нет — передавать ничего не нужно.</span></div>

        <section v-if="info.subordinates.length" class="obSection">
          <div class="panelTitle">Подчинённые · {{ info.subordinates.length }}</div>
          <div class="note">{{ info.subordinates.map((s) => s.name).join(', ') }}</div>
          <div class="obRow"><span class="fieldLabel">Новый руководитель<span class="req">*</span></span>
            <TdSelect v-model="subordinatesTo" :options="[{ label: 'Без руководителя', value: NONE }, ...people]" aria-label="Новый руководитель" style="width: 280px" /></div>
          <div class="fieldHint">С сегодняшнего дня. Маршруты согласования их кампаний пойдут через нового руководителя.</div>
        </section>

        <section v-if="info.networks.length" class="obSection">
          <div class="panelTitle">Сети · {{ info.networks.length }}</div>
          <div class="obRow"><span class="fieldLabel">Передать все сети</span>
            <TdSelect :model-value="null" :options="networkPeople" placeholder="Выберите КАМа для всех" aria-label="КАМ для всех сетей" style="width: 280px" @update:model-value="setAll" /></div>
          <div class="miniWrap" style="margin-top: 8px">
            <table class="miniTable">
              <thead><tr><th>Сеть</th><th style="width: 150px">Кампаний в работе</th><th style="width: 300px">Кто ведёт дальше</th></tr></thead>
              <tbody>
                <tr v-for="n in info.networks" :key="n.assignment_id">
                  <td class="mid">{{ n.name }}</td><td class="mid">{{ n.campaigns || '—' }}</td>
                  <td><TdSelect v-model="networks[n.assignment_id]" :options="networkPeople" placeholder="Выберите КАМа" :aria-label="`КАМ сети ${n.name}`" style="width: 100%" /></td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="fieldHint">Кампании сети переходят вместе с ней. «Оставить без КАМа» — кампании видит руководитель, пока сеть не закрепят.</div>
        </section>

        <section v-if="info.steps.length" class="obSection">
          <div class="panelTitle">Открытые шаги согласования · {{ info.steps.length }}</div>
          <div class="obList"><div v-for="s in info.steps" :key="s.step_id">{{ campaignNo(s.number) }} · {{ s.title }} — шаг «{{ s.step_title }}»{{ s.status === 'WAITING' ? ' (ещё не наступил)' : '' }}</div></div>
          <div class="obRow"><span class="fieldLabel">Кому передать<span class="req">*</span></span>
            <TdSelect v-model="stepsTo" :options="people" placeholder="Выберите согласующего" aria-label="Кому передать шаги" style="width: 280px" /></div>
          <div class="fieldHint">Новый согласующий получит уведомление по наступившим шагам; в маршруте будет пометка «Передан от … (отключён)».</div>
        </section>

        <section v-if="info.templates.length" class="obSection">
          <div class="panelTitle">Шаблоны маршрутов, где сотрудник назван по имени · {{ info.templates.length }}</div>
          <div class="note">{{ info.templates.map((t) => t.name).join(', ') }}</div>
          <div class="obRow"><span class="fieldLabel">Кто согласует вместо него<span class="req">*</span></span>
            <TdSelect v-model="templatesTo" :options="people" placeholder="Выберите сотрудника" aria-label="Кто согласует в шаблонах" style="width: 280px" /></div>
        </section>

        <section v-if="info.deputy_for.length" class="obSection">
          <div class="panelTitle">Замещения · {{ info.deputy_for.length }}</div>
          <div class="note">Закончатся сегодня: {{ info.deputy_for.map((d) => `замещает ${d.name} до ${fmtDate(d.to)}`).join('; ') }}. Назначить другого заместителя можно в «Замещениях».</div>
        </section>

        <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
      </div>
      <div class="dlgFoot">
        <button v-close-popup class="tdBtn">Отмена</button>
        <button class="tdBtn primary danger" :disabled="busy || !info || !ready" :title="ready ? undefined : 'Выберите, кому передать'" @click="submit">
          <q-spinner v-if="busy" size="14px" /><span>{{ nothing ? 'Отключить' : 'Передать и отключить' }}</span></button>
      </div>
    </div>
  </q-dialog>
</template>

<script setup lang="ts">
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
const networkPeople = computed(() => [...people.value, { label: 'Оставить без КАМа', value: NONE }]);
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
