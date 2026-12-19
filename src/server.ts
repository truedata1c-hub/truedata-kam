import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { createPool, endZonePools, migrate } from './db.js';
import { ssoConfigFromEnv } from './sso.js';
import { processOutbox, runSchedule } from './notify.js';
import { housekeeping } from './housekeeping.js';
import { refreshDue } from './mdm.js';
import { ensureDemoSkusAll } from './demo.js';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is required');
  process.exit(1);
}

const db = createPool(url);
if (process.env.MIGRATE_ON_START !== 'false') {
  const applied = await migrate(db);
  if (applied.length) console.log(`migrations applied: ${applied.join(', ')}`);
}
// ТЗ v0.3: справочник SKU и цен для демо-компаний, наполненных раньше (модель предложения не меняется).
const demoSkus = await ensureDemoSkusAll(db).catch((e) => { console.error('demo skus failed', e); return 0; });
if (demoSkus) console.log(`demo skus seeded: ${demoSkus}`);

const sso = ssoConfigFromEnv();
// Страница-имитация платформы /demo-platform — инструмент разработчика: по умолчанию выключена (ТЗ §13.6).
const demo = process.env.DEMO_PLATFORM === 'on' && process.env.DEMO_PLATFORM_PASSWORD && process.env.SSO_DEMO_PRIVATE_KEY && sso
  ? { password: process.env.DEMO_PLATFORM_PASSWORD, privateKey: process.env.SSO_DEMO_PRIVATE_KEY, issuer: sso.issuer, audience: sso.audience, clientCode: process.env.DEMO_CLIENT_CODE ?? 'DEMO' }
  : null;

const webRoot = process.env.WEB_ROOT ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web', 'dist');
const trustProxy = process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) : false;
const frameAncestors = (process.env.FRAME_ANCESTORS ?? '').split(/[\s,]+/).filter((s) => /^https:\/\/[a-z0-9.*-]+(:\d+)?$/i.test(s));
const app = await buildApp({
  db, logger: true, secureCookies: process.env.SECURE_COOKIES !== 'false', webRoot, trustProxy, sso, frameAncestors, demoPlatform: demo,
});
const port = Number(process.env.PORT ?? 8080);
await app.listen({ host: process.env.HOST ?? '0.0.0.0', port });

// Фоновые задачи: очередь писем — раз в 30 секунд, напоминания и просрочки — раз в 5 минут.
let busyMail = false, busySchedule = false;
const mailTimer = setInterval(() => {
  if (busyMail) return;
  busyMail = true;
  processOutbox(db).then((r) => { if (r.sent || r.failed) app.log.info(r, 'email outbox'); }).catch((e) => app.log.error(e, 'email outbox failed')).finally(() => { busyMail = false; });
}, 30_000);
const scheduleTick = () => {
  if (busySchedule) return;
  busySchedule = true;
  runSchedule(db).then((r) => { if (r.reminders || r.overdue || r.control) app.log.info(r, 'notifications schedule'); }).catch((e) => app.log.error(e, 'schedule failed')).finally(() => { busySchedule = false; });
};
const scheduleTimer = setInterval(scheduleTick, 5 * 60_000);
setTimeout(scheduleTick, 20_000);

// Очистка служебных таблиц — раз в час.
const cleanTick = () => {
  housekeeping(db).then((r) => { if (Object.values(r).some(Boolean)) app.log.info(r, 'housekeeping'); }).catch((e) => app.log.error(e, 'housekeeping failed'));
};
const cleanTimer = setInterval(cleanTick, 60 * 60_000);
// Регионы, бренды и SKU из MDM — раз в сутки для каждой подключённой компании (проверка раз в час).
const mdmTick = () => {
  refreshDue(db).then((r) => { if (r.checked) app.log.info(r, 'mdm refresh'); }).catch((e) => app.log.error(e, 'mdm refresh failed'));
};
const mdmTimer = setInterval(mdmTick, 60 * 60_000);
setTimeout(mdmTick, 90_000);
setTimeout(cleanTick, 60_000);

const shutdown = async () => {
  clearInterval(mailTimer);
  clearInterval(scheduleTimer);
  clearInterval(cleanTimer);
  clearInterval(mdmTimer);
  await app.close();
  await endZonePools(db);
  await db.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
