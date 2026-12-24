<template>
  <!-- Факты вставляет КАМ сам, а не система: готовый текст в обязательном поле никто не перечитывал бы (решение Сергея 09.12.2026 о прошлых обоснованиях). -->
  <div v-if="text" class="factsRow"><button type="button" class="tdBtn compact" @click="emit('insert', text)"><Icon id="plus" :size="14" />{{ goal ? tt('Вставить цель и факты') : tt('Вставить факты') }}</button><span class="fieldHint" style="margin: 0">{{ tt('Дальше допишите, почему именно такие условия.') }}</span></div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { tt } from '../i18n';
import { api } from '../api';
import { base } from '../store';
import { GOAL_LABEL, fmtRoi, fmtShort } from '../format';
import { type Profile, pctText, signed } from '../planning';
import Icon from './Icon.vue';

const props = defineProps<{ campaignId: string; goal?: string | null }>();
const emit = defineEmits<{ insert: [text: string] }>();
const d = ref<Profile | null>(null);
onMounted(async () => { try { d.value = await api.get<Profile>(`${base()}/campaigns/${props.campaignId}/network-profile`); } catch { /* кнопки не будет — поле заполняется вручную */ } });
const text = computed(() => {
  const p = d.value, out: string[] = [];
  if (props.goal) out.push(tt('Цель: {p0}.', { p0: GOAL_LABEL[props.goal] ?? props.goal }));
  const mk = p && !p.limited ? p.market : null;
  if (mk && mk.share_pct !== null) out.push(tt('Доля сети на рынке {p0} ({p1} год).', { p0: pctText(mk.share_pct), p1: mk.year }));
  const y = p && !p.limited ? p.years.find((x) => x.year === p.base_year) : null;
  if (p && y) {
    out.push(tt('Сеть в {p0} году: оборот {p1}, инвестиции {p2}, ROI {p3}, план выполнен на {p4}.', { p0: y.year, p1: fmtShort(y.turnover, y.year), p2: fmtShort(y.investment, y.year), p3: fmtRoi(y.roi), p4: pctText(y.execution_pct) }));
    if (y.growth_pct !== null) out.push(tt('К {p0} году: оборот {p1}, инвестиции {p2}.', { p0: y.year - 1, p1: signed(y.growth_pct), p2: signed(y.invest_growth_pct) }));
    const absent = p.gaps.filter((g) => g.kind === 'ABSENT').slice(0, 3).map((g) => g.brand);
    if (absent.length) out.push(tt('Не продаются: {p0}.', { p0: absent.join(', ') }));
  }
  return out.join(' ');
});
</script>

<style scoped>
.factsRow { display: flex; align-items: center; gap: 8px; margin-top: 6px; flex-wrap: wrap; }
</style>
