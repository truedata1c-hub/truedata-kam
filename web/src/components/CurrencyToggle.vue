<template>
  <!-- Суммы в валюте компании или в евро по бюджетному курсу (v0.10.0). Виден, когда курс задан. -->
  <span v-if="eurAvailable" class="curSeg" role="group" :aria-label="tt('Показывать суммы')">
    <button type="button" :class="{ on: !money.eur }" :aria-pressed="!money.eur" @click="setEur(false)">{{ cur.local }}</button>
    <button type="button" :class="{ on: money.eur }" :aria-pressed="money.eur" @click="setEur(true)">€</button>
    <q-tooltip>{{ hint }}</q-tooltip>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { tt } from '../i18n';
import { cur, eurAvailable, money, setEur, state } from '../store';

const hint = computed(() => {
  const r = state.ref?.eur_rates ?? {};
  const list = Object.keys(r).sort().map((y) => `${y}: ${r[y]} ${cur.value.local}`).join(', ');
  return tt('Суммы в евро — по бюджетному курсу года условий ({list}). Ввод сумм — в валюте компании.', { list });
});
</script>

<style scoped>
.curSeg { display: inline-flex; align-items: center; border: 1px solid var(--line); border-radius: 8px; overflow: hidden; height: 30px; }
.curSeg button { border: 0; background: #fff; color: var(--muted); font: inherit; font-size: 12px; padding: 0 10px; height: 100%; cursor: pointer; }
.curSeg button + button { border-left: 1px solid var(--line); }
.curSeg button.on { background: var(--hover); color: var(--ink); font-weight: 500; }
.curSeg button:focus-visible { outline: none; background: var(--hover); }
</style>
