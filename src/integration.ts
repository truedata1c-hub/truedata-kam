// Передача результата переговоров в «Договоры» основной системы (ТЗ §6.4–6.5, решения Сергея 01.12.2026).
// Мастер импорта, проверка файла и создание договора — в основной системе. Модуль открывает мастер, отдаёт ему
// данные кампании и хранит связь кампании с договором. Мастер обращается к модулю сервер к серверу тем же
// подписанным токеном, что и при входе; передавать может только ответственный КАМ кампании.

import { randomUUID } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Db, Tx } from './db.js';
import { withTx } from './db.js';
import { ApiError, invalid, notFound, required } from './errors.js';
import { loadAccess, type Ctx } from './access.js';
import { audit, campaignEvent, isUuid } from './commands.js';
import { reject as ssoReject, verifyToken, type SsoConfig } from './sso.js';
import { finalSnapshot } from './campaigns.js';
import * as documents from './documents.js';
import { currencyOf } from './money.js';
import { TAX_ID, type Country } from './companies.js';

/** Этапы, на которых результат переговоров можно передать в «Договоры». */
export const HANDOFF_STAGES = ['FINAL', 'CLOSED'];

/** Адрес мастера импорта договора с подстановками {campaign} и {client}; без настройки передача недоступна. */
export function handoffUrl(campaignId: string, clientCode: string, template = process.env.CONTRACT_IMPORT_URL ?? ''): string | null {
  if (!/^https?:\/\//.test(template)) return null;
  return template.replace(/\{campaign\}/g, encodeURIComponent(campaignId)).replace(/\{client\}/g, encodeURIComponent(clientCode));
}

/** Кампания, которую ответственный КАМ может передать: этап, финальная версия, нет действующего договора. */
export async function contractState(q: Pick<Tx, 'query'>, clientId: string, c: { id: string; stage: string; owner_id: string | null; final_version_id?: string | null }, userId: string) {
  const contract = (await q.query<{ id: string; contract_id: string; contract_number: string | null; contract_url: string | null; linked_at: string; file_name: string }>(
    `select cc.id, cc.contract_id, cc.contract_number, cc.contract_url, cc.linked_at, d.file_name
       from kam.campaign_contract cc join kam.document d on d.client_id = cc.client_id and d.id = cc.document_id
      where cc.client_id=$1 and cc.campaign_id=$2 and cc.unlinked_at is null`, [clientId, c.id])).rows[0] ?? null;
  const code = (await q.query<{ code: string }>('select code from kam.client where id=$1', [clientId])).rows[0]!.code;
  const url = handoffUrl(c.id, code);
  const canTransfer = Boolean(url) && !contract && c.owner_id === userId && HANDOFF_STAGES.includes(c.stage) && Boolean(c.final_version_id);
  return { contract, transfer_url: canTransfer ? url : null };
}

/**
 * Контекст запроса мастера: токен основной системы (подпись, iss, aud, срок, одноразовый jti), компания,
 * действующий сотрудник и проверка, что он — ответственный КАМ кампании на этапе передачи.
 * Любой отказ — без данных кампании.
 */
export async function integrationCtx(db: Db, cfg: SsoConfig | null, req: FastifyRequest, campaignId: string): Promise<Ctx> {
  if (!cfg) throw notFound();
  const header = req.headers.authorization ?? '';
  const token = /^Bearer\s+(.+)$/i.exec(header)?.[1];
  if (!token) throw new ApiError(401, 'UNAUTHENTICATED', 'Передайте токен основной системы.');
  const c = verifyToken(cfg, token);
  const used = await db.query('insert into kam.sso_token_use(issuer, jti, expires_at) values ($1,$2,to_timestamp($3)) on conflict do nothing', [c.iss, c.jti, c.exp]);
  if (!used.rowCount) throw ssoReject('replay');
  const client = (await db.query<{ id: string; disabled: boolean }>(
    'select id, disabled from kam.client where upper(code)=upper($1) order by code=$1 desc limit 1', [c.client])).rows[0];
  if (!client || client.disabled) throw notFound();
  const email = c.email.trim().toLowerCase();
  const user = (await db.query<{ id: string; email: string; display_name: string }>(
    `select u.id, u.email, u.display_name from kam.app_user u
      where not u.disabled and (u.id = (select user_id from kam.external_identity where issuer=$1 and subject=$2) or u.email = $3)
      order by (u.id = (select user_id from kam.external_identity where issuer=$1 and subject=$2)) desc nulls last limit 1`, [c.iss, c.sub, email])).rows[0];
  if (!user) throw notFound();
  const member = (await db.query('select 1 from kam.membership where client_id=$1 and user_id=$2 and active', [client.id, user.id])).rowCount;
  if (!member) throw notFound();
  const principal = { userId: user.id, email: user.email, displayName: user.display_name, clientIds: new Set([client.id]), mustChangePassword: false, via: 'SSO' as const, platformAdmin: false };
  const ctx: Ctx = { db, principal, clientId: client.id, requestId: req.id, access: await loadAccess(db, principal, client.id) };
  if (!isUuid(campaignId)) throw notFound();
  const k = (await db.query<{ owner_id: string | null; stage: string; final_version_id: string | null }>(
    'select owner_id, stage, final_version_id from kam.campaign_with_owner where client_id=$1 and id=$2', [client.id, campaignId])).rows[0];
  // Передаёт только ответственный КАМ (решение 01.12.2026): руководителю и согласующим кампания здесь «не существует».
  if (!k || k.owner_id !== user.id) throw notFound();
  if (!HANDOFF_STAGES.includes(k.stage) || !k.final_version_id) {
    throw new ApiError(409, 'NOT_FINAL', 'Передать в «Договоры» можно кампанию на этапе «Финальные условия» или «Завершена».');
  }
  return ctx;
}

export async function summary(ctx: Ctx, campaignId: string) {
  const snap = await finalSnapshot(ctx, campaignId);
  const client = (await ctx.db.query<{ code: string; country: Country }>('select code, country from kam.client where id=$1', [ctx.clientId])).rows[0]!;
  const k = (await ctx.db.query<{ id: string; stage: string; owner_id: string | null; final_version_id: string | null }>(
    'select id, stage, owner_id, final_version_id from kam.campaign_with_owner where client_id=$1 and id=$2', [ctx.clientId, campaignId])).rows[0]!;
  const state = await contractState(ctx.db, ctx.clientId, k, ctx.principal.userId);
  return { ...snap, client: client.code, currency: await currencyOf(ctx.db, ctx.clientId), tax_id_label: TAX_ID[client.country].label, contract: state.contract };
}

export async function listFiles(ctx: Ctx, campaignId: string) {
  const { rows } = await ctx.db.query(
    `select d.id, d.kind, d.file_name, d.mime, d.size_bytes::int size, d.sha256, d.uploaded_at, u.display_name uploaded_by_name
       from kam.document d join kam.employee_profile u on u.client_id = d.client_id and u.id = d.uploaded_by
      where d.client_id=$1 and d.campaign_id=$2 and d.archived_at is null order by d.uploaded_at desc`, [ctx.clientId, campaignId]);
  return { items: rows };
}

export const sendFile = (ctx: Ctx, campaignId: string, docId: string, reply: FastifyReply, frameAncestors: string) =>
  documents.sendFile(ctx, campaignId, docId, false, reply, frameAncestors);

export const uploadFile = (ctx: Ctx, campaignId: string, req: FastifyRequest) => documents.upload(ctx, campaignId, req, { forContract: true });

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max + 1) : '');

/** Связь с договором после «Импорт»: файл с такой контрольной суммой должен быть среди вложений кампании. */
export async function link(ctx: Ctx, campaignId: string, b: Record<string, unknown>) {
  const contractId = text(b.contract_id, 100);
  if (!contractId || contractId.length > 100) throw required('contract_id', 'Укажите идентификатор договора.');
  const number = text(b.contract_number, 100) || null;
  if (number && number.length > 100) throw invalid('contract_number', 'Номер договора: не длиннее 100 символов.');
  const url = text(b.contract_url, 1000) || null;
  if (url && (!/^https?:\/\//.test(url) || url.length > 1000)) throw invalid('contract_url', 'Ссылка на договор должна начинаться с https://.');
  const sha = text(b.file_sha256, 64).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha)) throw required('file_sha256', 'Укажите контрольную сумму SHA-256 проверенного файла.');
  return withTx(ctx.db, async (tx) => {
    const k = (await tx.query<{ final_version_id: string | null }>(
      'select final_version_id from kam.campaign where client_id=$1 and id=$2 for update', [ctx.clientId, campaignId])).rows[0]!;
    const doc = (await tx.query<{ id: string; file_name: string }>(
      'select id, file_name from kam.document where client_id=$1 and campaign_id=$2 and sha256=$3 and archived_at is null order by uploaded_at desc limit 1',
      [ctx.clientId, campaignId, sha])).rows[0];
    if (!doc) {
      throw new ApiError(422, 'FILE_NOT_IN_CAMPAIGN', 'Проверенного файла нет среди вложений кампании. Выберите вложение или загрузите файл в кампанию.', {}, 'file_sha256');
    }
    const active = (await tx.query<{ contract_id: string; file_sha256: string; contract_number: string | null; contract_url: string | null }>(
      'select contract_id, file_sha256, contract_number, contract_url from kam.campaign_contract where client_id=$1 and campaign_id=$2 and unlinked_at is null',
      [ctx.clientId, campaignId])).rows[0];
    if (active) {
      // Повтор того же сообщения мастера — тот же ответ; другой договор при действующей связи не принимается.
      if (active.contract_id === contractId && active.file_sha256 === sha) return { status: 200, body: { contract_id: contractId, document_id: doc.id, replay: true } };
      throw new ApiError(409, 'CONTRACT_EXISTS', `По кампании уже создан договор${active.contract_number ? ` № ${active.contract_number}` : ''}. Сначала отмените связь с ним.`);
    }
    const id = randomUUID();
    await tx.query(
      `insert into kam.campaign_contract(client_id, id, campaign_id, contract_id, contract_number, contract_url, document_id, file_sha256, final_version_id, linked_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [ctx.clientId, id, campaignId, contractId, number, url, doc.id, sha, k.final_version_id, ctx.principal.userId]);
    await campaignEvent(tx, ctx, campaignId, 'CONTRACT_LINKED', { payload: { contract_id: contractId, number, url, file_name: doc.file_name } });
    await audit(tx, ctx, { entityType: 'campaign', entityId: campaignId, action: 'CONTRACT_LINK', after: { contract_id: contractId, number, url, document_id: doc.id, sha256: sha } });
    return { status: 201, body: { contract_id: contractId, document_id: doc.id, replay: false } };
  });
}

/** Договор удалён или отменён в основной системе: связь закрывается, кампанию можно передать снова. */
export async function unlink(ctx: Ctx, campaignId: string, b: Record<string, unknown>) {
  const contractId = text(b.contract_id, 100);
  if (!contractId) throw required('contract_id', 'Укажите идентификатор договора.');
  const reason = text(b.reason, 1000) || null;
  return withTx(ctx.db, async (tx) => {
    const r = await tx.query<{ contract_number: string | null }>(
      `update kam.campaign_contract set unlinked_at=now(), unlinked_by=$4, unlink_reason=$5
        where client_id=$1 and campaign_id=$2 and contract_id=$3 and unlinked_at is null returning contract_number`,
      [ctx.clientId, campaignId, contractId, ctx.principal.userId, reason]);
    if (!r.rowCount) throw new ApiError(404, 'CONTRACT_NOT_LINKED', 'Действующей связи кампании с этим договором нет.');
    await campaignEvent(tx, ctx, campaignId, 'CONTRACT_UNLINKED', { comment: reason, payload: { contract_id: contractId, number: r.rows[0]!.contract_number } });
    await audit(tx, ctx, { entityType: 'campaign', entityId: campaignId, action: 'CONTRACT_UNLINK', after: { contract_id: contractId, reason } });
    return { status: 200, body: { contract_id: contractId, unlinked: true } };
  });
}
