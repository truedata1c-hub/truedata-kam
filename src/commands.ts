// Обёртка изменяющих команд: идемпотентность, ревизия кампании и журнал — в одной транзакции с изменением.

import { tt } from './i18n.js';
import { createHash, randomUUID } from 'node:crypto';
import type { Tx } from './db.js';
import { withTx } from './db.js';
import { ApiError, notFound } from './errors.js';
import type { Ctx } from './access.js';

export interface CommandResult {
  status: number;
  body: unknown;
  etag?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  if (v && typeof v === 'object') {
    return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + stableStringify((v as Record<string, unknown>)[k])).join(',') + '}';
  }
  return JSON.stringify(v ?? null);
}

export interface CommandRequest {
  method: string;
  path: string;
  idempotencyKey: string | undefined;
  body: unknown;
}

/**
 * Команда с Idempotency-Key. Ключ связан с пользователем, клиентом, методом, путём и хешем тела.
 * Повтор принятой команды возвращает сохранённый результат; тот же ключ с иным запросом — 409.
 * Ошибка откатывает и запись ключа, поэтому отклонённую команду можно повторить с тем же ключом.
 */
/**
 * Ответ для повтора команды без секретов: временный пароль показывается один раз (§13.4) и в базе не хранится даже
 * в сохранённом ответе. Повтор той же команды вернёт temporary_password: null и признак temporary_password_issued.
 */
export function withoutSecrets(body: unknown): unknown {
  if (Array.isArray(body)) return body.map(withoutSecrets);
  if (!body || typeof body !== 'object') return body;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body)) {
    if (k === 'temporary_password') {
      out[k] = null;
      if (v) out.temporary_password_issued = true;
    } else out[k] = withoutSecrets(v);
  }
  return out;
}

export async function runCommand(
  ctx: Ctx,
  req: CommandRequest,
  fn: (tx: Tx) => Promise<CommandResult>,
): Promise<CommandResult & { replay: boolean }> {
  if (!req.idempotencyKey) throw new ApiError(428, 'IDEMPOTENCY_KEY_REQUIRED', tt('Запрос отклонён: нет служебного заголовка. Обновите страницу и повторите.'));
  if (!isUuid(req.idempotencyKey)) throw new ApiError(400, 'INVALID_IDEMPOTENCY_KEY', tt('Запрос отклонён: неверный служебный заголовок. Обновите страницу и повторите.'));
  const bodyHash = createHash('sha256').update(stableStringify(req.body)).digest('hex');
  const perms = [...ctx.access.permissions].sort();
  return withTx(ctx.db, async (tx) => {
    const ins = await tx.query(
      `insert into kam.idempotency_request(client_id, actor_id, key, method, path, body_hash, result_status, result_body, actor_roles)
       values ($1,$2,$3,$4,$5,$6,0,'null',$7) on conflict do nothing returning key`,
      [ctx.clientId, ctx.principal.userId, req.idempotencyKey, req.method, req.path, bodyHash, perms]);
    if (ins.rowCount === 0) {
      const { rows } = await tx.query<{ method: string; path: string; body_hash: string; result_status: number; result_body: unknown; result_etag: string | null; actor_roles: string[] | null }>(
        'select method, path, body_hash, result_status, result_body, result_etag, actor_roles from kam.idempotency_request where client_id=$1 and actor_id=$2 and key=$3',
        [ctx.clientId, ctx.principal.userId, req.idempotencyKey]);
      const prev = rows[0]!;
      if (prev.method !== req.method || prev.path !== req.path || prev.body_hash !== bodyHash) {
        throw new ApiError(409, 'IDEMPOTENCY_KEY_REUSED', tt('Запрос отклонён: повтор служебного заголовка. Обновите страницу и повторите.'));
      }
      // Повтор не обходит текущую авторизацию: если полномочие отозвано, повтор отклоняется.
      if (prev.actor_roles && !prev.actor_roles.every((r) => (perms as string[]).includes(r))) {
        throw new ApiError(403, 'FORBIDDEN', tt('В вашей роли это действие недоступно.'));
      }
      return { status: prev.result_status, body: prev.result_body, etag: prev.result_etag ?? undefined, replay: true };
    }
    const result = await fn(tx);
    await tx.query(
      'update kam.idempotency_request set result_status=$4, result_body=$5, result_etag=$6 where client_id=$1 and actor_id=$2 and key=$3',
      [ctx.clientId, ctx.principal.userId, req.idempotencyKey, result.status, JSON.stringify(withoutSecrets(result.body ?? null)), result.etag ?? null]);
    return { ...result, replay: false };
  });
}

/** Ревизия кампании и её действующий КАМ: передача сети делает открытые формы устаревшими, как и правка кампании. */
export const campaignEtag = (id: string, revision: number, ownerId: string | null) => `"campaign:${id}:${revision}:${ownerId ? ownerId.slice(0, 8) : '-'}"`;

export interface LockedCampaign {
  id: string;
  revision: number;
  stage: string;
  owner_id: string | null;
  last_owner_id: string | null;
  network_id: string;
}

/** Сериализует изменение кампании как с переходом этапа, так и с передачей сети. */
export async function lockCampaignRecord(tx: Tx, clientId: string, id: string): Promise<LockedCampaign> {
  if (!isUuid(id)) throw notFound();
  const locked = await tx.query(
    `select c.id from kam.campaign c join kam.network n on n.client_id = c.client_id and n.id = c.network_id
      where c.client_id=$1 and c.id=$2 for share of n for update of c`, [clientId, id]);
  if (!locked.rowCount) throw notFound();
  // Отдельное чтение видит закрепление, которое могло смениться за время ожидания блокировки.
  const { rows } = await tx.query<LockedCampaign>(
    'select id, revision, stage, owner_id, last_owner_id, network_id from kam.campaign_with_owner where client_id=$1 and id=$2', [clientId, id]);
  return rows[0]!;
}

/** Устаревшая форма не затирает чужую правку (412). */
export async function lockCampaign(tx: Tx, ctx: Ctx, id: string, ifMatch: string | undefined): Promise<LockedCampaign> {
  if (!isUuid(id)) throw notFound();
  if (!ifMatch) throw new ApiError(428, 'REVISION_REQUIRED', tt('Запрос отклонён: нет версии карточки. Обновите карточку и повторите.'));
  const c = await lockCampaignRecord(tx, ctx.clientId, id);
  if (ifMatch.trim() !== campaignEtag(c.id, c.revision, c.owner_id)) {
    if (ifMatch.trim() === `"campaign:${c.id}:${c.revision}"` || ifMatch.trim().startsWith(`"campaign:${c.id}:${c.revision}:`)) {
      throw new ApiError(412, 'STALE_REVISION', tt('Ответственный КАМ по кампании сменился: сеть передана другому сотруднику. Обновите карточку.'), { current_revision: c.revision, owner_changed: true });
    }
    throw new ApiError(412, 'STALE_REVISION', tt('Кампанию уже изменил другой пользователь. Обновите карточку и повторите.'), { current_revision: c.revision });
  }
  return c;
}

export async function bumpCampaign(tx: Tx, ctx: Ctx, id: string): Promise<number> {
  const { rows } = await tx.query<{ revision: number }>(
    'update kam.campaign set revision = revision + 1, updated_at = now() where client_id=$1 and id=$2 returning revision', [ctx.clientId, id]);
  return rows[0]!.revision;
}

export interface AuditInput {
  entityType: string;
  entityId?: string | null;
  action: string;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
}

export async function audit(tx: Tx, ctx: Ctx, e: AuditInput): Promise<void> {
  await tx.query(
    `insert into kam.audit_event(client_id, id, entity_type, entity_id, action, before, after, reason, actor, request_id, impersonator)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [ctx.clientId, randomUUID(), e.entityType, e.entityId ?? null, e.action,
      e.before === undefined ? null : JSON.stringify(e.before), e.after === undefined ? null : JSON.stringify(e.after),
      e.reason ?? null, ctx.principal.userId, ctx.requestId, ctx.principal.impersonator?.userId ?? null]);
}

export async function campaignEvent(tx: Tx, ctx: Ctx, campaignId: string, kind: string,
  o: { from?: string | null; to?: string | null; comment?: string | null; payload?: unknown } = {}): Promise<void> {
  // Заместитель действует за ответственного КАМа: в истории «Б за А» (ТЗ §9.5).
  let onBehalf: string | null = null;
  if (ctx.access.covering.length) {
    const owner = (await tx.query<{ owner_id: string | null }>('select owner_id from kam.campaign_with_owner where client_id=$1 and id=$2', [ctx.clientId, campaignId])).rows[0]?.owner_id;
    if (owner && owner !== ctx.principal.userId && ctx.access.covering.includes(owner)) onBehalf = owner;
  }
  await tx.query(
    // clock_timestamp, а не now(): события одной транзакции (например, два перехода этапа подряд) упорядочены по времени.
    `insert into kam.campaign_event(client_id, id, campaign_id, kind, from_stage, to_stage, comment, payload, actor, at, impersonator, on_behalf_of)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9, clock_timestamp(), $10, $11)`,
    [ctx.clientId, randomUUID(), campaignId, kind, o.from ?? null, o.to ?? null, o.comment ?? null,
      o.payload === undefined ? null : JSON.stringify(o.payload), ctx.principal.userId, ctx.principal.impersonator?.userId ?? null, onBehalf]);
}
