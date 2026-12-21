import { currentLocale, tt } from './i18n.js';
// Периоды разбивки версии (ТЗ §6.2): деление периода кампании по типу — месяцы, кварталы, четыре месяца, полугодия или весь период.
// Граничные периоды обрезаются датами кампании. Ключи стабильны: 2027-Q1, 2027-M03, 2027-T2, 2027-H1, ALL.

export type Split = 'MONTH' | 'QUARTER' | 'FOUR_MONTHS' | 'HALF_YEAR' | 'WHOLE';
export interface Period { key: string; label: string; from: string; to: string }

const MONTHS_ = () => [tt('янв'), tt('фев'), tt('мар'), tt('апр'), tt('май'), tt('июн'), tt('июл'), tt('авг'), tt('сен'), tt('окт'), tt('ноя'), tt('дек')];
const ROMAN = ['I', 'II', 'III', 'IV'];

const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

export function periodsFor(split: Split, from: string, to: string): Period[] {
  if (split === 'WHOLE') return [{ key: 'ALL', label: tt('Весь период'), from, to }];
  const size = split === 'MONTH' ? 1 : split === 'QUARTER' ? 3 : split === 'HALF_YEAR' ? 6 : 4;
  const out: Period[] = [];
  let y = Number(from.slice(0, 4));
  let m = Math.floor((Number(from.slice(5, 7)) - 1) / size) * size;
  for (let guard = 0; guard < 400; guard++) {
    const start = iso(y, m, 1);
    if (start > to) break;
    const endM = m + size - 1;
    const end = iso(y, endM, lastDay(y, endM));
    const idx = m / size;
    const key = split === 'MONTH' ? `${y}-M${String(m + 1).padStart(2, '0')}` : split === 'QUARTER' ? `${y}-Q${idx + 1}` : split === 'HALF_YEAR' ? `${y}-H${idx + 1}` : `${y}-T${idx + 1}`;
    const MONTHS = MONTHS_();
    // Номер квартала и полугодия: по-русски — римский («I кв. 2027»), по-английски — арабский («Q1 2027»).
    const no = currentLocale() === 'en' ? String(idx + 1) : ROMAN[idx];
    const label = split === 'MONTH' ? `${MONTHS[m]} ${y}` : split === 'QUARTER' ? tt('{p0} кв. {y}', { p0: no, y: y }) : split === 'HALF_YEAR' ? tt('{p0} полуг. {y}', { p0: no, y: y }) : `${MONTHS[m]}–${MONTHS[endM]} ${y}`;
    out.push({ key, label, from: start < from ? from : start, to: end > to ? to : end });
    m += size;
    if (m >= 12) { m = 0; y += 1; }
  }
  return out;
}

/**
 * Подпись периода по ключу на языке запроса (v0.9.0): версии хранят снимок периодов с подписями на языке,
 * при котором их сохранили, — при показе подпись строится заново по ключу (2027-Q1, 2027-M03, 2027-H2, 2027-T3, ALL).
 */
export function periodLabel(key: string): string | null {
  if (key === 'ALL') return tt('Весь период');
  const m = /^(\d{4})-([MQHT])(\d{1,2})$/.exec(key);
  if (!m) return null;
  const y = Number(m[1]), n = Number(m[3]);
  const MONTHS = MONTHS_();
  const no = currentLocale() === 'en' ? String(n) : ROMAN[n - 1];
  if (m[2] === 'M') return `${MONTHS[n - 1]} ${y}`;
  if (m[2] === 'Q') return tt('{p0} кв. {y}', { p0: no, y });
  if (m[2] === 'H') return tt('{p0} полуг. {y}', { p0: no, y });
  return `${MONTHS[(n - 1) * 4]}–${MONTHS[(n - 1) * 4 + 3]} ${y}`;
}
export const relabel = (periods: Period[]): Period[] => periods.map((p) => ({ ...p, label: periodLabel(p.key) ?? p.label }));

/** Кварталы календаря, которые пересекает период (для сопоставления с прошлыми периодами). */
export function quartersOf(from: string, to: string): { year: number; quarter: number }[] {
  return periodsFor('QUARTER', from, to).map((p) => ({ year: Number(p.key.slice(0, 4)), quarter: Number(p.key.slice(6)) }));
}

const dayNo = (d: string) => Date.parse(d + 'T00:00:00Z') / 86400_000;

/**
 * Доля квартала, которую покрывает период (по дням), — для сравнения с прошлым годом, который хранится по кварталам.
 * Цикл январь–апрель берёт весь I квартал и треть II: раньше брались оба квартала целиком и факт завышался (v0.10.2).
 */
export function quarterShare(year: number, quarter: number, from: string, to: string): number {
  const qFrom = iso(year, (quarter - 1) * 3, 1), qTo = iso(year, quarter * 3 - 1, lastDay(year, quarter * 3 - 1));
  const a = Math.max(dayNo(qFrom), dayNo(from)), b = Math.min(dayNo(qTo), dayNo(to));
  return b < a ? 0 : (b - a + 1) / (dayNo(qTo) - dayNo(qFrom) + 1);
}

/** Сдвиг даты на год назад (29 февраля → 28 февраля). */
export function yearBack(d: string): string {
  const y = Number(d.slice(0, 4)) - 1;
  const m = Number(d.slice(5, 7)) - 1;
  const day = Math.min(Number(d.slice(8, 10)), lastDay(y, m));
  return iso(y, m, day);
}
