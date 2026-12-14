<template>
  <div class="panel" style="padding: 16px">
    <div class="toolbar"><div class="panelTitle">{{ tt('Резервные копии') }}</div><div class="spacer" />
      <span v-if="d?.configured" class="pill" :class="d.stale || d.last?.ok === false ? 'red' : 'green'">{{ d.stale || d.last?.ok === false ? tt('нужна проверка') : tt('в порядке') }}</span>
      <button class="iconBtn" :aria-label="tt('Обновить')" @click="load"><Icon id="refresh-cw-01" :size="14" /></button></div>
    <div v-if="d && !d.configured" class="note" style="margin-top: 6px">{{ tt('На этом сервере резервное копирование не настроено (нет каталога копий).') }}</div>
    <template v-else-if="d">
      <div class="note" style="margin: 4px 0 10px">{{ tt('Каждую ночь в 03:15 по Москве: дамп базы с проверкой читаемости и копия файлов документов. Дампы хранятся 14 дней. Порядок восстановления — в инструкции по эксплуатации.') }}</div>
      <div v-if="d.last" class="lastLine" :class="{ bad: !d.last.ok }">
        <template v-if="d.last.ok">{{ tt('Последняя копия:') }} <b>{{ fmtTime(d.last.at) }}</b> {{ tt('· база {p0} · файлов документов: {files}', { p0: fmtBytes(d.last.bytes), files: d.last.files }) }}</template>
        <template v-else>{{ tt('Последняя попытка {p0} не удалась: {error}', { p0: fmtTime(d.last.at), error: d.last.error }) }}</template>
      </div>
      <div v-if="d.stale && d.last?.ok" class="lastLine bad">{{ tt('Копии старше суток — проверьте службу резервного копирования.') }}</div>
      <details v-if="d.dumps.length" style="margin-top: 8px"><summary class="note" style="cursor: pointer">{{ tt('Дампы базы · {count}', { count: d.count }) }}</summary>
        <div class="miniWrap" style="margin-top: 6px"><table class="miniTable"><thead><tr><th>{{ tt('Файл') }}</th><th class="num">{{ tt('Размер') }}</th><th>{{ tt('Создан') }}</th></tr></thead>
          <tbody><tr v-for="x in d.dumps" :key="x.file"><td class="mono">{{ x.file }}</td><td class="num">{{ fmtBytes(x.bytes) }}</td><td>{{ fmtTime(x.at) }}</td></tr></tbody></table></div>
      </details>
    </template>
  </div>
</template>

<script setup lang="ts">
import { intlLocale, tt } from '../i18n';
import { onMounted, ref } from 'vue';
import { api } from '../api';
import { base } from '../store';
import { fmtTime } from '../format';
import Icon from './Icon.vue';
/* eslint-disable @typescript-eslint/no-explicit-any */
const d = ref<any>(null);
const fmtBytes = (n: number) => (n >= 1048576 ? tt('{p0} МБ', { p0: (n / 1048576).toLocaleString(intlLocale(), { maximumFractionDigits: 1 }) }) : tt('{p0} КБ', { p0: Math.max(1, Math.round(n / 1024)) }));
async function load() { d.value = await api.get(`${base()}/backups`); }
onMounted(load);
</script>

<style scoped>
.lastLine { padding: 8px 10px; border-radius: 8px; background: var(--green-soft); color: var(--text); }
.lastLine.bad { background: var(--red-soft); color: var(--red); margin-top: 6px; }
</style>
