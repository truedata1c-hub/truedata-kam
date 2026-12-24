// Состояние приложения: пользователь, выбранный клиент, маршрут (по hash), справочники, встроенный режим.

import { computed, onMounted, onUnmounted, reactive, watch } from 'vue';
import { api } from './api';
import { locale, setLocale, tt } from './i18n';

export interface Company {
  id: string; code: string; name: string; display_name: string; roles: string[]; permissions: string[]; scopes: string[];
  /** Кого пользователь замещает сегодня (ТЗ §9.5). */
  covering?: { user_id: string; name: string; to: string }[];
  /** Кто замещает самого пользователя сегодня (решение Сергея 11.12.2026): плашка в портфеле, строки в карточке и «Согласовании». */
  covered_by?: { id: string; deputy_id: string; name: string; to: string }[];
  country: 'RU' | 'KZ' | 'UA'; currency: 'RUB' | 'KZT' | 'UAH' | 'EUR' | 'USD'; tax_id_label: string; demo: boolean; login_mode: 'PLATFORM' | 'PLATFORM_AND_PASSWORD';
  /** Язык модуля компании (v0.9.0). */
  locale?: 'ru' | 'en';
}
export interface Brand { code: 'TRUEDATA' | 'OMNI'; company: string; product: string; title: string; logo: string; mark: string; embed_origins?: string[] }
export interface Me { user_id: string; email: string; display_name: string; must_change_password: boolean; via: 'PASSWORD' | 'SSO'; platform_admin: boolean; brand: Brand['code']; companies: Company[];
  /** Администратор, работающий «от имени» этого сотрудника в демо-компании; null — своя учётная запись. */
  impersonator: { user_id: string; display_name: string } | null }
export interface RefNetwork { id: string; name: string; regions: string[]; group_id: string | null; legal_entities: number }
export interface Reference {
  /** Регионы страны компании — справочник для аптечных сетей (названия как в MDM). */
  regions: string[];
  time_zone: string;
  /** Бюджетный курс евро по годам: единиц валюты компании за 1 € (v0.10.0). */
  eur_rates?: Record<string, number>;
  /** «Планирование» включено в компании и доступно роли (24.12.2026). */
  planning?: boolean;
  networks: RefNetwork[]; groups: { id: string; name: string }[];
  types: { id: string; name: string; period_split: string; control_days: number; link_mode?: string }[];
  brands: { id: string; name: string }[]; owners: { id: string; name: string }[];
  assignable: { id: string; name: string; network_ids: string[] }[];
}

export type Page = 'companies' | 'portfolio' | 'campaign' | 'planning' | 'decisions' | 'analytics' | 'users' | 'roles' | 'networks' | 'brands' | 'types' | 'routes' | 'substitutions' | 'prior' | 'prices' | 'settings' | 'audit';
const ADMIN_PAGES = ['users', 'roles', 'networks', 'brands', 'types', 'routes', 'substitutions', 'prior', 'prices', 'settings', 'audit'];

const params = new URLSearchParams(location.search);
export const embedded = params.get('embed') === '1';

export const state = reactive({
  me: null as Me | null,
  companyId: null as string | null,
  page: 'portfolio' as Page,
  campaignId: null as string | null,
  ref: null as Reference | null,
  pendingDecisions: 0,
  /** Куда смотреть после перехода из уведомления: место в карточке кампании, которое подсвечивается (seq — новый переход к тому же месту). */
  focus: null as { campaignId: string; target: string; seq: number } | null,
  /** Бренд адреса (§13.3.1): логотип и названия; до входа — из /brand. */
  brand: { code: 'TRUEDATA', company: 'TrueData', product: 'PharmaCheck', title: tt('PharmaCheck · Переговоры'), logo: '/truedata-logo.png', mark: '/favicon.png' } as Brand,
});

export const company = computed(() => state.me?.companies.find((c) => c.id === state.companyId) ?? null);
export const can = (p: string) => Boolean(company.value?.permissions.includes(p));
export const isAdmin = computed(() => can('ADMIN'));
/** Замещение сотрудника на сегодня: пользователь ведёт его кампании. */
/** Кто замещает пользователя сегодня: «Ольга Морозова до 18.12.2026» (одно или несколько замещений). */
export const coveredBy = () => company.value?.covered_by ?? [];
export const coveringOf = (userId: string | null | undefined) => (userId ? company.value?.covering?.find((x) => x.user_id === userId) ?? null : null);
export const base = () => `/clients/${state.companyId}`;
const SIGNS = { RUB: '₽', KZT: '₸', UAH: '₴', EUR: '€', USD: '$' } as const;

/**
 * Показ сумм в евро по бюджетному курсу (v0.10.0, решение Сергея 19.12.2026, вариант «Б»). Условия ведутся в валюте
 * компании; переключатель в шапке показывает суммы и итоги в евро — по курсу года (года начала периода условий
 * кампании, выбранного года аналитики). Редакторы и настройки всегда в валюте компании (hold). Выбор — на устройстве.
 */
export const money = reactive({ eur: false, hold: 0, year: null as number | null, owner: 0 });
const eurKey = () => `kam.eur.${state.companyId}`;
export const eurAvailable = computed(() => company.value?.currency !== 'EUR' && Object.keys(state.ref?.eur_rates ?? {}).length > 0);
export function setEur(on: boolean) {
  money.eur = on;
  try { localStorage.setItem(eurKey(), on ? '1' : '0'); } catch { /* хранилище недоступно — выбор до перезагрузки */ }
}
export function restoreEur() {
  try { money.eur = localStorage.getItem(eurKey()) === '1'; } catch { money.eur = false; }
}
/**
 * Год курса для страницы (кампания, аналитика). Новая страница выставляет год раньше, чем прежняя закрывается, поэтому
 * при закрытии сбрасывается только свой год — иначе переход «кампания → аналитика» затирал бы год аналитики.
 */
let moneySeq = 0;
export function useMoneyYear(get: () => number | null) {
  const id = ++moneySeq;
  watch(get, (y) => { money.year = y; money.owner = id; }, { immediate: true });
  onUnmounted(() => { if (money.owner === id) { money.year = null; money.owner = 0; } });
}
/** Редакторы и настройки сумм — всегда в валюте компании: на время их показа евро не применяется. */
export function useLocalMoney() {
  onMounted(() => { money.hold++; });
  onUnmounted(() => { money.hold = Math.max(0, money.hold - 1); });
}
/** Курс года или null, если показ в евро выключен, не задан курс или суммы и так в евро. */
export function eurRate(year?: number | null): number | null {
  if (!money.eur || money.hold > 0 || !eurAvailable.value) return null;
  const y = year ?? money.year;
  return y ? state.ref?.eur_rates?.[String(y)] ?? null : null;
}
/** Сумма для показа: в евро по курсу года, иначе в валюте компании. */
export function shown(v: number, year?: number | null): { v: number; sign: string } {
  const r = eurRate(year);
  return r ? { v: v / r, sign: '€' } : { v, sign: SIGNS[company.value?.currency ?? 'RUB'] };
}

/** Валюта и код юрлиц текущей компании (§13.3), название продукта — по бренду адреса. */
export const cur = computed(() => ({
  sign: eurRate() ? '€' : SIGNS[company.value?.currency ?? 'RUB'],
  /** Знак валюты компании — для ввода сумм. */
  local: SIGNS[company.value?.currency ?? 'RUB'],
  tax: tt(company.value?.tax_id_label ?? 'ИНН'),
  product: state.brand.product,
}));

/** Полная перезагрузка по адресу: смена учётной записи не должна оставить в памяти данные прежней. */
export function reloadTo(url: string) {
  const u = new URL(url, location.href);
  if (u.pathname + u.search === location.pathname + location.search) { location.hash = u.hash; location.reload(); }
  else location.href = u.href;
}

export async function loadBrand() {
  try { state.brand = await api.get<Brand>('/brand'); } catch { /* бренд по умолчанию */ }
  // Название продукта приходит с сервера по-русски («DataTrade · Переговоры») — переводится здесь.
  state.brand = { ...state.brand, title: tt(state.brand.title) };
  const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (icon) icon.href = state.brand.mark;
  document.title = state.brand.title;
}

export async function loadMe(preferredCompany?: string | null) {
  state.me = await api.get<Me>('/me');
  const wanted = preferredCompany ?? params.get('client') ?? readStored();
  state.companyId = state.me.companies.find((c) => c.id === wanted)?.id ?? state.me.companies[0]?.id ?? null;
  // Язык компании: если он не тот, с которым открылась страница, — перезагрузка (меню и страницы на нужном языке).
  applyLocale(company.value?.locale);
}
/**
 * Язык другой компании или новый язык своей: страница перезагружается — тексты, вычисленные при создании
 * страниц и меню, не должны остаться на прежнем языке.
 */
export function applyLocale(next: 'ru' | 'en' | undefined) {
  const l = next === 'en' ? 'en' : 'ru';
  if (l === locale.value) return false;
  setLocale(l);
  location.reload();
  return true;
}
/** Обновить сведения о пользователе без смены компании (например, после назначения замещения). */
export async function refreshMe() {
  try { state.me = await api.get<Me>('/me'); } catch { return; /* останутся прежние */ }
  applyLocale(company.value?.locale);
}
export async function loadRef() {
  if (state.companyId) { state.ref = await api.get<Reference>(`${base()}/reference`); restoreEur(); }
}
export function selectCompany(id: string) {
  state.companyId = id;
  try { localStorage.setItem('kam.company', id); } catch { /* удобство */ }
  applyLocale(company.value?.locale);
}
function readStored() { try { return localStorage.getItem('kam.company'); } catch { return null; } }

// Маршрут в hash: #/portfolio, #/campaign/<id>, #/admin/users …
export function readRoute() {
  const h = location.hash.replace(/^#\/?/, '');
  const [a, b] = h.split('/');
  if (a === 'campaign' && b) { state.page = 'campaign'; state.campaignId = b; return; }
  if (a === 'admin' && b && ADMIN_PAGES.includes(b)) { state.page = b as Page; return; }
  if (a === 'decisions' || a === 'analytics' || a === 'planning') { state.page = a; return; }
  if (a === 'truedata' && b === 'companies') { state.page = 'companies'; return; }
  state.page = 'portfolio';
}
/** Открыть кампанию и показать место, к которому относится событие (из уведомления). */
export function goFocus(campaignId: string, target: string) {
  state.focus = { campaignId, target, seq: Date.now() };
  go('campaign', campaignId);
}
export function go(page: Page, id?: string) {
  const hash = page === 'campaign' ? `#/campaign/${id}` : page === 'companies' ? '#/truedata/companies' : ADMIN_PAGES.includes(page) ? `#/admin/${page}` : `#/${page}`;
  if (location.hash !== hash) location.hash = hash;
  else readRoute();
}

/**
 * Адреса платформы для сообщений встроенного модуля: разрешённые FRAME_ANCESTORS, а для шаблонов вида
 * https://*.truedata.tech — адрес родительского окна, если он подходит под шаблон. Сообщения не уходят на '*'.
 */
function parentOrigins(): string[] {
  if (!embedded || window.parent === window) return [];
  const list = state.brand.embed_origins ?? [];
  // Свой адрес: встраивание с того же адреса разрешено (frame-ancestors 'self'), например страницей /demo-platform.
  const out = [location.origin, ...list.filter((o) => !o.includes('*'))];
  const wild = list.filter((o) => o.includes('*')).map((o) => new RegExp(`^${o.replace(/\./g, '\\.').replace(/\*/g, '[a-z0-9-]+')}$`, 'i'));
  const ancestor = (location as Location & { ancestorOrigins?: DOMStringList }).ancestorOrigins?.[0];
  let referrer = '';
  try { referrer = document.referrer ? new URL(document.referrer).origin : ''; } catch { /* нет адреса */ }
  for (const o of [ancestor, referrer]) if (o && wild.some((r) => r.test(o))) out.push(o);
  return [...new Set(out)];
}

/** Сообщение платформе: браузер доставит его, только если адрес родительского окна совпадает с разрешённым. */
function toParent(message: Record<string, unknown>) {
  for (const o of parentOrigins()) window.parent.postMessage(message, o);
}

/**
 * Переход на страницу основной системы (§6.5). Автономно — в той же вкладке. Во встроенном режиме — один механизм:
 * платформа получает kam:navigate, подтверждает приём сообщением kam:navigate:ack и открывает адрес сама.
 * Верхнее окно открывается модулем, только если подтверждения нет за секунду (платформа сообщение не обрабатывает).
 */
export function openInPlatform(url: string, extra: Record<string, unknown> = {}) {
  const targets = parentOrigins();
  if (!targets.length) { window.open(url, '_top'); return; }
  let acked = false;
  const onAck = (e: MessageEvent) => {
    if (e.source !== window.parent || !targets.includes(e.origin) || (e.data as { type?: string } | null)?.type !== 'kam:navigate:ack') return;
    acked = true;
    window.removeEventListener('message', onAck);
  };
  window.addEventListener('message', onAck);
  toParent({ type: 'kam:navigate', url, ...extra });
  setTimeout(() => { window.removeEventListener('message', onAck); if (!acked) window.open(url, '_top'); }, 1000);
}

/** Во встроенном режиме сообщаем платформе заголовок страницы для хлебных крошек. */
export function announceTitle(title: string) {
  document.title = title ? tt('{title} · Переговоры', { title: title }) : state.brand.title;
  toParent({ type: 'kam:title', title });
}

/** Число шагов, ждущих решения пользователя (значок у «Согласование»). */
export async function refreshPending() {
  if (!state.companyId) return;
  try { state.pendingDecisions = (await api.get<{ pending: number }>(`${base()}/my-decisions/count`)).pending; } catch { /* значок не критичен */ }
}

/**
 * Рабочие фильтры (портфель) живут в пределах сеанса: при входе, выходе и смене пользователя — к умолчанию,
 * иначе утром после входа КАМ видит вчерашний отбор и «всё пропало» (решение Сергея 09.12.2026).
 */
export function resetWorkFilters() {
  try { sessionStorage.removeItem('kam.portfolio'); } catch { /* хранилище недоступно — фильтры и так по умолчанию */ }
}
