<template>
  <q-dialog :model-value="true" persistent @hide="emit('close')">
    <div class="q-card tdDialog">
      <div class="dlgHead">
        <div><div class="dlgTitle">{{ tt('Реквизиты кампании') }}</div><div class="dlgSub">{{ tt('{name} · {name2}. Сеть и тип не меняются — при ошибке отмените кампанию и создайте новую.', { name: campaign.network.name, name2: campaign.type.name }) }}</div></div>
        <div class="spacer" /><button v-close-popup class="iconBtn" :aria-label="tt('Закрыть')"><Icon id="x-close" :size="18" /></button>
      </div>
      <form class="dlgBody" @submit.prevent="save">
        <div class="formGrid">
          <div class="full">
            <label class="fieldLabel" for="ec-title">{{ tt('Название') }}<span class="req">*</span></label>
            <q-input for="ec-title" v-model="form.title" outlined dense maxlength="200" :aria-label="tt('Название')" hide-bottom-space :error="err.field === 'title'" />
          </div>
          <div>
            <label class="fieldLabel" for="ec-from">{{ tt('Начало периода') }}<span class="req">*</span></label>
            <TdDate for="ec-from" v-model="form.period_from" :aria-label="tt('Начало периода')" :error="err.field === 'period_from'" />
          </div>
          <div>
            <label class="fieldLabel" for="ec-to">{{ tt('Окончание') }}<span class="req">*</span></label>
            <TdDate for="ec-to" v-model="form.period_to" :aria-label="tt('Окончание периода')" :error="err.field === 'period_to'" />
          </div>
          <div>
            <label class="fieldLabel" for="ec-control">{{ tt('Контрольная дата') }}<span class="req">*</span></label>
            <TdDate for="ec-control" v-model="form.control_date" :aria-label="tt('Контрольная дата')" :error="err.field === 'control_date'" />
            <div class="fieldHint">{{ tt('К этой дате условия должны быть согласованы, иначе кампания попадёт в «Просрочены».') }}</div>
          </div>
          <div>
            <label class="fieldLabel">{{ tt('Цель кампании') }}</label>
            <TdSelect v-model="form.goal" :options="GOAL_OPTIONS" clearable :placeholder="tt('Не указана')" style="width: 100%" :aria-label="tt('Цель кампании')" />
            <div class="fieldHint">{{ tt('Зачем идём в сеть: согласующий увидит цель рядом с цифрами.') }}</div>
          </div>
          <div class="full">
            <label class="fieldLabel">{{ tt('Юрлица сети ({tax})', { tax: cur.tax }) }}<span class="req">*</span></label>
            <div class="checkList">
              <label v-for="e in activeEntities" :key="e.id">
                <input v-model="selected" type="checkbox" :value="e.id" />
                <span style="flex: 1">{{ e.name }}</span>
                <span class="ident sub">{{ cur.tax }} {{ e.inn }}</span>
              </label>
            </div>
          </div>
        </div>
        <div v-if="err.message" class="formError" role="alert">{{ err.message }}</div>
        <button type="submit" hidden />
      </form>
      <div class="dlgFoot">
        <button v-close-popup class="tdBtn">{{ tt('Отмена') }}</button>
        <button class="tdBtn primary" :disabled="busy || !selected.length" @click="save"><q-spinner v-if="busy" size="14px" /><span>{{ tt('Сохранить') }}</span></button>
      </div>
    </div>
  </q-dialog>
</template>

<script setup lang="ts">
import { cur } from '../store';
import { computed, reactive, ref } from 'vue';
import { api } from '../api';
import { base } from '../store';
import { useCommand } from '../command';
import type { Campaign } from '../types';
import Icon from './Icon.vue';
import TdDate from './TdDate.vue';
import TdSelect from './TdSelect.vue';
import { GOAL_OPTIONS } from '../format';

const props = defineProps<{ campaign: Campaign; etag: string }>();
const emit = defineEmits<{ close: []; saved: [warnings: { message: string }[]] }>();
const { err, busy, run } = useCommand();
const c = props.campaign;
const form = reactive({ title: c.title, period_from: c.period_from, period_to: c.period_to, control_date: c.control_date, goal: (c.goal ?? null) as string | null });
const activeEntities = computed(() => c.legal_entities.filter((e) => e.active));
const selected = ref(c.legal_entities.filter((e) => e.selected && e.active).map((e) => e.id));

async function save() {
  const r = await run(() => api.patch<{ warnings: { message: string }[] }>(`${base()}/campaigns/${c.id}`, { ...form, goal: form.goal || null, legal_entity_ids: selected.value }, props.etag));
  if (r) emit('saved', r.data.warnings ?? []);
}
</script>
