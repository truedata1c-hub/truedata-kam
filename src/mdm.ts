// Подключение компании модуля к MDM (решение Сергея 11.12.2026; MDM docs/integration-kam.md). Ключ API клиента MDM
// (mdmk_…) читает только опубликованный справочник одного клиента. Его вводит администратор TrueData в карточке компании;
// хранится зашифрованным, наружу — только префикс. Проверка подключения: кто этот клиент в MDM, опубликован ли каталог,
// сколько регионов уровня 1 видно. Синхронизация справочников (регионы → бренды → SKU → сети) — следующими шагами.

import type { Tx } from './db.js';
import { ApiError, invalid, notFound } from './errors.js';
import { isUuid, type CommandResult } from './commands.js';
import { openSecret, sealSecret } from './secrets.js';
import { platformEvent, requirePlatformAdmin } from './companies.js';
import type { Principal } from './auth.js';

const API = '/api/mdm/v1';
const TIMEOUT_MS = 10_000;

export interface MdmStatus {
  ok: boolean; at: string; error?: string;
  client?: { id: string; code: string; name: string };
  catalog?: { state: string; number?: number; published_at?: string };
  regions?: number;
}

/** Адрес и ключ. Пустой ключ — оставить прежний; key: null — отключить MDM. */
export async function saveMdm(tx: Tx, p: Principal, requestId: string, clientId: string, b: Record<string, unknown>): Promise<CommandResult> {
  requirePlatformAdmin(p);
  if (!isUuid(clientId)) throw notFound();
  const cur = (await tx.query<{ mdm_url: string | null; mdm_key_prefix: string | null }>('select mdm_url, mdm_key_prefix from kam.client where id=$1 for update', [clientId])).rows[0];
  if (!cur) throw notFound();
  if (b.key === null) {
    await tx.query('update kam.client set mdm_url=null, mdm_key=null, mdm_key_prefix=null, mdm_status=null where id=$1', [clientId]);
    await platformEvent(tx, p, requestId, clientId, 'company.mdm', { url: cur.mdm_url, key: cur.mdm_key_prefix }, null);
    return { status: 200, body: { id: clientId, mdm_url: null, mdm_key_prefix: null } };
  }
  const url = typeof b.url === 'string' ? b.url.trim().replace(/\/+$/, '') : '';
  if (!/^https:\/\/[^\s/]+$/.test(url) || url.length > 200) throw invalid('url', 'Укажите адрес MDM вида https://mdm-app.demo.truedata.tech — без пути.');
  const key = typeof b.key === 'string' ? b.key.trim() : '';
  if (key && !/^mdmk_[A-Za-z0-9_-]{20,200}$/.test(key)) throw invalid('key', 'Ключ MDM начинается с «mdmk_». Скопируйте его целиком на странице MDM «Проверка и выпуск» → «Внешние системы».');
  if (!key && !cur.mdm_key_prefix) throw invalid('key', 'Вставьте ключ API клиента MDM.');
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
    throw new Error((e as Error).name === 'TimeoutError' ? 'MDM не ответил за 10 секунд.' : 'MDM недоступен по этому адресу.');
  }
  if (res.status === 401) throw new Error('MDM не принял ключ: он отозван или скопирован не целиком. Выпустите новый ключ.');
  if (res.status === 403) throw new Error('Ключу MDM запрещено это чтение.');
  if (res.status === 404) throw new Error('MDM не нашёл клиента этого ключа по адресу запроса.');
  if (!res.ok) throw new Error(`MDM ответил ошибкой ${res.status}.`);
  return (await res.json()) as T;
}

/** Проверка подключения: клиент MDM ключа (сопоставляется по коду компании), действующий каталог, регионы уровня 1. */
export async function checkMdm(tx: Tx, p: Principal, requestId: string, clientId: string): Promise<CommandResult> {
  requirePlatformAdmin(p);
  if (!isUuid(clientId)) throw notFound();
  const c = (await tx.query<{ code: string; country: string; mdm_url: string | null; mdm_key: string | null }>(
    'select code, country, mdm_url, mdm_key from kam.client where id=$1 for update', [clientId])).rows[0];
  if (!c) throw notFound();
  if (!c.mdm_url || !c.mdm_key) throw new ApiError(422, 'MDM_NOT_CONFIGURED', 'Сначала сохраните адрес MDM и ключ.', undefined, 'key');
  const key = openSecret(c.mdm_key);
  if (!key) throw new ApiError(422, 'MDM_KEY_UNREADABLE', 'Ключ сохранён с другим ключом шифрования сервера — вставьте ключ MDM заново.', undefined, 'key');
  const status: MdmStatus = { ok: false, at: new Date().toISOString() };
  try {
    const me = await get<{ companies?: { id: string; code: string; name: string }[] }>(`${c.mdm_url}${API}/me`, key);
    const list = me.companies ?? [];
    const client = list.find((x) => x.code === c.code) ?? (list.length === 1 ? list[0] : undefined);
    if (!client) throw new Error(list.length ? `Ключ выдан клиенту MDM «${list.map((x) => x.code).join(', ')}», а код компании — «${c.code}».` : 'Ключ не видит ни одного клиента MDM.');
    status.client = { id: client.id, code: client.code, name: client.name };
    const base = `${c.mdm_url}${API}/companies/${client.id}`;
    const active = await get<{ state: string; number?: number; published_at?: string }>(`${base}/master-data/active`, key);
    status.catalog = { state: active.state, number: active.number, published_at: active.published_at };
    const geo = await get<{ total?: number; items?: unknown[] }>(`${base}/reference/geo?country=${c.country === 'KZ' ? 'KZ' : 'RU'}&level=1`, key);
    status.regions = geo.total ?? geo.items?.length ?? 0;
    status.ok = true;
  } catch (e) {
    status.error = (e as Error).message;
  }
  await tx.query('update kam.client set mdm_status=$2 where id=$1', [clientId, JSON.stringify(status)]);
  await platformEvent(tx, p, requestId, clientId, 'company.mdm_check', null, status);
  return { status: 200, body: status };
}
