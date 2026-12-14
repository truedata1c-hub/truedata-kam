<template>
  <div>
    <div class="pageHead">
      <div style="flex: 1">
        <div class="pageTitle">{{ tt('Маршруты согласования') }}</div>
        <div class="note">{{ tt('Шаблон — цепочка шагов: руководитель ответственного за кампанию по оргструктуре, бизнес-роль или конкретный пользователь, с условиями включения и сроком. При отправке маршрут фиксируется в кампании вместе с согласующими.') }}</div>
      </div>
      <button class="tdBtn primary" @click="edit(null)"><Icon id="plus" :size="15" /><span>{{ tt('Новый шаблон') }}</span></button>
    </div>

    <div class="tplCards">
      <div v-for="t in templates" :key="t.id" class="panel tplCard">
        <div class="panelHead">
          <div class="panelTitle" style="flex: 1; min-width: 0">{{ t.name }}</div>
          <button class="tdBtn compact" @click="edit(t)">{{ tt('Изменить') }}</button>
          <button v-if="!t.is_default" class="tdBtn compact danger" @click="archive(t)">{{ tt('Удалить') }}</button>
        </div>
        <div class="panelBody">
          <div class="tplApplies">{{ appliesText(t) }}</div>
          <div v-if="(t.is_default && !defaultInName(t)) || t.in_progress" class="chips" style="margin-bottom: 8px">
            <span v-if="t.is_default && !defaultInName(t)" class="pill purple">{{ tt('по умолчанию') }}</span>
            <span v-if="t.in_progress" class="pill amber">{{ tt('{in_progress} {p0} в работе', { in_progress: t.in_progress, p0: plural(t.in_progress, 'согласование', 'согласования', 'согласований') }) }}</span>
          </div>
          <ol class="tplSteps">
            <li v-for="(s, i) in t.steps" :key="i">
              <span class="dot">{{ i + 1 }}</span>
              <div>
                <div style="font-weight: 600; color: var(--ink)">{{ s.title }}</div>
                <div class="cellSub">{{ s.assignee_text }} · {{ s.deadline_days }} {{ plural(s.deadline_days, 'раб. день', 'раб. дня', 'раб. дней') }}</div>
                <div v-if="s.conditions_text?.length" class="cellSub">{{ tt('если {p0}', { p0: s.conditions_text.join('; ') }) }}</div>
              </div>
            </li>
          </ol>
          <div class="cellSub tplTolerance">{{ toleranceText(t) }}
            <q-tooltip max-width="320px">{{ tt('Если после «Согласовано внутри» КАМ добавит новую версию в этих пределах, согласование сохраняется. Если инвестиции выросли или оборот снизился сильнее — кампания возвращается в переговоры.') }}</q-tooltip>
          </div>
        </div>
      </div>
    </div>

    <div class="panel" style="margin-top: 12px">
      <div class="panelHead">
        <div class="panelTitle">{{ tt('Правила выбора шаблона') }}</div>
        <div class="spacer" />
        <button class="tdBtn" @click="rules.push({ template_id: '', campaign_type_id: null, network_group_id: null })"><Icon id="plus" :size="15" /><span>{{ tt('Правило') }}</span></button>
        <button class="tdBtn primary" :disabled="busy || !dirty" @click="saveRules">{{ tt('Сохранить правила') }}</button>
      </div>
      <div class="panelBody">
        <div class="note" style="margin-bottom: 8px">{{ tt('Правила проверяются сверху вниз; срабатывает первое подходящее. Если ни одно не подошло — шаблон по умолчанию{p0}.', { p0: defaultName ? ` «${defaultName}»` : '' }) }}</div>
        <div class="miniWrap">
          <table class="miniTable">
            <thead><tr><th style="width: 40px">№</th><th>{{ tt('Тип кампании') }}</th><th>{{ tt('Группа сетей') }}</th><th>{{ tt('Шаблон') }}</th><th style="width: 110px"></th></tr></thead>
            <tbody>
              <tr v-for="(r, i) in rules" :key="i">
                <td>{{ i + 1 }}</td>
                <td><TdSelect v-model="r.campaign_type_id" :options="typeOptions" clearable :placeholder="tt('Любой')" :aria-label="tt('Тип кампании, правило {p0}', { p0: i + 1 })" /></td>
                <td><TdSelect v-model="r.network_group_id" :options="groupOptions" clearable :placeholder="tt('Любая')" :aria-label="tt('Группа сетей, правило {p0}', { p0: i + 1 })" /></td>
                <td><TdSelect v-model="r.template_id" :options="templateOptions" :placeholder="tt('Шаблон')" :aria-label="tt('Шаблон, правило {p0}', { p0: i + 1 })" /></td>
                <td class="actionCell">
                  <button class="iconBtn" :disabled="i === 0" :aria-label="tt('Выше')" @click="move(i, -1)"><Icon id="arrow-up" :size="14" /></button>
                  <button class="iconBtn" :aria-label="tt('Удалить правило')" @click="rules.splice(i, 1)"><Icon id="trash-01" :size="14" /></button>
                </td>
              </tr>
              <tr v-if="!rules.length"><td colspan="5" class="muted">{{ tt('Правил нет — все кампании идут по шаблону по умолчанию.') }}</td></tr>
            </tbody>
          </table>
        </div>
        <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
      </div>
    </div>

    <TemplateDialog v-if="dlg" :template="current" :roles="roles" :users="users" @close="dlg = false" @saved="afterSave" />
  </div>
</template>

<script setup lang="ts">
import { intlLocale, tt } from '../i18n';
import { computed, onMounted, ref } from 'vue';
import { useQuasar } from 'quasar';
import { api } from '../api';
import { base, state, announceTitle } from '../store';
import { useCommand } from '../command';
import { plural } from '../format';
import Icon from '../components/Icon.vue';
import TdSelect from '../components/TdSelect.vue';
import TemplateDialog from '../components/TemplateDialog.vue';
import type { RouteRule, RouteTemplate } from '../types';

const $q = useQuasar();
const templates = ref<RouteTemplate[]>([]);
const rules = ref<RouteRule[]>([]);
let savedRules = '';
/** Сохранённые правила: «Применяется» в карточках показывает действующую настройку, а не несохранённую правку таблицы. */
const savedList = ref<RouteRule[]>([]);
const roles = ref<any[]>([]);
const users = ref<any[]>([]);
const dlg = ref(false);
const current = ref<RouteTemplate | null>(null);
const { err, busy, run } = useCommand();

const typeOptions = computed(() => (state.ref?.types ?? []).map((t) => ({ label: t.name, value: t.id })));
const groupOptions = computed(() => (state.ref?.groups ?? []).map((g) => ({ label: g.name, value: g.id })));
const templateOptions = computed(() => templates.value.map((t) => ({ label: t.name, value: t.id })));
const defaultName = computed(() => templates.value.find((t) => t.is_default)?.name);
const strip = (r: RouteRule[]) => JSON.stringify(r.map((x) => [x.template_id, x.campaign_type_id, x.network_group_id]));
const dirty = computed(() => strip(rules.value) !== savedRules);

async function load() {
  const r = await api.get<{ items: RouteTemplate[]; rules: RouteRule[] }>(`${base()}/route-templates`);
  templates.value = r.items;
  rules.value = r.rules.map((x) => ({ template_id: x.template_id, campaign_type_id: x.campaign_type_id, network_group_id: x.network_group_id }));
  savedRules = strip(rules.value);
  savedList.value = rules.value.map((x) => ({ ...x }));
}
const typeName = (id: string) => state.ref?.types.find((x) => x.id === id)?.name ?? '—';
const groupName = (id: string) => state.ref?.groups.find((x) => x.id === id)?.name ?? '—';
const ruleText = (x: RouteRule) =>
  `${x.campaign_type_id ? tt('тип «{p0}»', { p0: typeName(x.campaign_type_id) }) : tt('любой тип')}, ${x.network_group_id ? tt('группа «{p0}»', { p0: groupName(x.network_group_id) }) : tt('любая группа сетей')}`;
/** Когда шаблон срабатывает — по сохранённым правилам выбора (связь шаблонов и правил видна прямо в карточке). */
function appliesText(t: RouteTemplate): string {
  const own = savedList.value.filter((x) => x.template_id === t.id).map(ruleText);
  if (t.is_default) return own.length ? tt('Применяется: {p0}, а также ко всем кампаниям, которые не подошли под правила выбора.', { p0: own.join('; ') }) : tt('Применяется ко всем кампаниям, которые не подошли под правила выбора.');
  return own.length ? tt('Применяется: {p0}.', { p0: own.join('; ') }) : tt('Не применяется: нет правила выбора с этим шаблоном.');
}
const defaultInName = (t: RouteTemplate) => ['по умолчанию', 'default'].includes(t.name.trim().toLowerCase());
const pct = (v: number) => v.toLocaleString(intlLocale());
function toleranceText(t: RouteTemplate): string {
  const inv = Number(t.tolerance_investment_pct) || 0;
  const turn = Number(t.tolerance_turnover_pct) || 0;
  return tt('Согласование сохраняется при новой версии: инвестиции — {p0}, оборот — {p1}.', { p0: inv ? tt('рост до {p0} %', { p0: pct(inv) }) : tt('без роста'), p1: turn ? tt('снижение до {p0} %', { p0: pct(turn) }) : tt('без снижения') });
}
function edit(t: RouteTemplate | null) { current.value = t; dlg.value = true; }
async function afterSave() { dlg.value = false; $q.notify({ type: 'positive', message: tt('Шаблон сохранён') }); await load(); }
function move(i: number, d: number) { const [x] = rules.value.splice(i, 1); rules.value.splice(i + d, 0, x!); }
async function saveRules() {
  if (await run(() => api.put(`${base()}/route-rules`, { rules: rules.value }))) { $q.notify({ type: 'positive', message: tt('Правила сохранены') }); await load(); }
}
async function archive(t: RouteTemplate) {
  const r = await run(() => api.post(`${base()}/route-templates/${t.id}/archive`, {}));
  if (r) { $q.notify({ type: 'positive', message: tt('Шаблон «{name}» удалён', { name: t.name }) }); await load(); } else if (err.message) $q.notify({ type: 'negative', message: err.message });
}
onMounted(async () => {
  announceTitle(tt('Маршруты согласования'));
  const [, r, u] = await Promise.all([load(), api.get<{ items: any[] }>(`${base()}/roles`), api.get<{ items: any[] }>(`${base()}/users`)]);
  roles.value = r.items;
  users.value = u.items;
});
</script>

<style scoped>
.tplCards { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 12px; }
.tplSteps { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.tplSteps li { display: grid; grid-template-columns: 20px minmax(0, 1fr); gap: 8px; }
.tplSteps .dot { width: 20px; height: 20px; border-radius: 50%; background: var(--purple-soft); color: var(--purple); display: grid; place-items: center; font-size: 11px; font-weight: 600; }
.miniTable :deep(.selectCtl) { width: 100%; }

.actionCell { white-space: nowrap; }
.tplApplies { font-size: 11px; line-height: 16px; color: var(--text-2); margin-bottom: 8px; }
.tplTolerance { margin-top: 8px; cursor: help; }
.pageHead { display: flex; gap: 12px; align-items: flex-start; }
</style>
