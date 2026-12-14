<template>
  <q-select
    v-bind="$attrs"
    :options="options"
    :model-value="modelValue"
    outlined dense options-dense emit-value map-options hide-dropdown-icon hide-bottom-space
    :display-value="isEmpty ? placeholder : undefined"
    :class="['selectCtl', { hasValue: !isEmpty }]"
    popup-content-class="tdSelectMenu"
    @popup-show="onShow"
    @keydown="onKey"
    @popup-hide="onHide"
    @update:model-value="(v: unknown) => emit('update:modelValue', v)"
  >
    <!-- Вариант с числом (фильтры портфеля): число справа серым; в поле — только название. -->
    <template v-if="withCounts" #option="scope">
      <q-item v-bind="scope.itemProps">
        <q-item-section>{{ scope.opt.label }}</q-item-section>
        <q-item-section side class="optCount">{{ scope.opt.count }}</q-item-section>
      </q-item>
    </template>
    <template #append>
      <button v-if="clearable && modelValue" type="button" class="iconBtn" style="width: 18px; height: 18px" :aria-label="tt('Очистить')" @click.stop="emit('update:modelValue', null)">
        <Icon id="x-close" :size="13" />
      </button>
      <Icon id="chevron-down" :size="15" class="muted" />
    </template>
  </q-select>
</template>

<script setup lang="ts">
// Селект в виде контрола портала: серая рамка, фиолетовая — только пока открыт список; стрелка chevron-down с отступом справа.
import { computed } from 'vue';
import Icon from './Icon.vue';

defineOptions({ inheritAttrs: false });
const props = defineProps<{ modelValue: unknown; clearable?: boolean; placeholder?: string; options?: { label: string; value: unknown; count?: number }[] }>();
const withCounts = computed(() => (props.options ?? []).some((o) => o.count !== undefined));
const isEmpty = computed(() => props.modelValue === null || props.modelValue === undefined || props.modelValue === '');
const emit = defineEmits<{ 'update:modelValue': [value: unknown] }>();

// Фиолетовая рамка — пока список открыт. Выбрали мышью — фокус снимаем, иначе рамка висит до клика в другом месте
// и поле выглядит «выделенным» (замечание Сергея 11.12.2026). Выбрали с клавиатуры — фокус остаётся, чтобы Tab шёл дальше.
let byKey = false;
function onShow() { byKey = false; }
function onKey() { byKey = true; }
function onHide() {
  if (byKey) return;
  // Quasar возвращает фокус в поле после закрытия списка — снимаем на следующем такте, после него.
  setTimeout(() => {
    const el = document.activeElement as HTMLElement | null;
    if (el && el.closest('.selectCtl')) el.blur();
  }, 0);
}
</script>

<style>
.tdSelectMenu .optCount { color: var(--muted); font-variant-numeric: tabular-nums; padding-left: 12px; }
</style>
