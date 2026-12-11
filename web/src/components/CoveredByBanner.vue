<template>
  <div v-for="x in coveredBy()" :key="x.id" class="banner info coverBanner coveredBanner" role="status">
    <Icon id="users-01" :size="15" />
    <div class="coveredText"><b>Вас замещает {{ x.name }}</b> по {{ fmtDate(x.to) }} включительно. Пока замещение действует, заместитель работает с вашими кампаниями и шагами согласования наравне с вами. Вернулись раньше — завершите замещение, чтобы не работать вдвоём.</div>
    <button class="tdBtn compact" :disabled="busy" @click="end(x)">Завершить замещение</button>
  </div>
</template>

<script setup lang="ts">
// Плашка отсутствующему, пока его замещают (решение Сергея 11.12.2026): права у него остаются, поэтому без неё
// вернувшийся раньше сотрудник работает параллельно с заместителем и не знает об этом. Не закрывается — исчезает с концом замещения.
import { ref } from 'vue';
import { useQuasar } from 'quasar';
import { api } from '../api';
import { base, coveredBy, refreshMe, refreshPending } from '../store';
import { confirmAction } from '../confirm';
import { fmtDate } from '../format';
import Icon from './Icon.vue';

const $q = useQuasar();
const busy = ref(false);
const emit = defineEmits<{ ended: [] }>();

async function end(x: { id: string; name: string }) {
  const ok = await confirmAction({
    title: 'Завершить замещение?',
    lines: [
      `С сегодняшнего дня ваши кампании и шаги согласования снова ведёте вы. У заместителя (${x.name}) доступ к ним по замещению закроется.`,
      'Сделанное за время замещения остаётся: версии, документы, отправки и решения сохранены в истории с пометкой «за» и вашим именем. Заместитель получит уведомление.',
    ],
    ok: 'Завершить', danger: true,
  });
  if (!ok) return;
  busy.value = true;
  try {
    await api.post(`${base()}/substitutions/${x.id}/end`, {});
    $q.notify({ type: 'positive', message: 'Замещение завершено' });
    await refreshMe();
    await refreshPending();
    emit('ended');
  } catch (e) {
    $q.notify({ type: 'negative', message: (e as Error).message || 'Не удалось завершить замещение. Обновите страницу и попробуйте снова.' });
  } finally { busy.value = false; }
}
</script>

<style scoped>
.coveredBanner { align-items: flex-start; }
.coveredText { flex: 1; min-width: 0; }
.coveredBanner .tdBtn { flex: none; margin-top: -4px; }
</style>
