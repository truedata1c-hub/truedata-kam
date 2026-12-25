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

/** Словарь подписей: значения переводятся при чтении — на языке текущего запроса, а не загрузки модуля. */
export function trMap<T extends Record<string, string>>(map: T): T {
  return new Proxy(map, { get: (o, k) => (typeof k === 'string' && typeof o[k] === 'string' ? tt(o[k] as string) : Reflect.get(o, k)) });
}

/** Выполнить с языком компании (фоновые задачи, создание компании). */
export function withLocale<T>(locale: Locale, fn: () => T): T {
  return store.run({ locale }, fn);
}

/** Язык компаний для запросов: читается из базы не чаще раза в 10 секунд; смена языка сбрасывает запись. */
export const clientLocaleCache = new Map<string, { locale: Locale; at: number }>();
export const forgetClientLocale = (clientId: string) => clientLocaleCache.delete(clientId);

/** Начало запроса: язык по умолчанию; обработчик может уточнить его через setRequestLocale. */
export function enterRequest(fn: () => void) {
  store.run({ locale: 'ru' }, fn);
}
export function setRequestLocale(locale: Locale) {
  const s = store.getStore();
  if (s) s.locale = locale;
}

/** Заголовок столбца в загружаемом файле — на любом из языков: файл мог быть скачан до смены языка компании. */
export function headerIs(cell: string, ru: string): boolean {
  const c = cell.trim().toLowerCase();
  return c === ru.toLowerCase() || (EN[ru] !== undefined && c === EN[ru]!.toLowerCase());
}
/** Лист книги по названию на любом из языков. */
export const sheetNames = (ru: string): string[] => (EN[ru] && EN[ru] !== ru ? [ru, EN[ru]!] : [ru]);

/** Формы множественного числа: в английском — «единственное|множественное» по ключу «одна|несколько|много». */
export function plural(n: number, one: string, few: string, many: string): string {
  if (currentLocale() === 'en') {
    const en = EN[`${one}|${few}|${many}`]?.split('|');
    if (en) return Math.abs(n) === 1 ? en[0]! : en[1]!;
  }
  const m10 = n % 10, m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
}

/** Перевод как строковый литерал SQL — для подписей, которые запрос склеивает сам. Русский текст прямо в SQL не переводится. */
export const sqlText = (text: string) => `'${text.replace(/'/g, "''")}'`;
