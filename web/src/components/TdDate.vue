<template>
  <q-input
    ref="field"
    v-bind="$attrs"
    :model-value="text"
    outlined dense hide-bottom-space
    mask="##.##.####" fill-mask="_"
    :placeholder="tt('ДД.ММ.ГГГГ')"
    inputmode="numeric"
    class="tdDate"
    @update:model-value="onType"
    @blur="onBlur"
    @keydown.alt.down.prevent="open = true"
  >
    <template #append>
      <button type="button" class="calBtn" :aria-label="tt('Выбрать дату в календаре')" :aria-expanded="open" @click="open = !open">
        <Icon id="calendar" :size="16" />
      </button>
    </template>
    <!-- Календарь раскрывается под полем и не закрывает его (решение Сергея 11.12.2026). Открывается значком или Alt+↓. -->
    <q-menu v-model="open" no-parent-event anchor="bottom left" self="top left" :offset="[0, 4]" class="tdCalendarMenu" @before-show="pick = modelValue || today()">
      <q-date
        v-model="pick" mask="YYYY-MM-DD" :locale="RU" first-day-of-week="1" minimal flat color="primary" class="tdCalendar"
        :options="min || max ? allowed : undefined" @update:model-value="choose"
      />
      <div class="tdCalendarFoot">
        <button type="button" class="tdBtn compact" :disabled="(min && today() < min) || (max && today() > max) || false" @click="choose(today())">{{ tt('Сегодня') }}</button>
      </div>
    </q-menu>
    <slot />
  </q-input>
</template>

<script setup lang="ts">
// Своё поле даты вместо браузерного: одинаково в Safari и Chrome, ввод ДД.ММ.ГГГГ с клавиатуры,
// календарь по-русски с понедельника, в теме модуля, с кнопкой «Сегодня». Значение наружу — ISO «ГГГГ-ММ-ДД» или пустая строка.
// Навык truedata-module-ui, assets/components/TdDate.vue; оформление календаря — .tdCalendar в theme.css.
import { tt } from '../i18n';
import { ref, watch } from 'vue';
import Icon from './Icon.vue';

function today() {
  const date = new Date();
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

defineOptions({ inheritAttrs: false });
const props = defineProps<{ modelValue: string | null | undefined; min?: string | null; max?: string | null }>();
/** Границы календаря (ISO), если заданы. */
const allowed = (d: string) => { const iso = d.replace(/\//g, '-'); return (!props.min || iso >= props.min) && (!props.max || iso <= props.max); };
const emit = defineEmits<{ 'update:modelValue': [v: string] }>();

const RU = {
  days: tt('Воскресенье_Понедельник_Вторник_Среда_Четверг_Пятница_Суббота').split('_'),
  daysShort: tt('Вс_Пн_Вт_Ср_Чт_Пт_Сб').split('_'),
  months: tt('Январь_Февраль_Март_Апрель_Май_Июнь_Июль_Август_Сентябрь_Октябрь_Ноябрь_Декабрь').split('_'),
  monthsShort: tt('Янв_Фев_Мар_Апр_Май_Июн_Июл_Авг_Сен_Окт_Ноя_Дек').split('_'),
  firstDayOfWeek: 1,
};

const toText = (iso: string | null | undefined) => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split('-').reverse().join('.') : '');
const text = ref(toText(props.modelValue));
const pick = ref<string>('');
const open = ref(false);
watch(() => props.modelValue, (v) => { if (toText(v) !== text.value) text.value = toText(v); });

/** «ДД.ММ.ГГГГ» → ISO, если такая дата существует. */
function parse(t: string): string | null {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(t);
  if (!m) return null;
  const [, d, mo, y] = m;
  const dt = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  if (Number(y) < 1900 || dt.getUTCMonth() !== Number(mo) - 1 || dt.getUTCDate() !== Number(d)) return null;
  return `${y}-${mo}-${d}`;
}

function onType(v: string | number | null) {
  text.value = String(v ?? '');
  const digits = text.value.replace(/\D/g, '');
  if (!digits) { emit('update:modelValue', ''); return; }
  const iso = parse(text.value);
  // Неполную дату наружу не отдаём: пока год набирается, прежнее значение остаётся.
  if (iso && iso !== props.modelValue) emit('update:modelValue', iso);
}

function onBlur() {
  // Ушли из поля с неполной или несуществующей датой — показываем прежнее значение.
  if (text.value.replace(/\D/g, '') && !parse(text.value)) text.value = toText(props.modelValue);
}

const field = ref<{ blur: () => void } | null>(null);
function choose(v: string | null) {
  if (!v) return;
  text.value = toText(v);
  if (v !== props.modelValue) emit('update:modelValue', v);
  open.value = false;
  // Дату выбрали в календаре — рамка фокуса у поля не нужна, как у TdSelect (замечание Сергея 11.12.2026).
  setTimeout(() => field.value?.blur(), 0);
}
</script>

<style scoped>
.calBtn { border: 0; background: transparent; padding: 0; display: inline-flex; align-items: center; color: var(--muted); cursor: pointer; border-radius: 4px; }
.calBtn:hover, .calBtn:focus-visible { color: var(--purple); outline: none; background: var(--hover); }
</style>
