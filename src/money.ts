// Валюта компании (ТЗ §13.3): знак в суммах, шаблонах Excel и подписях маршрутов. Суммы хранятся без валюты.

import { currentLocale, trMap, tt } from './i18n.js';
import type { Tx } from './db.js';

export type Currency = 'RUB' | 'KZT' | 'UAH' | 'EUR' | 'USD';
/** ROI = оборот / инвестиции. Без оборота или инвестиций не считается — прочерк, а не 0,0× (решение Сергея 08.12.2026). */
export const roiOf = (investment: number, turnover: number): number | null =>
  investment > 0 && turnover > 0 ? Math.round((turnover / investment) * 100) / 100 : null;

export const CURRENCY_SIGN: Record<Currency, string> = { RUB: '₽', KZT: '₸', UAH: '₴', EUR: '€', USD: '$' };
/** «в рублях», «в тенге», «в евро» — для пояснений в шаблонах. */
export const CURRENCY_IN: Record<Currency, string> = trMap({ RUB: 'в рублях', KZT: 'в тенге', UAH: 'в гривнах', EUR: 'в евро', USD: 'в долларах США' });

export async function currencyOf(q: Pick<Tx, 'query'>, clientId: string): Promise<Currency> {
  return (await q.query<{ currency: Currency }>('select currency from kam.client where id=$1', [clientId])).rows[0]?.currency ?? 'RUB';
}

export function fmtMoney(v: number, sign = '₽'): string {
  const f = (x: number, d: number) => x.toLocaleString(currentLocale() === 'en' ? 'en-GB' : 'ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d });
  if (Math.abs(v) >= 1e9) return tt('{p0} млрд {sign}', { p0: f(v / 1e9, 1), sign: sign });
  if (Math.abs(v) >= 1e6) return tt('{p0} млн {sign}', { p0: f(v / 1e6, 1), sign: sign });
  if (Math.abs(v) >= 1e3) return tt('{p0} тыс. {sign}', { p0: f(v / 1e3, 0), sign: sign });
  return `${f(v, 0)} ${sign}`;
}
