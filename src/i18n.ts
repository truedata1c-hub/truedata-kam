// Язык ответов сервера (v0.9.0): сообщения об ошибках, уведомления, письма, файлы Excel — на языке компании.
// Ключ перевода — сам русский текст, как в интерфейсе (web/src/i18n.ts). Язык запроса хранится в AsyncLocalStorage:
// его задаёт обработчик запроса по компании из адреса, фоновые задачи — withLocale по компании.

import { AsyncLocalStorage } from 'node:async_hooks';
import { EN } from './i18n/en.js';

export type Locale = 'ru' | 'en';
const store = new AsyncLocalStorage<{ locale: Locale }>();

export const currentLocale = (): Locale => store.getStore()?.locale ?? 'ru';

const fill = (s: string, vars?: Record<string, unknown>) =>
  vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (vars[k] === undefined || vars[k] === null ? m : String(vars[k]))) : s;

/** Перевод на язык текущего запроса или фоновой задачи. */
export function tt(ru: string, vars?: Record<string, unknown>): string {
  return fill(currentLocale() === 'en' ? EN[ru] ?? ru : ru, vars);
}

/** Выполнить с языком компании (фоновые задачи, создание компании). */
export function withLocale<T>(locale: Locale, fn: () => T): T {
  return store.run({ locale }, fn);
}

/** Начало запроса: язык по умолчанию; обработчик может уточнить его через setRequestLocale. */
export function enterRequest(fn: () => void) {
  store.run({ locale: 'ru' }, fn);
}
export function setRequestLocale(locale: Locale) {
  const s = store.getStore();
  if (s) s.locale = locale;
}

/** Формы множественного числа: в английском — «единственное|множественное» по ключу «одна|несколько|много». */
export function plural(n: number, one: string, few: string, many: string): string {
  if (currentLocale() === 'en') {
    const en = EN[`${one}|${few}|${many}`]?.split('|');
    if (en) return Math.abs(n) === 1 ? en[0]! : en[1]!;
  }
  const m10 = n % 10, m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
}
