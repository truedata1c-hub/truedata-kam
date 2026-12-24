<template>
  <!-- Рынок сетей (24.12.2026): откуда берётся паспорт сети. Загружает администратор, источник обязателен. -->
  <div>
    <div class="note" style="margin-bottom: 12px">{{ tt('Число аптек, доля сети на рынке страны и по категориям. КАМ видит их в блоке «О сети» и в «Планировании»: по ним понятно, чего от сети можно ждать, а не только что она уже даёт.') }}</div>
    <div class="toolbar" style="margin-bottom: 12px">
      <TdSelect v-model="year" :options="yearOptions" :aria-label="tt('Год')" style="width: 110px" />
      <a class="tdBtn" :href="templateUrl" download><Icon id="download-01" :size="15" /><span>{{ tt('Шаблон Excel {year}', { year }) }}</span></a>
      <input v-model.trim="source" class="tdInput" style="width: 330px; height: 30px" maxlength="200" :placeholder="tt('Источник: кто, период, деньги или упаковки')" :aria-label="tt('Источник данных')" />
      <button class="tdBtn primary" :disabled="uploading || !source" :title="source ? undefined : tt('Сначала укажите источник данных')" @click="fileInput?.click()"><q-spinner v-if="uploading" size="14px" /><Icon v-else id="upload-01" :size="15" /><span>{{ tt('Загрузить {year}', { year }) }}</span></button>
      <input ref="fileInput" type="file" accept=".xlsx" hidden @change="onFile" />
    </div>
    <div v-if="issues.length" class="banner error" style="margin-bottom: 12px"><Icon id="alert-triangle" :size="15" />
      <div><b>{{ issuesTitle }}</b><div v-for="(i, n) in issues.slice(0, 15)" :key="n">{{ i.row ? tt('строка {row}{p0}: ', { row: i.row, p0: i.column ? `, ${i.column}` : '' }) : '' }}{{ i.message }}</div>
        <div v-if="issues.length > 15">{{ tt('…и ещё {p0}', { p0: issues.length - 15 }) }}</div></div></div>
    <template v-if="d">
      <div v-if="d.networks.length" class="note" style="margin-bottom: 8px">{{ tt('Источник: {p0}', { p0: d.source ?? '—' }) }}{{ d.loaded_by ? ` · ${fmtTime(d.loaded_at)}, ${d.loaded_by}` : '' }} · {{ tt('сетей с данными: {p0} из {p1}', { p0: d.networks.length, p1: d.networks_total }) }}</div>
      <div class="miniWrap"><table class="miniTable">
        <thead><tr><th>{{ tt('Сеть') }}</th><th class="num">{{ tt('Аптек') }}</th><th class="num">{{ tt('Доля рынка') }}</th><th>{{ tt('Доли по категориям') }}</th><th>{{ tt('Особенности') }}</th></tr></thead>
        <tbody>
          <tr v-for="n in d.networks" :key="n.network_id"><td style="font-weight: 500">{{ n.network }}</td><td class="num">{{ fmtInt(n.pharmacies) }}</td><td class="num">{{ pctText(n.share_pct) }}</td>
            <td>{{ n.categories.map((c) => `${c.category} ${pctText(c.share_pct)}`).join(' · ') || '—' }}</td><td>{{ n.note ?? '—' }}</td></tr>
          <tr v-if="!d.networks.length"><td colspan="5" class="muted">{{ tt('За {year} год данных нет. Скачайте шаблон, заполните и загрузите.', { year }) }}</td></tr>
        </tbody></table></div>
      <div class="sectionLabel" style="margin: 16px 0 6px">{{ tt('Категории брендов') }}</div>
      <div class="miniWrap" style="max-width: 560px"><table class="miniTable">
        <thead><tr><th>{{ tt('Бренд') }}</th><th>{{ tt('Категория') }}</th></tr></thead>
        <tbody><tr v-for="b in d.brands" :key="b.id"><td style="font-weight: 500">{{ b.name }}</td><td :class="{ muted: !b.category }">{{ b.category ?? '—' }}</td></tr></tbody></table></div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useQuasar } from 'quasar';
import { tt } from '../i18n';
import { api, ApiError } from '../api';
import { base } from '../store';
import { fmtTime } from '../format';
import { fmtInt, pctText } from '../planning';
import Icon from './Icon.vue';
import TdSelect from './TdSelect.vue';

interface Data {
  year: number; years: number[]; source: string | null; loaded_at: string; loaded_by: string | null; networks_total: number;
  networks: { network_id: string; network: string; pharmacies: number | null; share_pct: number | null; note: string | null; categories: { category: string; share_pct: number }[] }[];
  brands: { id: string; name: string; category: string | null }[];
}
const $q = useQuasar();
const d = ref<Data | null>(null);
const now = new Date().getFullYear();
const year = ref(String(now)), source = ref('');
const uploading = ref(false), issues = ref<{ row: number; column: string; message: string }[]>([]), issuesTitle = ref('');
const fileInput = ref<HTMLInputElement | null>(null);
const yearOptions = computed(() => [...new Set([now, now - 1, now - 2, ...(d.value?.years ?? [])])].sort((a, b) => b - a).map((y) => ({ label: String(y), value: String(y) })));
const templateUrl = computed(() => api.url(`${base()}/network-market/template.xlsx?year=${year.value}`));
async function load(y?: string) { d.value = await api.get<Data>(`${base()}/network-market`, y ? { year: y } : {}); }
async function onFile(e: Event) {
  const input = e.target as HTMLInputElement, f = input.files?.[0];
  input.value = '';
  if (!f) return;
  uploading.value = true; issues.value = [];
  try {
    const form = new FormData();
    form.append('year', year.value); form.append('source', source.value); form.append('file', f);
    const r = await api.upload<{ networks: number; categories: number }>(`${base()}/network-market/import`, form);
    $q.notify({ type: 'positive', message: tt('Загружено сетей: {p0}, категорий: {p1}', { p0: r.data.networks, p1: r.data.categories }) });
    source.value = '';
    await load(year.value);
  } catch (x) {
    const err = x as ApiError;
    issuesTitle.value = err.message;
    issues.value = (err.details?.issues as typeof issues.value) ?? [{ row: 0, column: '', message: err.message }];
  } finally { uploading.value = false; }
}
watch(year, (y) => { issues.value = []; if (Number(y) !== d.value?.year) void load(y); });
onMounted(async () => { await load(); year.value = String(d.value!.year); });
</script>
