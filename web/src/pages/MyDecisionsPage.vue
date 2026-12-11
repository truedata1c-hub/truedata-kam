<template>
  <div>
    <div class="pageHead">
      <div style="flex: 1">
        <div class="pageTitle">Согласование</div>
        <div class="note">{{ subtitle }}</div>
        <!-- Пока сотрудника замещают, его шаги решает и заместитель (решение Сергея 11.12.2026). -->
        <div v-for="x in coveredBy()" :key="x.id" class="coverLine coveredNote"><Icon id="users-01" :size="12" />Ваши шаги согласования решает и заместитель — {{ x.name }}, по {{ fmtDate(x.to) }}</div>
      </div>
    </div>
    <!-- Вкладки — по фактам, а не по названию роли: согласующему — «Ждут решения» и «Рассмотренные»,
         тому, кто ведёт кампании, — «Отправленные мной». Одна вкладка — без полосы вкладок (решение Сергея 09.12.2026). -->
    <div v-if="visibleTabs.length > 1" class="toolbar" style="margin-bottom: 12px">
      <div class="tdTabs" role="tablist" aria-label="Согласование">
        <button v-if="tabs?.approve" role="tab" :class="{ active: tab === 'active' }" :aria-selected="tab === 'active'" @click="tab = 'active'">Ждут решения<span v-if="tabs.pending" class="navBadge" style="margin-left: 6px">{{ tabs.pending }}</span></button>
        <button v-if="tabs?.approve" role="tab" :class="{ active: tab === 'done' }" :aria-selected="tab === 'done'" @click="tab = 'done'">Рассмотренные</button>
        <button v-if="tabs?.sent" role="tab" :class="{ active: tab === 'sent' }" :aria-selected="tab === 'sent'" @click="tab = 'sent'">Отправленные мной<span v-if="tabs.sent_active" class="tabCount">{{ tabs.sent_active }}</span></button>
      </div>
    </div>

    <div v-if="tab === 'sent'" class="panel" style="margin-bottom: 12px">
      <div class="panelHead">
        <div class="tdTabs small" role="group" aria-label="Какие показать">
          <button :class="{ active: sentScope === 'active' }" :aria-pressed="sentScope === 'active'" @click="sentScope = 'active'">На согласовании · {{ tabs?.sent_active ?? 0 }}</button>
          <button :class="{ active: sentScope === 'all' }" :aria-pressed="sentScope === 'all'" @click="sentScope = 'all'">Все</button>
        </div>
      </div>
      <q-table class="tdTable" flat row-key="approval_id" :rows="sent" :columns="sentColumns" :loading="loading" :pagination="{ rowsPerPage: 50 }"
               @row-click="(_e: unknown, r: Sent) => goFocus(r.campaign_id, 'approval')">
        <template #body-cell-campaign="p">
          <q-td :props="p"><div style="font-weight: 600; color: var(--ink)">{{ p.row.network }}</div><div class="cellSub">{{ p.row.title }} · {{ campaignNo(p.row.number) }}</div></q-td>
        </template>
        <template #body-cell-status="p">
          <q-td :props="p">
            <div><span class="pill" :class="STATUS[p.row.status]?.cls">{{ STATUS[p.row.status]?.label ?? p.row.status }}</span></div>
            <div v-if="p.row.current" class="cellSub">{{ p.row.current.title }} · шаг {{ p.row.current.position }} из {{ p.row.current.total }} · раунд {{ p.row.round }}</div>
            <div v-else-if="p.row.last_decision" class="cellSub">{{ p.row.last_decision.title }} · раунд {{ p.row.round }}</div>
          </q-td>
        </template>
        <template #body-cell-who="p">
          <q-td :props="p">
            <template v-if="p.row.current">
              <div>{{ p.row.current.assignees || 'согласующий не определён' }}</div>
              <div v-if="p.row.current.deputies" class="cellSub">замещает: {{ p.row.current.deputies }}</div>
            </template>
            <template v-else-if="p.row.last_decision">
              <div>{{ p.row.status === 'REJECTED' ? 'Вернул(а)' : p.row.status === 'APPROVED' ? 'Согласовал(а)' : 'Решение' }}: {{ p.row.last_decision.by }}<template v-if="p.row.last_decision.for"> за {{ p.row.last_decision.for }}</template></div>
              <div v-if="p.row.last_decision.comment" class="cellSub clip2" :title="p.row.last_decision.comment">«{{ p.row.last_decision.comment }}»</div>
            </template>
            <template v-else><div class="muted">—</div></template>
          </q-td>
        </template>
        <template #body-cell-when="p">
          <q-td :props="p">
            <template v-if="p.row.current">
              <div :class="{ redText: p.row.current.overdue }">до {{ fmtDate(p.row.current.due_date) }}</div>
              <div class="cellSub" :class="{ redText: p.row.current.overdue }">{{ p.row.current.overdue ? 'просрочено' : `отправлено ${fmtTime(p.row.submitted_at)}` }}</div>
            </template>
            <template v-else><div>{{ fmtTime(p.row.finished_at ?? p.row.submitted_at) }}</div><div class="cellSub">отправил(а) {{ p.row.submitted_by }}</div></template>
          </q-td>
        </template>
        <template #body-cell-money="p">
          <q-td :props="p" class="num"><div class="nowrap">{{ fmtShort(p.row.investment) }}</div><div class="cellSub nowrap">{{ p.row.turnover ? fmtShort(p.row.turnover) : '—' }} · ROI {{ fmtRoi(p.row.roi) }} · v{{ p.row.version }}<span v-if="p.row.version_side === 'NETWORK'" class="sideNet"> · ответ сети</span></div></q-td>
        </template>
        <template #no-data><div class="emptyState" style="width: 100%">{{ sentScope === 'active' ? 'Ваших кампаний на согласовании сейчас нет.' : 'Вы ещё не отправляли кампании на согласование.' }}</div></template>
      </q-table>
    </div>

    <div v-else-if="tabs" class="panel" style="margin-bottom: 12px">
      <q-table class="tdTable" flat row-key="step_id" :rows="rows" :columns="columns" :loading="loading" :pagination="{ rowsPerPage: 50 }" @row-click="(_e: unknown, r: Row) => goFocus(r.campaign_id, 'approval')">
        <template #body-cell-campaign="p">
          <q-td :props="p"><div style="font-weight: 600; color: var(--ink)">{{ p.row.network }}</div><div class="cellSub">{{ p.row.title }} · {{ campaignNo(p.row.number) }}</div></q-td>
        </template>
        <template #body-cell-step="p">
          <q-td :props="p"><div>{{ p.row.step_title }}</div><div class="cellSub">шаг {{ p.row.position }} из {{ p.row.steps_total }} · раунд {{ p.row.round }}<template v-if="p.row.on_behalf_of"> · за {{ p.row.on_behalf_of }}</template><template v-if="p.row.decided_for"> · за {{ p.row.decided_for }}</template></div></q-td>
        </template>
        <template #body-cell-money="p">
          <q-td :props="p" class="num"><div>{{ fmtShort(p.row.investment) }}</div><div class="cellSub">{{ fmtShort(p.row.turnover) }} · ROI {{ fmtRoi(p.row.roi) }} · v{{ p.row.version }}<span v-if="p.row.version_side === 'NETWORK'" class="sideNet"> · ответ сети</span></div></q-td>
        </template>
        <template #body-cell-when="p">
          <q-td :props="p">
            <template v-if="tab === 'active'"><div :class="{ redText: p.row.overdue }">{{ fmtDate(p.row.due_date) }}</div><div class="cellSub" :class="{ redText: p.row.overdue }">{{ p.row.overdue ? 'просрочено' : `с ${fmtTime(p.row.activated_at)}` }}</div></template>
            <template v-else><div><span class="pill" :class="p.row.status === 'APPROVED' ? 'green' : 'red'">{{ p.row.status === 'APPROVED' ? 'согласовано' : 'отклонено' }}</span></div><div class="cellSub">{{ fmtTime(p.row.decided_at) }}</div></template>
          </q-td>
        </template>
        <template #body-cell-owner="p">
          <q-td :props="p"><div>{{ p.row.owner }}</div><div class="cellSub">{{ p.row.type_name }}</div></q-td>
        </template>
        <template #no-data><div class="emptyState" style="width: 100%">{{ tab === 'active' ? 'Решений не ждёт ни одна кампания.' : 'Вы ещё не принимали решений.' }}</div></template>
      </q-table>
    </div>
    <SubstitutionsPanel />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { api } from '../api';
import { base, coveredBy, goFocus, announceTitle } from '../store';
import Icon from '../components/Icon.vue';
import { campaignNo, fmtDate, fmtRoi, fmtShort, fmtTime } from '../format';
import SubstitutionsPanel from '../components/SubstitutionsPanel.vue';

interface Row {
  step_id: string; step_title: string; position: number; steps_total: number; round: number; status: string; due_date: string; activated_at: string; decided_at: string;
  overdue: boolean; campaign_id: string; number: number; title: string; network: string; type_name: string; owner: string;
  investment: number; turnover: number; roi: number | null; version: number; version_side?: string; on_behalf_of: string | null; decided_for: string | null;
}
interface Sent {
  approval_id: string; campaign_id: string; number: number; title: string; network: string; round: number; status: string; submitted_at: string; finished_at: string | null;
  submitted_by: string; investment: number; turnover: number; roi: number | null; version: number; version_side?: string;
  current: { title: string; position: number; total: number; assignees: string | null; deputies: string | null; due_date: string | null; overdue: boolean } | null;
  last_decision: { title: string; by: string | null; for: string | null; at: string; comment: string | null; status: string } | null;
}
interface Tabs { approve: boolean; sent: boolean; pending: number; sent_active: number }

const STATUS: Record<string, { label: string; cls: string }> = {
  IN_PROGRESS: { label: 'на согласовании', cls: 'purple' },
  APPROVED: { label: 'согласовано', cls: 'green' },
  REJECTED: { label: 'возвращено', cls: 'red' },
  WITHDRAWN: { label: 'отозвано', cls: 'gray' },
  CANCELLED: { label: 'отменено', cls: 'gray' },
};
const tabs = ref<Tabs | null>(null);
const tab = ref<'active' | 'done' | 'sent'>('active');
const sentScope = ref<'active' | 'all'>('active');
const rows = ref<Row[]>([]);
const sent = ref<Sent[]>([]);
const loading = ref(false);
const visibleTabs = computed(() => [...(tabs.value?.approve ? ['active', 'done'] : []), ...(tabs.value?.sent ? ['sent'] : [])]);
const subtitle = computed(() => {
  const t = tabs.value;
  if (t && !t.approve && t.sent) return 'Ваши кампании на согласовании: на каком шаге, у кого и до какого числа, а также чем закончились прошлые отправки.';
  if (t && t.approve && t.sent) return 'Шаги, где решение за вами — как согласующим или заместителем, и ваши кампании, отправленные на согласование.';
  return 'Кампании, где решение по шагу согласования за вами — как согласующим или заместителем.';
});
const columns = [
  { name: 'campaign', label: 'Сеть и кампания', field: 'network', align: 'left' as const },
  { name: 'step', label: 'Шаг', field: 'step_title', align: 'left' as const },
  { name: 'money', label: 'Инвестиции · оборот', field: 'investment', align: 'right' as const },
  { name: 'owner', label: 'КАМ', field: 'owner', align: 'left' as const },
  { name: 'when', label: 'Срок', field: 'due_date', align: 'left' as const },
];
const sentColumns = [
  { name: 'campaign', label: 'Сеть и кампания', field: 'network', align: 'left' as const },
  { name: 'status', label: 'Статус', field: 'status', align: 'left' as const },
  { name: 'who', label: 'У кого', field: 'approval_id', align: 'left' as const },
  { name: 'when', label: 'Срок · дата', field: 'submitted_at', align: 'left' as const },
  { name: 'money', label: 'Инвестиции · оборот', field: 'investment', align: 'right' as const },
];
async function load() {
  loading.value = true;
  try {
    if (tab.value === 'sent') {
      sent.value = (await api.get<{ items: Sent[] }>(`${base()}/my-submissions`, { status: sentScope.value })).items;
    } else {
      rows.value = (await api.get<{ items: Row[] }>(`${base()}/my-decisions`, { status: tab.value })).items;
    }
  } finally { loading.value = false; }
}
watch([tab, sentScope], load);
onMounted(async () => {
  announceTitle('Согласование');
  const t = await api.get<Tabs>(`${base()}/my-decisions/tabs`);
  tabs.value = t;
  // Сейчас на согласовании ничего нет — сразу вся история отправок, а не пустой список.
  if (!t.sent_active) sentScope.value = 'all';
  // Первой — вкладка, где есть что-то сейчас: ждут моего решения, иначе мои отправленные.
  const first = t.approve && t.pending ? 'active' : t.sent && t.sent_active ? 'sent' : t.approve ? 'active' : 'sent';
  if (tab.value === first) void load(); else tab.value = first;
});
</script>

<style scoped>
.redText { color: var(--red); }
.tabCount { margin-left: 6px; color: var(--muted); font-weight: 600; }
.clip2 { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; max-width: 320px; }
</style>
