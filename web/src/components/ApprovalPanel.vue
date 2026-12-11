<template>
  <div v-if="view && (view.current || view.preview || view.rounds.length)" class="panel approvalPanel">
    <div class="panelHead">
      <div class="panelTitle">{{ view.current ? 'Согласование' : view.preview && !awaitingNewVersion ? 'Маршрут согласования' : 'Согласование' }}</div>
      <div class="spacer" />
      <span v-if="view.current" class="pill amber">раунд {{ view.current.round }}</span>
      <span v-else-if="mainRound" class="pill" :class="ROUND[mainRound.status].tone">{{ ROUND[mainRound.status].label }}</span>
    </div>
    <div class="panelBody">
      <!-- Решение текущего пользователя -->
      <div v-if="view.my_decision && view.current" class="decideBox">
        <div><b>Ваше решение</b> по шагу «{{ activeStep?.title }}»<span v-if="view.my_decision.for_user"> — за {{ view.my_decision.for_user }} (замещение)</span>.</div>
        <div class="note">Версия {{ view.current.version }}: {{ fmtShort(view.current.investment) }} инвестиций, ROI {{ fmtRoi(roiOfMoney(view.current.investment, view.current.turnover)) }}.</div>
        <div v-if="networkTotals?.own" class="note">{{ networkTotals.mode === 'ADDS' ? `Вместе с ${baseNo}` : `После пересмотра ${baseNo}` }}: инвестиции {{ fmtShort(networkTotals.after.investment) }}, ROI {{ fmtRoi(networkTotals.after.roi) }} (было {{ fmtRoi(networkTotals.before.roi) }}).</div>
        <div v-if="view.current.version_side === 'NETWORK'" class="note amberText"><b>Согласуется ответ сети</b> — цифры сети, внесённые КАМом.</div>
        <div v-if="priceList && !priceList.is_main" class="note amberText">Цены — из справочника «{{ priceList.name }}», не основного.</div>
        <div class="toolbar" style="margin-top: 8px">
          <button class="tdBtn primary" @click="openDecision('APPROVE')"><Icon id="check" :size="15" /><span>Согласовать</span></button>
          <button class="tdBtn danger" @click="openDecision('REJECT')"><Icon id="x-close" :size="15" /><span>Отклонить</span></button>
        </div>
      </div>

      <!-- Возврат на доработку: КАМу — что произошло и что делать, вернувшему — что дальше (09.12.2026). -->
      <div v-if="view.returned" class="banner" :class="view.i_am_sender ? 'warn' : 'info'" style="margin-bottom: 10px">
        <Icon :id="view.i_am_sender ? 'alert-triangle' : 'info-circle'" :size="15" />
        <div>
          <div v-if="view.returned.by_me">Вы отклонили версию {{ view.returned.version }} {{ fmtTime(view.returned.at) }}.</div>
          <div v-else>Версия {{ view.returned.version }} отклонена · {{ view.returned.by }}<template v-if="view.returned.for"> за {{ view.returned.for }}</template>, {{ fmtTime(view.returned.at) }}.</div>
          <div v-if="view.returned.comment" class="comment" style="margin: 4px 0">«{{ view.returned.comment }}»</div>
          <div v-if="view.i_am_sender">Учтите замечания в новой версии и отправьте её снова.</div>
          <button v-if="awaitingNewVersion" class="tdBtn primary compact" style="margin-top: 8px" @click="emit('new-version')"><Icon id="plus" :size="14" /><span>Новая версия</span></button>
          <div v-else>Ответственный КАМ<template v-if="view.returned.owner"> — {{ view.returned.owner }} —</template> получает уведомление и готовит новую версию.</div>
        </div>
      </div>

      <!-- Идущий или последний раунд -->
      <template v-if="mainRound">
        <div class="note" style="margin-bottom: 8px">Маршрут «{{ mainRound.template_name }}» · версия {{ mainRound.version }} · отправил {{ mainRound.submitted_by_name }} {{ fmtTime(mainRound.submitted_at) }}</div>
        <div v-if="mainRound.submit_comment" class="comment" style="margin-bottom: 8px">{{ mainRound.submit_comment }}</div>
        <StepList :steps="mainRound.steps" />
        <button v-if="view.can_withdraw" class="tdBtn" style="margin-top: 10px; width: 100%" @click="withdrawDlg = true">Отозвать с согласования</button>
        <button v-if="view.can_revoke" class="tdBtn" style="margin-top: 10px; width: 100%" @click="revokeDlg = true">Отменить моё согласование</button>
      </template>

      <!-- Предпросмотр до отправки -->
      <template v-if="view.preview && !awaitingNewVersion">
        <div v-if="mainRound" class="sectionLabel">Следующая отправка</div>
        <div v-if="view.preview.template" class="note" style="margin-bottom: 8px">Маршрут «{{ view.preview.template.name }}»{{ view.preview.version ? ` для версии ${view.preview.version}` : '' }}.</div>
        <ol class="routeSteps">
          <li v-for="s in view.preview.steps" :key="s.position" :class="{ skipped: !s.included, broken: s.error }">
            <span class="dot">{{ s.position }}</span>
            <div>
              <div class="stepTitle">{{ s.title }}<span v-if="!s.included" class="pill gray">не требуется</span></div>
              <div class="cellSub">{{ s.assignee_rule }}<template v-if="s.condition_text"> · если {{ s.condition_text }}</template></div>
              <div v-if="s.included && s.candidates.length" class="who">{{ s.candidates.map((x) => x.name).join(', ') }}<template v-if="!s.at_submit"> · {{ s.deadline_days }} {{ plural(s.deadline_days, 'раб. день', 'раб. дня', 'раб. дней') }}</template></div>
              <div v-if="s.assign_note" class="cellSub">{{ s.assign_note }}</div>
              <div v-if="s.skip_reason" class="cellSub">{{ s.skip_reason }}</div>
              <div v-if="s.error" class="cellSub badText">{{ s.error }}</div>
            </div>
          </li>
        </ol>
        <div v-if="view.preview.problems.length" class="banner warn" style="margin-top: 8px">
          <Icon id="alert-triangle" :size="15" /><div><div v-for="p in view.preview.problems" :key="p">{{ p }}</div></div>
        </div>
        <button class="tdBtn primary" style="margin-top: 10px; width: 100%" :disabled="view.preview.problems.length > 0" @click="submitDlg = true">
          <span>Отправить на согласование</span><Icon id="arrow-right" :size="15" />
        </button>
      </template>

      <!-- Прошлые раунды -->
      <div v-if="pastRounds.length" class="pastRounds">
        <button class="tdBtn compact" @click="showPast = !showPast"><Icon :id="showPast ? 'chevron-up' : 'chevron-down'" :size="13" /> Предыдущие раунды · {{ pastRounds.length }}</button>
        <div v-if="showPast">
          <div v-for="r in pastRounds" :key="r.id" class="pastRound">
            <div class="pastHead"><b>Раунд {{ r.round }}</b><span class="pastMeta">версия {{ r.version }} · {{ fmtDate(r.submitted_at) }}</span><span class="pill" :class="ROUND[r.status].tone">{{ ROUND[r.status].label }}</span></div>
            <StepList :steps="r.steps" compact />
          </div>
        </div>
      </div>
    </div>

    <q-dialog v-if="submitDlg" :model-value="true" @hide="submitDlg = false">
      <div class="q-card tdDialog narrow">
        <div class="dlgHead"><div><div class="dlgTitle">Отправить на согласование</div><div class="dlgSub">Маршрут «{{ view.preview?.template?.name }}» зафиксируется с согласующими. До первого решения отправку можно отозвать.</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" aria-label="Закрыть"><Icon id="x-close" :size="18" /></button></div>
        <div class="dlgBody">
          <label class="fieldLabel" for="ap-sc">Комментарий для согласующих</label>
          <q-input for="ap-sc" v-model="comment" type="textarea" autogrow outlined dense maxlength="2000" hide-bottom-space aria-label="Комментарий для согласующих" />
          <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
        </div>
        <div class="dlgFoot"><button v-close-popup class="tdBtn">Отмена</button><button class="tdBtn primary" :disabled="busy" @click="doSubmit">Отправить</button></div>
      </div>
    </q-dialog>

    <q-dialog v-if="decision" :model-value="true" @hide="decision = null">
      <div class="q-card tdDialog narrow">
        <div class="dlgHead"><div><div class="dlgTitle">{{ decision === 'APPROVE' ? 'Согласовать' : 'Отклонить' }}</div>
          <div class="dlgSub">{{ decision === 'APPROVE' ? 'Кампания перейдёт к следующему шагу маршрута.' : 'Кампания вернётся КАМ в переговоры; повторная отправка — только с новой версией.' }}</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" aria-label="Закрыть"><Icon id="x-close" :size="18" /></button></div>
        <div class="dlgBody">
          <div v-if="view?.current?.version_side === 'NETWORK'" class="banner warn" style="margin-bottom: 10px"><Icon id="alert-triangle" :size="15" /><span><b>Согласуется ответ сети:</b> утверждаются цифры сети из версии {{ view.current.version }}.</span></div>
          <div v-if="priceList && !priceList.is_main" class="banner warn" style="margin-bottom: 10px"><Icon id="alert-triangle" :size="15" /><span>Оборот посчитан по ценам справочника «{{ priceList.name }}» — он не основной.</span></div>
          <label class="fieldLabel" for="ap-dc">Комментарий<span v-if="decision === 'REJECT'" class="req">*</span></label>
          <q-input for="ap-dc" v-model="comment" type="textarea" autogrow outlined dense maxlength="2000" hide-bottom-space autofocus aria-label="Комментарий к решению"
            :placeholder="decision === 'REJECT' ? 'Что нужно изменить в предложении' : 'По желанию'" />
          <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
        </div>
        <div class="dlgFoot"><button v-close-popup class="tdBtn">Отмена</button>
          <button class="tdBtn" :class="decision === 'APPROVE' ? 'primary' : 'dangerSolid'" :disabled="busy || (decision === 'REJECT' && !comment.trim())" @click="doDecide">{{ decision === 'APPROVE' ? 'Согласовать' : 'Отклонить' }}</button></div>
      </div>
    </q-dialog>

    <q-dialog v-if="withdrawDlg" :model-value="true" @hide="withdrawDlg = false">
      <div class="q-card tdDialog narrow">
        <div class="dlgHead"><div><div class="dlgTitle">Отозвать с согласования</div><div class="dlgSub">Кампания вернётся в переговоры; ту же версию можно будет отправить снова.</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" aria-label="Закрыть"><Icon id="x-close" :size="18" /></button></div>
        <div class="dlgBody">
          <label class="fieldLabel" for="ap-wc">Причина</label>
          <q-input for="ap-wc" v-model="comment" type="textarea" autogrow outlined dense maxlength="2000" hide-bottom-space aria-label="Причина отзыва" />
          <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
        </div>
        <div class="dlgFoot"><button v-close-popup class="tdBtn">Отмена</button><button class="tdBtn primary" :disabled="busy" @click="doWithdraw">Отозвать</button></div>
      </div>
    </q-dialog>

    <q-dialog v-if="revokeDlg && view?.can_revoke" :model-value="true" @hide="revokeDlg = false">
      <div class="q-card tdDialog narrow">
        <div class="dlgHead"><div><div class="dlgTitle">Отменить моё согласование?</div>
          <div class="dlgSub">Шаг «{{ view.can_revoke.step }}» снова будет ждать вашего решения</div></div>
          <div class="spacer" /><button v-close-popup class="iconBtn" aria-label="Закрыть"><Icon id="x-close" :size="18" /></button></div>
        <div class="dlgBody">
          <p>Шаг «{{ view.can_revoke.next }}» перестанет ждать решения, пока вы не примете решение заново: согласуете или отклоните с комментарием. Следующий согласующий и КАМ получат уведомление с причиной.</p>
          <label class="fieldLabel" for="ap-rv">Причина<span class="req" aria-hidden="true">*</span></label>
          <q-input for="ap-rv" v-model="comment" type="textarea" autogrow outlined dense maxlength="2000" hide-bottom-space aria-label="Причина отмены согласования"
                   :error="err.field === 'comment'" placeholder="Например, нужно уточнить у КАМа ставку по Кардиовелу" />
          <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
        </div>
        <div class="dlgFoot"><button v-close-popup class="tdBtn">Не отменять</button><button class="tdBtn primary" :disabled="busy || !comment.trim()" @click="doRevoke">Отменить согласование</button></div>
      </div>
    </q-dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, defineComponent, h, ref } from 'vue';
import { useQuasar } from 'quasar';
import { api } from '../api';
import { base } from '../store';
import { useCommand } from '../command';
import { fmtDate, fmtRoi, fmtShort, fmtTime, plural, roiOfMoney } from '../format';
import Icon from './Icon.vue';
import type { ApprovalStep, ApprovalView, NetworkTotals, PriceListRef } from '../types';

const props = defineProps<{ campaignId: string; etag: string; view: ApprovalView | null; priceList?: PriceListRef | null; networkTotals?: NetworkTotals | null; baseNo?: string }>();
const emit = defineEmits<{ changed: []; 'new-version': [] }>();
// Отклонённая версия ещё текущая: маршрут и бледная кнопка отправки не нужны — только что произошло и «Новая версия».
const awaitingNewVersion = computed(() => Boolean(props.view?.returned && props.view.i_am_sender && props.view.preview?.version === props.view.returned.version));
const $q = useQuasar();
const { err, busy, run, reset: resetErr } = useCommand();
const submitDlg = ref(false);
const withdrawDlg = ref(false);
const revokeDlg = ref(false);
const decision = ref<'APPROVE' | 'REJECT' | null>(null);
const comment = ref('');
const showPast = ref(false);

const ROUND: Record<string, { label: string; tone: string }> = {
  IN_PROGRESS: { label: 'на согласовании', tone: 'amber' }, APPROVED: { label: 'согласовано', tone: 'green' }, REJECTED: { label: 'отклонено', tone: 'red' },
  WITHDRAWN: { label: 'отозвано', tone: 'gray' }, SUPERSEDED: { label: 'заменено новой версией', tone: 'gray' }, CANCELLED: { label: 'кампания отменена', tone: 'gray' },
};
const activeStep = computed(() => props.view?.current?.steps.find((s) => s.status === 'ACTIVE'));
// Главный раунд: идущий; без него — последний, если он не отклонён и не отозван перед новой отправкой.
const mainRound = computed(() => {
  const v = props.view;
  if (!v) return null;
  if (v.current) return v.current;
  const last = v.rounds[0];
  return last && last.status === 'APPROVED' ? last : null;
});
const pastRounds = computed(() => (props.view?.rounds ?? []).filter((r) => r.id !== mainRound.value?.id));

const STEP: Record<ApprovalStep['status'], { label: string; tone: string; icon: string }> = {
  WAITING: { label: 'ждёт очереди', tone: 'gray', icon: 'clock' }, ACTIVE: { label: 'на решении', tone: 'amber', icon: 'clock' },
  APPROVED: { label: 'согласовано', tone: 'green', icon: 'check' }, REJECTED: { label: 'отклонено', tone: 'red', icon: 'x-close' },
  SKIPPED: { label: 'пропущен', tone: 'gray', icon: 'arrow-right' }, CANCELLED: { label: 'не понадобился', tone: 'gray', icon: 'x-close' },
};

// Шаги раунда: статус, исполнители или кто решил, срок и комментарий.
const StepList = defineComponent({
  props: { steps: { type: Array as () => ApprovalStep[], required: true }, compact: Boolean },
  setup(p) {
    return () => h('ol', { class: ['routeSteps', { compact: p.compact }] }, p.steps.map((s) => {
      const st = STEP[s.status];
      const who = s.decided_by_name
        ? `${s.decided_by_name}${s.decided_for_name ? ` за ${s.decided_for_name}` : ''} · ${fmtTime(s.decided_at!)}`
        : s.status === 'SKIPPED' || s.status === 'CANCELLED' ? '' : s.candidate_users.map((u) => u.name).join(', ');
      return h('li', { class: [s.status.toLowerCase()] }, [
        h('span', { class: 'dot' }, s.position),
        h('div', [
          h('div', { class: 'stepTitle' }, [s.title, h('span', { class: ['pill', st.tone] }, st.label)]),
          who ? h('div', { class: 'who' }, who) : null,
          s.status === 'ACTIVE' && s.due_date ? h('div', { class: ['cellSub', { badText: s.overdue }] }, `Срок — ${fmtDate(s.due_date!)}${s.overdue ? ' · просрочено' : ''}`) : null,
          s.status === 'ACTIVE' && s.deputies.length ? h('div', { class: 'cellSub warnText' }, s.deputies.map((d) => `${d.user} отсутствует до ${fmtDate(d.to)}, решает ${d.deputy}`).join('; ')) : null,
          // У шага, засчитанного отправкой, вместо подсказки — запись «Согласовано при отправке» в решении.
          s.assign_note && !p.compact && !s.at_submit ? h('div', { class: 'cellSub' }, s.assign_note) : null,
          s.skip_reason && !p.compact ? h('div', { class: 'cellSub' }, s.skip_reason) : null,
          s.decision_comment ? h('div', { class: 'comment' }, s.decision_comment) : null,
        ]),
      ]);
    }));
  },
});

function openDecision(d: 'APPROVE' | 'REJECT') { comment.value = ''; resetErr(); decision.value = d; }
async function done(message: string) {
  submitDlg.value = false; withdrawDlg.value = false; revokeDlg.value = false; decision.value = null; comment.value = '';
  $q.notify({ type: 'positive', message });
  emit('changed');
}
async function doSubmit() {
  const r = await run(() => api.post(`${base()}/campaigns/${props.campaignId}/approval/submit`, { comment: comment.value }, props.etag));
  if (r) await done(r.data.stage === 'APPROVED' ? 'Все шаги пропущены по условиям — согласовано' : 'Отправлено на согласование');
}
async function doDecide() {
  const r = await run(() => api.post(`${base()}/campaigns/${props.campaignId}/approval/decision`, { step_id: props.view?.my_decision?.step_id, decision: decision.value, comment: comment.value }, props.etag));
  if (r) await done(decision.value === 'REJECT' ? 'Отклонено, кампания вернулась КАМ' : r.data.stage === 'APPROVED' ? 'Согласовано: все шаги пройдены' : 'Согласовано, кампания ушла на следующий шаг');
}
async function doRevoke() {
  const r = await run(() => api.post(`${base()}/campaigns/${props.campaignId}/approval/revoke`, { comment: comment.value }, props.etag));
  if (r) await done('Согласование отменено: шаг снова ждёт вашего решения');
}
async function doWithdraw() {
  const r = await run(() => api.post(`${base()}/campaigns/${props.campaignId}/approval/withdraw`, { comment: comment.value }, props.etag));
  if (r) await done('Отправка отозвана');
}
</script>

<style scoped>
.approvalPanel :deep(.routeSteps) { list-style: none; margin: 0; padding: 0; display: grid; gap: 14px; }
.approvalPanel :deep(.routeSteps li) { display: grid; grid-template-columns: 22px minmax(0, 1fr); column-gap: 10px; align-items: start; }
.approvalPanel :deep(.routeSteps .dot) { width: 22px; height: 22px; box-sizing: border-box; border-radius: 50%; border: 1px solid var(--control); display: grid; place-items: center; font-size: 11px; line-height: 1; color: var(--muted); background: #fff; }
.approvalPanel :deep(.routeSteps li.active .dot) { border-color: var(--amber); color: var(--amber-text); background: var(--amber-soft); }
.approvalPanel :deep(.routeSteps li.approved .dot) { border-color: var(--green-line); color: var(--green); background: var(--green-soft); }
.approvalPanel :deep(.routeSteps li.rejected .dot) { border-color: var(--red-line); color: var(--red); background: var(--red-soft); }
.approvalPanel :deep(.routeSteps li.skipped), .approvalPanel :deep(.routeSteps li.cancelled) { opacity: 0.7; }
.approvalPanel :deep(.stepTitle) { font-weight: 600; color: var(--ink); display: flex; column-gap: 8px; row-gap: 4px; align-items: center; flex-wrap: wrap; min-height: 22px; line-height: 20px; }
.approvalPanel :deep(.who) { color: var(--text); font-size: 12px; line-height: 18px; margin-top: 2px; }
.approvalPanel :deep(.routeSteps .cellSub) { margin-top: 2px; }
.approvalPanel :deep(.comment) { margin-top: 8px; padding: 8px 10px; border-radius: 6px; background: var(--subtle); color: var(--text); line-height: 18px; white-space: pre-wrap; }
.approvalPanel :deep(.warnText) { color: var(--amber-text); }
.approvalPanel :deep(.badText) { color: var(--red); }
.approvalPanel :deep(.routeSteps.compact) { gap: 12px; margin-top: 12px; }
.amberText { color: var(--amber-text); }
.decideBox { border: 1px solid var(--purple-line); background: var(--purple-soft); border-radius: 8px; padding: 10px 12px; margin-bottom: 12px; }
.sectionLabel { margin: 14px 0 8px; padding-top: 10px; border-top: 1px solid var(--line); font-weight: 600; color: var(--ink); }
.comment { padding: 8px 10px; border-radius: 6px; background: var(--subtle); color: var(--text); line-height: 18px; white-space: pre-wrap; }
.pastRounds { margin-top: 16px; border-top: 1px solid var(--line); padding-top: 12px; }
.pastRound { margin-top: 14px; }
.pastRound + .pastRound { margin-top: 18px; padding-top: 16px; border-top: 1px dashed var(--line); }
.pastHead { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; font-size: 12px; line-height: 20px; color: var(--ink); }
.pastMeta { color: var(--muted); }
</style>
