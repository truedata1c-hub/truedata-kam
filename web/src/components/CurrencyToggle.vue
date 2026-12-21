<template>
  <!-- Суммы в валюте компании или в евро по бюджетному курсу (v0.10.0). Виден, когда курс задан. -->
  <span v-if="eurAvailable" class="curToggle">
    <TdSeg small :model-value="money.eur" :options="options" :aria-label="tt('Показывать суммы')" @update:model-value="(v) => setEur(v === true)" />
    <q-tooltip>{{ hint }}</q-tooltip>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { tt } from '../i18n';
import { cur, eurAvailable, money, setEur, state } from '../store';
import TdSeg from './TdSeg.vue';

const options = computed(() => [{ value: false, label: cur.value.local }, { value: true, label: '€' }]);
const hint = computed(() => {
  const r = state.ref?.eur_rates ?? {};
  const list = Object.keys(r).sort().map((y) => `${y}: ${r[y]} ${cur.value.local}`).join(', ');
  return tt('Суммы в евро — по бюджетному курсу года условий ({list}). Ввод сумм — в валюте компании.', { list });
});
</script>

<style scoped>
.curToggle { display: inline-flex; }
</style>
