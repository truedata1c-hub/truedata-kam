// Бренды и SKU компании из MDM (решение Сергея 12.12.2026, ТЗ §14; MDM docs/integration-kam.md «Бренды», «SKU»).
// Модуль пишется с нуля: у компании с MDM нет несвязанной истории, поэтому сопоставление строгое и без очереди —
// бренд по названию, SKU по коду ERP; любое расхождение останавливает синхронизацию со списком, ничего не меняя.
// Выведенное из действующей версии MDM уходит в архив: прошлые кампании и данные прошлого года ссылаются на бренд и
// SKU модуля и не меняются.

import { tt } from './i18n.js';
import { randomUUID } from 'node:crypto';
import type { Tx } from './db.js';

export interface MdmBrand { brand_id: string; name: string }
export interface MdmSku { sku_id: string; name: string; brand_id: string; status: string; external_codes?: string[] }
export interface CatalogInput { hash: string; date: string; next_change: string | null; brands: MdmBrand[]; skus: MdmSku[] }
export interface CatalogSync {
  updated: boolean; number?: number;
  brands?: { added: number; renamed: number; archived: number; restored: number };
  skus?: { added: number; changed: number; archived: number; restored: number };
}

/** Расхождения первого подключения: синхронизация не выполнена, справочник модуля не тронут. */
export class CatalogMismatch extends Error {
  constructor(readonly issues: string[]) {
    super(tt('Бренды и SKU не обновлены: расхождений с MDM — {issues}.', { issues: issues.length }));
  }
}

const norm = (s: string) => s.normalize('NFC').toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
const ERP = 'ERP';
export const ERP_SOURCE = ERP;

/** Нужно ли перечитывать: новая версия каталога (content_hash) или бизнес-дата дошла до next_change. */
export async function catalogDue(tx: Tx, clientId: string, hash: string, today: string): Promise<boolean> {
  const c = (await tx.query<{ hash: string | null; next: string | null; synced: boolean }>(
    `select mdm_catalog_hash hash, to_char(mdm_catalog_next_change, 'YYYY-MM-DD') next, mdm_catalog_synced_at is not null synced
       from kam.client where id=$1`, [clientId])).rows[0]!;
  return !c.synced || c.hash !== hash || (c.next !== null && today >= c.next);
}

export async function syncCatalog(tx: Tx, clientId: string, cat: CatalogInput): Promise<CatalogSync> {
  const issues: string[] = [];
  type B = { id: string; name: string; archived: boolean; mdm_brand_id: string | null };
  type S = { id: string; brand_id: string; code: string | null; name: string; archived: boolean; mdm_sku_id: string | null };
  const brands = (await tx.query<B>('select id, name, archived, mdm_brand_id from kam.brand where client_id=$1 for update', [clientId])).rows;
  const skus = (await tx.query<S>('select id, brand_id, code, name, archived, mdm_sku_id from kam.sku where client_id=$1 for update', [clientId])).rows;

  // ── Бренды: связь по id MDM, несвязанные — по названию, только однозначно с обеих сторон.
  const mdmBrands = new Map(cat.brands.map((b) => [b.brand_id, b]));
  const brandOf = new Map<string, B>(); // id MDM → бренд модуля
  for (const b of brands) if (b.mdm_brand_id) brandOf.set(b.mdm_brand_id, b);
  const freeMdm = cat.brands.filter((m) => !brandOf.has(m.brand_id));
  const mdmByName = new Map<string, MdmBrand[]>();
  for (const m of freeMdm) { const k = norm(m.name); mdmByName.set(k, [...(mdmByName.get(k) ?? []), m]); }
  const freeOwn = brands.filter((b) => !b.mdm_brand_id);
  const ownByName = new Map<string, B[]>();
  for (const b of freeOwn.filter((x) => !x.archived)) { const k = norm(b.name); ownByName.set(k, [...(ownByName.get(k) ?? []), b]); }
  for (const b of freeOwn) {
    const hits = mdmByName.get(norm(b.name)) ?? [];
    if (b.archived) { if (hits.length === 1 && !(ownByName.get(norm(b.name))?.length)) brandOf.set(hits[0]!.brand_id, b); continue; }
    if (hits.length === 1 && ownByName.get(norm(b.name))!.length === 1) brandOf.set(hits[0]!.brand_id, b);
    else if (!hits.length) issues.push(tt('Бренд «{name}» есть в модуле, а в MDM не найден.', { name: b.name }));
    else issues.push(tt('Бренд «{name}»: в MDM несколько брендов с таким названием.', { name: b.name }));
  }
  for (const [k, list] of ownByName) if (list.length > 1 && mdmByName.has(k)) issues.push(tt('Бренд «{p0}»: в модуле несколько брендов с таким названием.', { p0: list[0]!.name }));

  // ── SKU: связь по id MDM, несвязанные — по коду ERP. SKU MDM без кода ERP модуль не принимает.
  const active = cat.skus.filter((s) => s.status === 'ACTIVE');
  const skuOf = new Map<string, S>();
  for (const s of skus) if (s.mdm_sku_id) skuOf.set(s.mdm_sku_id, s);
  const byCode = new Map<string, MdmSku[]>();
  for (const m of active) {
    const codes = m.external_codes ?? [];
    if (!codes.length) { issues.push(tt('SKU MDM «{name}» без кода ERP.', { name: m.name })); continue; }
    if (!mdmBrands.has(m.brand_id)) { issues.push(tt('SKU MDM «{name}»: его бренда нет в действующей версии на дату.', { name: m.name })); continue; }
    for (const c of codes) { const k = c.trim().toLowerCase(); byCode.set(k, [...(byCode.get(k) ?? []), m]); }
  }
  for (const [code, list] of byCode) if (new Set(list.map((m) => m.sku_id)).size > 1) issues.push(tt('Код ERP «{p0}» у нескольких SKU MDM.', { p0: list[0]!.external_codes!.find((c) => c.trim().toLowerCase() === code) }));
  for (const s of skus.filter((x) => !x.mdm_sku_id)) {
    if (!s.code) { if (!s.archived) issues.push(tt('SKU «{name}» в модуле без кода — сопоставить с MDM не по чему.', { name: s.name })); continue; }
    const hits = [...new Set(byCode.get(s.code.trim().toLowerCase()) ?? [])];
    if (hits.length === 1 && !skuOf.has(hits[0]!.sku_id)) skuOf.set(hits[0]!.sku_id, s);
    else if (!s.archived) issues.push(hits.length ? tt('SKU «{name}» ({code}): код уже связан с другим SKU модуля.', { name: s.name, code: s.code }) : tt('SKU «{name}» ({code}) есть в модуле, а в MDM кода нет.', { name: s.name, code: s.code }));
  }
  // Бренд SKU в модуле меняется, только если SKU ещё не в версиях: версии неизменяемы, итоги по бренду считаются по ним.
  for (const m of active) {
    const own = skuOf.get(m.sku_id), target = brandOf.get(m.brand_id);
    if (!own || !target || own.brand_id === target.id) continue;
    const used = (await tx.query('select 1 from kam.offer_version_cell where client_id=$1 and sku_id=$2 limit 1', [clientId, own.id])).rowCount;
    if (used) issues.push(tt('SKU «{name}» перенесён в MDM в другой бренд, а в модуле уже есть в версиях предложений.', { name: m.name }));
  }
  if (issues.length) throw new CatalogMismatch([...new Set(issues)]);

  // ── Применение: сначала архив (освобождает уникальные названия и коды), затем возврат, переименование, новые.
  const r = { brands: { added: 0, renamed: 0, archived: 0, restored: 0 }, skus: { added: 0, changed: 0, archived: 0, restored: 0 } };
  const keepBrand = new Set([...brandOf].filter(([mid]) => mdmBrands.has(mid)).map(([, b]) => b.id));
  for (const b of brands) {
    if (b.mdm_brand_id && !keepBrand.has(b.id) && !b.archived) {
      await tx.query('update kam.brand set archived=true where client_id=$1 and id=$2', [clientId, b.id]); r.brands.archived++;
    }
  }
  const activeIds = new Set(active.map((s) => s.sku_id));
  const keepSku = new Set([...skuOf].filter(([mid]) => activeIds.has(mid)).map(([, s]) => s.id));
  for (const s of skus) {
    if ((s.mdm_sku_id || keepSku.has(s.id)) && !keepSku.has(s.id) && !s.archived) {
      await tx.query('update kam.sku set archived=true where client_id=$1 and id=$2', [clientId, s.id]); r.skus.archived++;
    }
  }
  const brandId = new Map<string, string>();
  for (const m of cat.brands) {
    const own = brandOf.get(m.brand_id);
    if (own) {
      if (own.archived) r.brands.restored++;
      else if (own.name !== m.name) r.brands.renamed++;
      await tx.query('update kam.brand set name=$3, archived=false, mdm_brand_id=$4 where client_id=$1 and id=$2', [clientId, own.id, m.name, m.brand_id]);
      brandId.set(m.brand_id, own.id);
    } else {
      const id = randomUUID();
      await tx.query('insert into kam.brand(client_id, id, name, mdm_brand_id) values ($1,$2,$3,$4)', [clientId, id, m.name, m.brand_id]);
      brandId.set(m.brand_id, id); r.brands.added++;
    }
  }
  for (const m of active) {
    const code = m.external_codes![0]!.trim();
    const own = skuOf.get(m.sku_id);
    const bid = brandId.get(m.brand_id)!;
    if (own) {
      const ownCode = own.code && m.external_codes!.some((c) => c.trim().toLowerCase() === own.code!.trim().toLowerCase()) ? own.code : code;
      if (own.archived) r.skus.restored++;
      else if (own.name !== m.name || own.code !== ownCode || own.brand_id !== bid) r.skus.changed++;
      await tx.query('update kam.sku set name=$3, code=$4, brand_id=$5, archived=false, mdm_sku_id=$6 where client_id=$1 and id=$2',
        [clientId, own.id, m.name, ownCode, bid, m.sku_id]);
    } else {
      await tx.query('insert into kam.sku(client_id, id, brand_id, code, name, mdm_sku_id) values ($1,$2,$3,$4,$5,$6)', [clientId, randomUUID(), bid, code, m.name, m.sku_id]);
      r.skus.added++;
    }
  }
  await tx.query(`update kam.client set mdm_catalog_hash=$2, mdm_catalog_date=$3, mdm_catalog_next_change=$4, mdm_catalog_synced_at=now() where id=$1`,
    [clientId, cat.hash, cat.date, cat.next_change]);
  return { updated: true, ...r };
}

/** Компания ведёт бренды и SKU в MDM: после первой успешной синхронизации ручная правка в модуле закрыта. */
export async function catalogManaged(q: Pick<Tx, 'query'>, clientId: string): Promise<boolean> {
  return Boolean((await q.query('select 1 from kam.client where id=$1 and mdm_key is not null and mdm_catalog_synced_at is not null', [clientId])).rowCount);
}
