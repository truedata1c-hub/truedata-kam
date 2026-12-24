import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import multipart from '@fastify/multipart';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { clientDb, forgetClientZone, type Db, type Tx } from './db.js';
import { ApiError, fromPg, notFound } from './errors.js';
import { adminSessionValid, changePassword, createImpersonationSession, login, logout, principalFromToken, SESSION_TTL_HOURS, type Principal } from './auth.js';
import { type Ctx, loadAccess, requirePermission } from './access.js';
import { type CommandResult, isUuid, runCommand } from './commands.js';
import { consumeToken, type SsoConfig } from './sso.js';
import { demoPlatform, type DemoPlatformConfig } from './demoPlatform.js';
import * as campaigns from './campaigns.js';
import * as admin from './admin.js';
import { networkEntities, reference } from './reference.js';
import * as versions from './versions.js';
import * as documents from './documents.js';
import * as prior from './prior.js';
import * as settings from './settings.js';
import * as offer from './offer.js';
import * as linked from './linked.js';
import * as offboarding from './offboarding.js';
import * as mdm from './mdm.js';
import * as routeTemplates from './routes.js';
import * as approval from './approval.js';
import * as notifications from './notify.js';
import * as network from './network.js';
import { analytics } from './analytics.js';
import * as planning from './planning.js';
import * as market from './market.js';
import { backupStatus } from './ops.js';
import * as companies from './companies.js';
import * as integration from './integration.js';
import { currencyOf } from './money.js';
import { BRANDS, brandForHost, type BrandCode } from './brand.js';
import { compareWorkbook, parsePositions, parseVersion, positionTemplate, versionTemplate } from './excel.js';
import { MAX_FILE_BYTES } from './files.js';
import { clientLocaleCache, enterRequest, setRequestLocale, type Locale, tt } from './i18n.js';

export interface AppOptions {
  db: Db;
  logger?: boolean;
  secureCookies?: boolean;
  /** Каталог собранного интерфейса (web/dist). Без него сервис отдаёт только API. */
  webRoot?: string;
  trustProxy?: number | false;
  sso?: SsoConfig | null;
  /** Адреса, которым разрешено встраивать модуль (Content-Security-Policy: frame-ancestors). */
  frameAncestors?: string[];
  demoPlatform?: DemoPlatformConfig | null;
}

const COOKIE = 'kam_session';
/** Собственная сессия администратора на время работы «от имени» сотрудника — для возврата без пароля. */
const RETURN_COOKIE = 'kam_return';
const BASE = '/api/kam/v1';

declare module 'fastify' {
  interface FastifyRequest { principal: Principal | null }
}

export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ?? false,
    genReqId: () => randomUUID(),
    bodyLimit: 1024 * 1024,
    trustProxy: opts.trustProxy ? (_addr: string, hop: number) => hop < (opts.trustProxy as number) : false,
  });
  const routes: { method: string; url: string }[] = [];
  app.addHook('onRoute', (r) => { for (const m of [r.method].flat()) routes.push({ method: m, url: r.url }); });
  app.decorate('kamRoutes', routes);
  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: MAX_FILE_BYTES, files: 1 } });
  app.decorateRequest('principal', null);

  // Язык ответа (v0.9.0): весь запрос выполняется в контексте языка; для адресов компании — язык компании.
  app.addHook('onRequest', (_req, _reply, done) => enterRequest(done));
  app.addHook('preHandler', async (req) => {
    const clientId = (req.params as { clientId?: string } | undefined)?.clientId;
    if (!clientId || !/^[0-9a-f-]{36}$/i.test(clientId)) {
      // Вне компании (вход, /me, платформа) язык ещё не известен серверу: берётся язык интерфейса из заголовка
      // x-kam-locale (v0.10.3). Иначе ошибка входа на английской странице приходила по-русски.
      const ui = req.headers['x-kam-locale'];
      if (ui === 'en' || ui === 'ru') setRequestLocale(ui);
      return;
    }
    const hit = clientLocaleCache.get(clientId);
    if (hit && Date.now() - hit.at < 10_000) { setRequestLocale(hit.locale); return; }
    const r = (await opts.db.query<{ locale: Locale }>('select locale from kam.client where id=$1', [clientId])).rows[0];
    const locale: Locale = r?.locale === 'en' ? 'en' : 'ru';
    clientLocaleCache.set(clientId, { locale, at: Date.now() });
    setRequestLocale(locale);
  });

  const frameAncestors = ["'self'", ...(opts.frameAncestors ?? [])].join(' ');
  app.addHook('onSend', async (_req, reply) => {
    // Файлы документов задают собственную, более строгую политику (documents.sendFile).
    if (reply.getHeader('x-kam-file')) reply.removeHeader('x-kam-file');
    else reply.header('Content-Security-Policy', `frame-ancestors ${frameAncestors}`);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'same-origin');
  });

  app.setErrorHandler((err: unknown, req, reply) => {
    const api = err instanceof ApiError ? err : fromPg(err);
    if (api) return reply.status(api.status).send({ error: { code: api.code, message: api.message, field: api.field, details: api.details }, request_id: req.id });
    const e = err as { statusCode?: number; code?: string; message?: string };
    if (e.statusCode === 400 && /JSON/i.test(e.message ?? '')) {
      return reply.status(400).send({ error: { code: 'INVALID_JSON', message: tt('Не удалось обработать запрос. Обновите страницу и повторите.'), field: null, details: {} }, request_id: req.id });
    }
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      return reply.status(e.statusCode).send({ error: { code: 'BAD_REQUEST', message: tt('Не удалось обработать запрос. Обновите страницу и повторите.'), field: null, details: {} }, request_id: req.id });
    }
    req.log.error(err);
    return reply.status(500).send({ error: { code: 'INTERNAL', message: tt('Внутренняя ошибка сервера.'), field: null, details: {} }, request_id: req.id });
  });

  const tokenOf = (req: FastifyRequest) => {
    const auth = req.headers.authorization;
    return auth?.startsWith('Bearer ') ? auth.slice(7) : req.cookies[COOKIE];
  };
  const setSession = (reply: FastifyReply, token: string) => reply.setCookie(COOKIE, token, {
    // Lax: cookie остаётся «своей» во встроенном окне платформы на том же домене второго уровня (ТЗ §2.2).
    path: '/', httpOnly: true, sameSite: 'lax', secure: opts.secureCookies ?? false, maxAge: SESSION_TTL_HOURS * 3600,
  });

  // Бренд по адресу запроса (§13.3.1): за прокси — исходный адрес из X-Forwarded-Host.
  const brandOf = (req: FastifyRequest): BrandCode =>
    brandForHost((opts.trustProxy ? req.headers['x-forwarded-host'] as string | undefined : undefined) ?? req.headers.host);

  app.addHook('onRequest', async (req) => {
    if (!req.url.startsWith('/api/')) return;
    // Защита от межсайтовых запросов: при входе по cookie изменяющий запрос обязан нести служебный заголовок,
    // который браузер не добавит к запросу с чужой страницы (поддомены *.truedata.tech для cookie — «тот же сайт»).
    // Интерфейс модуля передаёт Idempotency-Key в каждом изменяющем запросе, включая загрузку файлов.
    const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    const viaCookie = !req.headers.authorization?.startsWith('Bearer ') && Boolean(req.cookies[COOKIE]);
    if (unsafe && viaCookie && !req.headers['idempotency-key'] && !req.url.startsWith(`${BASE}/auth/login`)) {
      throw new ApiError(403, 'CSRF_HEADER_REQUIRED', tt('Запрос отклонён: нет служебного заголовка. Обновите страницу и повторите.'));
    }
    req.principal = await principalFromToken(opts.db, tokenOf(req), (req.params as { clientId?: string }).clientId, brandOf(req));
    if (req.principal?.mustChangePassword && req.method !== 'GET' && !req.url.startsWith(`${BASE}/me/password`) && !req.url.startsWith(`${BASE}/auth/`)) {
      throw new ApiError(403, 'PASSWORD_CHANGE_REQUIRED', tt('Смените временный пароль, чтобы продолжить работу.'));
    }
  });

  // Адреса платформы, которой разрешено встраивать модуль: встроенный модуль отправляет сообщения только им.
  const embedOrigins = opts.frameAncestors ?? [];
  app.get(`${BASE}/brand`, async (req) => ({ ...BRANDS[brandOf(req)], embed_origins: embedOrigins }));

  app.get('/healthz', async () => {
    await opts.db.query('select 1');
    return { ok: true, version: process.env.APP_VERSION ?? 'dev' };
  });

  // Вход ------------------------------------------------------------------

  app.post(`${BASE}/auth/login`, async (req, reply) => {
    const b = (req.body ?? {}) as { email?: unknown; password?: unknown };
    if (typeof b.email !== 'string' || typeof b.password !== 'string') throw new ApiError(400, 'INVALID_JSON', tt('Укажите почту и пароль.'));
    const s = await login(opts.db, b.email, b.password, req.ip);
    setSession(reply, s.token);
    return { token: s.token, expires_at: s.expiresAt.toISOString(), must_change_password: s.mustChangePassword };
  });

  app.post(`${BASE}/auth/logout`, async (req, reply) => {
    const token = tokenOf(req);
    if (token) await logout(opts.db, token);
    // Выход из режима «от имени» закрывает и сессию администратора: «Выйти» значит выйти совсем.
    const back = req.cookies[RETURN_COOKIE];
    if (back) await logout(opts.db, back);
    reply.clearCookie(COOKIE, { path: '/' });
    reply.clearCookie(RETURN_COOKIE, { path: '/' });
    return { ok: true };
  });

  /** Возврат из режима «от имени» к своей учётной записи (§13.5.1). */
  app.post(`${BASE}/auth/impersonation/stop`, async (req, reply) => {
    const p = me(req);
    if (!p.impersonator) throw new ApiError(409, 'NOT_IMPERSONATING', tt('Вы работаете под своей учётной записью.'));
    const token = tokenOf(req)!;
    const back = req.cookies[RETURN_COOKIE];
    const clientId = [...p.clientIds][0] ?? null;
    const expires = back ? await adminSessionValid(opts.db, back, p.impersonator.userId) : null;
    if (clientId) {
      await opts.db.query(`insert into kam.audit_event(client_id, id, entity_type, entity_id, action, actor, request_id)
        values ($1, gen_random_uuid(), 'user', $2, 'IMPERSONATE_STOP', $3, $4)`, [clientId, p.userId, p.impersonator.userId, req.id]);
    }
    await logout(opts.db, token);
    reply.clearCookie(RETURN_COOKIE, { path: '/' });
    if (!back || !expires) {
      reply.clearCookie(COOKIE, { path: '/' });
      return { ok: true, relogin: true, client_id: clientId };
    }
    setSession(reply, back);
    return { ok: true, relogin: false, client_id: clientId };
  });

  /** Сквозной вход: платформа открывает /sso?token=… во встроенном окне; модуль ставит сессию и открывает рабочую область. */
  app.get('/sso', async (req, reply) => {
    const q = req.query as { token?: string; embed?: string; next?: string };
    const next = typeof q.next === 'string' && /^\/[A-Za-z0-9/_\-#?=&.]*$/.test(q.next) && !q.next.startsWith('//') ? q.next : '/';
    if (!opts.sso) return ssoPage(reply, 503, tt('Сквозной вход не настроен на этом стенде.'));
    if (typeof q.token !== 'string' || !q.token) return ssoPage(reply, 400, tt('Нет токена входа. Откройте раздел из платформы заново.'));
    try {
      const s = await consumeToken(opts.db, opts.sso, q.token, brandOf(req));
      setSession(reply, s.token);
      const target = new URL(next, 'http://x');
      target.searchParams.set('client', s.clientId);
      if (q.embed === '1') target.searchParams.set('embed', '1');
      return reply.redirect(target.pathname + target.search + target.hash, 303);
    } catch (e) {
      if (e instanceof ApiError) return ssoPage(reply, e.status, e.message);
      throw e;
    }
  });

  if (opts.demoPlatform) await demoPlatform(app, opts.db, opts.demoPlatform);

  const me = (req: FastifyRequest): Principal => {
    if (!req.principal) throw new ApiError(401, 'UNAUTHENTICATED', tt('Войдите в систему.'));
    return req.principal;
  };

  app.get(`${BASE}/me`, async (req) => {
    const p = me(req);
    const ids = [...p.clientIds];
    const clients = ids.length
      ? (await opts.db.query<{ id: string; code: string; name: string; display_name: string; country: companies.Country }>(
        `select c.id, c.code, c.name, u.display_name, c.country, c.currency, c.demo, c.login_mode, c.locale from kam.client c join kam.employee_profile u on u.client_id = c.id
          where c.id = any($1) and u.id = $2 order by c.name`, [ids, p.userId])).rows
      : [];
    const list = [];
    for (const c of clients) {
      // «Сегодня» для доступа и замещений — по часовому поясу компании (v0.10.0).
      const cdb = await clientDb(opts.db, c.id);
      const a = await loadAccess(cdb, p, c.id);
      // Кого пользователь замещает сегодня: пометка в портфеле и карточке кампании (ТЗ §9.5).
      const covering = (await cdb.query<{ user_id: string; name: string; to: string }>(
        `select s.user_id, u.display_name name, (upper(s.valid) - 1)::text "to" from kam.substitution s
           join kam.employee_profile u on u.client_id = s.client_id and u.id = s.user_id
          where s.client_id=$1 and s.deputy_id=$2 and s.valid @> current_date order by u.display_name`, [c.id, p.userId])).rows;
      // Кто замещает самого пользователя сегодня: плашка «Вас замещает…» с кнопкой «Завершить замещение» (решение Сергея 11.12.2026).
      const coveredBy = (await cdb.query<{ id: string; deputy_id: string; name: string; to: string }>(
        `select s.id, s.deputy_id, d.display_name name, (upper(s.valid) - 1)::text "to" from kam.substitution s
           join kam.employee_profile d on d.client_id = s.client_id and d.id = s.deputy_id
          where s.client_id=$1 and s.user_id=$2 and s.valid @> current_date order by d.display_name`, [c.id, p.userId])).rows;
      list.push({ ...c, tax_id_label: companies.TAX_ID[c.country].label, roles: a.roleNames, permissions: [...a.permissions].sort(), scopes: [...a.scopes].sort(), covering, covered_by: coveredBy });
    }
    return { user_id: p.userId, email: p.email, display_name: p.displayName, must_change_password: p.mustChangePassword, via: p.via,
      platform_admin: p.platformAdmin, brand: brandOf(req), companies: list,
      impersonator: p.impersonator ? { user_id: p.impersonator.userId, display_name: p.impersonator.displayName } : null };
  });

  app.post(`${BASE}/me/password`, async (req) => {
    const p = me(req);
    if (p.impersonator) throw new ApiError(403, 'IMPERSONATING', tt('Пароль сотрудника нельзя сменить из режима «от имени». Вернитесь к своей учётной записи.'));
    const b = (req.body ?? {}) as { current_password?: unknown; new_password?: unknown };
    if (typeof b.current_password !== 'string' || typeof b.new_password !== 'string') throw new ApiError(400, 'INVALID_JSON', tt('Укажите текущий и новый пароль.'));
    await changePassword(opts.db, p.userId, tokenOf(req) ?? null, b.current_password, b.new_password);
    return { ok: true };
  });

  // Передача в «Договоры» (§6.5): мастер основной системы обращается сервер к серверу с токеном пользователя ------
  const I = `${BASE}/integration/campaigns/:id`;
  const ictx = (req: FastifyRequest, stage = true) => integration.integrationCtx(opts.db, opts.sso ?? null, req, param(req, 'id'), { stage });
  app.get(I, async (req) => integration.summary(await ictx(req), param(req, 'id')));
  app.get(`${I}/files`, async (req) => integration.listFiles(await ictx(req), param(req, 'id')));
  app.get(`${I}/files/:docId`, async (req, reply) => integration.sendFile(await ictx(req), param(req, 'id'), param(req, 'docId'), reply, frameAncestors));
  app.post(`${I}/files`, async (req, reply) => send(reply, await integration.uploadFile(await ictx(req), param(req, 'id'), req)));
  app.post(`${I}/contract`, async (req, reply) => send(reply, await integration.link(await ictx(req), param(req, 'id'), body(req))));
  app.post(`${I}/contract/unlink`, async (req, reply) => send(reply, await integration.unlink(await ictx(req, false), param(req, 'id'), body(req))));

  // Раздел «TrueData → Компании» (§13): только администратор TrueData, остальным — 404 --------------------

  const P = `${BASE}/platform`;
  const platform = (fn: (tx: Tx, p: Principal, req: FastifyRequest) => Promise<CommandResult & { after?: () => Promise<void> }>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      const r = await companies.runPlatformCommand(opts.db, req.principal,
        { method: req.method, path: req.url.split('?')[0]!, idempotencyKey: req.headers['idempotency-key'] as string | undefined, body: req.body ?? null },
        (tx, p) => fn(tx, p, req));
      if (r.replay) reply.header('idempotent-replay', 'true');
      return reply.status(r.status).send(r.body);
    };
  const pbody = (req: FastifyRequest) => (req.body ?? {}) as Record<string, unknown>;
  const pparam = (req: FastifyRequest) => (req.params as { companyId: string }).companyId;
  app.get(`${P}/companies`, async (req) => companies.listCompanies(opts.db, req.principal));
  app.get(`${P}/events`, async (req) => companies.listEvents(opts.db, req.principal, (req.query as { company?: string }).company));
  app.post(`${P}/companies`, platform((tx, p, req) => companies.createCompany(tx, p, req.id, pbody(req))));
  app.patch(`${P}/companies/:companyId`, async (req, reply) => {
    const res = await platform((tx, p, r) => companies.updateCompany(tx, p, r.id, pparam(r), pbody(r)))(req, reply);
    // Пояс компании — после фиксации изменения: внутри транзакции параллельный запрос мог закешировать прежний (v0.10.0).
    forgetClientZone(pparam(req));
    return res;
  });
  app.post(`${P}/companies/:companyId/members`, platform((tx, p, req) => companies.addMember(tx, p, req.id, pparam(req), pbody(req))));
  // Подключение к MDM (решение Сергея 11.12.2026): адрес и ключ API клиента MDM, проверка подключения.
  app.put(`${P}/companies/:companyId/mdm`, platform((tx, p, req) => mdm.saveMdm(tx, p, req.id, pparam(req), pbody(req))));
  app.post(`${P}/companies/:companyId/mdm/check`, platform((tx, p, req) => mdm.checkMdm(tx, p, req.id, pparam(req))));
  app.post(`${P}/companies/:companyId/demo/fill`, platform((tx, p, req) => companies.fillDemoCommand(tx, p, req.id, pparam(req), pbody(req))));
  app.post(`${P}/companies/:companyId/demo/reset`, platform((tx, p, req) => companies.resetDemoCommand(tx, p, req.id, pparam(req), pbody(req))));
  app.post(`${P}/companies/:companyId/demo/shift-dates`, platform((tx, p, req) => companies.shiftDemoCommand(tx, p, req.id, pparam(req))));

  // Маршруты клиента -------------------------------------------------------

  const ctxOf = async (req: FastifyRequest): Promise<Ctx> => {
    const principal = me(req);
    const clientId = (req.params as { clientId: string }).clientId;
    if (!isUuid(clientId)) throw notFound();
    // Запросы компании — через пул её часового пояса (v0.10.0): current_date и сроки в SQL по её времени.
    const db = await clientDb(opts.db, clientId);
    const access = await loadAccess(db, principal, clientId);
    return { db, principal, clientId, requestId: req.id, access };
  };
  const send = (reply: FastifyReply, r: CommandResult & { replay?: boolean }) => {
    if (r.etag) reply.header('etag', r.etag);
    if (r.replay) reply.header('idempotent-replay', 'true');
    return reply.status(r.status).send(r.body);
  };
  const command = (fn: (tx: Tx, ctx: Ctx, req: FastifyRequest) => Promise<CommandResult>) =>
    async (req: FastifyRequest, reply: FastifyReply) => {
      const ctx = await ctxOf(req);
      const r = await runCommand(ctx, { method: req.method, path: req.url.split('?')[0]!, idempotencyKey: req.headers['idempotency-key'] as string | undefined, body: req.body ?? null },
        (tx) => fn(tx, ctx, req));
      return send(reply, r);
    };
  const C = `${BASE}/clients/:clientId`;
  const body = (req: FastifyRequest) => (req.body ?? {}) as Record<string, unknown>;
  const param = (req: FastifyRequest, k: string) => (req.params as Record<string, string>)[k]!;
  const ifMatch = (req: FastifyRequest) => req.headers['if-match'] as string | undefined;

  app.get(`${C}/reference`, async (req) => reference(await ctxOf(req)));
  app.get(`${C}/reference/networks/:id/legal-entities`, async (req) => networkEntities(await ctxOf(req), param(req, 'id')));

  app.get(`${C}/campaigns`, async (req) => campaigns.listCampaigns(await ctxOf(req), req.query as campaigns.ListQuery));
  app.post(`${C}/campaigns`, command((tx, ctx, req) => campaigns.createCampaign(tx, ctx, body(req))));
  app.get(`${C}/campaigns/:id`, async (req, reply) => {
    const r = await campaigns.getCampaign(await ctxOf(req), param(req, 'id'));
    reply.header('etag', r.etag);
    return r.data;
  });
  // ТЗ v0.3, этап 4: кандидаты в базовые для дополнения и пересмотра.
  app.get(`${C}/campaigns/base-candidates`, async (req) => { const q = req.query as Record<string, string | undefined>; return linked.baseCandidates(await ctxOf(req), q.network_id, q.period_from, q.period_to); });
  app.patch(`${C}/campaigns/:id`, command((tx, ctx, req) => campaigns.updateCampaign(tx, ctx, param(req, 'id'), ifMatch(req), body(req))));
  app.get(`${C}/campaigns/:id/final-snapshot`, async (req) => campaigns.finalSnapshot(await ctxOf(req), param(req, 'id')));
  app.post(`${C}/campaigns/:id/transitions`, command((tx, ctx, req) => campaigns.transition(tx, ctx, param(req, 'id'), ifMatch(req), body(req))));

  // Версии предложения
  app.get(`${C}/campaigns/:id/versions`, async (req) => ({ items: await versions.listVersions(await ctxOf(req), param(req, 'id')) }));
  app.get(`${C}/campaigns/:id/versions/draft`, async (req) => versions.versionDraft(await ctxOf(req), param(req, 'id'), (req.query as { price_list_id?: string }).price_list_id || undefined));
  app.get(`${C}/campaigns/:id/versions/template.xlsx`, async (req, reply) => {
    const ctx = await ctxOf(req);
    const d = await versions.versionDraft(ctx, param(req, 'id'));
    const card = await campaigns.getCampaign(ctx, param(req, 'id'));
    const brands = (await ctx.db.query<{ id: string; name: string }>('select id, name from kam.brand where client_id=$1 and not archived order by name', [ctx.clientId])).rows;
    const title = `${card.data.network.name} — ${card.data.title}`;
    const currency = await currencyOf(ctx.db, ctx.clientId);
    // ТЗ v0.3: профиль не «бренд в деньгах» — шаблон позиций (SKU или бренды, упаковки, %).
    const buf = settings.isDefaultProfile(d.profile)
      ? await versionTemplate({ title, periods: d.periods, brands, cells: d.cells, currency })
      : await positionTemplate({ title, periods: d.periods, profile: d.profile, rows: offer.positionRows(d, brands), cells: offer.positionCells(d), priceList: d.price_list?.name ?? null, currency });
    const name = tt('Разбивка {name} {title}.xlsx', { name: card.data.network.name, title: card.data.title }).replace(/[\\/:*?"<>|]/g, ' ');
    reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    reply.header('content-disposition', `attachment; filename="template.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`);
    return reply.send(buf);
  });
  app.post(`${C}/campaigns/:id/versions/parse`, async (req) => {
    const ctx = await ctxOf(req);
    const d = await versions.versionDraft(ctx, param(req, 'id'));
    if (!req.isMultipart()) throw new ApiError(415, 'MULTIPART_REQUIRED', tt('Не удалось загрузить файл. Выберите файл и повторите.'));
    const part = await req.file({ limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
    if (!part) throw new ApiError(422, 'FIELD_REQUIRED', tt('Выберите файл.'), {}, 'file');
    const buf = await part.toBuffer();
    if (part.file.truncated) throw new ApiError(413, 'FILE_TOO_LARGE', tt('Файл больше 5 МБ. Выберите файл меньшего размера.'), {}, 'file');
    const brands = (await ctx.db.query<{ id: string; name: string }>('select id, name from kam.brand where client_id=$1 and not archived', [ctx.clientId])).rows;
    if (!settings.isDefaultProfile(d.profile)) return parsePositions(buf, d.periods, d.profile, offer.positionRows(d, brands), await currencyOf(ctx.db, ctx.clientId));
    return parseVersion(buf, d.periods, brands, await currencyOf(ctx.db, ctx.clientId));
  });
  // ТЗ v0.3, этап 3: сравнение версий и его выгрузка тем же макетом.
  app.get(`${C}/campaigns/:id/versions/compare`, async (req) => versions.versionCompare(await ctxOf(req), param(req, 'id')));
  app.get(`${C}/campaigns/:id/versions/compare.xlsx`, async (req, reply) => {
    const ctx = await ctxOf(req);
    const d = await versions.versionCompare(ctx, param(req, 'id'));
    const card = await campaigns.getCampaign(ctx, param(req, 'id'));
    const title = `${card.data.network.name} — ${card.data.title}`;
    const buf = await compareWorkbook(tt('Сравнение версий · {title}', { title: title }), d, await currencyOf(ctx.db, ctx.clientId));
    const name = tt('Сравнение версий {title}.xlsx', { title: title }).replace(/[\\/:*?"<>|]/g, ' ');
    reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    reply.header('content-disposition', `attachment; filename="compare.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`);
    return reply.send(buf);
  });
  app.get(`${C}/campaigns/:id/versions/:number`, async (req) => versions.getVersion(await ctxOf(req), param(req, 'id'), param(req, 'number')));
  app.post(`${C}/campaigns/:id/versions`, command((tx, ctx, req) => versions.createVersion(tx, ctx, param(req, 'id'), ifMatch(req), body(req))));

  // Согласование
  app.get(`${C}/campaigns/:id/approval`, async (req) => approval.getApproval(await ctxOf(req), param(req, 'id')));
  app.post(`${C}/campaigns/:id/approval/submit`, command((tx, ctx, req) => approval.submit(tx, ctx, param(req, 'id'), ifMatch(req), body(req))));
  app.post(`${C}/campaigns/:id/approval/withdraw`, command((tx, ctx, req) => approval.withdraw(tx, ctx, param(req, 'id'), ifMatch(req), body(req))));
  app.post(`${C}/campaigns/:id/approval/revoke`, command((tx, ctx, req) => approval.revoke(tx, ctx, param(req, 'id'), ifMatch(req), body(req))));
  app.post(`${C}/campaigns/:id/approval/decision`, command((tx, ctx, req) => approval.decide(tx, ctx, param(req, 'id'), ifMatch(req), body(req))));
  app.get(`${C}/my-decisions`, async (req) => approval.myDecisions(await ctxOf(req), (req.query as { status?: string }).status));
  app.get(`${C}/my-decisions/tabs`, async (req) => approval.decisionTabs(await ctxOf(req)));
  app.get(`${C}/my-submissions`, async (req) => approval.mySubmissions(await ctxOf(req), (req.query as { status?: string }).status !== 'all'));
  app.get(`${C}/my-decisions/count`, async (req) => ({ pending: await approval.pendingCount(await ctxOf(req)) }));
  app.get(`${C}/substitutions`, async (req) => approval.listSubstitutions(await ctxOf(req)));
  app.post(`${C}/substitutions`, command((tx, ctx, req) => approval.createSubstitution(tx, ctx, body(req))));
  app.post(`${C}/substitutions/:sid/end`, command((tx, ctx, req) => approval.deleteSubstitution(tx, ctx, param(req, 'sid'))));
  app.get(`${C}/route-templates`, async (req) => routeTemplates.listTemplates(await ctxOf(req)));
  app.post(`${C}/route-templates`, command((tx, ctx, req) => routeTemplates.saveTemplate(tx, ctx, null, body(req))));
  app.put(`${C}/route-templates/:tid`, command((tx, ctx, req) => routeTemplates.saveTemplate(tx, ctx, param(req, 'tid'), body(req))));
  app.post(`${C}/route-templates/:tid/archive`, command((tx, ctx, req) => routeTemplates.archiveTemplate(tx, ctx, param(req, 'tid'))));
  app.put(`${C}/route-rules`, command((tx, ctx, req) => routeTemplates.saveRules(tx, ctx, body(req))));
  app.post(`${C}/route-templates/preview`, async (req) => routeTemplates.previewTemplate(await ctxOf(req), body(req)));

  app.get(`${C}/backups`, async (req) => backupStatus(await ctxOf(req)));
  app.get(`${C}/planning`, async (req) => planning.planning(await ctxOf(req), req.query as Record<string, string>));
  app.get(`${C}/networks/:networkId/profile`, async (req) => planning.networkProfile(await ctxOf(req), (req.params as { networkId: string }).networkId, req.query as Record<string, string>));
  app.get(`${C}/campaigns/:id/network-profile`, async (req) => { const ctx = await ctxOf(req); return planning.campaignNetworkProfile(ctx, await campaigns.visibleCampaign(ctx, (req.params as { id: string }).id)); });
  app.get(`${C}/analytics`, async (req) => analytics(await ctxOf(req), req.query as Record<string, string>));

  // Работа с сетью и переписка
  app.get(`${C}/networks/:nid/contacts`, async (req) => network.listContacts(await ctxOf(req), param(req, 'nid')));
  app.post(`${C}/networks/:nid/contacts`, command((tx, ctx, req) => network.saveContact(tx, ctx, param(req, 'nid'), null, body(req))));
  app.put(`${C}/contacts/:cid`, command((tx, ctx, req) => network.saveContact(tx, ctx, null, param(req, 'cid'), body(req))));
  app.get(`${C}/campaigns/:id/activities`, async (req) => network.listActivities(await ctxOf(req), param(req, 'id')));
  app.post(`${C}/campaigns/:id/activities`, command((tx, ctx, req) => network.saveActivity(tx, ctx, param(req, 'id'), null, body(req))));
  app.put(`${C}/campaigns/:id/activities/:aid`, command((tx, ctx, req) => network.saveActivity(tx, ctx, param(req, 'id'), param(req, 'aid'), body(req))));
  app.get(`${C}/campaigns/:id/comments`, async (req) => network.listComments(await ctxOf(req), param(req, 'id')));
  app.post(`${C}/campaigns/:id/comments`, command((tx, ctx, req) => network.addComment(tx, ctx, param(req, 'id'), body(req))));

  // Уведомления и почтовый канал
  app.get(`${C}/notifications`, async (req) => notifications.listNotifications(await ctxOf(req), req.query as { unread?: string }));
  app.post(`${C}/notifications/read`, command((tx, ctx, req) => notifications.markRead(tx, ctx, body(req))));
  app.get(`${C}/notification-prefs`, async (req) => notifications.getPrefs(await ctxOf(req)));
  app.put(`${C}/notification-prefs`, command((tx, ctx, req) => notifications.savePrefs(tx, ctx, body(req))));
  app.get(`${C}/mail`, async (req) => notifications.getMailSettings(await ctxOf(req)));
  app.put(`${C}/mail`, command((tx, ctx, req) => notifications.saveMailSettings(tx, ctx, body(req))));
  app.post(`${C}/mail/test`, command((tx, ctx) => notifications.testEmail(tx, ctx)));
  app.post(`${C}/mail/:mid/retry`, command((tx, ctx, req) => notifications.retryEmail(tx, ctx, param(req, 'mid'))));

  // Документы
  app.get(`${C}/campaigns/:id/documents`, async (req) => {
    const ctx = await ctxOf(req);
    await campaigns.getCampaign(ctx, param(req, 'id'));
    return { items: await documents.listDocuments(ctx, param(req, 'id')) };
  });
  app.post(`${C}/campaigns/:id/documents`, async (req, reply) => send(reply, await documents.upload(await ctxOf(req), param(req, 'id'), req)));
  app.get(`${C}/campaigns/:id/documents/:docId/file`, async (req, reply) =>
    documents.sendFile(await ctxOf(req), param(req, 'id'), param(req, 'docId'), (req.query as { inline?: string }).inline === '1', reply, frameAncestors));
  app.get(`${C}/campaigns/:id/documents/:docId/sheet`, async (req) =>
    documents.sheetView(await ctxOf(req), param(req, 'id'), param(req, 'docId'), req.query as { sheet?: string; offset?: string }));
  app.post(`${C}/campaigns/:id/documents/:docId/archive`, command((tx, ctx, req) => documents.archive(tx, ctx, param(req, 'id'), param(req, 'docId'), body(req))));

  // Данные прошлого года и настройки
  app.get(`${C}/prior-periods`, async (req) => prior.summary(await ctxOf(req), (req.query as { year?: string }).year));
  app.get(`${C}/prior-periods/template.xlsx`, async (req, reply) => {
    const year = (req.query as { year?: string }).year;
    const buf = await prior.template(await ctxOf(req), year);
    reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    reply.header('content-disposition', `attachment; filename="prior.xlsx"; filename*=UTF-8''${encodeURIComponent(tt('Данные прошлого года {year}.xlsx', { year: year }))}`);
    return reply.send(buf);
  });
  app.post(`${C}/prior-periods/import`, async (req, reply) => send(reply, await prior.importFile(await ctxOf(req), req)));
  app.get(`${C}/network-market`, async (req) => market.summary(await ctxOf(req), (req.query as { year?: string }).year));
  app.get(`${C}/network-market/template.xlsx`, async (req, reply) => {
    const year = (req.query as { year?: string }).year;
    const buf = await market.template(await ctxOf(req), year);
    reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    reply.header('content-disposition', `attachment; filename="market.xlsx"; filename*=UTF-8''${encodeURIComponent(tt('Рынок сетей {year}.xlsx', { year: year }))}`);
    return reply.send(buf);
  });
  app.post(`${C}/network-market/import`, async (req, reply) => send(reply, await market.importFile(await ctxOf(req), req)));
  app.get(`${C}/settings`, async (req) => settings.getSettings(await ctxOf(req)));
  app.put(`${C}/settings/thresholds`, command((tx, ctx, req) => settings.saveThresholds(tx, ctx, body(req))));
  app.put(`${C}/settings/planning`, command((tx, ctx, req) => settings.savePlanning(tx, ctx, body(req))));
  app.put(`${C}/settings/locale`, command((tx, ctx, req) => settings.saveLocale(tx, ctx, body(req))));
  app.put(`${C}/settings/eur-rates`, command((tx, ctx, req) => settings.saveEurRates(tx, ctx, body(req))));
  // ТЗ v0.3: модель предложения — профиль, SKU, справочники цен.
  app.get(`${C}/offer-setup`, async (req) => offer.offerSetup(await ctxOf(req)));
  app.put(`${C}/settings/offer-profile`, command((tx, ctx, req) => offer.saveOfferProfile(tx, ctx, body(req))));
  app.get(`${C}/skus`, async (req) => offer.listSkus(await ctxOf(req)));
  app.post(`${C}/skus`, command((tx, ctx, req) => offer.saveSku(tx, ctx, null, body(req))));
  app.put(`${C}/skus/:id`, command((tx, ctx, req) => offer.saveSku(tx, ctx, param(req, 'id'), body(req))));
  app.post(`${C}/skus/import`, async (req, reply) => send(reply, await offer.importSkus(await ctxOf(req), req)));
  app.get(`${C}/price-lists`, async (req) => offer.listPriceLists(await ctxOf(req)));
  app.get(`${C}/price-lists/:id/items`, async (req) => offer.priceListItems(await ctxOf(req), param(req, 'id')));
  app.post(`${C}/price-lists`, command((tx, ctx, req) => offer.savePriceList(tx, ctx, null, body(req))));
  app.put(`${C}/price-lists/:id`, command((tx, ctx, req) => offer.savePriceList(tx, ctx, param(req, 'id'), body(req))));
  app.post(`${C}/price-lists/:id/import`, async (req, reply) => send(reply, await offer.importPriceList(await ctxOf(req), req, param(req, 'id'))));

  app.get(`${C}/roles`, async (req) => admin.listRoles(await ctxOf(req)));
  app.post(`${C}/roles`, command((tx, ctx, req) => admin.createRole(tx, ctx, body(req))));
  app.put(`${C}/roles/:id`, command((tx, ctx, req) => admin.updateRole(tx, ctx, param(req, 'id'), body(req))));

  app.get(`${C}/users`, async (req) => admin.listUsers(await ctxOf(req)));
  app.post(`${C}/users`, command((tx, ctx, req) => admin.inviteUser(tx, ctx, body(req))));
  app.patch(`${C}/users/:id`, command((tx, ctx, req) => admin.updateUser(tx, ctx, param(req, 'id'), body(req))));
  // Вход под сотрудником — только в демо-компании и только администратором компании (§13.5.1).
  app.post(`${C}/users/:id/impersonate`, async (req, reply) => {
    const ctx = await ctxOf(req);
    const targetId = param(req, 'id');
    if (!isUuid(targetId)) throw notFound();
    const p = ctx.principal;
    if (p.impersonator) throw new ApiError(409, 'IMPERSONATING', tt('Сначала вернитесь к своей учётной записи.'));
    requirePermission(ctx, 'ADMIN');
    const { rows: [client] } = await opts.db.query<{ demo: boolean }>('select demo from kam.client where id=$1', [ctx.clientId]);
    if (!client?.demo) throw new ApiError(403, 'NOT_DEMO', tt('Входить под сотрудником можно только в демо-компании.'));
    if (targetId === p.userId) throw new ApiError(422, 'SELF', tt('Это ваша учётная запись.'));
    const { rows: [t] } = await opts.db.query<{ name: string; admin: boolean; disabled: boolean; platform_admin: boolean }>(
      `select m.display_name name, u.disabled, u.platform_admin,
              exists (select 1 from kam.user_business_role ur join kam.business_role r on r.client_id = ur.client_id and r.id = ur.role_id and not r.archived
                       where ur.client_id = m.client_id and ur.user_id = m.user_id and 'ADMIN' = any(r.permissions)) admin
         from kam.membership m join kam.app_user u on u.id = m.user_id
        where m.client_id=$1 and m.user_id=$2 and m.active`, [ctx.clientId, targetId]);
    if (!t) throw notFound();
    if (t.disabled) throw new ApiError(422, 'USER_DISABLED', tt('Сотрудник отключён — под ним нельзя войти.'));
    // Под другим администратором не входим: иначе режим «от имени» стал бы способом получить чужие права.
    if (t.admin || t.platform_admin) throw new ApiError(422, 'TARGET_ADMIN', tt('Под другим администратором войти нельзя.'));
    const own = tokenOf(req);
    if (!own || req.headers.authorization?.startsWith('Bearer ')) throw new ApiError(400, 'COOKIE_REQUIRED', tt('Вход под сотрудником доступен только в интерфейсе модуля.'));
    const s = await createImpersonationSession(opts.db, own, p.userId, targetId, ctx.clientId);
    await opts.db.query(`insert into kam.audit_event(client_id, id, entity_type, entity_id, action, after, actor, request_id)
      values ($1, gen_random_uuid(), 'user', $2, 'IMPERSONATE_START', $3, $4, $5)`, [ctx.clientId, targetId, JSON.stringify({ display_name: t.name }), p.userId, req.id]);
    reply.setCookie(RETURN_COOKIE, own, { path: '/', httpOnly: true, sameSite: 'lax', secure: opts.secureCookies ?? false, maxAge: SESSION_TTL_HOURS * 3600 });
    setSession(reply, s.token);
    return { ok: true, client_id: ctx.clientId, display_name: t.name };
  });
  app.post(`${C}/users/:id/password-reset`, command((tx, ctx, req) => admin.resetPassword(tx, ctx, param(req, 'id'))));
  // Отключение сотрудника с передачей подчинённых, сетей и шагов (решение Сергея 11.12.2026).
  app.get(`${C}/users/:id/offboarding`, async (req) => offboarding.offboardingInfo(await ctxOf(req), param(req, 'id')));
  app.post(`${C}/users/:id/offboard`, command((tx, ctx, req) => offboarding.offboard(tx, ctx, param(req, 'id'), body(req))));
  app.put(`${C}/users/:id/manager`, command((tx, ctx, req) => admin.setManager(tx, ctx, param(req, 'id'), body(req))));
  app.post(`${C}/users/:id/assignments`, command((tx, ctx, req) => admin.addAssignment(tx, ctx, param(req, 'id'), body(req))));
  app.post(`${C}/assignments/:id/end`, command((tx, ctx, req) => admin.endAssignment(tx, ctx, param(req, 'id'), body(req))));

  app.get(`${C}/networks`, async (req) => admin.listNetworks(await ctxOf(req)));
  app.post(`${C}/networks`, command((tx, ctx, req) => admin.saveNetwork(tx, ctx, null, body(req))));
  app.put(`${C}/networks/:id`, command((tx, ctx, req) => admin.saveNetwork(tx, ctx, param(req, 'id'), body(req))));
  app.post(`${C}/networks/:id/legal-entities`, command((tx, ctx, req) => admin.saveLegalEntity(tx, ctx, param(req, 'id'), null, body(req))));
  app.put(`${C}/networks/:id/legal-entities/:leId`, command((tx, ctx, req) => admin.saveLegalEntity(tx, ctx, param(req, 'id'), param(req, 'leId'), body(req))));
  app.post(`${C}/network-groups`, command((tx, ctx, req) => admin.saveGroup(tx, ctx, body(req))));

  app.get(`${C}/brands`, async (req) => admin.listBrands(await ctxOf(req)));
  app.post(`${C}/brands`, command((tx, ctx, req) => admin.saveBrand(tx, ctx, null, body(req))));
  app.put(`${C}/brands/:id`, command((tx, ctx, req) => admin.saveBrand(tx, ctx, param(req, 'id'), body(req))));

  app.get(`${C}/campaign-types`, async (req) => admin.listTypes(await ctxOf(req)));
  app.post(`${C}/campaign-types`, command((tx, ctx, req) => admin.saveType(tx, ctx, null, body(req))));
  app.put(`${C}/campaign-types/:id`, command((tx, ctx, req) => admin.saveType(tx, ctx, param(req, 'id'), body(req))));

  app.get(`${C}/audit`, async (req) => admin.listAudit(await ctxOf(req), req.query as { entity_type?: string; before?: string }));

  // Интерфейс ---------------------------------------------------------------

  if (opts.webRoot && existsSync(opts.webRoot)) {
    await app.register(fastifyStatic, { root: opts.webRoot, index: ['index.html'], wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.method !== 'GET') {
        return reply.status(404).send({ error: { code: 'NOT_FOUND', message: tt('Ресурс отсутствует или недоступен.'), field: null, details: {} } });
      }
      return reply.sendFile('index.html');
    });
  }
  return app;
}

function ssoPage(reply: FastifyReply, status: number, message: string) {
  const esc = message.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  return reply.status(status).type('text/html; charset=utf-8').send(
    tt('<!doctype html><html lang="ru"><meta charset="utf-8"><title>Вход</title>\n     <body style="font:13px Inter,-apple-system,Arial,sans-serif;color:#344054;display:grid;place-items:center;min-height:90vh">\n     <div style="max-width:420px;border:1px solid #eaecf0;border-radius:9px;padding:24px"><b style="color:#101828">Не удалось открыть переговоры</b>\n     <p>{esc}</p></div></body></html>', { esc: esc }));
}
