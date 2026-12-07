<template>
  <q-input ref="field" :model-value="text" outlined dense hide-bottom-space inputmode="decimal" autocomplete="off" @update:model-value="onInput" />
</template>

<script setup lang="ts">
// Поле для числа: разделители разрядов прямо при вводе («10 000 000»), десятичная запятая, курсор на месте.
// Наружу — число или null (пусто). Остальные свойства q-input (suffix, aria-label, error, style) передаются как есть.
import { nextTick, ref, watch } from 'vue';
import type { QInput } from 'quasar';
import { groupNumberText, numberToText, parseNumberText, placeCaret } from '../format';

const props = withDefaults(defineProps<{ modelValue: number | string | null | undefined; decimals?: number }>(), { decimals: 2 });
const emit = defineEmits<{ 'update:modelValue': [value: number | null] }>();
const field = ref<QInput>();
const toNum = (v: number | string | null | undefined) => (v === '' || v === null || v === undefined ? null : Number(v));
const text = ref(numberToText(toNum(props.modelValue), props.decimals));

watch(() => props.modelValue, (v) => {
  if (parseNumberText(text.value) !== toNum(v)) text.value = numberToText(toNum(v), props.decimals);
});

function onInput(v: string | number | null) {
  const el = field.value?.getNativeElement() as HTMLInputElement | undefined;
  const raw = String(v ?? '');
  const caret = el?.selectionStart ?? raw.length;
  const significant = raw.slice(0, caret).replace(/[^\d,.]/g, '').length;
  const next = groupNumberText(raw, props.decimals);
  text.value = next;
  emit('update:modelValue', parseNumberText(next));
  // Если текст не изменился (например, введена буква), Vue не перерисует поле — убираем лишнее вручную.
  void nextTick(() => { if (!el) return; if (el.value !== next) el.value = next; placeCaret(el, next, significant); });
}
</script>
