import { tt } from './i18n.js';
// Часовой пояс: «сегодня», сроки шагов, просрочки, замещения и закрепления считаются по нему, а не по часовому поясу
// сервера (контейнеры работают в UTC). С v0.10.0 пояс задаётся у компании (kam.client.time_zone, решение Сергея
// 19.12.2026): на одном сервере работают компании Казахстана и Украины. APP_TIMEZONE — пояс установки по умолчанию
// для служебных соединений. Запросы компании идут через пул соединений её пояса (src/db.ts, poolFor).

const DEFAULT_TZ = 'Europe/Moscow';

function zone(v: string | undefined): string {
  const tz = (v ?? '').trim() || DEFAULT_TZ;
  if (!/^[A-Za-z0-9_+\-/]{1,64}$/.test(tz)) throw new Error(tt('APP_TIMEZONE: некорректный часовой пояс «{tz}»', { tz: tz }));
  // Неизвестный пояс Intl отклоняет сразу — ошибка конфигурации видна при запуске, а не в отчётах.
  new Intl.DateTimeFormat('en-CA', { timeZone: tz });
  return tz;
}

export const APP_TZ = zone(process.env.APP_TIMEZONE);

/** Сегодняшняя дата ГГГГ-ММ-ДД в часовом поясе (по умолчанию — установки). */
export function todayIso(now: Date = new Date(), tz: string = APP_TZ): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Сегодня по соединению: пул компании работает в её поясе, поэтому current_date — дата компании. */
export async function dbToday(q: { query: <R extends Record<string, unknown>>(sql: string) => Promise<{ rows: R[] }> }): Promise<string> {
  return (await q.query<{ d: string }>('select current_date::text d')).rows[0]!.d;
}

/** Пояса, из которых выбирает администратор TrueData; по умолчанию — по стране компании. */
export const TIME_ZONES = ['Europe/Kaliningrad', 'Europe/Moscow', 'Europe/Samara', 'Asia/Yekaterinburg', 'Asia/Omsk', 'Asia/Novosibirsk',
  'Asia/Krasnoyarsk', 'Asia/Irkutsk', 'Asia/Yakutsk', 'Asia/Vladivostok', 'Asia/Magadan', 'Asia/Kamchatka',
  'Asia/Almaty', 'Europe/Kyiv'] as const;
export const DEFAULT_ZONE: Record<'RU' | 'KZ' | 'UA', string> = { RU: 'Europe/Moscow', KZ: 'Asia/Almaty', UA: 'Europe/Kyiv' };

/** Смещение пояса от UTC в часах на дату (летнее время Украины учитывается). */
export function zoneOffsetHours(tz: string, at: Date = new Date()): number {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(at).find((x) => x.type === 'timeZoneName')?.value ?? 'GMT';
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(p);
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) + Number(m[3] ?? 0) / 60) : 0;
}
