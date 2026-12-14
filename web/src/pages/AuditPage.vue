<template>
  <div>
    <div class="pageHead">
      <div style="flex: 1">
        <div class="pageTitle">{{ tt('Журнал изменений') }}</div>
        <div class="note">{{ tt('Все изменения кампаний и настроек: кто, когда и что сделал. Журнал нельзя изменить или удалить.') }}</div>
      </div>
      <TdSelect v-model="type" clearable :options="typeOptions" :placeholder="tt('Все объекты')" :aria-label="tt('Объект')" />
    </div>
    <div class="miniWrap">
      <table class="miniTable">
        <thead><tr><th style="width: 150px">{{ tt('Когда') }}</th><th style="width: 170px">{{ tt('Кто') }}</th><th style="width: 170px">{{ tt('Объект') }}</th><th>{{ tt('Действие') }}</th></tr></thead>
        <tbody>
          <tr v-for="a in rows" :key="a.id">
            <td>{{ fmtTime(a.recorded_at) }}</td>
            <td>{{ a.actor_name }}</td>
            <td>{{ ENTITY[a.entity_type] ?? a.entity_type }}</td>
            <td>{{ ACTION[a.action] ?? a.action }}<span v-if="summary(a)" class="muted"> · {{ summary(a) }}</span><div v-if="a.reason" class="cellSub">{{ a.reason }}</div></td>
          </tr>
          <tr v-if="!rows.length"><td colspan="4" class="muted">{{ tt('Записей нет.') }}</td></tr>
        </tbody>
      </table>
    </div>
    <div v-if="rows.length >= 200" style="margin-top: 12px"><button class="tdBtn" @click="more">{{ tt('Показать раньше') }}</button></div>
  </div>
</template>

<script setup lang="ts">
import { tt } from '../i18n';
import { cur } from '../store';
import { onMounted, ref, watch } from 'vue';
import { api } from '../api';
import { base, announceTitle } from '../store';
import { STAGE_LABEL, fmtTime } from '../format';
import TdSelect from '../components/TdSelect.vue';

interface Entry { id: string; entity_type: string; action: string; before: any; after: any; reason: string | null; recorded_at: string; actor_name: string }
const ENTITY: Record<string, string> = { campaign: tt('Кампания'), role: tt('Роль'), user: tt('Сотрудник'), assignment: tt('Закрепление за сетью'), network: tt('Сеть'), network_group: tt('Группа сетей'), legal_entity: tt('Юрлицо'), brand: tt('Бренд'), campaign_type: tt('Тип кампании'), version: tt('Версия предложения'), document: tt('Документ'), prior_period: tt('Данные прошлого года'), settings: tt('Настройки'), approval: tt('Согласование'), route_template: tt('Шаблон маршрута'), route_rule: tt('Правила маршрутов'), substitution: tt('Замещение'), contact: tt('Контакт сети'), activity: tt('Активность') };
const ACTION: Record<string, string> = { CREATE: tt('создание'), UPDATE: tt('изменение'), INVITE: tt('добавление'), RESET_PASSWORD: tt('временный пароль'), SET_MANAGER: tt('назначен руководитель'), END: tt('открепление'), START_NEGOTIATION: tt('начало переговоров'), CANCEL: tt('отмена'), CLOSE: tt('завершение'), UPLOAD: tt('загрузка'), ARCHIVE: tt('в архив'), IMPORT: tt('загрузка из Excel'), SUBMIT: tt('отправка на согласование'), WITHDRAW: tt('отзыв'), APPROVE: tt('согласовано'), REJECT: tt('отклонено'), REPLACE: tt('замена'), CONTRACT_LINK: tt('создан договор'), CONTRACT_UNLINK: tt('связь с договором отменена'), IMPERSONATE_START: tt('вход под сотрудником'), IMPERSONATE_STOP: tt('возврат к своей учётной записи'), OFFBOARD: tt('отключение с передачей дел'), REASSIGN: tt('согласующий заменён') };
const typeOptions = Object.entries(ENTITY).map(([value, label]) => ({ value, label }));
const rows = ref<Entry[]>([]);
const type = ref<string | null>(null);

function summary(a: Entry): string {
  const x = a.after ?? {};
  if (a.action === 'CONTRACT_LINK' || a.action === 'CONTRACT_UNLINK') return tt('Договор № {p0}{p1}', { p0: x.contract_number ?? x.contract_id, p1: x.reason ? ` · ${x.reason}` : '' });
  if (a.entity_type === 'user' && a.before?.display_name && x.display_name) return `${a.before.display_name} → ${x.display_name}`;
  if (x.title) return x.title;
  if (x.name) return x.name;
  if (x.inn) return `${cur.value.tax} ${x.inn}`;
  if (x.email) return x.email;
  if (x.stage) return STAGE_LABEL[x.stage] ?? x.stage;
  if (x.file_name) return x.file_name;
  if (x.number) return `v${x.number}`;
  if (x.year) return tt('{year}: {rows} строк{p0}', { year: x.year, rows: x.rows, p0: x.replaced ? tt('; изменено {p0}, добавлено {p1}, удалено {p2}', { p0: x.changed_rows ?? 0, p1: x.added ?? 0, p2: x.removed ?? 0 }) : '' });
  return '';
}
async function load(before?: string) {
  const r = await api.get<{ items: Entry[] }>(`${base()}/audit`, { entity_type: type.value, before });
  rows.value = before ? [...rows.value, ...r.items] : r.items;
}
const more = () => load(rows.value[rows.value.length - 1]?.recorded_at);
watch(type, () => load());
onMounted(() => { announceTitle(tt('Журнал изменений')); void load(); });
</script>
