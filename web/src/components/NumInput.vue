<template>
  <q-input ref="field" :model-value="text" outlined dense hide-bottom-space inputmode="decimal" autocomplete="off" @update:model-value="onInput" @blur="tidy" />
</template>

<script setup lang="ts">
// Поле для числа: разделители разрядов прямо при вводе («10 000 000»), десятичная запятая, курсор на месте.
// Наружу — число или null (пусто). Остальные свойства q-input (suffix, aria-label, error, style) передаются как есть.
import { nextTick, ref, watch } from 'vue';
import type { QInput } from 'quasar';
import { groupNumberText, moneyText, numberToText, parseNumberText, placeCaret } from '../format';

const props = withDefaults(defineProps<{ modelValue: number | string | null | undefined; decimals?: number }>(), { decimals: 2 });
const emit = defineEmits<{ 'update:modelValue': [value: number | null] }>();
const field = ref<QInput>();
const toNum = (v: number | string | null | undefined) => (v === '' || v === null || v === undefined ? null : Number(v));
// Две цифры после запятой — деньги: целое без копеек, дробное — ровно две цифры («1 000,50»).
const show = (v: number | null) => (props.decimals === 2 ? moneyText(v) : numberToText(v, props.decimals));
const text = ref(show(toNum(props.modelValue)));

watch(() => props.modelValue, (v) => {
  if (parseNumberText(text.value) !== toNum(v)) text.value = show(toNum(v));
});
function tidy() {
  const n = parseNumberText(text.value);
  if (n !== null) text.value = show(n);
}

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
