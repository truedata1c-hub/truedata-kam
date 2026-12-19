import pg from 'pg';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_TZ } from './time.js';

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

// date приходит из PostgreSQL строкой YYYY-MM-DD: без преобразования в Date и сдвига часового пояса.
pg.types.setTypeParser(1082, (v) => v);

export function createPool(connectionString: string, tz: string = APP_TZ, max = 10): Db {
  // current_date и даты в SQL — в часовом поясе пула: установки (служебные запросы) или компании (poolFor).
  if (!/^[A-Za-z0-9_+\-/]{1,64}$/.test(tz)) throw new Error(`недопустимый часовой пояс: ${tz}`);
  const pool = new pg.Pool({ connectionString, max, options: `-c TimeZone=${tz}` });
  ZONE.set(pool, tz);
  // Простаивающее соединение может оборваться (перезапуск PostgreSQL, сеть). Без обработчика это роняет процесс;
  // пул сам заменит соединение, а запросы получат ошибку и повторятся по своим правилам.
  pool.on('error', (e) => { console.error('postgres: соединение пула оборвалось:', e.message); });
  return pool;
}

const ZONE = new WeakMap<Db, string>();
const BY_ZONE = new WeakMap<Db, Map<string, Db>>();
/** Часовой пояс пула. */
export const zoneOf = (db: Db): string => ZONE.get(db) ?? APP_TZ;

/**
 * Пул соединений в часовом поясе компании (v0.10.0): current_date, сроки и просрочки в SQL — по её поясу. Пулы
 * создаются по одному на пояс и живут всё время работы процесса; пояс установки — основной пул.
 */
export function poolFor(base: Db, tz: string): Db {
  if (!tz || ZONE.get(base) === tz) return base;
  let m = BY_ZONE.get(base);
  if (!m) { m = new Map(); BY_ZONE.set(base, m); }
  let p = m.get(tz);
  if (!p) {
    // Размер пула пояса — как у основного (10) или KAM_ZONE_POOL_MAX: все компании пояса делят его в процессе.
    const max = Number(process.env.KAM_ZONE_POOL_MAX) > 0 ? Number(process.env.KAM_ZONE_POOL_MAX) : 10;
    p = createPool((base as unknown as { options: { connectionString: string } }).options.connectionString, tz, max);
    m.set(tz, p);
  }
  return p;
}

/** Закрыть пулы поясов вместе с основным (остановка процесса, тесты). */
export async function endZonePools(base: Db): Promise<void> {
  const m = BY_ZONE.get(base);
  if (m) { await Promise.all([...m.values()].map((p) => p.end())); m.clear(); }
}

/** Пояс компании: кешируется на минуту, сбрасывается при изменении компании. */
const zoneCache = new Map<string, { tz: string; at: number }>();
export const forgetClientZone = (clientId: string) => zoneCache.delete(clientId);
export async function clientZone(db: Db, clientId: string): Promise<string> {
  const hit = zoneCache.get(clientId);
  if (hit && Date.now() - hit.at < 60_000) return hit.tz;
  const tz = (await db.query<{ tz: string }>('select time_zone tz from kam.client where id=$1', [clientId])).rows[0]?.tz ?? APP_TZ;
  zoneCache.set(clientId, { tz, at: Date.now() });
  return tz;
}
/** Пул компании. */
export async function clientDb(db: Db, clientId: string): Promise<Db> {
  return poolFor(db, await clientZone(db, clientId));
}

export async function withTx<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await db.connect();
  try {
    await tx.query('begin');
    const result = await fn(tx);
    await tx.query('commit');
    return result;
  } catch (e) {
    await tx.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    tx.release();
  }
}

/** Транзакция только для чтения и проверок: всегда откатывается (предпросмотр команд). */
export async function withRollback<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const tx = await db.connect();
  try {
    await tx.query('begin');
    return await fn(tx);
  } finally {
    await tx.query('rollback').catch(() => undefined);
    tx.release();
  }
}

const migrationsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'migrations');

async function findMigrationsDir(): Promise<string> {
  // Из src/ (tsx) каталог на уровень выше, из dist/src/ — на два.
  for (const dir of [migrationsDir, path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations')]) {
    try { await readdir(dir); return dir; } catch { /* следующий вариант */ }
  }
  throw new Error('migrations directory not found');
}

/** Применяет SQL-миграции по порядку имён; каждая — в своей транзакции под общей рекомендательной блокировкой. */
export async function migrate(db: Db): Promise<string[]> {
  const dir = await findMigrationsDir();
  const files = (await readdir(dir)).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();
  const applied: string[] = [];
  const conn = await db.connect();
  try {
    await conn.query('select pg_advisory_lock(7240021)');
    await conn.query('create table if not exists public.schema_migration (name text primary key, applied_at timestamptz not null default now())');
    const done = new Set((await conn.query<{ name: string }>('select name from public.schema_migration')).rows.map((r) => r.name));
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(path.join(dir, file), 'utf8');
      await conn.query('begin');
      try {
        await conn.query(sql);
        await conn.query('insert into public.schema_migration(name) values ($1)', [file]);
        await conn.query('commit');
        applied.push(file);
      } catch (e) {
        await conn.query('rollback');
        throw new Error(`migration ${file} failed: ${(e as Error).message}`);
      }
    }
  } finally {
    await conn.query('select pg_advisory_unlock(7240021)').catch(() => undefined);
    conn.release();
  }
  return applied;
}
