<template>
  <!-- Предупреждение строки словом, а не значком (ревью 15.12.2026): самое тяжёлое правило плашкой, остальные — «+N»;
       подробности с цифрами и порогами — в подсказке. -->
  <span v-if="main" class="pill warnPill" :class="HIGHLIGHT[main]?.tone ?? 'amber'" tabindex="0">
    {{ HIGHLIGHT[main]?.short ?? main }}<template v-if="rest">{{ ' ' }}+{{ rest }}</template>
    <q-tooltip max-width="340px"><div v-for="h in highlights" :key="h"><b>{{ HIGHLIGHT[h]?.label ?? h }}.</b> {{ detail(h) }}</div></q-tooltip>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { HIGHLIGHT } from '../format';

const props = defineProps<{ highlights: string[]; detail: (code: string) => string }>();
const RANK: Record<string, number> = { red: 0, amber: 1, gray: 2 };
const main = computed(() => [...props.highlights].sort((a, b) => (RANK[HIGHLIGHT[a]?.tone ?? 'amber'] ?? 1) - (RANK[HIGHLIGHT[b]?.tone ?? 'amber'] ?? 1))[0] ?? null);
const rest = computed(() => Math.max(0, props.highlights.length - 1));
</script>

<style scoped>
.warnPill { white-space: nowrap; cursor: default; }
</style>
