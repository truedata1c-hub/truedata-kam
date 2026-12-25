<template>
  <q-dialog :model-value="true" persistent @hide="emit('close')">
    <div class="q-card tdDialog xwide">
      <div class="dlgHead">
        <div><div class="dlgTitle">{{ template ? tt('Шаблон «{name}»', { name: template.name }) : tt('Новый шаблон маршрута') }}</div>
          <div class="dlgSub">{{ tt('Шаги идут по порядку. Шаг с условием не требуется, если условие не выполнено. Правка шаблона не меняет уже отправленные кампании.') }}</div></div>
        <div class="spacer" /><button class="iconBtn" :aria-label="tt('Закрыть')" @click="emit('close')"><Icon id="x-close" :size="18" /></button>
      </div>
      <div class="dlgBody">
        <div class="tplGrid">
          <div>
            <div class="formGrid">
              <div><label class="fieldLabel" for="tp-name">{{ tt('Название') }}<span class="req">*</span></label><q-input for="tp-name" v-model="form.name" outlined dense maxlength="120" hide-bottom-space :error="err.field === 'name'" :aria-label="tt('Название')" /></div>
              <div class="defaultCell"><label class="checkLine"><input v-model="form.is_default" type="checkbox" :disabled="template?.is_default" />
                <span class="clip">{{ tt('Шаблон по умолчанию') }} <span class="muted">{{ tt('— если правила не подошли') }}</span></span>
                <q-tooltip :delay="300">{{ tt('Применяется к кампаниям, для которых не подошло ни одно правило выбора шаблона.') }}</q-tooltip></label></div>
              <div class="full routeLine"><span class="muted">{{ tt('Маршрут:') }}</span> {{ routeSummary || tt('добавьте шаги') }}</div>
              <div class="full">
                <div class="tolHead">{{ tt('Согласование сохраняется при новой версии, если:') }}</div>
                <div class="tolRow"><span>{{ tt('инвестиции выросли не больше чем на') }}</span><NumInput v-model="form.tolerance_investment_pct" :decimals="1" suffix="%" :aria-label="tt('Допуск роста инвестиций, %')" style="width: 100px" /></div>
                <div class="tolRow"><span>{{ tt('оборот снизился не больше чем на') }}</span><NumInput v-model="form.tolerance_turnover_pct" :decimals="1" suffix="%" :aria-label="tt('Допуск снижения оборота, %')" style="width: 100px" /></div>
              </div>
            </div>
            <div class="fieldHint" style="margin-top: 4px">{{ tt('Это допуски для версии, добавленной после «Согласовано внутри». Если изменения больше — кампания возвращается в переговоры.') }}</div>

            <div class="stepsHead"><b>{{ tt('Шаги маршрута') }}</b><div class="spacer" /><button class="tdBtn" :disabled="form.steps.length >= 10" @click="addStep"><Icon id="plus" :size="15" /><span>{{ tt('Шаг') }}</span></button></div>
            <div v-for="(s, i) in form.steps" :key="s.key" class="stepCard">
              <div class="stepTop">
                <span class="stepNo">{{ i + 1 }}</span>
                <q-input v-model="s.title" outlined dense maxlength="120" hide-bottom-space :placeholder="tt('Название шага')" :aria-label="tt('Название шага {p0}', { p0: i + 1 })" style="flex: 1" />
                <button class="iconBtn" :disabled="i === 0" :aria-label="tt('Выше')" @click="moveStep(i, -1)"><Icon id="arrow-up" :size="15" /></button>
                <button class="iconBtn" :disabled="i === form.steps.length - 1" :aria-label="tt('Ниже')" @click="moveStep(i, 1)"><Icon id="arrow-up" :size="15" style="transform: rotate(180deg)" /></button>
                <button class="iconBtn" :disabled="form.steps.length === 1" :aria-label="tt('Удалить шаг')" @click="form.steps.splice(i, 1)"><Icon id="trash-01" :size="15" /></button>
              </div>
              <div class="stepRow">
                <div>
                  <label class="fieldLabel">{{ tt('Согласующий') }}</label>
                  <TdSelect :model-value="assigneeOf(s)" :options="assigneeOptions" :placeholder="tt('Выберите согласующего')" :aria-label="tt('Согласующий шага {p0}', { p0: i + 1 })" @update:model-value="setAssignee(s, $event)" />
                </div>
                <div>
                  <label class="fieldLabel">{{ tt('Срок, раб. дн.') }}</label>
                  <NumInput v-model="s.deadline_days" :decimals="0" :aria-label="tt('Срок шага {p0}, рабочих дней', { p0: i + 1 })" />
                </div>
              </div>
              <label v-if="s.kind === 'ROLE'" class="inlineCheck"><input v-model="s.scoped" type="checkbox" /> {{ tt('Только сотрудники роли, которые видят сеть кампании') }}</label>
              <div class="conds">
                <div v-for="(c, j) in s.conditions" :key="j" class="condRow">
                  <span class="condLabel">{{ COND_LABEL[c.kind] }}</span>
                  <NumInput v-if="c.kind === 'INVESTMENT_GTE'" v-model="c.amount" :decimals="2" :suffix="cur.sign" :aria-label="tt('Порог инвестиций')" style="width: 180px" />
                  <NumInput v-else-if="c.kind === 'GROWTH_GTE'" v-model="c.pct" :decimals="1" suffix="%" :aria-label="tt('Рост инвестиций')" style="width: 120px" />
                  <TdSelect v-else-if="c.kind !== 'ROI_BELOW_PRIOR'" v-model="c.ids" :options="idOptions(c.kind)" multiple use-chips
                    :aria-label="COND_LABEL[c.kind]" style="flex: 1; min-width: 220px" />
                  <span v-if="c.kind === 'INVESTMENT_GTE' && c.amount" class="cellSub">{{ fmtShort(c.amount) }}</span>
                  <button class="iconBtn" :aria-label="tt('Убрать условие')" @click="s.conditions.splice(j, 1)"><Icon id="x-close" :size="14" /></button>
                </div>
                <button v-if="freeConds(s).length" type="button" class="tdBtn compact addCond"><Icon id="plus" :size="14" /><span>{{ tt('Условие включения') }}</span>
                  <q-menu anchor="bottom left" self="top left">
                    <q-list dense>
                      <q-item v-for="k in freeConds(s)" :key="k" v-close-popup clickable @click="addCond(s, k)"><q-item-section>{{ COND_LABEL[k] }}</q-item-section></q-item>
                    </q-list>
                  </q-menu>
                </button>
              </div>
            </div>
            <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
          </div>

          <div class="previewCol">
            <div class="panelTitle" style="margin-bottom: 6px">{{ tt('Предпросмотр') }}</div>
            <div class="note" style="margin-bottom: 8px">{{ tt('Выберите кампанию — увидите, какие шаги и какие люди получатся по её текущей версии. Маршрут пересчитывается при каждом изменении шаблона.') }}</div>
            <TdSelect v-model="previewCampaign" :options="campaignOptions" use-input fill-input hide-selected input-debounce="0" style="width: 100%"
              :placeholder="tt('Найти кампанию')" :aria-label="tt('Кампания для предпросмотра')" popup-content-style="max-width: 420px" @filter="filterCampaigns">
              <template #option="scope">
                <q-item v-bind="scope.itemProps">
                  <q-item-section>
                    <q-item-label>{{ scope.opt.label }}</q-item-label>
                    <q-item-label caption>{{ scope.opt.caption }}</q-item-label>
                  </q-item-section>
                </q-item>
              </template>
            </TdSelect>
            <div v-if="selectedCaption" class="cellSub" style="margin-top: 4px">{{ selectedCaption }}</div>
            <div v-if="previewBusy" class="cellSub" style="margin-top: 8px">{{ tt('Считаем маршрут…') }}</div>
            <div v-if="previewError" class="formError">{{ previewError }}</div>
            <!-- По какому шаблону кампания идёт на самом деле (решение Сергея 11.12.2026): шаги ниже — по шаблону из этого окна. -->
            <div v-if="preview" class="previewFit">
              <template v-if="preview.applies">{{ tt('Кампания пойдёт по этому шаблону') }}<template v-if="preview.current"> ({{ preview.current.rule }})</template>.</template>
              <template v-else-if="preview.current">{{ tt('Этот шаблон к кампании не применится: сейчас она идёт по шаблону «{name}» ({rule}) — {steps} {p0}. Чтобы применился, добавьте правило в «Правилах выбора шаблона».', { name: preview.current.name, rule: preview.current.rule, steps: preview.current.steps, p0: plural(preview.current.steps, 'шаг', 'шага', 'шагов') }) }}</template>
              <template v-else>{{ tt('Этот шаблон к кампании не применится: подходящего правила нет, шаблон по умолчанию не настроен.') }}</template>
            </div>
            <div v-if="preview" class="previewHead">{{ props.template ? tt('Шаги по шаблону «{p0}»', { p0: form.name || props.template.name }) : tt('Шаги по новому шаблону') }}</div>
            <ol v-if="preview" class="routeSteps">
              <li v-for="s in preview.steps" :key="s.position" :class="{ skipped: !s.included }">
                <span class="dot">{{ s.position }}</span>
                <div>
                  <div class="stepTitle">{{ s.title }}<span v-if="!s.included" class="pill gray">{{ tt('не требуется') }}</span></div>
                  <div v-if="s.included && s.candidates.length" class="who">{{ s.candidates.map((x) => x.name).join(', ') }}</div>
                  <div v-if="s.assign_note" class="cellSub">{{ s.assign_note }}</div>
                  <div v-if="s.skip_reason" class="cellSub">{{ s.skip_reason }}</div>
                  <div v-if="s.error" class="cellSub badText">{{ s.error }}</div>
                </div>
              </li>
            </ol>
            <div v-if="preview && !preview.has_version" class="note" style="margin-top: 6px">{{ tt('У кампании нет версии: условия по суммам не проверялись.') }}</div>
          </div>
        </div>
      </div>
      <div class="dlgFoot">
        <button class="tdBtn" @click="emit('close')">{{ tt('Отмена') }}</button>
        <button class="tdBtn primary" :disabled="busy" @click="save">{{ tt('Сохранить шаблон') }}</button>
      </div>
    </div>
  </q-dialog>
</template>

<script setup lang="ts">
import { intlLocale, tt } from '../i18n';
import { cur } from '../store';
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { api, ApiError } from '../api';
import { base, state } from '../store';
import { useCommand } from '../command';
import { fmtShort, plural } from '../format';
import Icon from './Icon.vue';
import NumInput from './NumInput.vue';
import TdSelect from './TdSelect.vue';
import type { Condition, RouteStepView, RouteTemplate, StepDef } from '../types';
import { useLocalMoney } from '../store';
// Ввод сумм — в валюте компании, даже если суммы показываются в евро (v0.10.0).
useLocalMoney();

const props = defineProps<{ template: RouteTemplate | null; roles: { id: string; name: string; permissions: string[]; archived: boolean }[]; users: { id: string; display_name: string; active: boolean; disabled: boolean }[] }>();
const emit = defineEmits<{ close: []; saved: [] }>();
const { err, busy, run } = useCommand();

type CondKind = Condition['kind'];
const COND_LABEL: Record<CondKind, string> = {
  INVESTMENT_GTE: tt('Инвестиции не меньше'), GROWTH_GTE: tt('Рост инвестиций к факту прошлого периода не меньше'), ROI_BELOW_PRIOR: tt('ROI ниже факта прошлого периода'),
  TYPE_IN: tt('Тип кампании'), NETWORK_IN: tt('Сеть'), GROUP_IN: tt('Группа сетей'), BRAND_IN: tt('Бренд в разбивке'),
};
// Исполнитель шага — одно поле: руководитель ответственного нужного уровня, роль или конкретный сотрудник.
// Раньше было два поля, и второе меняло подпись («Уровень» / «Роль» / «Пользователь») — это путало.
/** Сводка маршрута для заголовка окна — собирается из шагов, поэтому всегда совпадает с ними (вместо свободного описания). */
const routeSummary = computed(() => form.steps.map((st) => {
  const conds = st.conditions.map(condShort).filter(Boolean);
  return `${st.title.trim() || tt('Шаг без названия')}${conds.length ? tt(' (если {p0})', { p0: conds.join(', ') }) : ''}`;
}).join(' → '));
function condShort(c: Condition & Record<string, any>): string {
  if (c.kind === 'INVESTMENT_GTE') return c.amount ? tt('инвестиции от {p0}', { p0: fmtShort(Number(c.amount)) }) : '';
  if (c.kind === 'GROWTH_GTE') return c.pct ? tt('рост инвестиций от {p0} %', { p0: c.pct.toLocaleString(intlLocale()) }) : '';
  if (c.kind === 'ROI_BELOW_PRIOR') return tt('ROI ниже прошлого года');
  const n = Array.isArray(c.ids) ? c.ids.length : 0;
  return n ? tt('{p0}: выбрано {n}', { p0: COND_LABEL[c.kind as CondKind].toLowerCase(), n: n }) : '';
}
const LEVEL_TEXT = (n: number) => (n === 1 ? tt('Руководитель ответственного') : tt('Руководитель ответственного, {n}-й уровень', { n: n }));
const roleOptions = computed(() => props.roles.filter((r) => !r.archived && r.permissions.includes('APPROVE')).map((r) => ({ label: r.name, value: r.id })));
const userOptions = computed(() => props.users.filter((u) => u.active && !u.disabled).map((u) => ({ label: u.display_name, value: u.id })));
const assigneeOptions = computed(() => [
  ...[1, 2, 3, 4, 5].map((n) => ({ label: LEVEL_TEXT(n), value: `M:${n}` })),
  ...roleOptions.value.map((r) => ({ label: tt('Роль «{label}»', { label: r.label }), value: `R:${r.value}` })),
  ...userOptions.value.map((u) => ({ label: tt('Сотрудник: {label}', { label: u.label }), value: `U:${u.value}` })),
]);
function assigneeOf(s: EditStep): string | null {
  if (s.kind === 'MANAGER') return `M:${s.level}`;
  if (s.kind === 'ROLE') return s.role_id ? `R:${s.role_id}` : null;
  return s.user_id ? `U:${s.user_id}` : null;
}
function setAssignee(s: EditStep, v: unknown) {
  const [k, id] = String(v ?? '').split(/:(.*)/s);
  if (k === 'M') { s.kind = 'MANAGER'; s.level = Number(id) || 1; }
  else if (k === 'R') { s.kind = 'ROLE'; s.role_id = id || null; }
  else if (k === 'U') { s.kind = 'USER'; s.user_id = id || null; }
}
function idOptions(kind: CondKind) {
  const ref = state.ref;
  const list = kind === 'TYPE_IN' ? ref?.types : kind === 'NETWORK_IN' ? ref?.networks : kind === 'GROUP_IN' ? ref?.groups : ref?.brands;
  return (list ?? []).map((x) => ({ label: x.name, value: x.id }));
}

interface EditStep { key: number; title: string; kind: 'MANAGER' | 'ROLE' | 'USER'; level: number; role_id: string | null; scoped: boolean; user_id: string | null; deadline_days: number; conditions: (Condition & Record<string, any>)[] }
let seq = 0;
const toEdit = (s: StepDef): EditStep => ({
  key: ++seq, title: s.title, kind: s.assignee.kind, level: s.assignee.kind === 'MANAGER' ? s.assignee.level : 1,
  role_id: s.assignee.kind === 'ROLE' ? s.assignee.role_id : null, scoped: s.assignee.kind === 'ROLE' ? s.assignee.scoped : false,
  user_id: s.assignee.kind === 'USER' ? s.assignee.user_id : null, deadline_days: s.deadline_days, conditions: s.conditions.map((c) => ({ ...c })),
});
const form = reactive({
  name: props.template?.name ?? '', description: props.template?.description ?? '', is_default: props.template?.is_default ?? false,
  tolerance_investment_pct: props.template?.tolerance_investment_pct ?? 0, tolerance_turnover_pct: props.template?.tolerance_turnover_pct ?? 0,
  steps: (props.template?.steps ?? [{ title: tt('Руководитель КАМ'), assignee: { kind: 'MANAGER', level: 1 }, conditions: [], deadline_days: 3 } as StepDef]).map(toEdit),
});
function addStep() { form.steps.push(toEdit({ title: '', assignee: { kind: 'ROLE', role_id: '', scoped: false } as never, conditions: [], deadline_days: 3 })); }
function moveStep(i: number, d: number) { const [s] = form.steps.splice(i, 1); form.steps.splice(i + d, 0, s!); }
const freeConds = (s: EditStep) => (Object.keys(COND_LABEL) as CondKind[]).filter((k) => !s.conditions.some((c) => c.kind === k));
function addCond(s: EditStep, kind: CondKind) {
  s.conditions.push(kind === 'INVESTMENT_GTE' ? { kind, amount: 10_000_000 } : kind === 'GROWTH_GTE' ? { kind, pct: 15 } : kind === 'ROI_BELOW_PRIOR' ? { kind } : { kind, ids: [] });
}
const toDef = (s: EditStep) => ({
  title: s.title, deadline_days: s.deadline_days, conditions: s.conditions,
  assignee: s.kind === 'MANAGER' ? { kind: 'MANAGER', level: s.level } : s.kind === 'ROLE' ? { kind: 'ROLE', role_id: s.role_id, scoped: s.scoped } : { kind: 'USER', user_id: s.user_id },
});
const body = () => ({ ...form, steps: form.steps.map(toDef), revision: props.template?.revision });

async function save() {
  const path = props.template ? `${base()}/route-templates/${props.template.id}` : `${base()}/route-templates`;
  const r = await run(() => (props.template ? api.put(path, body()) : api.post(path, body())));
  if (r) emit('saved');
}

// Предпросмотр
const campaigns = ref<{ label: string; caption: string; value: string }[]>([]);
const campaignOptions = ref<{ label: string; caption: string; value: string }[]>([]);
const previewCampaign = ref<string | null>(null);
const selectedCaption = computed(() => campaigns.value.find((c) => c.value === previewCampaign.value)?.caption ?? '');
const preview = ref<{ steps: RouteStepView[]; has_version: boolean; applies: boolean; current: { template_id: string; name: string; rule: string; steps: number } | null } | null>(null);
const previewError = ref('');
const previewBusy = ref(false);
function filterCampaigns(val: string, update: (fn: () => void) => void) {
  update(() => { const q = val.toLowerCase(); campaignOptions.value = campaigns.value.filter((c) => `${c.label} ${c.caption}`.toLowerCase().includes(q)).slice(0, 100); });
}
// Предпросмотр без кнопки: сразу при выборе кампании и заново после правки шагов (с паузой, чтобы не считать на каждую букву).
// Ответ на устаревший запрос отбрасывается — на экране всегда маршрут по последней версии формы.
let previewSeq = 0;
let previewTimer: ReturnType<typeof setTimeout> | undefined;
watch(previewCampaign, (id) => { clearTimeout(previewTimer); if (id) void runPreview(); else { preview.value = null; previewError.value = ''; } });
watch(() => JSON.stringify([form.name, form.is_default, form.steps.map(toDef)]), () => {
  if (!previewCampaign.value) return;
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => void runPreview(), 600);
});
async function runPreview() {
  const seq = ++previewSeq;
  previewBusy.value = true;
  try {
    const data = (await api.post(`${base()}/route-templates/preview`, { campaign_id: previewCampaign.value, template_id: props.template?.id ?? null, is_default: form.is_default, name: form.name, steps: form.steps.map(toDef) })).data;
    if (seq !== previewSeq) return;
    preview.value = data; previewError.value = '';
  } catch (e) {
    if (seq !== previewSeq) return;
    preview.value = null;
    previewError.value = e instanceof ApiError ? e.message : (e as Error).message;
  } finally { if (seq === previewSeq) previewBusy.value = false; }
}
onMounted(async () => {
  const r = await api.get<{ items: { id: string; network_name: string; title: string; number: number; stage: string; owner_name: string; investment: number | null }[] }>(`${base()}/campaigns`, { stage: 'ACTIVE' });
  // В подписи — КАМ и инвестиции текущей версии: по ним выбирают кампанию, чтобы проверить пороги и исполнителей.
  campaigns.value = r.items.map((c) => ({ label: tt('{network_name} — {title} (К-{p0})', { network_name: c.network_name, title: c.title, p0: String(c.number).padStart(4, '0') }), caption: `${c.owner_name} · ${c.investment == null ? tt('без версии') : tt('инвестиции {p0}', { p0: fmtShort(c.investment) })}`, value: c.id }));
  campaignOptions.value = campaigns.value.slice(0, 100);
});
</script>

<style scoped>
.tplGrid { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 20px; align-items: start; }
.previewCol { position: sticky; top: 0; border: 1px solid var(--line); border-radius: 9px; padding: 12px; background: var(--surface); }
.stepsHead { display: flex; align-items: center; margin: 16px 0 8px; }
.stepCard { border: 1px solid var(--line); border-radius: 9px; padding: 10px 12px; margin-bottom: 10px; background: #fff; }
.stepTop { display: flex; gap: 6px; align-items: center; }
.stepNo { width: 22px; height: 22px; border-radius: 50%; background: var(--purple-soft); color: var(--purple); display: grid; place-items: center; font-weight: 600; font-size: 12px; flex: none; }
.stepRow { display: grid; grid-template-columns: minmax(0, 1fr) 96px; gap: 10px; margin-top: 8px; }
.stepRow :deep(.selectCtl) { width: 100%; }
.inlineCheck { display: flex; gap: 6px; align-items: center; margin-top: 6px; font-size: 12px; color: var(--text-2); }
.inlineCheck input { accent-color: var(--purple); }
.conds { margin-top: 8px; display: grid; gap: 6px; }
.condRow { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; padding: 6px 8px; border-radius: 7px; background: var(--subtle); }
.condLabel { font-size: 12px; color: var(--text); }
.addCond { justify-self: start; }
.routeLine { font-size: 12px; line-height: 18px; color: var(--ink); padding: 6px 0 2px; }
.tolHead { font-size: 12px; line-height: 18px; color: var(--text); font-weight: 500; margin-bottom: 4px; }
.tolRow { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--text); margin-top: 6px; }
/* Флажок в строке с полем «Название»: высота поля, без рамки-карточки, подпись в одну строку. */
.defaultCell { display: flex; align-items: flex-end; min-width: 0; }
.checkLine { height: 30px; display: flex; align-items: center; gap: 8px; min-width: 0; cursor: pointer; font-size: 12px; color: var(--text); font-weight: 500; }
.checkLine input { flex: none; margin: 0; }
.checkLine .clip { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.checkLine .muted { font-weight: 400; }
.routeSteps { list-style: none; margin: 12px 0 0; padding: 0; display: grid; gap: 10px; }
.routeSteps li { display: grid; grid-template-columns: 20px minmax(0, 1fr); gap: 8px; }
.routeSteps .dot { width: 20px; height: 20px; border-radius: 50%; border: 1px solid var(--control); display: grid; place-items: center; font-size: 11px; color: var(--muted); background: #fff; }
.routeSteps li.skipped { opacity: 0.7; }
.stepTitle { font-weight: 600; color: var(--ink); display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.who { font-size: 12px; color: var(--text); }
.warnText { color: var(--amber-text); }
.badText { color: var(--red); }
@media (max-width: 900px) { .tplGrid { grid-template-columns: 1fr; } .stepRow { grid-template-columns: minmax(0, 1fr) 96px; } }
.previewFit { margin-top: 10px; padding: 8px 10px; border-radius: 8px; background: var(--subtle); border: 1px solid var(--line); color: var(--text); font-size: 12px; line-height: 18px; }
.previewHead { margin-top: 12px; font-size: 12px; font-weight: 600; color: var(--ink); }
</style>
