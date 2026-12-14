// Язык интерфейса (v0.9.0, решение Сергея 14.12.2026): русский или английский — по настройке компании.
// Ключ перевода — сам русский текст: русский интерфейс работает без словаря, а непереведённая строка
// показывается по-русски, а не пустой. Подстановки — {имя}: t('Расхождений с MDM — {n}', { n }).

import { ref } from 'vue';
import { Quasar } from 'quasar';
import langRu from 'quasar/lang/ru';
import langEn from 'quasar/lang/en-GB';
import { EN } from './i18n/en';
import { setNumberLocale } from './numText';

export type Locale = 'ru' | 'en';
export const locale = ref<Locale>('ru');

const STORE_KEY = 'kam.locale';
const fill = (s: string, vars?: Record<string, unknown>) =>
  vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (vars[k] === undefined || vars[k] === null ? m : String(vars[k]))) : s;

/** Перевод строки интерфейса на язык компании. Чтение locale делает шаблоны реактивными. */
export function t(ru: string, vars?: Record<string, unknown>): string {
  return fill(locale.value === 'en' ? EN[ru] ?? ru : ru, vars);
}

/** Словарь значений (подписи статусов и т. п.): значения переводятся при чтении, ключи — как есть. */
export function tr<T extends Record<string, string>>(map: T): T {
  return new Proxy(map, { get: (o, k) => (typeof k === 'string' && typeof o[k] === 'string' ? t(o[k] as string) : Reflect.get(o, k)) });
}

/** Форматы дат и чисел: английский — британский порядок даты (14/12/2026), запятые в разрядах. */
export const intlLocale = () => (locale.value === 'en' ? 'en-GB' : 'ru-RU');

export function setLocale(l: Locale | null | undefined) {
  const next: Locale = l === 'en' ? 'en' : 'ru';
  try { localStorage.setItem(STORE_KEY, next); } catch { /* хранилище недоступно — язык до входа будет русским */ }
  if (locale.value === next) return;
  locale.value = next;
  document.documentElement.lang = next;
  Quasar.lang.set(next === 'en' ? langEn : langRu);
  setNumberLocale(next);
}

/** До входа язык неизвестен: берётся язык последней компании в этом браузере. */
export function initialLocale(): Locale {
  try { return localStorage.getItem(STORE_KEY) === 'en' ? 'en' : 'ru'; } catch { return 'ru'; }
}
