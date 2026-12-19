// Передача результата переговоров в «Договоры» основной системы (ТЗ §6.4–6.5, решения Сергея 01.12.2026).
// Мастер импорта, проверка файла и создание договора — в основной системе. Модуль открывает мастер, отдаёт ему
// данные кампании и хранит связь кампании с договором. Сервер основной системы обращается к модулю токеном того же
// формата и с теми же ключами, что и при входе, но с отдельным адресатом (aud); передавать может только
// ответственный КАМ кампании с правом вести кампании.

import { tt } from './i18n.js';
import { randomUUID } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { clientDb, type Db, type Tx } from './db.js';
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

/** Адресат токенов мастера по умолчанию. Отличается от адресата входа: токен входа не открывает API мастера и наоборот. */
export const CONTRACT_API_AUDIENCE = 'pharmacheck-kam-contracts';

export interface HandoffConfig {
  /** Адрес мастера импорта с подстановками {campaign} и {client}. */
  importUrl: string;
  /** Адресат (aud) токенов, которыми сервер основной системы вызывает API мастера. */
  audience: string;
  /** Допустимые адреса ссылок на договор: адрес мастера и дополнительные из CONTRACT_URL_ORIGINS. */
  urlOrigins: string[];
}

/**
 * Настройка передачи. Без адреса мастера передача выключена целиком: кнопки нет, API мастера отвечает 404.
 * Читается при каждом запросе — включение и выключение не требует перезапуска логики, только переменных окружения.
 */
export function handoffConfig(env: NodeJS.ProcessEnv = process.env): HandoffConfig | null {
  const importUrl = (env.CONTRACT_IMPORT_URL ?? '').trim();
  if (!/^https?:\/\/[^/{}]+/.test(importUrl)) return null;
  let origin: string;
  try { origin = new URL(importUrl.replace(/\{(campaign|client)\}/g, 'x')).origin; } catch { return null; }
  const extra = (env.CONTRACT_URL_ORIGINS ?? '').split(/[\s,]+/).filter((o) => /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(o)).map((o) => o.toLowerCase());
  return { importUrl, audience: (env.CONTRACT_API_AUDIENCE ?? '').trim() || CONTRACT_API_AUDIENCE, urlOrigins: [origin, ...extra] };
}

/** Адрес мастера для кампании; null — передача не настроена. */
export function handoffUrl(campaignId: string, clientCode: string, cfg = handoffConfig()): string | null {
  if (!cfg) return null;
  return cfg.importUrl.replace(/\{campaign\}/g, encodeURIComponent(campaignId)).replace(/\{client\}/g, encodeURIComponent(clientCode));
}

type HandoffCampaign = { id: string; stage: string; owner_id: string | null; final_version_id?: string | null };

/** Передавать может только ответственный КАМ с действующим правом вести кампании (решение 01.12.2026). */
export const mayHandoff = (c: HandoffCampaign, userId: string, permissions: ReadonlySet<string>) =>
  c.owner_id === userId && permissions.has('CAMPAIGN_EDIT');

/** Действующая связь с договором и адрес мастера, если кампанию можно передать сейчас этому сотруднику. */
export async function contractState(q: Pick<Tx, 'query'>, clientId: string, c: HandoffCampaign, userId: string, permissions: ReadonlySet<string>) {
  const contract = (await q.query<{ id: string; contract_id: string; contract_number: string; contract_url: string; linked_at: string; file_name: string }>(
    `select cc.id, cc.contract_id, cc.contract_number, cc.contract_url, cc.linked_at, d.file_name
       from kam.campaign_contract cc join kam.document d on d.client_id = cc.client_id and d.id = cc.document_id
      where cc.client_id=$1 and cc.campaign_id=$2 and cc.unlinked_at is null`, [clientId, c.id])).rows[0] ?? null;
  const code = (await q.query<{ code: string }>('select code from kam.client where id=$1', [clientId])).rows[0]!.code;
  const url = handoffUrl(c.id, code);
  const canTransfer = Boolean(url) && !contract && mayHandoff(c, userId, permissions) && HANDOFF_STAGES.includes(c.stage) && Boolean(c.final_version_id);
  return { contract, transfer_url: canTransfer ? url : null };
}

/**
 * Проверка кампании для мастера: ответственный КАМ с правом CAMPAIGN_EDIT и (кроме отмены связи) этап передачи.
 * Вызывается при входе в запрос и повторно внутри транзакции записи — после блокировки кампании.
 */
async function assertHandoff(q: Pick<Tx, 'query'>, ctx: Ctx, campaignId: string, stage: boolean) {
  const k = (await q.query<HandoffCampaign>(
    'select id, owner_id, stage, final_version_id from kam.campaign_with_owner where client_id=$1 and id=$2', [ctx.clientId, campaignId])).rows[0];
  // Руководителю, согласующим и сотруднику без права вести кампании кампания здесь «не существует».
  if (!k || !mayHandoff(k, ctx.principal.userId, ctx.access.permissions)) throw notFound();
  if (stage && (!HANDOFF_STAGES.includes(k.stage) || !k.final_version_id)) {
    throw new ApiError(409, 'NOT_FINAL', tt('Передать в «Договоры» можно кампанию на этапе «Финальные условия» или «Завершена».'));
  }
}

/**
 * Контекст запроса мастера: передача включена, токен сервера основной системы (подпись, iss, отдельный aud, срок,
 * одноразовый jti), компания, сотрудник (как при входе: связанная учётная запись платформы не подменяется
 * поиском по почте), действующее членство и проверка кампании. Любой отказ — без данных кампании.
 */
export async function integrationCtx(db: Db, sso: SsoConfig | null, req: FastifyRequest, campaignId: string, o: { stage?: boolean } = {}): Promise<Ctx> {
  const hc = handoffConfig();
  if (!sso || !hc || hc.audience === sso.audience) throw notFound();
  const header = req.headers.authorization ?? '';
  const token = /^Bearer\s+(.+)$/i.exec(header)?.[1];
  if (!token) throw new ApiError(401, 'UNAUTHENTICATED', tt('Передайте токен основной системы.'));
  const c = verifyToken({ ...sso, audience: hc.audience }, token);
  const used = await db.query('insert into kam.sso_token_use(issuer, jti, expires_at) values ($1,$2,to_timestamp($3)) on conflict do nothing', [c.iss, c.jti, c.exp]);
  if (!used.rowCount) throw ssoReject('replay');
  const client = (await db.query<{ id: string; disabled: boolean }>(
    'select id, disabled from kam.client where upper(code)=upper($1) order by code=$1 desc limit 1', [c.client])).rows[0];
  if (!client || client.disabled) throw notFound();
  type U = { id: string; email: string; display_name: string; disabled: boolean };
  const linked = (await db.query<{ user_id: string }>('select user_id from kam.external_identity where issuer=$1 and subject=$2', [c.iss, c.sub])).rows[0]?.user_id;
  const user = linked
    ? (await db.query<U>('select id, email, display_name, disabled from kam.app_user where id=$1', [linked])).rows[0]
    : (await db.query<U>('select id, email, display_name, disabled from kam.app_user where email=$1', [c.email.trim().toLowerCase()])).rows[0];
  if (!user || user.disabled) throw notFound();
  const member = (await db.query('select 1 from kam.membership where client_id=$1 and user_id=$2 and active', [client.id, user.id])).rowCount;
  if (!member) throw notFound();
  if (!isUuid(campaignId)) throw notFound();
  const principal = { userId: user.id, email: user.email, displayName: user.display_name, clientIds: new Set([client.id]), mustChangePassword: false, via: 'SSO' as const, platformAdmin: false, impersonator: null };
  // Запросы компании — через пул её часового пояса (v0.10.0).
  const cdb = await clientDb(db, client.id);
  const ctx: Ctx = { db: cdb, principal, clientId: client.id, requestId: req.id, access: await loadAccess(cdb, principal, client.id) };
  await assertHandoff(cdb, ctx, campaignId, o.stage ?? true);
  return ctx;
}

export async function summary(ctx: Ctx, campaignId: string) {
  const snap = await finalSnapshot(ctx, campaignId);
  const client = (await ctx.db.query<{ code: string; country: Country }>('select code, country from kam.client where id=$1', [ctx.clientId])).rows[0]!;
  const k = (await ctx.db.query<{ id: string; stage: string; owner_id: string | null; final_version_id: string | null }>(
    'select id, stage, owner_id, final_version_id from kam.campaign_with_owner where client_id=$1 and id=$2', [ctx.clientId, campaignId])).rows[0]!;
  const state = await contractState(ctx.db, ctx.clientId, k, ctx.principal.userId, ctx.access.permissions);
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

/** Файл из мастера: права, закрепление и этап перепроверяются под блокировками в транзакции записи. */
export const uploadFile = (ctx: Ctx, campaignId: string, req: FastifyRequest) =>
  documents.upload(ctx, campaignId, req, { forContract: true, beforeWrite: (tx) => lockForHandoff(tx, ctx, campaignId, true) });

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max + 1) : '');

/**
 * Транзакция записи: блокирует то, что меняют конкурирующие действия администратора, и проверяет всё заново
 * по данным под блокировкой. Порядок блокировок совпадает с действиями администратора (компания → членство →
 * роли → кампания → сеть), чтобы не было взаимных блокировок:
 * - компания (отключение компании блокирует её строку на запись);
 * - членство сотрудника (изменение ролей и доступа сотрудника блокирует его на запись);
 * - бизнес-роли сотрудника (изменение полномочий роли блокирует её на запись);
 * - кампания, затем сеть кампании (закрепление и открепление сети блокируют её на запись).
 * Права перечитываются под этими блокировками: отозванное за время запроса право операцию не пропускает.
 */
async function lockForHandoff(tx: Tx, ctx: Ctx, campaignId: string, stage: boolean) {
  const uid = ctx.principal.userId;
  const client = (await tx.query<{ disabled: boolean }>('select disabled from kam.client where id=$1 for share', [ctx.clientId])).rows[0];
  if (!client || client.disabled) throw notFound();
  const member = (await tx.query<{ active: boolean }>(
    'select active from kam.membership where client_id=$1 and user_id=$2 for share', [ctx.clientId, uid])).rows[0];
  const user = (await tx.query<{ disabled: boolean }>('select disabled from kam.app_user where id=$1 for share', [uid])).rows[0];
  if (!member?.active || !user || user.disabled) throw notFound();
  await tx.query(
    `select r.id from kam.business_role r join kam.user_business_role ur on ur.client_id = r.client_id and ur.role_id = r.id
      where ur.client_id=$1 and ur.user_id=$2 order by r.id for share of r`, [ctx.clientId, uid]);
  ctx.access = await loadAccess(tx, ctx.principal, ctx.clientId);
  const k = (await tx.query<{ final_version_id: string | null; network_id: string }>(
    'select final_version_id, network_id from kam.campaign where client_id=$1 and id=$2 for update', [ctx.clientId, campaignId])).rows[0];
  if (!k) throw notFound();
  await tx.query('select 1 from kam.network where client_id=$1 and id=$2 for share', [ctx.clientId, k.network_id]);
  await assertHandoff(tx, ctx, campaignId, stage);
  return k;
}

type Link = { campaign_id: string; contract_number: string; contract_url: string; document_id: string; file_sha256: string; unlinked_at: string | null };

/**
 * Связь с договором после «Импорт». Первичная регистрация: номер, ссылка https на адрес основной системы и файл,
 * который сейчас есть среди вложений кампании. Повтор сообщения о том же договоре отвечает сохранённым результатом
 * (исходный document_id, признак active) и ничего не меняет: отменённая связь повтором не восстанавливается.
 */
export async function link(ctx: Ctx, campaignId: string, b: Record<string, unknown>) {
  const contractId = text(b.contract_id, 100);
  if (!contractId || contractId.length > 100) throw required('contract_id', tt('Укажите идентификатор договора.'));
  const number = text(b.contract_number, 100);
  if (!number) throw required('contract_number', tt('Укажите номер договора.'));
  if (number.length > 100) throw invalid('contract_number', tt('Номер договора: не длиннее 100 символов.'));
  const url = text(b.contract_url, 1000);
  if (!url) throw required('contract_url', tt('Укажите ссылку на договор в основной системе.'));
  let origin = '';
  try { origin = new URL(url).origin.toLowerCase(); } catch { /* ниже — отказ */ }
  const origins = handoffConfig()?.urlOrigins ?? [];
  if (url.length > 1000 || !url.startsWith('https://') || !origins.includes(origin)) {
    throw invalid('contract_url', tt('Ссылка на договор должна вести по https на адрес основной системы.'));
  }
  const sha = text(b.file_sha256, 64).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha)) throw required('file_sha256', tt('Укажите контрольную сумму SHA-256 проверенного файла.'));
  return withTx(ctx.db, async (tx) => {
    const k = await lockForHandoff(tx, ctx, campaignId, true);
    // Отмена дошла раньше создания: связь не открывается, отмена остаётся в силе.
    const cancelled = (await tx.query<{ campaign_id: string }>(
      'select campaign_id from kam.campaign_contract_cancel where client_id=$1 and contract_id=$2', [ctx.clientId, contractId])).rows[0];
    if (cancelled) {
      if (cancelled.campaign_id !== campaignId) throw new ApiError(409, 'CONTRACT_OTHER_CAMPAIGN', tt('Этот договор относится к другой кампании.'));
      return { status: 200, body: { contract_id: contractId, document_id: null, active: false, replay: false, cancelled: true } };
    }
    const prev = (await tx.query<Link>(
      'select campaign_id, contract_number, contract_url, document_id, file_sha256, unlinked_at from kam.campaign_contract where client_id=$1 and contract_id=$2',
      [ctx.clientId, contractId])).rows[0];
    if (prev) {
      if (prev.campaign_id !== campaignId) throw new ApiError(409, 'CONTRACT_OTHER_CAMPAIGN', tt('Этот договор уже связан с другой кампанией.'));
      // Повтор принятого сообщения: сохранённый результат. Расхождение реквизитов — отказ, а не тихое игнорирование.
      if (prev.file_sha256 !== sha || prev.contract_number !== number || prev.contract_url !== url) {
        throw new ApiError(409, 'CONTRACT_MISMATCH', tt('Договор уже зарегистрирован с другим номером, ссылкой или файлом.'));
      }
      return { status: 200, body: { contract_id: contractId, document_id: prev.document_id, active: !prev.unlinked_at, replay: true } };
    }
    const active = (await tx.query<{ contract_number: string }>(
      'select contract_number from kam.campaign_contract where client_id=$1 and campaign_id=$2 and unlinked_at is null', [ctx.clientId, campaignId])).rows[0];
    if (active) throw new ApiError(409, 'CONTRACT_EXISTS', tt('По кампании уже создан договор № {contract_number}. Сначала отмените связь с ним.', { contract_number: active.contract_number }));
    const doc = (await tx.query<{ id: string; file_name: string }>(
      'select id, file_name from kam.document where client_id=$1 and campaign_id=$2 and sha256=$3 and archived_at is null order by uploaded_at desc limit 1',
      [ctx.clientId, campaignId, sha])).rows[0];
    if (!doc) {
      throw new ApiError(422, 'FILE_NOT_IN_CAMPAIGN', tt('Проверенного файла нет среди вложений кампании. Выберите вложение или загрузите файл в кампанию.'), {}, 'file_sha256');
    }
    const id = randomUUID();
    await tx.query(
      `insert into kam.campaign_contract(client_id, id, campaign_id, contract_id, contract_number, contract_url, document_id, file_sha256, final_version_id, linked_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [ctx.clientId, id, campaignId, contractId, number, url, doc.id, sha, k.final_version_id, ctx.principal.userId]);
    await campaignEvent(tx, ctx, campaignId, 'CONTRACT_LINKED', { payload: { contract_id: contractId, number, url, file_name: doc.file_name } });
    await audit(tx, ctx, { entityType: 'campaign', entityId: campaignId, action: 'CONTRACT_LINK', after: { contract_id: contractId, contract_number: number, url, document_id: doc.id, sha256: sha } });
    return { status: 201, body: { contract_id: contractId, document_id: doc.id, active: true, replay: false } };
  });
}

/**
 * Договор удалён или отменён в основной системе: связь закрывается, кампанию можно передать снова. Повтор — тот же
 * ответ. Если сообщение о создании ещё не дошло, отмена сохраняется заранее и запоздалое создание связь не откроет.
 */
export async function unlink(ctx: Ctx, campaignId: string, b: Record<string, unknown>) {
  const contractId = text(b.contract_id, 100);
  if (!contractId || contractId.length > 100) throw required('contract_id', tt('Укажите идентификатор договора.'));
  const reason = text(b.reason, 1000) || null;
  if (reason && reason.length > 1000) throw invalid('reason', tt('Причина: не длиннее 1000 символов.'));
  return withTx(ctx.db, async (tx) => {
    await lockForHandoff(tx, ctx, campaignId, false);
    const prev = (await tx.query<Link>(
      'select campaign_id, contract_number, contract_url, document_id, file_sha256, unlinked_at from kam.campaign_contract where client_id=$1 and contract_id=$2',
      [ctx.clientId, contractId])).rows[0];
    if (prev && prev.campaign_id !== campaignId) throw new ApiError(409, 'CONTRACT_OTHER_CAMPAIGN', tt('Этот договор связан с другой кампанией.'));
    if (!prev) {
      const early = await tx.query<{ campaign_id: string }>(
        `insert into kam.campaign_contract_cancel(client_id, campaign_id, contract_id, reason, cancelled_by) values ($1,$2,$3,$4,$5)
         on conflict (client_id, contract_id) do nothing returning campaign_id`, [ctx.clientId, campaignId, contractId, reason, ctx.principal.userId]);
      if (!early.rowCount) {
        const other = (await tx.query<{ campaign_id: string }>(
          'select campaign_id from kam.campaign_contract_cancel where client_id=$1 and contract_id=$2', [ctx.clientId, contractId])).rows[0]!;
        if (other.campaign_id !== campaignId) throw new ApiError(409, 'CONTRACT_OTHER_CAMPAIGN', tt('Этот договор относится к другой кампании.'));
        return { status: 200, body: { contract_id: contractId, unlinked: true, linked: false, replay: true } };
      }
      await audit(tx, ctx, { entityType: 'campaign', entityId: campaignId, action: 'CONTRACT_UNLINK', after: { contract_id: contractId, reason, before_link: true } });
      return { status: 200, body: { contract_id: contractId, unlinked: true, linked: false, replay: false } };
    }
    if (prev.unlinked_at) return { status: 200, body: { contract_id: contractId, unlinked: true, linked: true, replay: true } };
    await tx.query(
      `update kam.campaign_contract set unlinked_at=now(), unlinked_by=$4, unlink_reason=$5
        where client_id=$1 and campaign_id=$2 and contract_id=$3 and unlinked_at is null`,
      [ctx.clientId, campaignId, contractId, ctx.principal.userId, reason]);
    await campaignEvent(tx, ctx, campaignId, 'CONTRACT_UNLINKED', { comment: reason, payload: { contract_id: contractId, number: prev.contract_number } });
    await audit(tx, ctx, { entityType: 'campaign', entityId: campaignId, action: 'CONTRACT_UNLINK', after: { contract_id: contractId, contract_number: prev.contract_number, reason } });
    return { status: 200, body: { contract_id: contractId, unlinked: true, linked: true, replay: false } };
  });
}
