<template>
  <q-dialog :model-value="true" persistent @hide="emit('close')">
    <div class="q-card tdDialog">
      <div class="dlgHead">
        <div>
          <div class="dlgTitle">{{ tt('Новая переговорная кампания') }}</div>
          <div class="dlgSub">{{ tt('Переговоры с одной аптечной сетью об условиях на период. Версии предложения и согласование добавляются в карточке.') }}</div>
        </div>
        <div class="spacer" />
        <button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button>
      </div>
      <form class="dlgBody" @submit.prevent="save">
        <div class="formGrid">
          <div>
            <label class="fieldLabel">{{ tt('Аптечная сеть') }}<span class="req">*</span></label>
            <TdSelect v-model="form.network_id" :options="networkOptions" :placeholder="tt('Выберите сеть')" style="width: 100%" :aria-label="tt('Сеть')" :error="err.field === 'network_id'" />
            <div v-if="owner" class="fieldHint">{{ tt('Ответственный КАМ — {name}', { name: owner.name }) }}</div>
          </div>
          <div>
            <label class="fieldLabel">{{ tt('Тип кампании') }}<span class="req">*</span></label>
            <TdSelect v-model="form.type_id" :options="typeOptions" :placeholder="tt('Выберите тип')" style="width: 100%" :aria-label="tt('Тип')" @update:model-value="onType" />
          </div>
          <div class="full">
            <label class="fieldLabel" for="nc-title">{{ tt('Название') }}<span class="req">*</span></label>
            <q-input for="nc-title" v-model="form.title" outlined dense maxlength="200" :aria-label="tt('Название')" hide-bottom-space :error="err.field === 'title'" :placeholder="tt('Например, Годовые условия 2027')" />
          </div>
          <div>
            <label class="fieldLabel" for="nc-from">{{ tt('Начало периода условий') }}<span class="req">*</span></label>
            <TdDate for="nc-from" v-model="form.period_from" :aria-label="tt('Начало периода')" :error="err.field === 'period_from'" />
          </div>
          <div>
            <label class="fieldLabel" for="nc-to">{{ tt('Окончание') }}<span class="req">*</span></label>
            <TdDate for="nc-to" v-model="form.period_to" :aria-label="tt('Окончание периода')" :error="err.field === 'period_to'" />
          </div>
          <div>
            <label class="fieldLabel" for="nc-control">{{ tt('Контрольная дата') }}</label>
            <TdDate for="nc-control" v-model="form.control_date" :aria-label="tt('Контрольная дата')" :error="err.field === 'control_date'" />
            <div class="fieldHint">{{ tt('К этой дате условия должны быть согласованы. {controlHint}', { controlHint: controlHint }) }}</div>
          </div>
          <div>
            <label class="fieldLabel">{{ tt('Цель кампании') }}</label>
            <TdSelect v-model="form.goal" :options="GOAL_OPTIONS" clearable :placeholder="tt('Не указана')" style="width: 100%" :aria-label="tt('Цель кампании')" />
            <div class="fieldHint">{{ tt('Зачем идём в сеть: согласующий увидит цель рядом с цифрами.') }}</div>
          </div>
          <!-- ТЗ v0.3, этап 4: дополнение и пересмотр — к согласованной кампании той же сети -->
          <div v-if="linkMode !== 'STANDALONE'" class="full">
            <label class="fieldLabel">{{ linkMode === 'ADDS' ? tt('Дополняет кампанию') : tt('Пересматривает кампанию') }}<span class="req">*</span></label>
            <TdSelect v-model="form.base_campaign_id" :options="baseOptions" :placeholder="baseList.length ? tt('Выберите согласованную кампанию сети') : tt('Нет согласованных кампаний сети на этот период')" style="width: 100%" :aria-label="tt('Базовая кампания')" />
            <div class="fieldHint">{{ linkMode === 'ADDS' ? tt('Суммы сложатся с условиями выбранной кампании; согласующий увидит итог по сети.') : tt('С выбранного периода позиции этой кампании заменят условия базовой; остальные позиции не меняются.') }}</div>
          </div>
          <div v-if="linkMode === 'REVISES' && baseCamp">
            <label class="fieldLabel">{{ tt('Новые условия действуют с') }}<span class="req">*</span></label>
            <TdSelect v-model="form.revise_from" :options="reviseOptions" :placeholder="tt('Выберите период')" style="width: 100%" :aria-label="tt('Дата пересмотра')" @update:model-value="onReviseFrom" />
            <div class="fieldHint">{{ tt('Начало периода базовой кампании; может быть и начало года.') }}</div>
          </div>
          <!-- ТЗ v0.3: объём в упаковках — цены из справочника; по умолчанию основной, другой виден согласующему пометкой -->
          <div v-if="setup?.profile.volume === 'QTY'">
            <label class="fieldLabel">{{ tt('Справочник цен') }}<span class="req">*</span></label>
            <TdSelect v-model="form.price_list_id" :options="priceListOptions" :placeholder="tt('Выберите справочник')" style="width: 100%" :aria-label="tt('Справочник цен')" />
            <div class="fieldHint">{{ priceListHint }}</div>
          </div>
          <div class="full">
            <label class="fieldLabel">{{ tt('Юрлица сети ({tax})', { tax: cur.tax }) }}<span class="req">*</span></label>
            <div v-if="!form.network_id" class="fieldHint">{{ tt('Выберите сеть — появится список её юрлиц.') }}</div>
            <div v-else-if="entities.length" class="checkList">
              <label v-for="e in entities" :key="e.id">
                <input v-model="selected" type="checkbox" :value="e.id" />
                <span style="flex: 1">{{ e.name }}</span>
                <span class="ident sub">{{ cur.tax }} {{ e.inn }}</span>
              </label>
            </div>
            <div v-else class="banner error">{{ tt('У сети нет действующих юрлиц. Администратор добавляет {tax} в разделе «Сети и юрлица».', { tax: cur.tax }) }}</div>
            <div class="fieldHint">{{ tt('Исполнение условий в {product} отслеживается по выбранным {tax}.', { product: cur.product, tax: cur.tax }) }}</div>
          </div>
        </div>
        <div v-if="err.message" class="formError" role="alert">{{ err.message }}
          <!-- Тип «одна кампания на сеть и период»: сразу к имеющейся кампании. -->
          <div v-if="err.code === 'DUPLICATE_CAMPAIGN' && dupId" style="margin-top: 8px"><button type="button" class="tdBtn compact" @click="openExisting">{{ tt('Перейти к {dupNo}', { dupNo: dupNo }) }}</button></div></div>
        <button type="submit" hidden />
      </form>
      <div class="dlgFoot">
        <button v-close-popup class="tdBtn">{{ tt('Отмена') }}</button>
        <button class="tdBtn primary" :disabled="busy || !ready" @click="save"><q-spinner v-if="busy" size="14px" /><span>{{ tt('Создать кампанию') }}</span></button>
      </div>
    </div>
  </q-dialog>
</template>

<script setup lang="ts">
import { tt } from '../i18n';
import { cur } from '../store';
import { computed, onMounted, reactive, ref, watch } from 'vue';
import type { OfferProfile, PriceListRef } from '../types';
import { api } from '../api';
import { base, go, state } from '../store';
import { useCommand } from '../command';
import { campaignNo, fmtDate, GOAL_OPTIONS } from '../format';
import Icon from './Icon.vue';
import TdDate from './TdDate.vue';
import TdSelect from './TdSelect.vue';

/** Из «Планирования»: сеть и предложенная цель уже выбраны, обе можно поменять. */
const props = defineProps<{ networkId?: string | null; goal?: string | null }>();
const emit = defineEmits<{ close: []; created: [r: { id: string; warnings: { message: string }[] }] }>();
const { err, busy, run } = useCommand();
const dupId = computed(() => (err.details as { campaign?: { id: string } }).campaign?.id ?? null);
const dupNo = computed(() => { const n = (err.details as { campaign?: { number: number } }).campaign?.number; return n ? campaignNo(n) : tt('кампанию'); });
function openExisting() { if (dupId.value) { emit('close'); go('campaign', dupId.value); } }
const assignable = computed(() => state.ref?.assignable ?? []);
const form = reactive({
  network_id: null as string | null,
  type_id: null as string | null,
  title: '',
  period_from: '',
  period_to: '',
  control_date: '',
  price_list_id: null as string | null,
  base_campaign_id: null as string | null,
  revise_from: null as string | null,
  goal: (props.goal ?? null) as string | null,
});
const setup = ref<{ profile: OfferProfile; price_lists: PriceListRef[] } | null>(null);
const priceListOptions = computed(() => (setup.value?.price_lists ?? []).map((l) => ({ label: l.is_main ? tt('{name} (основной)', { name: l.name }) : l.name, value: l.id })));
const priceListHint = computed(() => {
  const l = setup.value?.price_lists.find((x) => x.id === form.price_list_id);
  if (!setup.value?.price_lists.length) return tt('Справочников цен нет — администратор загружает их в «Настройках».');
  return l && !l.is_main ? tt('Не основной справочник: согласующий увидит пометку. Сменить справочник можно будет только новой версией.') : tt('Оборот = упаковки × цена справочника; цена фиксируется в каждой версии.');
});
onMounted(async () => {
  if (props.networkId) form.network_id = props.networkId;
  setup.value = await api.get(`${base()}/offer-setup`);
  form.price_list_id = setup.value?.price_lists.find((l) => l.is_main)?.id ?? null;
});
const entities = ref<{ id: string; inn: string; name: string }[]>([]);
const selected = ref<string[]>([]);

const owner = computed(() => assignable.value.find((a) => form.network_id && a.network_ids.includes(form.network_id)));
const networkOptions = computed(() => {
  const ids = new Set(assignable.value.flatMap((a) => a.network_ids));
  return (state.ref?.networks ?? []).filter((n) => ids.has(n.id)).map((n) => ({ label: n.name, value: n.id }));
});
const typeOptions = computed(() => (state.ref?.types ?? []).map((t) => ({ label: t.name, value: t.id })));
const type = computed(() => state.ref?.types.find((t) => t.id === form.type_id));
const controlHint = computed(() => {
  if (form.control_date || !type.value || !form.period_from) return '';
  const d = new Date(Date.parse(form.period_from + 'T00:00:00Z') - type.value.control_days * 86400_000).toISOString().slice(0, 10);
  return tt('Если не указать — {p0} (за {control_days} дн. до начала).', { p0: fmtDate(d), control_days: type.value.control_days });
});
// Связанные кампании (ТЗ v0.3, этап 4): поведение задаёт тип.
const linkMode = computed(() => type.value?.link_mode ?? 'STANDALONE');
const baseList = ref<{ id: string; number: number; title: string; type: string; period_from: string; period_to: string; periods: { from: string; label: string }[] }[]>([]);
const baseOptions = computed(() => baseList.value.map((b) => ({ label: `${campaignNo(b.number)} · ${b.title}`, value: b.id })));
const baseCamp = computed(() => baseList.value.find((b) => b.id === form.base_campaign_id) ?? null);
const reviseOptions = computed(() => (baseCamp.value?.periods ?? []).map((p) => ({ label: tt('{label} (с {p0})', { label: p.label, p0: fmtDate(p.from) }), value: p.from })));
// Пересмотр начинается с выбранного периода — период кампании подстраивается под него.
function onReviseFrom(v: unknown) { if (typeof v === 'string' && baseCamp.value) { form.period_from = v; form.period_to = baseCamp.value.period_to; } }
watch(() => [form.network_id, linkMode.value, form.period_from, form.period_to] as const, async ([net, mode, from, to]) => {
  if (!net || mode === 'STANDALONE') { baseList.value = []; form.base_campaign_id = null; return; }
  const r = await api.get<{ items: typeof baseList.value }>(`${base()}/campaigns/base-candidates`, { network_id: net, period_from: from || undefined, period_to: to || undefined });
  baseList.value = r.items;
  if (form.base_campaign_id && !r.items.some((x) => x.id === form.base_campaign_id)) form.base_campaign_id = null;
});
const ready = computed(() => owner.value && form.network_id && form.type_id && form.title.trim() && form.period_from && form.period_to && selected.value.length
  && (setup.value?.profile.volume !== 'QTY' || form.price_list_id)
  && (linkMode.value === 'STANDALONE' || form.base_campaign_id) && (linkMode.value !== 'REVISES' || form.revise_from));

// Подсказка периода и названия по типу: годовые — следующий календарный год, акция — следующий месяц.
function onType() {
  const t = type.value;
  if (!t) return;
  const now = new Date();
  const y = now.getMonth() >= 9 ? now.getFullYear() + 1 : now.getFullYear();
  if (!form.period_from) {
    if (t.period_split === 'MONTH') {
      const m = new Date(Date.UTC(now.getFullYear(), now.getMonth() + 1, 1));
      const end = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 0));
      form.period_from = m.toISOString().slice(0, 10);
      form.period_to = end.toISOString().slice(0, 10);
    } else {
      form.period_from = `${y}-01-01`;
      form.period_to = `${y}-12-31`;
    }
  }
  if (!form.title.trim()) form.title = t.period_split === 'MONTH' ? '' : `${t.name} ${form.period_from.slice(0, 4)}`;
}

watch(() => form.network_id, async (id) => {
  entities.value = [];
  selected.value = [];
  if (!id) return;
  const r = await api.get<{ items: { id: string; inn: string; name: string }[] }>(`${base()}/reference/networks/${id}/legal-entities`);
  if (form.network_id !== id) return;
  entities.value = r.items;
  selected.value = r.items.map((e) => e.id);
});

async function save() {
  if (!ready.value) return;
  const r = await run(() => api.post<{ id: string; warnings: { message: string }[] }>(`${base()}/campaigns`, {
    owner_id: owner.value?.id, network_id: form.network_id, type_id: form.type_id, title: form.title,
    period_from: form.period_from, period_to: form.period_to, control_date: form.control_date || null, legal_entity_ids: selected.value,
    goal: form.goal || null,
    price_list_id: setup.value?.profile.volume === 'QTY' ? form.price_list_id : undefined,
    base_campaign_id: linkMode.value !== 'STANDALONE' ? form.base_campaign_id : undefined,
    revise_from: linkMode.value === 'REVISES' ? form.revise_from : undefined,
  }));
  if (r) emit('created', r.data);
}
</script>
