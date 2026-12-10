// Валюта компании (ТЗ §13.3): знак в суммах, шаблонах Excel и подписях маршрутов. Суммы хранятся без валюты.

import type { Tx } from './db.js';

export type Currency = 'RUB' | 'KZT' | 'EUR' | 'USD';
/** ROI = оборот / инвестиции. Без оборота или инвестиций не считается — прочерк, а не 0,0× (решение Сергея 08.12.2026). */
export const roiOf = (investment: number, turnover: number): number | null =>
  investment > 0 && turnover > 0 ? Math.round((turnover / investment) * 100) / 100 : null;

export const CURRENCY_SIGN: Record<Currency, string> = { RUB: '₽', KZT: '₸', EUR: '€', USD: '$' };
/** «в рублях», «в тенге», «в евро» — для пояснений в шаблонах. */
export const CURRENCY_IN: Record<Currency, string> = { RUB: 'в рублях', KZT: 'в тенге', EUR: 'в евро', USD: 'в долларах США' };

export async function currencyOf(q: Pick<Tx, 'query'>, clientId: string): Promise<Currency> {
  return (await q.query<{ currency: Currency }>('select currency from kam.client where id=$1', [clientId])).rows[0]?.currency ?? 'RUB';
}

export function fmtMoney(v: number, sign = '₽'): string {
  const f = (x: number, d: number) => x.toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d });
  if (Math.abs(v) >= 1e9) return `${f(v / 1e9, 1)} млрд ${sign}`;
  if (Math.abs(v) >= 1e6) return `${f(v / 1e6, 1)} млн ${sign}`;
  if (Math.abs(v) >= 1e3) return `${f(v / 1e3, 0)} тыс. ${sign}`;
  return `${f(v, 0)} ${sign}`;
}
