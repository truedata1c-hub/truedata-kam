// Язык интерфейса (v0.9.0, решение Сергея 14.12.2026): русский или английский — по настройке компании.
// Ключ перевода — сам русский текст: русский интерфейс работает без словаря, а непереведённая строка
// показывается по-русски, а не пустой. Подстановки — {имя}: tt('Расхождений с MDM — {n}', { n }).

import { ref } from 'vue';
import { Quasar } from 'quasar';
import langRu from 'quasar/lang/ru';
import langEn from 'quasar/lang/en-GB';
import { EN } from './i18n/en';
import { setNumberLocale } from './numText';

export type Locale = 'ru' | 'en';
const STORE_KEY = 'kam.locale';

/** До входа язык неизвестен: берётся язык последней компании в этом браузере. */
export function initialLocale(): Locale {
  try { return localStorage.getItem(STORE_KEY) === 'en' ? 'en' : 'ru'; } catch { return 'ru'; }
}

// Язык известен уже при загрузке модулей: тексты, вычисляемые при импорте (подписи статусов, меню), — на нём же.
// Сменить язык можно только перезагрузкой страницы (store.applyLocale).
export const locale = ref<Locale>(initialLocale());
setNumberLocale(locale.value);

const fill = (s: string, vars?: Record<string, unknown>) =>
  vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (vars[k] === undefined || vars[k] === null ? m : String(vars[k]))) : s;

/** Перевод строки интерфейса на язык компании. Чтение locale делает шаблоны реактивными. */
export function tt(ru: string, vars?: Record<string, unknown>): string {
  return fill(locale.value === 'en' ? EN[ru] ?? ru : ru, vars);
}

/** Форматы дат и чисел: английский — британский порядок даты (14/12/2026), запятые в разрядах. */
export const intlLocale = () => (locale.value === 'en' ? 'en-GB' : 'ru-RU');

/** Язык компонентов Quasar (календарь, пустые таблицы) и атрибут lang страницы. */
export const quasarLang = () => (locale.value === 'en' ? langEn : langRu);

/** Запомнить и включить язык. Тексты, уже вычисленные на прежнем языке, обновит только перезагрузка. */
export function setLocale(l: Locale | null | undefined) {
  const next: Locale = l === 'en' ? 'en' : 'ru';
  try { localStorage.setItem(STORE_KEY, next); } catch { /* хранилище недоступно — язык до входа будет русским */ }
  document.documentElement.lang = next;
  if (locale.value === next) return;
  locale.value = next;
  Quasar.lang.set(quasarLang());
  setNumberLocale(next);
}
