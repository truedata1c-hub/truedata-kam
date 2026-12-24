// Раздел «TrueData → Компании» (ТЗ §13): администратор TrueData заводит компании, их первых администраторов,
// наполняет и сбрасывает демо-данные. Данные компаний он не видит, пока ему не выдана роль в компании.
// Все действия пишутся в общий журнал стенда (platform_event).

import { forgetClientLocale, tt, withLocale } from './i18n.js';
import { createHash, randomUUID } from 'node:crypto';
import type { Db, Tx } from './db.js';
import { forgetClientZone, withTx } from './db.js';
import { ApiError, invalid, notFound, required } from './errors.js';
import type { Principal } from './auth.js';
import { hashPassword, temporaryPassword } from './auth.js';
import { isUuid, stableStringify, withoutSecrets, type CommandResult } from './commands.js';
import { BRAND_CODES, type BrandCode } from './brand.js';
import { applyStarter } from './starter.js';
import { fillDemo, KEY_ROLE_NAMES, KEY_ROLES, resetDemoData, shiftDemoDates, type KeyRole } from './demo.js';
import { DEFAULT_ZONE, TIME_ZONES, todayIso } from './time.js';
import { regionCodesByName, relabelNetworkRegions } from './regions.js';
import { normalizeOfferProfile, offerProfile, writeSetting, type OfferProfile } from './settings.js';

export type Country = 'RU' | 'KZ' | 'UA';
export const COUNTRIES: Country[] = ['RU', 'KZ', 'UA'];
export type Currency = 'RUB' | 'KZT' | 'UAH' | 'EUR' | 'USD';
export const CURRENCIES: Currency[] = ['RUB', 'KZT', 'UAH', 'EUR', 'USD'];
export const DEFAULT_CURRENCY: Record<Country, Currency> = { RU: 'RUB', KZ: 'KZT', UA: 'UAH' };
export type LoginMode = 'PLATFORM' | 'PLATFORM_AND_PASSWORD';
const LOGIN_MODES: LoginMode[] = ['PLATFORM', 'PLATFORM_AND_PASSWORD'];

/** Контрольное число ИНН (10 или 12 цифр) по правилам ФНС. */
export function innValid(inn: string): boolean {
  if (!/^\d{10}$|^\d{12}$/.test(inn)) return false;
  const d = [...inn].map(Number);
  const sum = (w: number[], at: number) => (w.reduce((a, k, i) => a + k * d[i]!, 0) % 11) % 10 === d[at];
  if (inn.length === 10) return sum([2, 4, 10, 3, 5, 9, 4, 6, 8], 9);
  return sum([7, 2, 4, 10, 3, 5, 9, 4, 6, 8], 10) && sum([3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8], 11);
}

/** Контрольный разряд БИН/ИИН Республики Казахстан (12 цифр). */
export function binValid(bin: string): boolean {
  if (!/^\d{12}$/.test(bin)) return false;
  const d = [...bin].map(Number);
  const calc = (w: number[]) => w.reduce((a, k, i) => a + k * d[i]!, 0) % 11;
  let c = calc([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  if (c === 10) c = calc([3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2]);
  return c !== 10 && c === d[11];
}

/**
 * Код ЄДРПОУ юрлица Украины (8 цифр). Контрольная цифра — остаток от деления на 11 взвешенной суммы первых семи цифр:
 * веса 1–7, а для кодов от 30 000 000 до 60 000 000 — 7, 1–6; при остатке 10 веса увеличиваются на 2, повторный остаток 10 — цифра 0.
 */
export function edrpouValid(code: string): boolean {
  if (!/^\d{8}$/.test(code)) return false;
  const d = [...code].map(Number);
  const n = Number(code);
  const base = n >= 30000000 && n <= 60000000 ? [7, 1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5, 6, 7];
  const calc = (w: number[]) => w.reduce((a, k, i) => a + k * d[i]!, 0) % 11;
  let c = calc(base);
  if (c === 10) c = calc(base.map((w) => w + 2)) % 10;
  return c === d[7];
}

/** РНОКПП физлица-предпринимателя Украины (ФОП, 10 цифр): контрольная цифра — (Σ dᵢ·wᵢ mod 11) mod 10, веса −1, 5, 7, 9, 4, 6, 10, 5, 7. */
export function rnokppValid(code: string): boolean {
  if (!/^\d{10}$/.test(code)) return false;
  const d = [...code].map(Number);
  const s = [-1, 5, 7, 9, 4, 6, 10, 5, 7].reduce((a, k, i) => a + k * d[i]!, 0);
  return (((s % 11) + 11) % 11) % 10 === d[9];
}

export const TAX_ID: Record<Country, { label: string; valid: (v: string) => boolean; hint: string }> = {
  RU: { get label() { return tt('ИНН'); }, valid: innValid, get hint() { return tt('ИНН должен содержать 10 или 12 цифр с верным контрольным числом.'); } },
  KZ: { get label() { return tt('БИН'); }, valid: binValid, get hint() { return tt('БИН должен содержать 12 цифр с верным контрольным разрядом.'); } },
  // Юрлица — ЄДРПОУ, аптеки-ФОП — РНОКПП (решение Сергея 19.12.2026).
  UA: { get label() { return tt('ЄДРПОУ / РНОКПП'); }, valid: (v) => edrpouValid(v) || rnokppValid(v),
    get hint() { return tt('Код ЄДРПОУ — 8 цифр, РНОКПП предпринимателя (ФОП) — 10 цифр, с верной контрольной цифрой.'); } },
};

export function requirePlatformAdmin(p: Principal | null): asserts p is Principal {
  // Раздел «не существует» для всех, кроме администратора TrueData (§13.2): 404, а не 403.
  if (!p?.platformAdmin) throw notFound();
}

const clean = (v: unknown) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');

interface CompanyFields {
  name?: string; country?: Country; currency?: Currency; seller_entity?: string; brand?: BrandCode;
  demo?: boolean; login_mode?: LoginMode; disabled?: boolean; locale?: 'ru' | 'en';
  /** Часовой пояс компании (v0.10.0): по умолчанию — по стране. */
  time_zone?: string;
  /** Структура условий (решение Сергея 14.12.2026): задаётся при создании компании, чтобы демо и первые кампании сразу шли в ней. */
  offer_rows?: OfferProfile['rows']; offer_volume?: OfferProfile['volume']; offer_invest?: OfferProfile['invest'];
}

function fields(b: Record<string, unknown>, partial: boolean): CompanyFields {
  const out: CompanyFields = {};
  const has = (k: string) => !partial || b[k] !== undefined;
  if (has('name')) {
    const name = clean(b.name);
    if (!name || name.length > 250) throw required('name', tt('Название компании: от 1 до 250 символов.'));
    out.name = name;
  }
  if (has('country')) {
    if (!COUNTRIES.includes(b.country as Country)) throw required('country', tt('Выберите страну: Россия, Казахстан или Украина.'));
    out.country = b.country as Country;
  }
  if (b.currency !== undefined || !partial) {
    const cur = b.currency ?? (out.country ? DEFAULT_CURRENCY[out.country] : undefined);
    if (!CURRENCIES.includes(cur as Currency)) throw required('currency', tt('Выберите валюту: RUB, KZT, UAH, EUR или USD.'));
    out.currency = cur as Currency;
  }
  if (has('seller_entity')) {
    const s = clean(b.seller_entity);
    if (!s || s.length > 200) throw required('seller_entity', tt('Укажите юрлицо TrueData, от которого продаём.'));
    out.seller_entity = s;
  }
  if (has('brand')) {
    if (!BRAND_CODES.includes(b.brand as BrandCode)) throw required('brand', tt('Выберите бренд публикации: TrueData или OMNI Digital.'));
    out.brand = b.brand as BrandCode;
  }
  if (b.login_mode !== undefined || !partial) {
    const m = b.login_mode ?? 'PLATFORM';
    if (!LOGIN_MODES.includes(m as LoginMode)) throw invalid('login_mode', tt('Выберите способ входа: «Только через платформу» или «Платформа и пароль».'));
    out.login_mode = m as LoginMode;
  }
  if (b.locale !== undefined || !partial) {
    const l = b.locale ?? 'ru';
    if (l !== 'ru' && l !== 'en') throw invalid('locale', tt('Выберите язык: русский или английский.'));
    out.locale = l;
  }
  if (b.time_zone !== undefined || !partial) {
    const tz = b.time_zone ?? (out.country ? DEFAULT_ZONE[out.country] : undefined);
    if (!(TIME_ZONES as readonly string[]).includes(tz as string)) throw invalid('time_zone', tt('Выберите часовой пояс из списка.'));
    out.time_zone = tz as string;
  }
  if (b.offer_rows !== undefined) {
    if (b.offer_rows !== 'BRAND' && b.offer_rows !== 'SKU') throw invalid('offer_rows', tt('Детализация предложения: бренды или SKU.'));
    out.offer_rows = b.offer_rows;
  }
  if (b.offer_volume !== undefined) {
    if (b.offer_volume !== 'MONEY' && b.offer_volume !== 'QTY') throw invalid('offer_volume', tt('Оборот считается в деньгах или в упаковках.'));
    out.offer_volume = b.offer_volume;
  }
  if (b.offer_invest !== undefined) {
    if (b.offer_invest !== 'MONEY' && b.offer_invest !== 'PCT') throw invalid('offer_invest', tt('Инвестиции: в деньгах или процент от оборота.'));
    out.offer_invest = b.offer_invest;
  }
  if (b.demo !== undefined) out.demo = b.demo === true;
  if (b.disabled !== undefined) out.disabled = b.disabled === true;
  return out;
}

const OFFER_KEYS = ['offer_rows', 'offer_volume', 'offer_invest'] as const;
const offerFlat = (p: OfferProfile) => ({ offer_rows: p.rows, offer_volume: p.volume, offer_invest: p.invest });

/**
 * Сохраняет структуру условий из карточки компании. Как и в настройках компании, действует для новых кампаний.
 * Основной справочник цен для упаковок здесь не требуется: у демо-компании его заводит наполнение, у обычной —
 * без него кампанию в упаковках не создать, модуль скажет об этом при создании кампании.
 */
async function saveOffer(tx: Tx, clientId: string, f: CompanyFields, current: OfferProfile): Promise<OfferProfile | null> {
  if (!OFFER_KEYS.some((k) => f[k] !== undefined)) return null;
  const next = normalizeOfferProfile({ rows: f.offer_rows ?? current.rows, volume: f.offer_volume ?? current.volume, invest: f.offer_invest ?? current.invest });
  if (next.volume === 'QTY' && next.rows !== 'SKU') throw invalid('offer_volume', tt('Оборот в упаковках возможен только при детализации по SKU: цены заданы для SKU, а не для бренда.'), 'QTY_NEEDS_SKU');
  await writeSetting(tx, clientId, 'offer_profile', next);
  return next;
}

export async function platformEvent(tx: Pick<Tx, 'query'>, p: Principal, requestId: string, clientId: string | null, action: string, before: unknown, after: unknown) {
  await tx.query('insert into kam.platform_event(id, client_id, action, before, after, actor, request_id) values ($1,$2,$3,$4,$5,$6,$7)',
    [randomUUID(), clientId, action, before === null || before === undefined ? null : JSON.stringify(before), after === undefined ? null : JSON.stringify(after), p.userId, requestId]);
}

/** Запись и в журнал компании: администратор компании видит, что администратор TrueData выдал роль или сбросил данные. */
async function companyAudit(tx: Pick<Tx, 'query'>, p: Principal, requestId: string, clientId: string, entityType: string, entityId: string | null, action: string, after: unknown) {
  await tx.query(
    `insert into kam.audit_event(client_id, id, entity_type, entity_id, action, after, reason, actor, request_id)
     values ($1,$2,$3,$4,$5,$6,'Администратор TrueData',$7,$8)`,
    [clientId, randomUUID(), entityType, entityId, action, JSON.stringify(after), p.userId, requestId]);
}

/** Команда раздела «Компании»: Idempotency-Key, как у команд компании, и откат при ошибке. */
export async function runPlatformCommand(db: Db, p: Principal | null, req: { method: string; path: string; idempotencyKey?: string; body: unknown },
  fn: (tx: Tx, p: Principal) => Promise<CommandResult & { after?: () => Promise<void> }>): Promise<CommandResult & { replay: boolean }> {
  requirePlatformAdmin(p);
  if (!req.idempotencyKey) throw new ApiError(428, 'IDEMPOTENCY_KEY_REQUIRED', tt('Запрос отклонён: нет служебного заголовка. Обновите страницу и повторите.'));
  if (!isUuid(req.idempotencyKey)) throw new ApiError(400, 'INVALID_IDEMPOTENCY_KEY', tt('Запрос отклонён: неверный служебный заголовок. Обновите страницу и повторите.'));
  const hash = createHash('sha256').update(stableStringify(req.body)).digest('hex');
  let after: (() => Promise<void>) | undefined;
  const result = await withTx(db, async (tx) => {
    const ins = await tx.query(
      `insert into kam.platform_idempotency(actor_id, key, method, path, body_hash, result_status, result_body) values ($1,$2,$3,$4,$5,0,'null')
       on conflict do nothing returning key`, [p.userId, req.idempotencyKey, req.method, req.path, hash]);
    if (!ins.rowCount) {
      const prev = (await tx.query<{ method: string; path: string; body_hash: string; result_status: number; result_body: unknown }>(
        'select method, path, body_hash, result_status, result_body from kam.platform_idempotency where actor_id=$1 and key=$2', [p.userId, req.idempotencyKey])).rows[0]!;
      if (prev.method !== req.method || prev.path !== req.path || prev.body_hash !== hash) throw new ApiError(409, 'IDEMPOTENCY_KEY_REUSED', tt('Запрос отклонён: повтор служебного заголовка. Обновите страницу и повторите.'));
      return { status: prev.result_status, body: prev.result_body, replay: true };
    }
    const r = await fn(tx, p);
    after = r.after;
    await tx.query('update kam.platform_idempotency set result_status=$3, result_body=$4 where actor_id=$1 and key=$2',
      [p.userId, req.idempotencyKey, r.status, JSON.stringify(withoutSecrets(r.body ?? null))]);
    return { status: r.status, body: r.body, replay: false };
  });
  if (after) await after();
  return result;
}

const COLS = `c.id, c.code, c.name, c.country, c.currency, c.seller_entity, c.brand, c.demo, c.login_mode, c.locale, c.time_zone, c.disabled, c.created_at, c.mdm_url, c.mdm_key_prefix, c.mdm_status`;

const DEMO_ACCOUNT_KEYS = ['kam', 'head', 'cfo', 'brand'] as const;
/**
 * Почты ключевых ролей демо (решение Сергея 24.12.2026): подставляются в форму наполнения и видны после него — их не нужно искать.
 * Прошлое наполнение важнее: после сброса показ продолжается под теми же учётными записями. Иначе — тестовые адреса по коду компании;
 * домена .demo не существует, письма по ним никуда не уйдут. Администратор — действующий: подключённый к компании первым.
 */
async function demoAccounts(db: Db, companies: { id: string; code: string; demo: boolean }[]): Promise<Map<string, Record<KeyRole, string>>> {
  const { rows: fills } = await db.query<{ client_id: string; key_emails: Partial<Record<KeyRole, string>> | null }>(
    "select distinct on (client_id) client_id, after->'key_emails' key_emails from kam.platform_event where action='demo.fill' order by client_id, recorded_at desc");
  const { rows: admins } = await db.query<{ client_id: string; email: string }>(
    `select ur.client_id, u.email from kam.user_business_role ur join kam.business_role r on r.client_id=ur.client_id and r.id=ur.role_id
       join kam.membership m on m.client_id=ur.client_id and m.user_id=ur.user_id and m.active join kam.app_user u on u.id=ur.user_id
      where not r.archived and 'ADMIN' = any(r.permissions) order by m.created_at, u.email`);
  const slug = (code: string) => code.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'company';
  const out = new Map<string, Record<KeyRole, string>>();
  for (const c of companies) {
    if (!c.demo) continue;
    const last = fills.find((f) => f.client_id === c.id)?.key_emails ?? {}, own = admins.filter((a) => a.client_id === c.id).map((a) => a.email);
    // Коды SHOW_1 и SHOW-1 дают один адрес — такие компании различает начало идентификатора.
    const same = companies.some((x) => x.id !== c.id && slug(x.code) === slug(c.code));
    const domain = `${slug(c.code)}${same ? `-${c.id.slice(0, 6)}` : ''}.demo`;
    const keys = Object.fromEntries(DEMO_ACCOUNT_KEYS.map((k) => [k, last[k] || `${k}@${domain}`]));
    // Бывшего администратора не предлагаем: наполнение вернуло бы ему права.
    out.set(c.id, { ...keys, admin: last.admin && own.includes(last.admin) ? last.admin : own[0] ?? '' } as Record<KeyRole, string>);
  }
  return out;
}

export async function listCompanies(db: Db, p: Principal | null) {
  requirePlatformAdmin(p);
  const { rows } = await db.query(
    `select ${COLS},
            (select count(*)::int from kam.membership m where m.client_id = c.id and m.active) members,
            (select count(*)::int from kam.campaign k where k.client_id = c.id) campaigns,
            exists (select 1 from kam.prior_period pp where pp.client_id = c.id) has_prior,
            (select s.settings->'demo' from kam.client_setting s where s.client_id = c.id) demo_data,
            (select s.settings->'offer_profile' from kam.client_setting s where s.client_id = c.id) offer_profile,
            coalesce((select json_agg(json_build_object('id', u.id, 'email', u.email, 'display_name', u.display_name) order by u.email)
               from kam.app_user u where u.id in (
                 select ur.user_id from kam.user_business_role ur join kam.business_role r on r.client_id = ur.client_id and r.id = ur.role_id
                  join kam.membership m on m.client_id = ur.client_id and m.user_id = ur.user_id and m.active
                  where ur.client_id = c.id and not r.archived and 'ADMIN' = any(r.permissions))), '[]') admins,
            exists (select 1 from kam.membership m where m.client_id = c.id and m.user_id = $1 and m.active) me_member
       from kam.client c order by c.demo desc, c.name`, [p.userId]);
  const accounts = await demoAccounts(db, rows as { id: string; code: string; demo: boolean }[]);
  // Подсказки юрлиц-продавцов по брендам: бренд связан с юрлицом-продавцом.
  const sellers = (await db.query<{ brand: BrandCode; seller_entity: string }>(
    'select distinct brand, seller_entity from kam.client where seller_entity is not null order by seller_entity')).rows;
  const items = rows.map(({ offer_profile, ...r }) => ({ ...r, demo_accounts: accounts.get((r as unknown as { id: string }).id) ?? null, ...offerFlat(normalizeOfferProfile(offer_profile)) }));
  return { items, sellers, key_roles: Object.keys(KEY_ROLES) };
}

export async function listEvents(db: Db, p: Principal | null, clientId?: string) {
  requirePlatformAdmin(p);
  if (clientId !== undefined && !isUuid(clientId)) throw notFound();
  const { rows } = await db.query(
    `select e.id, e.client_id, c.code client_code, e.action, e.before, e.after, e.recorded_at, u.display_name actor_name, u.email actor_email
       from kam.platform_event e left join kam.client c on c.id = e.client_id join kam.app_user u on u.id = e.actor
      where ($1::uuid is null or e.client_id = $1) order by e.recorded_at desc limit 200`, [clientId ?? null]);
  return { items: rows };
}

async function adminRoleId(tx: Pick<Tx, 'query'>, clientId: string): Promise<string> {
  const found = (await tx.query<{ id: string }>(
    "select id from kam.business_role where client_id=$1 and not archived and 'ADMIN' = any(permissions) order by created_at limit 1", [clientId])).rows[0];
  if (found) return found.id;
  return (await applyStarter(tx, clientId)).admin;
}

/**
 * Подключить учётную запись к компании (§13.4 пп. 3–4). Новая учётная запись при «только через платформу» создаётся
 * без пароля: при первом входе из платформы она найдётся по почте. При «платформа и пароль» можно выдать временный
 * пароль — он показывается один раз. Учётную запись сотрудника другой компании подключает только администратор TrueData.
 */
async function connectAccount(tx: Tx, p: Principal, requestId: string, clientId: string, loginMode: LoginMode,
  b: { email: unknown; display_name?: unknown; admin?: boolean; temporary_password?: unknown }) {
  const email = clean(b.email).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) throw invalid('email', tt('Укажите почту сотрудника.'));
  const name = clean(b.display_name);
  if (name.length > 120) throw invalid('display_name', tt('Имя: не длиннее 120 символов.'));
  let user = (await tx.query<{ id: string; display_name: string }>('select id, display_name from kam.app_user where email=$1 for update', [email])).rows[0];
  let temp: string | null = null;
  const wantTemp = b.temporary_password === true;
  if (wantTemp && loginMode === 'PLATFORM') throw invalid('temporary_password', tt('Компания входит только через платформу: временный пароль не выдаётся.'));
  if (!user) {
    if (!name) throw required('display_name', tt('Укажите имя сотрудника.'));
    user = { id: randomUUID(), display_name: name };
    if (wantTemp) temp = temporaryPassword();
    await tx.query('insert into kam.app_user(id, email, display_name, password_hash, must_change_password) values ($1,$2,$3,$4,$5)',
      [user.id, email, name, temp ? await hashPassword(temp) : null, Boolean(temp)]);
  }
  await tx.query('insert into kam.membership(client_id, user_id) values ($1,$2) on conflict (client_id, user_id) do update set active=true', [clientId, user.id]);
  if (b.admin) {
    await tx.query('insert into kam.user_business_role(client_id, user_id, role_id) values ($1,$2,$3) on conflict do nothing', [clientId, user.id, await adminRoleId(tx, clientId)]);
  }
  await companyAudit(tx, p, requestId, clientId, 'user', user.id, b.admin ? 'GRANT_ADMIN' : 'CONNECT', { email, admin: Boolean(b.admin) });
  await platformEvent(tx, p, requestId, clientId, b.admin ? 'company.admin' : 'company.member', null, { email, admin: Boolean(b.admin) });
  return { id: user.id, email, display_name: user.display_name, temporary_password: temp };
}

export async function createCompany(tx: Tx, p: Principal, requestId: string, b: Record<string, unknown>): Promise<CommandResult> {
  // Код — как в платформе TrueData (например, DEMO_KZ): латиница, цифры, «_» и «-». Хранится в верхнем регистре,
  // как его передаёт платформа; при входе сравнивается без учёта регистра.
  const code = clean(b.code).toUpperCase();
  if (!/^[A-Z0-9_-]{1,32}$/.test(code)) throw invalid('code', tt('Код: латиница, цифры, «_» и «-», до 32 символов — как код компании в платформе TrueData.'));
  const f = fields(b, false);
  if ((await tx.query('select 1 from kam.client where lower(code)=lower($1)', [code])).rowCount) throw new ApiError(409, 'CLIENT_EXISTS', tt('Компания с таким кодом уже есть.'), {}, 'code');
  const id = randomUUID();
  await tx.query(
    `insert into kam.client(id, code, name, country, currency, seller_entity, brand, demo, login_mode, locale, time_zone, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [id, code, f.name, f.country, f.currency, f.seller_entity, f.brand, f.demo ?? false, f.login_mode, f.locale ?? 'ru', f.time_zone, p.userId]);
  // Стартовые роли, типы и маршрут — на языке компании.
  await withLocale(f.locale ?? 'ru', () => applyStarter(tx, id));
  const offer = (await saveOffer(tx, id, f, normalizeOfferProfile(null))) ?? normalizeOfferProfile(null);
  Object.assign(f, offerFlat(offer));
  await platformEvent(tx, p, requestId, id, 'company.create', null, { code, ...f });
  const admin = await connectAccount(tx, p, requestId, id, f.login_mode!, {
    email: b.admin_email, display_name: b.admin_name, admin: true, temporary_password: b.temporary_password,
  });
  return { status: 201, body: { id, code, ...f, admin } };
}

export async function updateCompany(tx: Tx, p: Principal, requestId: string, clientId: string, b: Record<string, unknown>): Promise<CommandResult> {
  if (!isUuid(clientId)) throw notFound();
  if (b.code !== undefined) throw invalid('code', tt('Код компании не меняется: по нему платформа открывает модуль.'));
  const cur = (await tx.query<Required<CompanyFields>>(
    'select name, country, currency, seller_entity, brand, demo, login_mode, locale, disabled, time_zone from kam.client where id=$1 for update', [clientId])).rows[0];
  if (!cur) throw notFound();
  const f = fields(b, true);
  if (f.country && f.country !== cur.country && b.currency === undefined) f.currency = DEFAULT_CURRENCY[f.country];
  if (f.country && f.country !== cur.country && b.time_zone === undefined) f.time_zone = DEFAULT_ZONE[f.country];
  // Валюта меняется, пока в компании нет денежных данных — кампаний и факта прошлых периодов: суммы не пересчитываются.
  const money = (await tx.query<{ campaigns: number; prior: number }>(
    'select (select count(*)::int from kam.campaign where client_id=$1) campaigns, (select count(*)::int from kam.prior_period where client_id=$1) prior', [clientId])).rows[0]!;
  if (f.currency && f.currency !== cur.currency && (money.campaigns || money.prior)) {
    throw new ApiError(422, 'CURRENCY_LOCKED', tt('Валюту нельзя сменить: в компании уже есть суммы (кампании или прошлый период), а они не пересчитываются.'), money, 'currency');
  }
  if (f.country && f.country !== cur.country) {
    const n = Number((await tx.query<{ n: number }>('select count(*)::int n from kam.legal_entity where client_id=$1', [clientId])).rows[0]!.n);
    if (n) throw new ApiError(422, 'COUNTRY_LOCKED', tt('Страну нельзя сменить: у сетей уже заведены юрлица с кодами этой страны.'), { legal_entities: n }, 'country');
  }
  const offerBefore = await offerProfile(tx, clientId);
  const offerAfter = await saveOffer(tx, clientId, f, offerBefore);
  const next = { ...cur, ...f, ...offerFlat(offerAfter ?? offerBefore) };
  const regionsBefore = await regionCodesByName(tx, clientId);
  await tx.query('update kam.client set name=$2, country=$3, currency=$4, seller_entity=$5, brand=$6, demo=$7, login_mode=$8, disabled=$9, locale=$10, time_zone=$11 where id=$1',
    [clientId, next.name, next.country, next.currency, next.seller_entity, next.brand, next.demo, next.login_mode, next.disabled, next.locale, next.time_zone]);
  // Регионы сетей — на языке компании (v0.10.0): после смены языка переводятся по коду.
  if (next.locale !== cur.locale) await relabelNetworkRegions(tx, clientId, regionsBefore);
  // Бюджетный курс евро задан в единицах прежней валюты — при смене валюты он недействителен (v0.10.0).
  if (next.currency !== cur.currency) await tx.query("update kam.client_setting set settings = settings - 'eur_rates' where client_id=$1", [clientId]);
  forgetClientLocale(clientId);
  forgetClientZone(clientId);
  // Отключение компании прекращает её сессии сразу: компания исключается из доступных при каждом запросе (§13.3).
  await platformEvent(tx, p, requestId, clientId, 'company.update', { ...cur, ...offerFlat(offerBefore) }, next);
  return { status: 200, body: { id: clientId, ...next } };
}

async function lockCompany(tx: Tx, clientId: string) {
  if (!isUuid(clientId)) throw notFound();
  const c = (await tx.query<{ code: string; demo: boolean; login_mode: LoginMode; country: Country; currency: Currency; brand: BrandCode }>(
    'select code, demo, login_mode, country, currency, brand from kam.client where id=$1 for update', [clientId])).rows[0];
  if (!c) throw notFound();
  return c;
}

export async function addMember(tx: Tx, p: Principal, requestId: string, clientId: string, b: Record<string, unknown>): Promise<CommandResult> {
  const c = await lockCompany(tx, clientId);
  return { status: 201, body: await connectAccount(tx, p, requestId, clientId, c.login_mode, {
    email: b.email, display_name: b.display_name, admin: b.admin !== false, temporary_password: b.temporary_password,
  }) };
}

const requireDemo = (c: { demo: boolean }) => {
  if (!c.demo) throw new ApiError(422, 'NOT_DEMO', tt('Действие доступно только для демо-компании.'));
};

export async function fillDemoCommand(tx: Tx, p: Principal, requestId: string, clientId: string, b: Record<string, unknown>): Promise<CommandResult> {
  const c = await lockCompany(tx, clientId);
  requireDemo(c);
  // Набор выбирается по стране компании (Россия — ИНН, Казахстан — БИН, Украина — ЄДРПОУ), суммы — в её валюте.
  if ((await tx.query('select 1 from kam.campaign where client_id=$1 limit 1', [clientId])).rowCount) {
    throw new ApiError(422, 'DEMO_NOT_EMPTY', tt('В компании уже есть кампании. Сначала сбросьте демо-данные.'));
  }
  const keyEmails: Partial<Record<KeyRole, string>> = {};
  const given = (b.key_emails ?? {}) as Record<string, unknown>;
  if (typeof given !== 'object' || Array.isArray(given)) throw invalid('key_emails', tt('Укажите почты для ключевых ролей.'));
  for (const k of Object.keys(KEY_ROLES) as KeyRole[]) {
    const e = clean(given[k]).toLowerCase();
    // Показ проходит под учётными записями платформы: без них демо некому открыть (§13.5).
    if (!e) throw required(`key_emails.${k}`, tt('Укажите почту учётной записи платформы для роли «{p0}».', { p0: KEY_ROLE_NAMES[k] }));
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) || e.length > 320) throw invalid(`key_emails.${k}`, tt('Укажите почту учётной записи платформы.'));
    keyEmails[k] = e;
  }
  if (new Set(Object.values(keyEmails)).size !== Object.values(keyEmails).length) throw invalid('key_emails', tt('Одна почта указана для нескольких ролей.'));
  // У каждой демо-компании свои вымышленные сотрудники (без входа); у DEMO — прежние адреса.
  // Адрес строится из кода и начала идентификатора компании: коды FRESH_2026 и FRESH-2026 не совпадут, а повторное
  // наполнение после сброса найдёт тех же сотрудников.
  const base = c.brand === 'OMNI' ? 'demo.omni-digital.tech' : 'demo.truedata.tech';
  const domain = c.code === 'DEMO' ? 'demo.truedata.tech' : `${c.code.toLowerCase().replace(/_/g, '-')}-${clientId.slice(0, 6)}.${base}`;
  let r: { users: number; campaigns: number };
  const tz = (await tx.query<{ tz: string }>('select time_zone tz from kam.client where id=$1', [clientId])).rows[0]!.tz;
  try { r = await fillDemo(tx, clientId, { keyEmails, today: todayIso(new Date(), tz), domain, market: c.country, currency: c.currency }); } catch (e) {
    const m = /^DEMO_USER_SHARED:(.+)$/.exec((e as Error).message);
    if (m) throw new ApiError(409, 'ACCOUNT_IN_USE', tt('Адрес вымышленного сотрудника {p0} уже занят в другой компании модуля.', { p0: m[1] }));
    throw e;
  }
  await companyAudit(tx, p, requestId, clientId, 'demo', null, 'FILL', { key_emails: keyEmails, ...r });
  await platformEvent(tx, p, requestId, clientId, 'demo.fill', null, { key_emails: keyEmails, ...r });
  return { status: 200, body: r };
}

export async function resetDemoCommand(tx: Tx, p: Principal, requestId: string, clientId: string, b: Record<string, unknown>) {
  const c = await lockCompany(tx, clientId);
  requireDemo(c);
  if (clean(b.confirm_code) !== c.code) throw invalid('confirm_code', tt('Для подтверждения введите код компании: {code}.', { code: c.code }), 'CONFIRMATION_REQUIRED');
  const counts = (await tx.query<{ campaigns: number; networks: number }>(
    'select (select count(*)::int from kam.campaign where client_id=$1) campaigns, (select count(*)::int from kam.network where client_id=$1) networks', [clientId])).rows[0]!;
  const removeFiles = await resetDemoData(tx, clientId);
  await companyAudit(tx, p, requestId, clientId, 'demo', null, 'RESET', counts);
  await platformEvent(tx, p, requestId, clientId, 'demo.reset', counts, null);
  return { status: 200, body: { removed: counts }, after: removeFiles };
}

export async function shiftDemoCommand(tx: Tx, p: Principal, requestId: string, clientId: string): Promise<CommandResult> {
  const c = await lockCompany(tx, clientId);
  requireDemo(c);
  let days: number;
  const tz = (await tx.query<{ tz: string }>('select time_zone tz from kam.client where id=$1', [clientId])).rows[0]?.tz;
  try { days = await shiftDemoDates(tx, clientId, todayIso(new Date(), tz)); } catch (e) {
    if ((e as Error).message === 'NO_DEMO_DATA') throw new ApiError(422, 'NO_DEMO_DATA', tt('В компании нет демо-данных: сначала наполните её.'));
    throw e;
  }
  if (days) await platformEvent(tx, p, requestId, clientId, 'demo.shift', null, { days });
  return { status: 200, body: { days } };
}
