// Общее для «Планирования» и «О сети»: типы ответа сервера, подписи и пояснения сигналов.
import { intlLocale, tt } from './i18n';

export interface PlanItem {
  network_id: string; name: string; group_name: string | null; owner: { id: string; name: string } | null;
  investment: number; turnover: number; roi: number | null; execution_pct: number | null; share_turnover_pct: number | null; share_investment_pct: number | null;
  growth_pct: number | null; invest_growth_pct: number | null; increment: number | null; signals: string[]; gaps: string[];
  market_share_pct: number | null; pharmacies: number | null; strong: string[]; market_scope_pct: number | null; turnover_scope_pct: number | null;
  campaigns: { id: string; number: number; title: string; stage: string; goal: string | null; investment: number | null }[];
}
export interface Planning {
  year: number; base_year: number; quarters: number[]; compare_quarters: number[]; imbalance_pct: number; execution_pct: number | null; market: { year: number; source: string | null } | null; items: PlanItem[];
  totals: { networks: number; turnover: number; investment: number; roi: number | null; without_campaign: number; attention: number };
}
export interface Gap { brand_id: string; brand: string; kind: 'ABSENT' | 'LOW'; mix_pct: number; peer_mix_pct: number; carriers_pct: number }
export interface MarketPassport {
  year: number; source: string | null; pharmacies: number | null; share_pct: number | null; note: string | null;
  categories: { category: string; share_pct: number; strong: boolean; brands: { brand_id: string; brand: string; mix_pct: number | null }[] }[];
}
export interface Profile {
  market: MarketPassport | null; limited?: boolean; network: { id: string; name: string; group_name: string | null }; year: number; base_year: number;
  years: { year: number; quarters: number[]; compare_quarters: number[]; investment: number; turnover: number; roi: number | null; execution_pct: number | null; growth_pct: number | null; invest_growth_pct: number | null; increment: number | null }[];
  portfolio: { brand_id: string; brand: string; investment: number; turnover: number; roi: number | null; execution_pct: number | null; mix_pct: number | null; peer_mix_pct: number | null; low: boolean }[];
  gaps: Gap[]; peers: 'GROUP' | 'ALL' | null;
}

export const SIGNAL: Record<string, { label: string; tone: string }> = {
  NO_DATA: { label: tt('Нет истории'), tone: 'gray' }, EXECUTION: { label: tt('План не выполнен'), tone: 'red' }, OVERPAID: { label: tt('Инвестиций больше, чем отдачи'), tone: 'amber' },
  NO_RETURN: { label: tt('Вложили больше — оборот не вырос'), tone: 'amber' }, UNDERWEIGHT: { label: tt('Потенциал роста'), tone: 'purple' }, GAPS: { label: tt('Пробелы в портфеле'), tone: 'purple' },
  EFFICIENT: { label: tt('Высокая отдача'), tone: 'green' }, BALANCED: { label: tt('В балансе'), tone: 'gray' },
};
/** Предложенная цель — по главному поводу; КАМ может поменять её или убрать. */
export const suggestedGoal = (signals: string[]) => (signals.includes('EXECUTION') ? 'RECOVER' : signals.includes('GAPS') ? 'NEW_BRAND' : signals.includes('UNDERWEIGHT') || signals.includes('EFFICIENT') ? 'GROW' : null);

const nf = new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 1 });
export const pctText = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${nf.format(v)}\u00a0%`);
export const fmtInt = (v: number | null | undefined) => (v === null || v === undefined ? '—' : nf.format(v));
export const signed = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v > 0 ? '+' : ''}${nf.format(v)}\u00a0%`);
export const incText = (v: number | null | undefined) => (v === null || v === undefined ? '—' : nf.format(v));
/** «I–III кв.» — если за год загружены не все кварталы. */
export function quartersText(q: number[]): string {
  if (!q.length || q.length === 4) return '';
  const R = ['I', 'II', 'III', 'IV'];
  return tt('{p0} кв.', { p0: q.map((x) => R[x - 1]).join(', ') });
}
