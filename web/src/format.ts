import { cur } from './store';
export const STAGES = ['NEGOTIATION', 'APPROVAL', 'APPROVED', 'CONFIRMED', 'FINAL'] as const;
export const STAGE_LABEL: Record<string, string> = {
  PREPARATION: 'Подготовка', NEGOTIATION: 'Переговоры с сетью', APPROVAL: 'Внутреннее согласование', APPROVED: 'Согласовано внутри',
  CONFIRMED: 'Подтверждено сетью', FINAL: 'Финальные условия', CANCELLED: 'Отменена', CLOSED: 'Завершена',
};
export const STAGE_SHORT: Record<string, string> = {
  PREPARATION: 'Подготовка', NEGOTIATION: 'Переговоры', APPROVAL: 'Согласование', APPROVED: 'Согласовано', CONFIRMED: 'Подтверждено', FINAL: 'Финал', CANCELLED: 'Отменена', CLOSED: 'Завершена',
};
export const STAGE_TONE: Record<string, string> = {
  PREPARATION: 'gray', NEGOTIATION: 'purple', APPROVAL: 'amber', APPROVED: 'green', CONFIRMED: 'green', FINAL: 'green', CANCELLED: 'red', CLOSED: '',
};
export const SPLIT_LABEL: Record<string, string> = { MONTH: 'По месяцам', QUARTER: 'По кварталам', FOUR_MONTHS: 'По четыре месяца', HALF_YEAR: 'По полугодиям', WHOLE: 'Весь период' };
export const PERMISSION_LABEL: Record<string, string> = {
  CAMPAIGN_EDIT: 'Вести кампании', CAMPAIGN_EDIT_SUBORDINATES: 'Вести кампании подчинённых', APPROVE: 'Согласовывать', ANALYTICS: 'Смотреть аналитику', ADMIN: 'Администрировать',
};
export const PERMISSION_HINT: Record<string, string> = {
  CAMPAIGN_EDIT: 'Создавать кампании, загружать документы и версии, отправлять на согласование.',
  CAMPAIGN_EDIT_SUBORDINATES: 'То же за сотрудников ниже по оргструктуре.',
  APPROVE: 'Быть согласующим на шаге маршрута согласования.',
  ANALYTICS: 'Экран «Аналитика» в своей области видимости.',
  ADMIN: 'Пользователи, роли, оргструктура, сети, бренды, маршруты и настройки.',
};
export const SCOPE_LABEL: Record<string, string> = { OWN: 'Свои сети', SUBORDINATES: 'Сети подчинённых', ALL: 'Все сети', BRANDS: 'Свои бренды' };
export const SCOPE_HINT: Record<string, string> = {
  OWN: 'Кампании сетей, за которыми закреплён сотрудник.',
  SUBORDINATES: 'Свои сети и сети всех сотрудников ниже по оргструктуре.',
  ALL: 'Все кампании компании.',
  BRANDS: 'Все кампании; суммы видны по назначенным сотруднику брендам, остальные бренды — одной строкой «Прочие бренды».',
};

export const fmtDate = (iso: string | null | undefined) => (iso ? new Date(iso.length === 10 ? iso + 'T00:00:00' : iso).toLocaleDateString('ru-RU') : '—');
export const fmtTime = (iso: string) => new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
export const fmtPeriod = (a: string, b: string) => `${fmtDate(a)} – ${fmtDate(b)}`;
export const campaignNo = (n: number) => `К-${String(n).padStart(4, '0')}`;
export const initials = (name: string) => {
  const n = name.trim().split(/\s+/).filter(Boolean);
  return ((n[0]?.[0] ?? '') + (n[1]?.[0] ?? '')).toUpperCase() || '?';
};
export const plural = (n: number, one: string, few: string, many: string) => {
  const m10 = n % 10, m100 = n % 100;
  return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many;
};

// Суммы: в таблицах — тыс. ₽ без лишних знаков, в карточках — сокращённо (млн / тыс.), в подсказках — полностью.
const nf0 = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Копейки — только если они есть: 24 950 000 ₽, но 200 000,50 ₽.
export const fmtRub = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${(Math.round(v * 100) % 100 === 0 ? nf0 : nf2).format(v)} ${cur.value.sign}`);
export const fmtShort = (v: number | null | undefined) => {
  if (v === null || v === undefined) return '—';
  const a = Math.abs(v);
  if (a >= 1e9) return `${nf1.format(v / 1e9)} млрд ${cur.value.sign}`;
  if (a >= 1e6) return `${nf1.format(v / 1e6)} млн ${cur.value.sign}`;
  if (a >= 1e3) return `${nf0.format(v / 1e3)} тыс. ${cur.value.sign}`;
  return `${nf0.format(v)} ${cur.value.sign}`;
};
export const fmtThousands = (v: number | null | undefined) => (v === null || v === undefined ? '—' : nf0.format(v / 1000));
export const fmtRoi = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${nf1.format(v)}×`);
export const fmtPct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${nf1.format(v)} %`);
export const deltaPct = (cur: number, base: number | null | undefined) => (base ? ((cur - base) / base) * 100 : null);
export const fmtDelta = (v: number | null) => (v === null ? '' : `${v > 0 ? '+' : ''}${nf1.format(v)} %`);
export const fmtSize = (b: number) => (b >= 1048576 ? `${nf1.format(b / 1048576)} МБ` : `${nf0.format(Math.max(1, b / 1024))} КБ`);

export const HIGHLIGHT: Record<string, { label: string; short: string; tone: string; hint: string }> = {
  INVESTMENT_GROWTH: { label: 'Рост инвестиций', short: 'Рост инв.', tone: 'amber', hint: 'Инвестиции выше факта прошлого периода больше порога из настроек.' },
  INVESTMENT_NEW: { label: 'Новые инвестиции', short: 'Новые инв.', tone: 'amber', hint: 'В прошлом периоде фактических инвестиций по бренду не было.' },
  ROI_BELOW_PRIOR: { label: 'ROI ниже прошлого', short: 'ROI ↓', tone: 'amber', hint: 'Оборот на единицу инвестиций снизился к факту прошлого периода больше порога из настроек.' },
  PRIOR_UNDERPERFORMED: { label: 'План прошлого не выполнен', short: 'План не вып.', tone: 'red', hint: 'Выполнение плана оборота прошлого периода ниже порога.' },
  NO_PRIOR: { label: 'Нет прошлого периода', short: 'Нет факта', tone: 'gray', hint: 'По бренду в сети нет плана и факта прошлого периода.' },
};

export const DOC_KIND: Record<string, string> = {
  OUR_OFFER: 'Наше предложение', NETWORK_OFFER: 'Встречное предложение сети', MEETING_MINUTES: 'Протокол встречи', CALCULATION: 'Расчёт',
  NETWORK_CONFIRMATION: 'Подтверждение сети', SIGNED_CONTRACT: 'Подписанный договор', FINAL_TERMS: 'Финальные условия', CONTRACT_FILE: 'Файл для договора', OTHER: 'Прочее',
};

/**
 * Число в поле ввода — всегда с разделителями разрядов (решение Сергея 07.12.2026): «10 000 000», «1 234,5».
 * Оставляет цифры и одну десятичную запятую (точка тоже считается запятой), группирует целую часть неразрывными пробелами.
 */
export function groupNumberText(raw: string, decimals = 2): string {
  const s = raw.replace(/[^\d,.]/g, '').replace(/\./g, ',');
  const i = s.indexOf(',');
  let int = (i < 0 ? s : s.slice(0, i)).replace(/\D/g, '').replace(/^0+(?=\d)/, '');
  const frac = i < 0 || decimals === 0 ? null : s.slice(i + 1).replace(/\D/g, '').slice(0, decimals);
  if (int === '' && frac !== null) int = '0';
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return frac === null ? grouped : `${grouped},${frac}`;
}
/** Число из текста поля: пробелы любые, запятая — десятичная. Пустое — null. */
export function parseNumberText(text: string): number | null {
  const t = text.replace(/\s/g, '').replace(',', '.');
  if (t === '' || t === '.') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
/** Текст поля для числа из данных. */
export const numberToText = (v: number | null | undefined, decimals = 2) =>
  v === null || v === undefined || Number.isNaN(v) ? '' : groupNumberText(String(Number(v.toFixed(decimals))).replace('.', ','), decimals);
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
  const y = year || 'прошлого периода';
  if (!p) return [{ code: 'NO_PRIOR', label: HIGHLIGHT.NO_PRIOR!.label, detail: `По бренду в сети нет данных ${y} в разделе «Данные прошлого года» — сравнить не с чем.` }];
  const out: { code: string; label: string; detail: string }[] = [];
  if (th.investment_growth_on && p.fact_investment && t.investment > p.fact_investment * (1 + th.investment_growth_pct / 100)) {
    const d = ((t.investment - p.fact_investment) / p.fact_investment) * 100;
    out.push({ code: 'INVESTMENT_GROWTH', label: HIGHLIGHT.INVESTMENT_GROWTH!.label,
      detail: `Инвестиции ${fmtShort(t.investment)} — ${fmtDelta(d)} к факту ${y} (${fmtShort(p.fact_investment)}). Предупреждение — при росте больше ${nf0.format(th.investment_growth_pct)} %.` });
  }
  const r = t.investment > 0 ? t.turnover / t.investment : null;
  if (th.roi_below_prior && r !== null && p.fact_roi !== null && r < p.fact_roi * (1 - th.roi_drop_pct / 100)) {
    out.push({ code: 'ROI_BELOW_PRIOR', label: HIGHLIGHT.ROI_BELOW_PRIOR!.label,
      detail: `ROI ${fmtRoi(r)} против ${fmtRoi(p.fact_roi)} в ${y}. Предупреждение — ${th.roi_drop_pct ? `при снижении больше ${nf0.format(th.roi_drop_pct)} %` : 'при любом снижении'}.` });
  }
  if (th.execution_below_on && p.execution_pct !== null && p.execution_pct < th.execution_below_pct) {
    out.push({ code: 'PRIOR_UNDERPERFORMED', label: HIGHLIGHT.PRIOR_UNDERPERFORMED!.label,
      detail: `План оборота ${y} выполнен на ${fmtPct(p.execution_pct)}. Предупреждение — ниже ${nf0.format(th.execution_below_pct)} %.` });
  }
  return out;
}
