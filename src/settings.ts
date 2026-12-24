// Настройки клиента (ТЗ §8 п. 9): пороги подсветок версии. Демо-набор хранит здесь же свою версию.

import { tt, forgetClientLocale } from './i18n.js';
import { regionCodesByName, relabelNetworkRegions } from './regions.js';
import type { Tx } from './db.js';
import { invalid } from './errors.js';
import { type Ctx, requirePermission } from './access.js';
import { type CommandResult, audit } from './commands.js';

/** Правила сравнения с прошлым годом: у каждого правила — включатель и порог. */
export interface Thresholds {
  /** Правило «рост инвестиций» включено. */
  investment_growth_on: boolean;
  /** Рост инвестиций бренда к факту прошлого периода, выше которого нужна подсветка, %. */
  investment_growth_pct: number;
  /** Правило «план прошлого года не выполнен» включено. */
  execution_below_on: boolean;
  /** Выполнение плана оборота прошлого периода ниже этого уровня подсвечивается, %. */
  execution_below_pct: number;
  /** Правило «ROI ниже прошлого» включено. */
  roi_below_prior: boolean;
  /** ROI подсвечивается, если снизился к факту прошлого периода больше чем на этот процент; 0 — при любом снижении. */
  roi_drop_pct: number;
}

// Новые включатели по умолчанию включены, порог ROI 0 % — так сохранённые ранее настройки работают как прежде.
export const DEFAULT_THRESHOLDS: Thresholds = {
  investment_growth_on: true, investment_growth_pct: 15, execution_below_on: true, execution_below_pct: 90, roi_below_prior: true, roi_drop_pct: 0,
};

type Q = Pick<Tx, 'query'>;

/**
 * Профиль предложения компании (ТЗ v0.3, решения Сергея 11.12.2026): что вводит КАМ и что показывается.
 * Один на компанию; кампания запоминает его при создании (campaign.offer_profile), поэтому смена профиля
 * не меняет начатые и закрытые кампании. Деньги хранятся всегда — от профиля не зависят маршруты, допуски, ROI и аналитика.
 */
export interface OfferProfile {
  /** Строки предложения: бренд или SKU. */
  rows: 'BRAND' | 'SKU';
  /** Объём вводится в деньгах (оборот) или в упаковках (оборот = упаковки × цена из справочника цен кампании). */
  volume: 'MONEY' | 'QTY';
  /** Инвестиции вводятся в деньгах или в % от планового оборота. */
  invest: 'MONEY' | 'PCT';
}

export const DEFAULT_OFFER_PROFILE: OfferProfile = { rows: 'BRAND', volume: 'MONEY', invest: 'MONEY' };

export function normalizeOfferProfile(v: unknown): OfferProfile {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return {
    rows: o.rows === 'SKU' ? 'SKU' : 'BRAND',
    volume: o.volume === 'QTY' ? 'QTY' : 'MONEY',
    invest: o.invest === 'PCT' ? 'PCT' : 'MONEY',
  };
}

/** «Бренд в деньгах» — прежняя модель: прежние редактор, шаблон и расчёт. */
export const isDefaultProfile = (p: OfferProfile) => p.rows === 'BRAND' && p.volume === 'MONEY' && p.invest === 'MONEY';

export async function offerProfile(q: Q, clientId: string): Promise<OfferProfile> {
  return normalizeOfferProfile((await readSettings(q, clientId)).offer_profile ?? DEFAULT_OFFER_PROFILE);
}

export async function readSettings(q: Q, clientId: string): Promise<Record<string, any>> {
  const { rows } = await q.query<{ settings: Record<string, any> }>('select settings from kam.client_setting where client_id=$1', [clientId]);
  return rows[0]?.settings ?? {};
}

export async function thresholds(q: Q, clientId: string): Promise<Thresholds> {
  return { ...DEFAULT_THRESHOLDS, ...((await readSettings(q, clientId)).thresholds ?? {}) };
}

export async function writeSetting(q: Q, clientId: string, key: string, value: unknown) {
  await q.query(
    `insert into kam.client_setting(client_id, settings) values ($1, jsonb_build_object($2::text, $3::jsonb))
     on conflict (client_id) do update set settings = kam.client_setting.settings || jsonb_build_object($2::text, $3::jsonb)`,
    [clientId, key, JSON.stringify(value)]);
}

export type Locale = 'ru' | 'en';
export const LOCALES: Locale[] = ['ru', 'en'];

/** Язык модуля компании (v0.9.0): интерфейс, письма, файлы Excel. */
export async function localeOf(q: Q, clientId: string): Promise<Locale> {
  const r = (await q.query<{ locale: Locale }>('select locale from kam.client where id=$1', [clientId])).rows[0];
  return r?.locale === 'en' ? 'en' : 'ru';
}

export async function getSettings(ctx: Ctx) {
  requirePermission(ctx, 'ADMIN');
  return { thresholds: await thresholds(ctx.db, ctx.clientId), locale: await localeOf(ctx.db, ctx.clientId), eur_rates: await eurRates(ctx.db, ctx.clientId), planning: await planningSettings(ctx.db, ctx.clientId) };
}

/**
 * Планирование (решение Сергея 24.12.2026): страница выбора сетей до переговоров. По умолчанию выключена — модуль работает как раньше;
 * выключение ничего не удаляет. Перекос — на сколько процентов доля сети в инвестициях может отличаться от её доли в обороте.
 */
export interface PlanningSettings { enabled: boolean; imbalance_pct: number }
export const DEFAULT_PLANNING: PlanningSettings = { enabled: false, imbalance_pct: 10 };
export async function planningSettings(q: Q, clientId: string): Promise<PlanningSettings> {
  return { ...DEFAULT_PLANNING, ...((await readSettings(q, clientId)).planning ?? {}) };
}
export async function savePlanning(tx: Tx, ctx: Ctx, b: Record<string, unknown>): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  if (typeof b.enabled !== 'boolean') throw invalid('enabled', tt('Укажите, включено ли планирование.'));
  const pct = b.imbalance_pct === undefined ? DEFAULT_PLANNING.imbalance_pct : b.imbalance_pct === null || b.imbalance_pct === '' ? NaN : Number(b.imbalance_pct);
  if (!Number.isFinite(pct) || pct < 1 || pct > 90) throw invalid('imbalance_pct', tt('Укажите число от 1 до 90.'));
  const before = await planningSettings(tx, ctx.clientId), planning: PlanningSettings = { enabled: b.enabled, imbalance_pct: Math.round(pct * 10) / 10 };
  await writeSetting(tx, ctx.clientId, 'planning', planning);
  await audit(tx, ctx, { entityType: 'settings', action: 'UPDATE', before: { planning: before }, after: { planning } });
  return { status: 200, body: { planning } };
}

/** Язык меняет администратор компании; сотрудники видят его после обновления страницы. */
export async function saveLocale(tx: Tx, ctx: Ctx, b: Record<string, unknown>): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  if (!LOCALES.includes(b.locale as Locale)) throw invalid('locale', tt('Выберите язык: русский или английский.'));
  const before = await localeOf(tx, ctx.clientId);
  const regionsBefore = await regionCodesByName(tx, ctx.clientId);
  await tx.query('update kam.client set locale=$2 where id=$1', [ctx.clientId, b.locale]);
  // Регионы сетей — на языке компании (v0.10.0): переводятся по коду.
  await relabelNetworkRegions(tx, ctx.clientId, regionsBefore);
  forgetClientLocale(ctx.clientId);
  await audit(tx, ctx, { entityType: 'settings', action: 'UPDATE', before: { locale: before }, after: { locale: b.locale } });
  return { status: 200, body: { locale: b.locale } };
}

/**
 * Бюджетный курс евро по годам (v0.10.0, решение Сергея 19.12.2026, вариант «Б»): условия с сетями ведутся в валюте
 * компании, а суммы и итоги можно смотреть ещё и в евро — для головного офиса. Курс — единиц валюты компании за 1 €;
 * сумма кампании пересчитывается по курсу года начала периода условий, аналитика — по курсу выбранного года.
 * Курс задаёт администратор компании; суммы в базе не меняются.
 */
export type EurRates = Record<string, number>;

export async function eurRates(q: Q, clientId: string): Promise<EurRates> {
  const v = (await readSettings(q, clientId)).eur_rates;
  const out: EurRates = {};
  if (v && typeof v === 'object') for (const [y, r] of Object.entries(v)) if (/^\d{4}$/.test(y) && Number(r) > 0) out[y] = Number(r);
  return out;
}

export async function saveEurRates(tx: Tx, ctx: Ctx, b: Record<string, unknown>): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  const cur = (await tx.query<{ currency: string }>('select currency from kam.client where id=$1', [ctx.clientId])).rows[0]?.currency;
  if (cur === 'EUR') throw invalid('rates', tt('Компания ведёт суммы в евро — бюджетный курс не нужен.'));
  const given = b.rates;
  if (!given || typeof given !== 'object' || Array.isArray(given)) throw invalid('rates', tt('Укажите курсы по годам.'));
  const rates: EurRates = {};
  for (const [y, raw] of Object.entries(given as Record<string, unknown>)) {
    if (!/^\d{4}$/.test(y) || Number(y) < 2000 || Number(y) > 2100) throw invalid(`rates.${y}`, tt('Год курса: четыре цифры, от 2000 до 2100.'));
    if (raw === null || raw === '') continue;
    const v = Number(raw);
    if (!Number.isFinite(v) || v <= 0 || v > 1_000_000) throw invalid(`rates.${y}`, tt('Курс на {year}: число больше нуля — сколько единиц валюты компании за 1 €.', { year: y }));
    rates[y] = Math.round(v * 10000) / 10000;
  }
  if (Object.keys(rates).length > 30) throw invalid('rates', tt('Не больше 30 лет.'));
  const before = await eurRates(tx, ctx.clientId);
  await writeSetting(tx, ctx.clientId, 'eur_rates', rates);
  await audit(tx, ctx, { entityType: 'settings', action: 'UPDATE', before: { eur_rates: before }, after: { eur_rates: rates } });
  return { status: 200, body: { rates } };
}

export async function saveThresholds(tx: Tx, ctx: Ctx, b: Record<string, unknown>): Promise<CommandResult> {
  requirePermission(ctx, 'ADMIN');
  const num = (k: keyof Thresholds, max: number, fallback?: number) => {
    if (b[k] === undefined && fallback !== undefined) return fallback;
    const v = Number(b[k]);
    if (!Number.isFinite(v) || v < 0 || v > max) throw invalid(k, tt('Укажите число от 0 до {max}.', { max: max }));
    return Math.round(v * 10) / 10;
  };
  // Включатель, не переданный в запросе, считается включённым: старые клиенты присылают только пороги.
  const on = (k: keyof Thresholds) => b[k] !== false;
  const t: Thresholds = {
    investment_growth_on: on('investment_growth_on'), investment_growth_pct: num('investment_growth_pct', 1000),
    execution_below_on: on('execution_below_on'), execution_below_pct: num('execution_below_pct', 200),
    roi_below_prior: Boolean(b.roi_below_prior), roi_drop_pct: num('roi_drop_pct', 100, 0),
  };
  const before = await thresholds(tx, ctx.clientId);
  await writeSetting(tx, ctx.clientId, 'thresholds', t);
  await audit(tx, ctx, { entityType: 'settings', action: 'UPDATE', before, after: t });
  return { status: 200, body: { thresholds: t } };
}
