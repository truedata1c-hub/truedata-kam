<template>
  <!-- Переключатель вариантов (theme.css, .tdSeg): белый бегунок переезжает к выбранному варианту. Значение вне
       вариантов (смешанное состояние, например часть брендов раскрыта) — бегунка нет. Стрелки меняют выбор. -->
  <div ref="root" class="tdSeg" :class="{ small, ready }" role="radiogroup" :aria-label="ariaLabel">
    <span v-show="thumb.w > 0" class="tdSegThumb" :style="{ width: `${thumb.w}px`, transform: `translateX(${thumb.x}px)` }" />
    <button v-for="(o, i) in options" :key="String(o.value)" ref="btns" type="button" role="radio"
      :class="{ on: o.value === modelValue }" :aria-checked="o.value === modelValue" :tabindex="i === focusIndex ? 0 : -1"
      :title="o.title" @click="pick(o.value)" @keydown="onKey($event, i)">{{ o.label }}</button>
  </div>
</template>

<script setup lang="ts" generic="T extends string | number | boolean | null">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';

const props = defineProps<{ modelValue: T | undefined; options: { value: T; label: string; title?: string }[]; ariaLabel: string; small?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: T] }>();

const root = ref<HTMLElement | null>(null);
const btns = ref<HTMLButtonElement[]>([]);
const thumb = reactive({ x: 0, w: 0 });
const ready = ref(false);
const selected = computed(() => props.options.findIndex((o) => o.value === props.modelValue));
const focusIndex = computed(() => Math.max(0, selected.value));

function measure() {
  const b = btns.value[selected.value];
  if (!b || !root.value) { thumb.w = 0; return; }
  thumb.x = b.offsetLeft;
  thumb.w = b.offsetWidth;
}
function pick(v: T) { if (v !== props.modelValue) emit('update:modelValue', v); }
function onKey(e: KeyboardEvent, i: number) {
  const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
  if (!step) return;
  e.preventDefault();
  const n = (i + step + props.options.length) % props.options.length;
  pick(props.options[n]!.value);
  nextTick(() => btns.value[n]?.focus());
}

let ro: ResizeObserver | null = null;
onMounted(() => {
  measure();
  // Переезд — только после первой отрисовки: бегунок не «въезжает» слева при открытии страницы.
  requestAnimationFrame(() => { ready.value = true; });
  ro = new ResizeObserver(measure);
  if (root.value) ro.observe(root.value);
});
onBeforeUnmount(() => ro?.disconnect());
watch(() => [props.modelValue, props.options.map((o) => o.label).join('\u0000')], () => nextTick(measure));
</script>
