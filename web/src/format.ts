import { shown } from './store';
import { intlLocale, locale, tt } from './i18n';
import { EN } from './i18n/en';
import { groupNumberText } from './numText';
export const STAGES = ['NEGOTIATION', 'APPROVAL', 'APPROVED', 'CONFIRMED', 'FINAL'] as const;
export const STAGE_LABEL: Record<string, string> = {
  PREPARATION: tt('Подготовка'), NEGOTIATION: tt('Переговоры с сетью'), APPROVAL: tt('Внутреннее согласование'), APPROVED: tt('Согласовано внутри'),
  CONFIRMED: tt('Подтверждено сетью'), FINAL: tt('Финальные условия'), CANCELLED: tt('Отменена'), CLOSED: tt('Завершена'),
};
export const STAGE_SHORT: Record<string, string> = {
  PREPARATION: tt('Подготовка'), NEGOTIATION: tt('Переговоры'), APPROVAL: tt('Согласование'), APPROVED: tt('Согласовано'), CONFIRMED: tt('Подтверждено'), FINAL: tt('Финал'), CANCELLED: tt('Отменена'), CLOSED: tt('Завершена'),
};
export const STAGE_TONE: Record<string, string> = {
  PREPARATION: 'gray', NEGOTIATION: 'purple', APPROVAL: 'amber', APPROVED: 'green', CONFIRMED: 'green', FINAL: 'green', CANCELLED: 'red', CLOSED: '',
};
/** Цель кампании (24.12.2026): зачем идём в сеть. */
export const GOAL_LABEL: Record<string, string> = { GROW: tt('Вырасти'), RETAIN: tt('Удержать объём'), NEW_BRAND: tt('Ввести бренд'), RECOVER: tt('Исправить невыполнение') };
export const GOAL_OPTIONS = Object.entries(GOAL_LABEL).map(([value, label]) => ({ value, label }));
export const SPLIT_LABEL: Record<string, string> = { MONTH: tt('По месяцам'), QUARTER: tt('По кварталам'), FOUR_MONTHS: tt('По четыре месяца'), HALF_YEAR: tt('По полугодиям'), WHOLE: tt('Весь период') };
export const PERMISSION_LABEL: Record<string, string> = {
  CAMPAIGN_EDIT: tt('Вести кампании'), CAMPAIGN_EDIT_SUBORDINATES: tt('Вести кампании подчинённых'), APPROVE: tt('Согласовывать'), ANALYTICS: tt('Смотреть аналитику'), ADMIN: tt('Администрировать'),
};
export const PERMISSION_HINT: Record<string, string> = {
  CAMPAIGN_EDIT: tt('Создавать кампании, загружать документы и версии, отправлять на согласование.'),
  CAMPAIGN_EDIT_SUBORDINATES: tt('То же за сотрудников ниже по оргструктуре.'),
  APPROVE: tt('Быть согласующим на шаге маршрута согласования.'),
  ANALYTICS: tt('Экран «Аналитика» в своей области видимости.'),
  ADMIN: tt('Пользователи, роли, оргструктура, сети, бренды, маршруты и настройки.'),
};
export const SCOPE_LABEL: Record<string, string> = { OWN: tt('Свои сети'), SUBORDINATES: tt('Сети подчинённых'), ALL: tt('Все сети'), BRANDS: tt('Свои бренды') };
export const SCOPE_HINT: Record<string, string> = {
  OWN: tt('Кампании сетей, за которыми закреплён сотрудник.'),
  SUBORDINATES: tt('Свои сети и сети всех сотрудников ниже по оргструктуре.'),
  ALL: tt('Все кампании компании.'),
  BRANDS: tt('Все кампании; суммы видны по назначенным сотруднику брендам, остальные бренды — одной строкой «Прочие бренды».'),
};

export const fmtDate = (iso: string | null | undefined) => (iso ? new Date(iso.length === 10 ? iso + 'T00:00:00' : iso).toLocaleDateString(intlLocale()) : '—');
export const fmtTime = (iso: string) => new Date(iso).toLocaleString(intlLocale(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const fmtPeriod = (a: string, b: string) => `${fmtDate(a)} – ${fmtDate(b)}`;
export const campaignNo = (n: number) => tt('К-{p0}', { p0: String(n).padStart(4, '0') });
export const initials = (name: string) => {
  const n = name.trim().split(/\s+/).filter(Boolean);
  return ((n[0]?.[0] ?? '') + (n[1]?.[0] ?? '')).toUpperCase() || '?';
};
export const plural = (n: number, one: string, few: string, many: string) => {
  // Английский: перевод тройки форм «одна|несколько|много» → «единственное|множественное» (i18n/en.ts).
  if (locale.value === 'en') {
    const en = EN[`${one}|${few}|${many}`]?.split('|');
    return en ? (Math.abs(n) === 1 ? en[0]! : en[1]!) : one;
  }
  const m10 = n % 10, m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
};

// Суммы: в таблицах — тыс. ₽ без лишних знаков, в карточках — сокращённо (млн / тыс.), в подсказках — полностью.
// Форматы создаются при загрузке модуля: язык к этому времени уже известен (i18n.ts), смена языка — перезагрузкой.
const nf0 = new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat(intlLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat(intlLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Копейки — только если они есть: 24 950 000 ₽, но 200 000,50 ₽.
// В евро (v0.10.0) — по бюджетному курсу года: year — год суммы, по умолчанию год страницы (money.year).
export const fmtRub = (v: number | null | undefined, year?: number | null) => {
  if (v === null || v === undefined) return '—';
  const s = shown(v, year);
  return `${(Math.round(s.v * 100) % 100 === 0 ? nf0 : nf2).format(s.v)} ${s.sign}`;
};
export const fmtShort = (v: number | null | undefined, year?: number | null) => {
  if (v === null || v === undefined) return '—';
  const { v: x, sign } = shown(v, year);
  const a = Math.abs(x);
  if (a >= 1e9) return tt('{p0} млрд {sign}', { p0: nf1.format(x / 1e9), sign });
  if (a >= 1e6) return tt('{p0} млн {sign}', { p0: nf1.format(x / 1e6), sign });
  if (a >= 1e3) return tt('{p0} тыс. {sign}', { p0: nf0.format(x / 1e3), sign });
  return `${nf0.format(x)} ${sign}`;
};
export const fmtThousands = (v: number | null | undefined, year?: number | null) => (v === null || v === undefined ? '—' : nf0.format(shown(v, year).v / 1000));
/**
 * Итог по нескольким годам (портфель): в евро — сумма по курсу каждого года; если показ в евро выключен или курса
 * какого-то года нет — итог в валюте компании.
 */
export const fmtShortYears = (total: number, byYear: { year: number; value: number }[] | undefined) => {
  if (!byYear?.length || byYear.some((y) => shown(1, y.year).sign !== '€')) return fmtShort(total, 0);
  return fmtShortEur(byYear.reduce((a, y) => a + shown(y.value, y.year).v, 0));
};
const fmtShortEur = (x: number) => {
  const a = Math.abs(x);
  if (a >= 1e9) return tt('{p0} млрд {sign}', { p0: nf1.format(x / 1e9), sign: '€' });
  if (a >= 1e6) return tt('{p0} млн {sign}', { p0: nf1.format(x / 1e6), sign: '€' });
  if (a >= 1e3) return tt('{p0} тыс. {sign}', { p0: nf0.format(x / 1e3), sign: '€' });
  return `${nf0.format(x)} €`;
};
/** Год суммы по дате начала периода условий. */
export const yearOf = (iso: string | null | undefined) => (iso ? Number(iso.slice(0, 4)) : null);
export const fmtRoi = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${nf1.format(v).replace('-', '−')}×`);
/** ROI суммы: без оборота не считается (оборот не введён) — прочерк, а не «0,0×». */
export const roiOfMoney = (investment: number, turnover: number) => (investment > 0 && turnover > 0 ? turnover / investment : null);
/** Знак минус (−), а не дефис: Intl для ru-RU ставит дефис. */
const minus = (t: string) => t.replace('-', '−');
export const fmtPct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${minus(nf1.format(v))} %`);
export const deltaPct = (cur: number, base: number | null | undefined) => (base ? ((cur - base) / base) * 100 : null);
export const fmtDelta = (v: number | null) => (v === null ? '' : `${v > 0 ? '+' : ''}${minus(nf1.format(v))} %`);
export const fmtSize = (b: number) => (b >= 1048576 ? tt('{p0} МБ', { p0: nf1.format(b / 1048576) }) : tt('{p0} КБ', { p0: nf0.format(Math.max(1, b / 1024)) }));

export const HIGHLIGHT: Record<string, { label: string; short: string; tone: string; hint: string }> = {
  INVESTMENT_GROWTH: { label: tt('Рост инвестиций'), short: tt('Рост инв.'), tone: 'amber', hint: tt('Инвестиции выше факта прошлого периода больше порога из настроек.') },
  INVESTMENT_NEW: { label: tt('Новые инвестиции'), short: tt('Новые инв.'), tone: 'amber', hint: tt('В прошлом периоде фактических инвестиций по бренду не было.') },
  ROI_BELOW_PRIOR: { label: tt('ROI ниже прошлого'), short: 'ROI ↓', tone: 'amber', hint: tt('Оборот на единицу инвестиций снизился к факту прошлого периода больше порога из настроек.') },
  PRIOR_UNDERPERFORMED: { label: tt('План прошлого не выполнен'), short: tt('План не вып.'), tone: 'red', hint: tt('Выполнение плана оборота прошлого периода ниже порога.') },
  NO_PRIOR: { label: tt('Нет прошлого периода'), short: tt('Нет факта'), tone: 'gray', hint: tt('По бренду в сети нет плана и факта прошлого периода.') },
};

export const DOC_KIND: Record<string, string> = {
  OUR_OFFER: tt('Наше предложение'), NETWORK_OFFER: tt('Встречное предложение сети'), MEETING_MINUTES: tt('Протокол встречи'), CALCULATION: tt('Расчёт'),
  NETWORK_CONFIRMATION: tt('Подтверждение сети'), SIGNED_CONTRACT: tt('Подписанный договор'), FINAL_TERMS: tt('Финальные условия'), CONTRACT_FILE: tt('Файл для договора'), OTHER: tt('Прочее'),
};

export { groupNumberText, parseNumberText, moneyText, tidyMoneyText, numberToText } from './numText';
/**
 * Переформатировать поле на месте, сохранив курсор: после него должно остаться столько же цифр и запятых, сколько было.
 * Возвращает новый текст поля.
 */
export function regroupInput(el: HTMLInputElement, decimals = 2): string {
  const caret = el.selectionStart ?? el.value.length;
  const significant = el.value.slice(0, caret).replace(/[^\d,.]/g, '').length;
  const next = groupNumberText(el.value, decimals);
  if (next !== el.value) {
    el.value = next;
    placeCaret(el, next, significant);
  }
  return next;
}
export function placeCaret(el: HTMLInputElement, text: string, significant: number) {
  let seen = 0;
  let pos = 0;
  while (pos < text.length && seen < significant) { if (/[\d,]/.test(text[pos]!)) seen++; pos++; }
  if (document.activeElement === el) el.setSelectionRange(pos, pos);
}

/**
 * Расшифровка предупреждений бренда цифрами — для подсказки рядом с предупреждением (редактор версии и карточка).
 * Правила те же, что у сервера (versions.ts): пороги и включатели — из настроек «Сравнение с прошлым годом».
 */
export function explainHighlights(
  t: { investment: number; turnover: number }, p: import('./types').PriorView | null,
  th: import('./types').Thresholds, year: string,
): { code: string; label: string; detail: string }[] {
  if (!t.investment && !t.turnover) return [];
  const y = year || tt('прошлого периода');
  if (!p) return [{ code: 'NO_PRIOR', label: HIGHLIGHT.NO_PRIOR!.label, detail: tt('По бренду в сети нет данных {y} в разделе «Данные прошлого года» — сравнить не с чем.', { y: y }) }];
  const out: { code: string; label: string; detail: string }[] = [];
  if (th.investment_growth_on && p.fact_investment && t.investment > p.fact_investment * (1 + th.investment_growth_pct / 100)) {
    const d = ((t.investment - p.fact_investment) / p.fact_investment) * 100;
    out.push({ code: 'INVESTMENT_GROWTH', label: HIGHLIGHT.INVESTMENT_GROWTH!.label,
      detail: tt('Инвестиции {p0} — {p1} к факту {y} ({p2}). Предупреждение — при росте больше {p3} %.', { p0: fmtShort(t.investment), p1: fmtDelta(d), y: y, p2: fmtShort(p.fact_investment), p3: nf0.format(th.investment_growth_pct) }) });
  }
  // Без оборота ROI не считается: ноль оборота значит «не введён», а не «ROI упал».
  const r = t.investment > 0 && t.turnover > 0 ? t.turnover / t.investment : null;
  if (th.roi_below_prior && r !== null && p.fact_roi !== null && r < p.fact_roi * (1 - th.roi_drop_pct / 100)) {
    out.push({ code: 'ROI_BELOW_PRIOR', label: HIGHLIGHT.ROI_BELOW_PRIOR!.label,
      detail: tt('ROI {p0} против {p1} в {y}. Предупреждение — {p2}.', { p0: fmtRoi(r), p1: fmtRoi(p.fact_roi), y: y, p2: th.roi_drop_pct ? tt('при снижении больше {p0} %', { p0: nf0.format(th.roi_drop_pct) }) : tt('при любом снижении') }) });
  }
  if (th.execution_below_on && p.execution_pct !== null && p.execution_pct < th.execution_below_pct) {
    out.push({ code: 'PRIOR_UNDERPERFORMED', label: HIGHLIGHT.PRIOR_UNDERPERFORMED!.label,
      detail: tt('План оборота {y} выполнен на {p0}. Предупреждение — ниже {p1} %.', { y: y, p0: fmtPct(p.execution_pct), p1: nf0.format(th.execution_below_pct) }) });
  }
  return out;
}
