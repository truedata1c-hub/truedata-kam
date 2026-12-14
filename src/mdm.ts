// Подключение компании модуля к MDM (решение Сергея 11.12.2026; MDM docs/integration-kam.md). Ключ API клиента MDM
// (mdmk_…) читает только опубликованный справочник одного клиента. Его вводит администратор TrueData в карточке компании;
// хранится зашифрованным, наружу — только префикс. Проверка подключения: кто этот клиент в MDM, опубликован ли каталог,
// сколько регионов уровня 1 видно. Синхронизация справочников (регионы → бренды → SKU → сети) — следующими шагами.

import { tt } from './i18n.js';
import { withTx, type Db, type Tx } from './db.js';
import { ApiError, invalid, notFound } from './errors.js';
import { isUuid, type CommandResult } from './commands.js';
import { openSecret, sealSecret } from './secrets.js';
import { platformEvent, requirePlatformAdmin } from './companies.js';
import { CatalogMismatch, catalogDue, syncCatalog, ERP_SOURCE, type CatalogSync, type MdmBrand, type MdmSku } from './mdmCatalog.js';
import { todayIso } from './time.js';
import type { Principal } from './auth.js';

const API = '/api/mdm/v1';
const TIMEOUT_MS = 10_000;

export interface MdmStatus {
  ok: boolean; at: string; error?: string;
  client?: { id: string; code: string; name: string };
  catalog?: { state: string; number?: number; published_at?: string };
  regions?: number;
  /** Синхронизация регионов: ревизия MDM, обновлена ли копия, сколько сетей получили новые названия. */
  geo?: { revision: string; updated: boolean; renamed_networks: number; missing?: string[] };
  /** Бренды и SKU: обновлены ли и что изменилось; issues — расхождения, из-за которых справочник не обновлён. */
  brands?: CatalogSync;
  issues?: string[];
  /** Сколько записей из MDM сейчас в модуле — для таблицы справочников в карточке компании. */
  totals?: { regions: number; brands: number; skus: number };
}

interface GeoItem { id: string | number; official_code: string; name_ru: string; level: number }
interface GeoList { revision: string; total?: number; complete?: boolean; items: GeoItem[] }

/**
 * Копия регионов уровня 1 из MDM (решение Сергея 12.12.2026, MDM docs/integration-kam.md «Регионы»): связь — по коду
 * ГАР/КАТО, id MDM хранится рядом. Копия обновляется, только если изменилась revision. Названия регионов у сетей
 * переводятся на названия MDM по коду; регион сети, которого нет в MDM, остаётся как есть и попадает в missing.
 */
export async function syncRegions(tx: Tx, clientId: string, geo: GeoList): Promise<NonNullable<MdmStatus['geo']>> {
  const items = (geo.items ?? []).filter((g) => g.level === 1 && g.official_code && g.name_ru);
  if (!geo.revision || !items.length || geo.complete === false) throw new Error(tt('MDM вернул неполный справочник регионов — копия не обновлена.'));
  const cur = (await tx.query<{ rev: string | null; n: number }>(
    'select mdm_geo_revision rev, (select count(*)::int from kam.region r where r.client_id = c.id) n from kam.client c where c.id=$1', [clientId])).rows[0]!;
  if (cur.rev === geo.revision && cur.n > 0) {
    await tx.query('update kam.client set mdm_geo_synced_at=now() where id=$1', [clientId]);
    return { revision: geo.revision, updated: false, renamed_networks: 0 };
  }
  // Прежнее название → код (по прежнему справочнику компании), затем код → название MDM.
  const before = new Map((await tx.query<{ code: string; name: string }>('select code, name from kam.company_regions($1)', [clientId])).rows.map((r) => [r.name, r.code]));
  await tx.query('delete from kam.region where client_id=$1', [clientId]);
  items.sort((a, b) => a.official_code.localeCompare(b.official_code, 'ru', { numeric: true }));
  for (const [i, g] of items.entries()) {
    await tx.query('insert into kam.region(client_id, code, mdm_id, name, ord) values ($1,$2,$3,$4,$5) on conflict (client_id, code) do nothing',
      [clientId, g.official_code, String(g.id), g.name_ru.trim(), i]);
  }
  const byCode = new Map(items.map((g) => [g.official_code, g.name_ru.trim()]));
  const known = new Set(byCode.values());
  let renamed = 0;
  const missing = new Set<string>();
  const nets = (await tx.query<{ id: string; regions: string[] }>('select id, regions from kam.network where client_id=$1 and cardinality(regions) > 0 for update', [clientId])).rows;
  for (const n of nets) {
    const next = [...new Set(n.regions.map((r) => { const code = before.get(r); return (code && byCode.get(code)) || r; }))];
    next.filter((r) => !known.has(r)).forEach((r) => missing.add(r));
    // Пересчёт кодов делает триггер kam.network_region_codes даже без смены названий.
    await tx.query('update kam.network set regions=$3 where client_id=$1 and id=$2', [clientId, n.id, next]);
    if (next.join('\u0000') !== n.regions.join('\u0000')) renamed++;
  }
  await tx.query('update kam.client set mdm_geo_revision=$2, mdm_geo_synced_at=now() where id=$1', [clientId, geo.revision]);
  return { revision: geo.revision, updated: true, renamed_networks: renamed, ...(missing.size ? { missing: [...missing].slice(0, 20) } : {}) };
}

/** Адрес и ключ. Пустой ключ — оставить прежний; key: null — отключить MDM. */
export async function saveMdm(tx: Tx, p: Principal, requestId: string, clientId: string, b: Record<string, unknown>): Promise<CommandResult> {
  requirePlatformAdmin(p);
  if (!isUuid(clientId)) throw notFound();
  const cur = (await tx.query<{ mdm_url: string | null; mdm_key_prefix: string | null }>('select mdm_url, mdm_key_prefix from kam.client where id=$1 for update', [clientId])).rows[0];
  if (!cur) throw notFound();
  if (b.key === null) {
    // Отключение открывает ручную правку брендов и SKU; id MDM у них остаются — повторное подключение найдёт их сразу.
    await tx.query(`update kam.client set mdm_url=null, mdm_key=null, mdm_key_prefix=null, mdm_status=null,
                      mdm_catalog_hash=null, mdm_catalog_date=null, mdm_catalog_next_change=null, mdm_catalog_synced_at=null where id=$1`, [clientId]);
    await platformEvent(tx, p, requestId, clientId, 'company.mdm', { url: cur.mdm_url, key: cur.mdm_key_prefix }, null);
    return { status: 200, body: { id: clientId, mdm_url: null, mdm_key_prefix: null } };
  }
  const url = typeof b.url === 'string' ? b.url.trim().replace(/\/+$/, '') : '';
  if (!/^https:\/\/[^\s/]+$/.test(url) || url.length > 200) throw invalid('url', tt('Укажите адрес MDM вида https://mdm-app.demo.truedata.tech — без пути.'));
  const key = typeof b.key === 'string' ? b.key.trim() : '';
  if (key && !/^mdmk_[A-Za-z0-9_-]{20,200}$/.test(key)) throw invalid('key', tt('Ключ MDM начинается с «mdmk_». Скопируйте его целиком на странице MDM «Проверка и выпуск» → «Внешние системы».'));
  if (!key && !cur.mdm_key_prefix) throw invalid('key', tt('Вставьте ключ API клиента MDM.'));
  const prefix = key ? `${key.slice(0, 10)}…` : cur.mdm_key_prefix;
  if (key) await tx.query('update kam.client set mdm_url=$2, mdm_key=$3, mdm_key_prefix=$4, mdm_status=null where id=$1', [clientId, url, sealSecret(key), prefix]);
  else await tx.query('update kam.client set mdm_url=$2, mdm_status=null where id=$1', [clientId, url]);
  await platformEvent(tx, p, requestId, clientId, 'company.mdm', { url: cur.mdm_url, key: cur.mdm_key_prefix }, { url, key: prefix });
  return { status: 200, body: { id: clientId, mdm_url: url, mdm_key_prefix: prefix } };
}

async function get<T>(url: string, key: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { authorization: `Bearer ${key}`, accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    throw new Error((e as Error).name === 'TimeoutError' ? tt('MDM не ответил за 10 секунд.') : tt('MDM недоступен по этому адресу.'));
  }
  if (res.status === 401) throw new Error(tt('MDM не принял ключ: он отозван или скопирован не целиком. Выпустите новый ключ.'));
  if (res.status === 403) throw new Error(tt('Ключу MDM запрещено это чтение.'));
  if (res.status === 404) throw new Error(tt('MDM не нашёл клиента этого ключа по адресу запроса.'));
  if (!res.ok) throw new Error(tt('MDM ответил ошибкой {status}.', { status: res.status }));
  return (await res.json()) as T;
}

/** Все страницы списка MDM (page_size 100) на одну дату и версию. */
async function pages<T>(url: string, key: string): Promise<{ items: T[]; first: Record<string, unknown> }> {
  const items: T[] = [];
  let first: Record<string, unknown> | null = null;
  for (let page = 1; page <= 500; page++) {
    const r = await get<{ items: T[]; total: number } & Record<string, unknown>>(`${url}&page=${page}&page_size=100`, key);
    first ??= r;
    items.push(...(r.items ?? []));
    if (!r.items?.length || items.length >= r.total) return { items, first };
  }
  throw new Error(tt('MDM вернул слишком длинный список.'));
}

/**
 * Обновление из MDM: клиент ключа (по коду компании), действующий каталог, регионы уровня 1, бренды и SKU.
 * Регионы и бренды обновляются в своих точках сохранения: сбой одного не откатывает другое и не оставляет копию
 * наполовину обновлённой. Вызывается кнопкой «Проверить подключение» и раз в сутки в фоне.
 */
export async function refreshMdm(tx: Tx, clientId: string): Promise<MdmStatus> {
  const c = (await tx.query<{ code: string; country: string; mdm_url: string | null; mdm_key: string | null }>(
    'select code, country, mdm_url, mdm_key from kam.client where id=$1 for update', [clientId])).rows[0];
  if (!c) throw notFound();
  if (!c.mdm_url || !c.mdm_key) throw new ApiError(422, 'MDM_NOT_CONFIGURED', tt('Сначала сохраните адрес MDM и ключ.'), undefined, 'key');
  const key = openSecret(c.mdm_key);
  if (!key) throw new ApiError(422, 'MDM_KEY_UNREADABLE', tt('Ключ сохранён с другим ключом шифрования сервера — вставьте ключ MDM заново.'), undefined, 'key');
  const status: MdmStatus = { ok: false, at: new Date().toISOString() };
  try {
    const me = await get<{ companies?: { id: string; code: string; name: string }[] }>(`${c.mdm_url}${API}/me`, key);
    const list = me.companies ?? [];
    const client = list.find((x) => x.code === c.code) ?? (list.length === 1 ? list[0] : undefined);
    if (!client) throw new Error(list.length ? tt('Ключ выдан клиенту MDM «{p0}», а код компании — «{code}».', { p0: list.map((x) => x.code).join(', '), code: c.code }) : tt('Ключ не видит ни одного клиента MDM.'));
    status.client = { id: client.id, code: client.code, name: client.name };
    const base = `${c.mdm_url}${API}/companies/${client.id}`;
    const active = await get<{ state: string; catalog_version_id?: string; number?: number; published_at?: string; content_hash?: string }>(`${base}/master-data/active`, key);
    status.catalog = { state: active.state, number: active.number, published_at: active.published_at };
    const geo = await get<GeoList>(`${base}/reference/geo?country=${c.country === 'KZ' ? 'KZ' : 'RU'}&level=1`, key);
    status.regions = geo.total ?? geo.items?.length ?? 0;
    await tx.query('savepoint mdm_geo');
    try { status.geo = await syncRegions(tx, clientId, geo); await tx.query('release savepoint mdm_geo'); }
    catch (e) { await tx.query('rollback to savepoint mdm_geo'); throw e; }
    if (active.state !== 'PUBLISHED' || !active.catalog_version_id || !active.content_hash) throw new Error(tt('В MDM ещё нет опубликованного справочника — бренды и SKU не обновлены.'));
    const today = todayIso();
    if (await catalogDue(tx, clientId, active.content_hash, today)) {
      const v = `${base}/catalogs/${active.catalog_version_id}`;
      const b = await pages<MdmBrand>(`${v}/brands?date=${today}`, key);
      const k = await pages<MdmSku>(`${v}/skus?date=${today}&source=${ERP_SOURCE}`, key);
      await tx.query('savepoint mdm_catalog');
      try {
        status.brands = { ...(await syncCatalog(tx, clientId, { hash: active.content_hash, date: today,
          next_change: typeof b.first.next_change === 'string' ? b.first.next_change : null, brands: b.items, skus: k.items })), number: active.number };
        await tx.query('release savepoint mdm_catalog');
      } catch (e) {
        await tx.query('rollback to savepoint mdm_catalog');
        if (e instanceof CatalogMismatch) status.issues = e.issues.slice(0, 50);
        throw e;
      }
    } else status.brands = { updated: false, number: active.number };
    status.ok = true;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    status.error = (e as Error).message;
  }
  status.totals = (await tx.query<{ regions: number; brands: number; skus: number }>(
    `select (select count(*)::int from kam.region where client_id=$1) regions,
            (select count(*)::int from kam.brand where client_id=$1 and mdm_brand_id is not null and not archived) brands,
            (select count(*)::int from kam.sku where client_id=$1 and mdm_sku_id is not null and not archived) skus`, [clientId])).rows[0];
  await tx.query('update kam.client set mdm_status=$2 where id=$1', [clientId, JSON.stringify(status)]);
  return status;
}

/** Фон раз в час: компании с MDM, не обновлявшиеся больше 20 часов (бизнес-дата и next_change — ежедневно). */
export async function refreshDue(db: Db): Promise<{ checked: number; failed: number }> {
  const ids = (await db.query<{ id: string }>(
    `select id from kam.client where mdm_key is not null and not disabled
        and (mdm_status is null or (mdm_status->>'at')::timestamptz < now() - interval '20 hours') order by id`)).rows;
  let failed = 0;
  for (const { id } of ids) {
    const s = await withTx(db, (tx) => refreshMdm(tx, id)).catch((e: Error) => ({ ok: false, error: e.message }));
    if (!s.ok) failed++;
  }
  return { checked: ids.length, failed };
}

/** Проверка подключения из карточки компании (администратор TrueData). */
export async function checkMdm(tx: Tx, p: Principal, requestId: string, clientId: string): Promise<CommandResult> {
  requirePlatformAdmin(p);
  if (!isUuid(clientId)) throw notFound();
  const status = await refreshMdm(tx, clientId);
  await platformEvent(tx, p, requestId, clientId, 'company.mdm_check', null, status);
  return { status: 200, body: status };
}
