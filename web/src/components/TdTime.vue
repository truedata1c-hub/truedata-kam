<template>
  <q-input
    v-bind="$attrs"
    :model-value="text"
    outlined dense hide-bottom-space
    mask="##:##" fill-mask="_"
    :placeholder="tt('ЧЧ:ММ')"
    inputmode="numeric"
    class="tdTime"
    @update:model-value="onType"
    @blur="onBlur"
  >
    <template #append><Icon id="clock" :size="16" class="timeIcon" /></template>
  </q-input>
</template>

<script setup lang="ts">
// Время к дате (встреча, звонок): ввод ЧЧ:ММ с клавиатуры, 24 часа. Пара к TdDate вместо браузерного datetime-local.
// Значение наружу — «ЧЧ:ММ» или пустая строка. Навык truedata-module-ui, assets/components/TdTime.vue.
import { ref, watch } from 'vue';
import Icon from './Icon.vue';

defineOptions({ inheritAttrs: false });
const props = defineProps<{ modelValue: string | null | undefined }>();
const emit = defineEmits<{ 'update:modelValue': [v: string] }>();
const valid = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
const text = ref(props.modelValue && valid(props.modelValue) ? props.modelValue : '');
watch(() => props.modelValue, (v) => { const t = v && valid(v) ? v : ''; if (t !== text.value) text.value = t; });

function onType(v: string | number | null) {
  text.value = String(v ?? '');
  if (!text.value.replace(/\D/g, '')) { emit('update:modelValue', ''); return; }
  if (valid(text.value) && text.value !== props.modelValue) emit('update:modelValue', text.value);
}
function onBlur() {
  if (text.value.replace(/\D/g, '') && !valid(text.value)) text.value = props.modelValue && valid(props.modelValue) ? props.modelValue : '';
}
</script>

<style scoped>
.timeIcon { color: var(--muted); }
</style>
