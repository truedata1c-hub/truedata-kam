// Демонстрационный набор (ТЗ §1 п. 20): российские сети и КАМы из прототипа, оргструктура, роли, бренды,
// около 80 кампаний на разных этапах. Данные синтетические: ИНН сгенерированы с верным контрольным числом,
// бренды вымышлены. Генерация детерминирована, повторный запуск с --reset воспроизводит тот же набор.

import { randomUUID } from 'node:crypto';
import { todayIso, zoneOffsetHours } from './time.js';
import { currentLocale, tt, withLocale } from './i18n.js';
import { localeOf } from './settings.js';
import { REGIONS, companyRegions } from './regions.js';
import { edrpouValid, type Country } from './companies.js';
import type { Db, Tx } from './db.js';
import { withTx } from './db.js';
import { hashPassword } from './auth.js';
import { periodsFor, type Split } from './periods.js';
import { positionTemplate, versionTemplate } from './excel.js';
import { filesDir, mimeOf, storeBuffer } from './files.js';
import { CURRENCY_SIGN, type Currency } from './money.js';
import { BRANDS as PUBLISH_BRANDS, type BrandCode } from './brand.js';
import { isDefaultProfile, offerProfile, writeSetting, type OfferProfile } from './settings.js';
import ExcelJS from 'exceljs';
import { saveMarket } from './market.js';
import { computeRoute } from './routes.js';
import { addWorkdays } from './approval.js';
import { ROLES, ensureRoles, ensureTypes, type RoleKey } from './starter.js';
import { rm } from 'node:fs/promises';
import path from 'node:path';

export const DEMO_CODE = 'DEMO';

/**
 * Данные рынков (имена, сети, группы, акции) переводятся при наполнении на язык компании (v0.10.0): у английской
 * компании демо целиком на английском. Переводы — в src/i18n/en.ts; полноту проверяет тест демо на английском.
 */
const tr = (s: string): string => tt(s);

function rng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function inn10(prefix: string, r: () => number): string {
  const d = [...prefix].map(Number);
  while (d.length < 9) d.push(Math.floor(r() * 10));
  const w = [2, 4, 10, 3, 5, 9, 4, 6, 8];
  d.push((w.reduce((a, k, i) => a + k * d[i]!, 0) % 11) % 10);
  return d.join('');
}


const USERS: { email: string; name: string; roles: RoleKey[]; manager?: string; brands?: string[] }[] = [
  { email: 'olga.morozova', name: 'Ольга Морозова', roles: ['national'] },
  { email: 'elena.sokolova', name: 'Елена Соколова', roles: ['head'], manager: 'olga.morozova' },
  { email: 'sergey.volkov', name: 'Сергей Волков', roles: ['head'], manager: 'olga.morozova' },
  { email: 'anna.smirnova', name: 'Анна Смирнова', roles: ['kam'], manager: 'elena.sokolova' },
  { email: 'dmitry.petrov', name: 'Дмитрий Петров', roles: ['kam'], manager: 'elena.sokolova' },
  { email: 'maria.kuznetsova', name: 'Мария Кузнецова', roles: ['kam'], manager: 'elena.sokolova' },
  { email: 'ilya.ivanov', name: 'Илья Иванов', roles: ['kam'], manager: 'sergey.volkov' },
  { email: 'alexey.novikov', name: 'Алексей Новиков', roles: ['kam'], manager: 'sergey.volkov' },
  { email: 'tatiana.lebedeva', name: 'Татьяна Лебедева', roles: ['kam'], manager: 'sergey.volkov' },
  { email: 'igor.vasiliev', name: 'Игорь Васильев', roles: ['cfo'] },
  { email: 'natalia.popova', name: 'Наталья Попова', roles: ['controller'] },
  { email: 'ksenia.orlova', name: 'Ксения Орлова', roles: ['brand'], brands: ['Кардиовел', 'Венотон'] },
  { email: 'pavel.zaitsev', name: 'Павел Зайцев', roles: ['brand'], brands: ['Иммунорм', 'Респивент'] },
  { email: 'admin', name: 'Администратор стенда', roles: ['admin'] },
];

/**
 * Ключевые демо-роли (§13.5): администратор TrueData указывает почты учётных записей платформы, и эти учётные записи
 * занимают место вымышленного сотрудника с такой ролью. Остальные вымышленные сотрудники входа не имеют.
 */
export const KEY_ROLES = { kam: 'anna.smirnova', head: 'elena.sokolova', cfo: 'igor.vasiliev', brand: 'ksenia.orlova', admin: 'admin' } as const;
export type KeyRole = keyof typeof KEY_ROLES;
export const KEY_ROLE_NAMES: Record<KeyRole, string> = { kam: 'КАМ', head: 'Руководитель КАМ', cfo: 'Финансовый директор', brand: 'Бренд-менеджер', admin: 'Администратор компании' };

// Сеть, регионы, группа, КАМ, префикс ИНН (код региона).
const NETWORKS: [string, string[], 'fed' | 'reg', string, string][] = [
  ['Ригла', ['г. Москва', 'Московская область', 'г. Санкт-Петербург'], 'fed', 'anna.smirnova', '77'],
  ['АСНА', ['г. Москва', 'Московская область'], 'fed', 'anna.smirnova', '77'],
  ['Аптеки 36,6', ['г. Москва', 'Московская область', 'г. Санкт-Петербург'], 'fed', 'dmitry.petrov', '77'],
  ['Неофарм', ['г. Москва', 'Московская область'], 'fed', 'dmitry.petrov', '50'],
  ['Горздрав', ['г. Москва', 'Московская область'], 'fed', 'maria.kuznetsova', '77'],
  ['Эркафарм', ['г. Москва', 'г. Санкт-Петербург'], 'fed', 'maria.kuznetsova', '77'],
  ['Мелодия здоровья', ['г. Москва', 'Московская область'], 'fed', 'anna.smirnova', '50'],
  ['Будь Здоров', ['г. Москва', 'Московская область'], 'fed', 'dmitry.petrov', '77'],
  ['Озерки', ['г. Санкт-Петербург', 'Ленинградская область'], 'reg', 'maria.kuznetsova', '78'],
  ['Магнит Аптека', ['Краснодарский край', 'Ростовская область'], 'fed', 'ilya.ivanov', '23'],
  ['Апрель', ['Краснодарский край', 'Ростовская область'], 'fed', 'ilya.ivanov', '23'],
  ['Норман', ['Ростовская область'], 'reg', 'ilya.ivanov', '61'],
  ['Планета Здоровья', ['Пермский край', 'Свердловская область'], 'fed', 'alexey.novikov', '59'],
  ['Аптечная сеть 9-18', ['Пермский край'], 'reg', 'alexey.novikov', '59'],
  ['Живика', ['Свердловская область', 'Челябинская область'], 'reg', 'alexey.novikov', '66'],
  ['Мега Фарм', ['Челябинская область'], 'reg', 'alexey.novikov', '74'],
  ['Вита', ['Самарская область', 'Оренбургская область'], 'fed', 'tatiana.lebedeva', '63'],
  ['Имплозия', ['Самарская область'], 'reg', 'tatiana.lebedeva', '63'],
  ['Фармленд', ['Республика Башкортостан'], 'reg', 'tatiana.lebedeva', '02'],
  ['Максавит', ['Нижегородская область', 'Ярославская область'], 'reg', 'tatiana.lebedeva', '52'],
  ['Фармакопейка', ['Новосибирская область'], 'reg', 'ilya.ivanov', '54'],
  ['Классика', ['Новосибирская область'], 'reg', 'ilya.ivanov', '54'],
  ['Губернские аптеки', ['Красноярский край'], 'reg', 'alexey.novikov', '24'],
  ['Монастырёв', ['Приморский край'], 'reg', 'tatiana.lebedeva', '25'],
];

const BRANDS = ['Кардиовел', 'Нейроспан', 'Гастрофикс', 'Иммунорм', 'Артросил', 'Респивент', 'Дермалайт', 'Венотон', 'Аллергофри', 'Пульмодил'];
/** Название бренда на языке компании; ключ бренда в наборе — русское название. */
const BRAND_LABEL: Record<string, () => string> = {
  'Кардиовел': () => tt('Кардиовел'), 'Нейроспан': () => tt('Нейроспан'), 'Гастрофикс': () => tt('Гастрофикс'), 'Иммунорм': () => tt('Иммунорм'),
  'Артросил': () => tt('Артросил'), 'Респивент': () => tt('Респивент'), 'Дермалайт': () => tt('Дермалайт'), 'Венотон': () => tt('Венотон'),
  'Аллергофри': () => tt('Аллергофри'), 'Пульмодил': () => tt('Пульмодил'),
};
/** Категории рынка демо-набора: по ним паспорт сети связывает сильные стороны сети с брендами. «Антибиотики» — без брендов компании. */
const CATEGORIES: { name: () => string; brands: string[] }[] = [
  { name: () => tt('Сердце и сосуды'), brands: ['Кардиовел', 'Венотон'] }, { name: () => tt('Простуда и грипп'), brands: ['Иммунорм', 'Респивент'] },
  { name: () => tt('Пищеварение'), brands: ['Гастрофикс'] }, { name: () => tt('Нервная система'), brands: ['Нейроспан'] },
  { name: () => tt('Суставы и мышцы'), brands: ['Артросил'] }, { name: () => tt('Кожа'), brands: ['Дермалайт'] },
  { name: () => tt('Аллергия и астма'), brands: ['Аллергофри', 'Пульмодил'] }, { name: () => tt('Антибиотики'), brands: [] },
];
const brandLabel = (b: string) => BRAND_LABEL[b]?.() ?? b;

const TYPES = [
  { key: 'annual', get name() { return tt('Годовые условия'); }, split: 'QUARTER', days: 30 },
  { key: 'review', get name() { return tt('Пересмотр условий'); }, split: 'QUARTER', days: 14 },
  { key: 'extra', get name() { return tt('Дополнительные условия'); }, split: 'QUARTER', days: 14 },
  { key: 'assort', get name() { return tt('Ассортиментное соглашение'); }, split: 'QUARTER', days: 14 },
  { key: 'promo', get name() { return tt('Разовая акция'); }, split: 'MONTH', days: 7 },
] as const;

// Этапа «Подготовка» нет (08.12.2026): кампания создаётся на «Переговорах с сетью».
// Цикловые условия (Украина): цикл — четыре месяца, план по месяцам.
const CYCLE_TYPE = { key: 'cycle', get name() { return tt('Цикловые условия'); }, split: 'MONTH', days: 14 };
const typesOf = (m: DemoMarket) => (m.cycles
  ? [...TYPES.map((t) => (t.key === 'annual' ? { key: t.key, name: t.name, split: 'FOUR_MONTHS', days: t.days } : t)), CYCLE_TYPE]
  : TYPES);
const ORDER = ['NEGOTIATION', 'APPROVAL', 'APPROVED', 'CONFIRMED', 'FINAL', 'CLOSED'];

/** Контрольный разряд БИН (12 цифр): веса 1–11, при остатке 10 — веса 3–11, 1, 2. */
function bin12(r: () => number): string {
  for (;;) {
    // ГГММ регистрации, «4» — юрлицо-резидент, «0» — головная организация, затем порядковый номер.
    const yy = String(Math.floor(r() * 20) + 2).padStart(2, '0');
    const mm = String(1 + Math.floor(r() * 12)).padStart(2, '0');
    const d = [...`${yy}${mm}40`].map(Number);
    while (d.length < 11) d.push(Math.floor(r() * 10));
    const calc = (w: number[]) => w.reduce((a, k, i) => a + k * d[i]!, 0) % 11;
    let c = calc([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    if (c === 10) c = calc([3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2]);
    if (c !== 10) return [...d, c].join('');
  }
}

/** Код ЄДРПОУ юрлица (8 цифр) с верной контрольной цифрой: ТОВ обычно получают коды 3…–4… . */
function edrpou8(r: () => number): string {
  for (;;) {
    const code = `${3 + Math.floor(r() * 2)}${String(Math.floor(r() * 1e6)).padStart(6, '0')}`;
    for (let c = 0; c < 10; c++) if (edrpouValid(code + c)) return code + c;
  }
}

type DemoUser = { email: string; name: string; roles: RoleKey[]; manager?: string; brands?: string[] };
// Регионы сети — названия встроенного справочника страны (src/regions.ts); при наполнении переводятся по коду
// на язык компании и на названия MDM.
type DemoNetwork = [name: string, regions: string[], group: 'fed' | 'reg', kam: string, prefix: string];

/**
 * Рынок демо-набора (страна компании): сотрудники, сети и регионы, код юрлиц, имена и телефоны контактов,
 * акции. Масштаб — объём рынка относительно российского набора; суммы дальше пересчитываются в валюту компании.
 */
export interface DemoMarket {
  users: DemoUser[];
  keyRoles: Record<KeyRole, string>;
  cfo: string;
  controller: string;
  groups: { fed: string; reg: string };
  networks: DemoNetwork[];
  big: string[];
  taxId: (prefix: string, r: () => number) => string;
  forms: string[];
  first: string[];
  last: string[];
  phone: (r: () => number) => string;
  promos: readonly (readonly [string, string, string])[];
  promoCount: number;
  otherCount: number;
  scale: number;
  /** Аптек в стране — порядок величины для вымышленного числа аптек сетей. */
  pharmacies: number;
  /** Циклы по четыре месяца (Украина, решение Сергея 21.12.2026): основные условия — на цикл с помесячным планом,
   *  годовые — по циклам и только у двух сетей. */
  cycles?: boolean;
  /** Маршруты как у Софармы (решение Сергея 21.12.2026): КАМ → национальный КАМ → кантри-менеджер от порога. */
  countryRoutes?: boolean;
}

const RU_MARKET: DemoMarket = {
  users: USERS, keyRoles: KEY_ROLES, cfo: 'igor.vasiliev', controller: 'natalia.popova',
  groups: { fed: 'Федеральные сети', reg: 'Региональные сети' },
  networks: NETWORKS,
  big: ['Ригла', 'АСНА', 'Аптеки 36,6', 'Магнит Аптека', 'Планета Здоровья', 'Апрель', 'Горздрав', 'Неофарм'],
  taxId: inn10, forms: ['ООО', 'АО', 'ООО'],
  first: ['Андрей', 'Марина', 'Олег', 'Светлана', 'Николай', 'Юлия', 'Павел', 'Ирина', 'Артём', 'Екатерина', 'Виктор', 'Анастасия'],
  last: ['Белов', 'Громова', 'Захаров', 'Киселёва', 'Лаптев', 'Миронова', 'Орлов', 'Панова', 'Рябов', 'Сафонова', 'Тихонов', 'Фомина'],
  phone: (r) => `+7 9${Math.floor(10 + r() * 89)} ${Math.floor(100 + r() * 899)}-${Math.floor(10 + r() * 89)}-${Math.floor(10 + r() * 89)}`,
  promos: [
    ['Зимняя акция: простуда и грипп', '2026-12-01', '2026-12-31'],
    ['Акция «Здоровое сердце»', '2027-02-01', '2027-02-28'],
    ['Весенняя аллергия', '2027-03-01', '2027-04-30'],
    ['Выкладка на кассовой зоне', '2027-01-15', '2027-03-15'],
  ],
  promoCount: 22, otherCount: 8, scale: 1, pharmacies: 70000,
};

/**
 * Казахстан (контур OMNI Digital / DataTrade). Сети, регионы и сотрудники первых шести сетей — из прототипа
 * kam-negotiations-prototype-kz; остальные сети вымышлены. Бренды — общие вымышленные бренды демо-набора.
 * Объём рынка — около 30 % российского набора (по прототипу: годовые условия крупной сети — десятки тысяч евро).
 */
const KZ_MARKET: DemoMarket = {
  users: [
    { email: 'bauyrzhan.akhmetov', name: 'Бауыржан Ахметов', roles: ['national'] },
    { email: 'daniyar.nurlanov', name: 'Данияр Нурланов', roles: ['head'], manager: 'bauyrzhan.akhmetov' },
    { email: 'gulnara.seitkali', name: 'Гульнара Сейткали', roles: ['head'], manager: 'bauyrzhan.akhmetov' },
    { email: 'aigerim.sadykova', name: 'Айгерим Садыкова', roles: ['kam'], manager: 'daniyar.nurlanov' },
    { email: 'aliya.ibraeva', name: 'Алия Ибраева', roles: ['kam'], manager: 'daniyar.nurlanov' },
    { email: 'timur.ospanov', name: 'Тимур Оспанов', roles: ['kam'], manager: 'gulnara.seitkali' },
    { email: 'erlan.seidakhmetov', name: 'Ерлан Сейдахметов', roles: ['kam'], manager: 'gulnara.seitkali' },
    { email: 'asel.nurzhanova', name: 'Асель Нуржанова', roles: ['cfo'] },
    { email: 'marat.zhaksybekov', name: 'Марат Жаксыбеков', roles: ['controller'] },
    { email: 'dinara.abdrakhmanova', name: 'Динара Абдрахманова', roles: ['brand'], brands: ['Кардиовел', 'Венотон'] },
    { email: 'sanzhar.kaliyev', name: 'Санжар Калиев', roles: ['brand'], brands: ['Иммунорм', 'Респивент'] },
    { email: 'admin', name: 'Администратор стенда', roles: ['admin'] },
  ],
  keyRoles: { kam: 'aigerim.sadykova', head: 'daniyar.nurlanov', cfo: 'asel.nurzhanova', brand: 'dinara.abdrakhmanova', admin: 'admin' },
  cfo: 'asel.nurzhanova', controller: 'marat.zhaksybekov',
  groups: { fed: 'Республиканские сети', reg: 'Региональные сети' },
  networks: [
    ['Биосфера', ['г.Алматы', 'Алматинская область'], 'fed', 'aigerim.sadykova', ''],
    ['Садыхан Премиум', ['г.Алматы'], 'fed', 'aliya.ibraeva', ''],
    ['Гиппократ', ['Карагандинская область'], 'reg', 'aliya.ibraeva', ''],
    ['Зерде', ['г.Астана', 'Акмолинская область'], 'fed', 'timur.ospanov', ''],
    ['Аптека со склада', ['Восточно-Казахстанская область', 'Павлодарская область'], 'reg', 'aigerim.sadykova', ''],
    ['Halyk Arzan Pharm', ['г.Шымкент', 'Жамбылская область'], 'reg', 'erlan.seidakhmetov', ''],
    ['Дос Фарма', ['г.Алматы', 'Алматинская область'], 'reg', 'aigerim.sadykova', ''],
    ['Жасыл Дәріхана', ['г.Астана'], 'reg', 'aliya.ibraeva', ''],
    ['Нұр Фарм', ['г.Астана', 'Карагандинская область', 'Павлодарская область'], 'fed', 'timur.ospanov', ''],
    ['Сұңқар Фарм', ['Костанайская область'], 'reg', 'timur.ospanov', ''],
    ['Дәрі-Дәрмек', ['г.Шымкент', 'Туркестанская область'], 'reg', 'erlan.seidakhmetov', ''],
    ['Шипагер', ['Актюбинская область', 'Атырауская область'], 'reg', 'erlan.seidakhmetov', ''],
  ],
  big: ['Биосфера', 'Садыхан Премиум', 'Зерде', 'Нұр Фарм'],
  taxId: (_prefix, r) => bin12(r), forms: ['ТОО', 'АО', 'ТОО'],
  first: ['Айбек', 'Айжан', 'Дамир', 'Малика', 'Руслан', 'Мадина', 'Нуржан', 'Дана', 'Ербол', 'Сауле', 'Арман', 'Жанар'],
  last: ['Рахметов', 'Касымова', 'Омаров', 'Сарсенова', 'Ахметов', 'Жанабаева', 'Есенов', 'Мухамедова', 'Ибраев', 'Тулегенова', 'Беков', 'Садвакасова'],
  phone: (r) => `+7 7${['01', '02', '05', '07', '47', '71', '75', '77', '78'][Math.floor(r() * 9)]} ${Math.floor(100 + r() * 899)}-${Math.floor(10 + r() * 89)}-${Math.floor(10 + r() * 89)}`,
  promos: [
    ['Зимняя акция: простуда и грипп', '2026-12-01', '2026-12-31'],
    ['Акция к Наурызу', '2027-03-01', '2027-03-31'],
    ['Весенняя аллергия', '2027-04-01', '2027-05-31'],
    ['Выкладка на кассовой зоне', '2027-01-15', '2027-03-15'],
  ],
  promoCount: 11, otherCount: 4, scale: 0.3, pharmacies: 9000, countryRoutes: true,
};

/**
 * Украина (контур OMNI Digital, решение Сергея 19.12.2026: демо — «по максимуму», язык компании — английский).
 * Первые восемь сетей — крупнейшие сети Украины (рейтинг Forbes Україна 2025); остальные — вымышленные региональные,
 * чтобы сети покрывали все подконтрольные регионы. Коды ЄДРПОУ, сотрудники и суммы вымышлены. Бренды — общие вымышленные
 * бренды демо-набора (портфель — как у Казахстана). Объём рынка — около 35 % российского набора.
 */
const UA_MARKET: DemoMarket = {
  users: [
    { email: 'olena.kovalenko', name: 'Olena Kovalenko', roles: ['national'] },
    { email: 'andrii.melnyk', name: 'Andrii Melnyk', roles: ['head'], manager: 'olena.kovalenko' },
    { email: 'iryna.bondarenko', name: 'Iryna Bondarenko', roles: ['head'], manager: 'olena.kovalenko' },
    { email: 'taras.tkachenko', name: 'Taras Tkachenko', roles: ['kam'], manager: 'andrii.melnyk' },
    { email: 'oksana.kravchenko', name: 'Oksana Kravchenko', roles: ['kam'], manager: 'andrii.melnyk' },
    { email: 'dmytro.boiko', name: 'Dmytro Boiko', roles: ['kam'], manager: 'andrii.melnyk' },
    { email: 'nataliia.moroz', name: 'Nataliia Moroz', roles: ['kam'], manager: 'iryna.bondarenko' },
    { email: 'serhii.lysenko', name: 'Serhii Lysenko', roles: ['kam'], manager: 'iryna.bondarenko' },
    { email: 'viktoriia.savchenko', name: 'Viktoriia Savchenko', roles: ['cfo'] },
    { email: 'mykola.rudenko', name: 'Mykola Rudenko', roles: ['controller'] },
    { email: 'yuliia.marchenko', name: 'Yuliia Marchenko', roles: ['brand'], brands: ['Кардиовел', 'Венотон'] },
    { email: 'bohdan.polishchuk', name: 'Bohdan Polishchuk', roles: ['brand'], brands: ['Иммунорм', 'Респивент'] },
    { email: 'admin', name: 'Администратор стенда', roles: ['admin'] },
  ],
  keyRoles: { kam: 'taras.tkachenko', head: 'andrii.melnyk', cfo: 'viktoriia.savchenko', brand: 'yuliia.marchenko', admin: 'admin' },
  cfo: 'viktoriia.savchenko', controller: 'mykola.rudenko',
  groups: { fed: 'Национальные сети', reg: 'Региональные сети' },
  networks: [
    ['Podorozhnyk', ['Львівська область', 'м. Київ', 'Київська область', 'Івано-Франківська область', 'Тернопільська область'], 'fed', 'taras.tkachenko', ''],
    ['ANC', ['м. Київ', 'Київська область', 'Дніпропетровська область', 'Харківська область', 'Одеська область'], 'fed', 'oksana.kravchenko', ''],
    ['Apteka Dobroho Dnia', ['Дніпропетровська область', 'Запорізька область', 'Харківська область', 'Донецька область'], 'fed', 'dmytro.boiko', ''],
    ['Bazhaiemo Zdorovia', ['м. Київ', 'Київська область', 'Чернігівська область', 'Житомирська область'], 'fed', 'taras.tkachenko', ''],
    ['9-1-1', ['м. Київ', 'Київська область', 'Одеська область', 'Вінницька область'], 'fed', 'nataliia.moroz', ''],
    ['D.S.', ['Львівська область', 'Волинська область', 'Рівненська область', 'Тернопільська область'], 'fed', 'serhii.lysenko', ''],
    ['3i', ['Львівська область', 'Закарпатська область', 'Івано-Франківська область'], 'reg', 'serhii.lysenko', ''],
    ['Zdorova Rodyna', ['Івано-Франківська область', 'Чернівецька область', 'Тернопільська область'], 'reg', 'serhii.lysenko', ''],
    ['Med-Servis', ['Дніпропетровська область', 'м. Київ', 'Запорізька область', 'Кіровоградська область'], 'fed', 'dmytro.boiko', ''],
    ['Znakhar', ['м. Київ', 'Київська область', 'Житомирська область'], 'reg', 'nataliia.moroz', ''],
    ['Apteka Hormonalnykh Preparativ', ['м. Київ', 'Харківська область', 'Одеська область'], 'fed', 'oksana.kravchenko', ''],
    ['Poltava Pharm', ['Полтавська область', 'Сумська область'], 'reg', 'oksana.kravchenko', ''],
    ['Slobozhanska Apteka', ['Харківська область', 'Сумська область'], 'reg', 'dmytro.boiko', ''],
    ['Prychornomorska Apteka', ['Одеська область', 'Миколаївська область', 'Херсонська область'], 'reg', 'nataliia.moroz', ''],
    ['Podilska Apteka', ['Вінницька область', 'Хмельницька область'], 'reg', 'serhii.lysenko', ''],
    ['Polissia Pharm', ['Житомирська область', 'Рівненська область', 'Волинська область'], 'reg', 'nataliia.moroz', ''],
    ['Cherkasy Pharm', ['Черкаська область', 'Кіровоградська область'], 'reg', 'oksana.kravchenko', ''],
    ['Siverska Apteka', ['Чернігівська область', 'Сумська область'], 'reg', 'taras.tkachenko', ''],
    ['Dnipro Pharm', ['Дніпропетровська область', 'Кіровоградська область'], 'reg', 'dmytro.boiko', ''],
    ['Zaporizka Apteka', ['Запорізька область', 'Дніпропетровська область'], 'reg', 'dmytro.boiko', ''],
    ['Bukovyna Pharm', ['Чернівецька область'], 'reg', 'serhii.lysenko', ''],
    ['Karpaty Pharm', ['Закарпатська область', 'Львівська область'], 'reg', 'serhii.lysenko', ''],
    ['Donbas Apteka', ['Донецька область', 'Харківська область'], 'reg', 'dmytro.boiko', ''],
    ['Kyivska Apteka', ['м. Київ', 'Київська область'], 'reg', 'taras.tkachenko', ''],
  ],
  big: ['Podorozhnyk', 'ANC', 'Apteka Dobroho Dnia', 'Bazhaiemo Zdorovia', '9-1-1', 'D.S.', 'Med-Servis'],
  taxId: (_prefix, r) => edrpou8(r), forms: ['LLC', 'LLC', 'PE'],
  first: ['Oleksandr', 'Olha', 'Volodymyr', 'Tetiana', 'Yurii', 'Halyna', 'Vasyl', 'Svitlana', 'Ihor', 'Liudmyla', 'Roman', 'Khrystyna'],
  last: ['Kovalchuk', 'Shevchuk', 'Pavlenko', 'Hrytsenko', 'Kuzmenko', 'Zinchenko', 'Ostapenko', 'Tymoshchuk', 'Panchenko', 'Levchenko', 'Karpenko', 'Vlasenko'],
  phone: (r) => `+380 ${['50', '63', '66', '67', '68', '73', '93', '95', '96', '97', '98', '99'][Math.floor(r() * 12)]} ${Math.floor(100 + r() * 899)} ${Math.floor(10 + r() * 89)} ${Math.floor(10 + r() * 89)}`,
  promos: [
    ['Зимняя акция: простуда и грипп', '2026-12-01', '2026-12-31'],
    ['Акция «Здоровое сердце»', '2027-02-01', '2027-02-28'],
    ['Весенняя аллергия', '2027-03-01', '2027-04-30'],
    ['Выкладка на кассовой зоне', '2027-01-15', '2027-03-15'],
  ],
  promoCount: 20, otherCount: 8, scale: 0.35, pharmacies: 16000, cycles: true, countryRoutes: true,
};

export const DEMO_MARKETS: Record<Country, DemoMarket> = { RU: RU_MARKET, KZ: KZ_MARKET, UA: UA_MARKET };

/**
 * Пересчёт сумм демо-набора в валюту компании: ориентировочные курсы к рублю на конец 2026 года. Нужны только
 * правдоподобные порядки сумм; учётных курсов модуль не хранит.
 */
const PER_RUB: Record<Currency, number> = { RUB: 1, KZT: 5.5, UAH: 0.5, EUR: 1 / 95, USD: 1 / 85 };

/** Порог «круглой» величины: ближайшее из 1, 2, 2,5, 5 × 10^k (в логарифмической шкале). */
export function niceAmount(v: number): number {
  const k = Math.floor(Math.log10(v));
  const c = [1, 2, 2.5, 5, 10].map((m) => m * 10 ** k);
  return c.reduce((a, b) => (Math.abs(Math.log(b / v)) < Math.abs(Math.log(a / v)) ? b : a));
}

/** «10 млн ₽», «250 тыс. ₽», «2,5 млн ₸» — подпись порога в описании маршрута. */
export function amountLabel(v: number, sign: string): string {
  const f = (x: number) => x.toLocaleString(currentLocale() === 'en' ? 'en-US' : 'ru-RU', { maximumFractionDigits: 1 });
  if (v >= 1e6) return tt('{p0} млн {sign}', { p0: f(v / 1e6), sign });
  if (v >= 1e3) return tt('{p0} тыс. {sign}', { p0: f(v / 1e3), sign });
  return `${f(v)} ${sign}`;
}

export interface FillOptions {
  /** Домен почты вымышленных сотрудников. */
  domain?: string;
  /** Пароль вымышленных сотрудников; без него они входа не имеют (§13.5). */
  password?: string | null;
  /** Почты учётных записей платформы для ключевых ролей. */
  keyEmails?: Partial<Record<KeyRole, string>>;
  today?: string;
  filesDir?: string;
  /** Рынок набора — страна компании; по умолчанию Россия. */
  market?: Country;
  /** Валюта компании: суммы и пороги маршрутов пересчитываются в неё. По умолчанию RUB. */
  currency?: Currency;
}

/**
 * Демо-набор для стенда и тестов (команда seed-demo): компания DEMO со способом входа «платформа и пароль»
 * и паролем у всех вымышленных сотрудников. С reset прежняя компания очищается полностью.
 */
export async function seedDemo(db: Db, opts: { password: string; domain?: string; reset?: boolean; today?: string; filesDir?: string }): Promise<{ clientId: string; users: number; campaigns: number }> {
  return withTx(db, async (tx) => {
    const existing = (await tx.query<{ id: string }>('select id from kam.client where code=$1', [DEMO_CODE])).rows[0];
    if (existing) {
      if (!opts.reset) throw new Error('Демо-клиент уже есть. Запустите с --reset, чтобы пересоздать набор.');
      await purgeClient(tx, existing.id);
    }
    const clientId = existing?.id ?? randomUUID();
    if (!existing) {
      await tx.query(`insert into kam.client(id, code, name, demo, login_mode, seller_entity) values ($1,$2,$3,true,'PLATFORM_AND_PASSWORD','TrueData')`,
        [clientId, DEMO_CODE, 'Демо-фарм']);
    }
    const r = await fillDemo(tx, clientId, { password: opts.password, domain: opts.domain, today: opts.today, filesDir: opts.filesDir });
    return { clientId, ...r };
  });
}

/** Наполняет компанию демо-данными (§13.5). Роли, типы и бренды берутся по названию, если уже есть. Кампаний быть не должно. */
export async function fillDemo(tx: Tx, clientId: string, opts: FillOptions = {}): Promise<{ users: number; campaigns: number }> {
  // Демо — на языке компании (v0.10.0): названия, переписка, документы и файлы Excel; current_date в SQL наполнения —
  // по часовому поясу компании (наполнение идёт из платформы, в транзакции основного пула).
  const tz = (await tx.query<{ tz: string }>('select time_zone tz from kam.client where id=$1', [clientId])).rows[0]?.tz;
  if (tz) await tx.query("select set_config('TimeZone', $1, true)", [tz]);
  return withLocale(await localeOf(tx, clientId), () => fillDemoIn(tx, clientId, opts));
}

async function fillDemoIn(tx: Tx, clientId: string, opts: FillOptions): Promise<{ users: number; campaigns: number }> {
  const domain = opts.domain ?? 'demo.truedata.tech';
  const r = rng(20271117);
  const pick = <T>(a: readonly T[]) => a[Math.floor(r() * a.length)]!;
  const today = opts.today ?? todayIso();
  const day = (offset: number) => new Date(Date.parse(today + 'T00:00:00Z') + offset * 86400_000).toISOString().slice(0, 10);
  const passwordHash = opts.password ? await hashPassword(opts.password) : null;
  const m = DEMO_MARKETS[opts.market ?? 'RU'];
  const currency = opts.currency ?? 'RUB';
  const scale = m.scale * PER_RUB[currency];
  {
    const roleIds = await ensureRoles(tx, clientId);
    const brandIds: Record<string, string> = {};
    for (const b of BRANDS) {
      const found = (await tx.query<{ id: string }>('select id from kam.brand where client_id=$1 and name=$2', [clientId, brandLabel(b)])).rows[0];
      brandIds[b] = found?.id ?? randomUUID();
      if (!found) await tx.query('insert into kam.brand(client_id, id, name) values ($1,$2,$3)', [clientId, brandIds[b], brandLabel(b)]);
    }
    await ensureSkus(tx, clientId, brandIds, PER_RUB[currency]);
    const types = typesOf(m);
    const typeIds = await ensureTypes(tx, clientId, types);
    if (m.cycles) {
      // Годовые условия Украины — по циклам. Тип, по которому ещё нет кампаний (новая компания или после сброса), переводится на циклы.
      await tx.query(`update kam.campaign_type t set period_split='FOUR_MONTHS' where t.client_id=$1 and t.id=$2 and t.period_split<>'FOUR_MONTHS'
                        and not exists (select 1 from kam.campaign c where c.client_id=t.client_id and c.type_id=t.id)`, [clientId, typeIds.annual]);
      await tx.query('update kam.campaign_type set one_per_period=true where client_id=$1 and id=$2', [clientId, typeIds.cycle]);
    }
    const keyOf = Object.fromEntries(Object.entries(m.keyRoles).map(([k, v]) => [v, k])) as Record<string, KeyRole>;
    const userIds: Record<string, string> = {};
    for (const u of m.users) {
      const keyEmail = keyOf[u.email] ? opts.keyEmails?.[keyOf[u.email]!]?.trim().toLowerCase() : undefined;
      const email = keyEmail || `${u.email}@${domain}`;
      let id = (await tx.query<{ id: string }>('select id from kam.app_user where email=$1', [email])).rows[0]?.id;
      // Вымышленный сотрудник принадлежит одной демо-компании: чужую учётную запись (возможно, с паролем) не подключаем.
      // Учитываются только действующие членства: отключённые (например, миграцией 015) прав не дают.
      if (id && !keyEmail && (await tx.query('select 1 from kam.membership where user_id=$1 and client_id<>$2 and active', [id, clientId])).rowCount) {
        throw new Error(`DEMO_USER_SHARED:${email}`);
      }
      if (!id) {
        id = randomUUID();
        await tx.query('insert into kam.app_user(id, email, display_name, password_hash) values ($1,$2,$3,$4)', [id, email, tr(u.name), keyEmail ? null : passwordHash]);
      } else if (!keyEmail && passwordHash) {
        await tx.query('update kam.app_user set display_name=$2, password_hash=$3, disabled=false, must_change_password=false where id=$1', [id, tr(u.name), passwordHash]);
      }
      userIds[u.email] = id;
      await tx.query('insert into kam.membership(client_id, user_id) values ($1,$2) on conflict (client_id, user_id) do update set active=true', [clientId, id]);
      for (const role of u.roles) await tx.query('insert into kam.user_business_role(client_id, user_id, role_id) values ($1,$2,$3) on conflict do nothing', [clientId, id, roleIds[role]]);
      for (const b of u.brands ?? []) await tx.query('insert into kam.user_brand(client_id, user_id, brand_id) values ($1,$2,$3) on conflict do nothing', [clientId, id, brandIds[b]]);
    }
    for (const u of m.users) {
      if (!u.manager) continue;
      const has = (await tx.query('select 1 from kam.user_manager where client_id=$1 and user_id=$2', [clientId, userIds[u.email]])).rowCount;
      if (!has) {
        await tx.query(`insert into kam.user_manager(client_id, id, user_id, manager_id, valid) values ($1,$2,$3,$4, daterange('2025-01-01', null))`,
          [clientId, randomUUID(), userIds[u.email], userIds[u.manager]]);
      }
    }
    // Группы сетей — настройки: сброс их сохраняет вместе с правилами маршрутов по группам, повторное наполнение берёт по названию.
    const groups = { fed: '', reg: '' };
    for (const [k, name] of [['fed', tr(m.groups.fed)], ['reg', tr(m.groups.reg)]] as const) {
      const found = (await tx.query<{ id: string }>('select id from kam.network_group where client_id=$1 and name=$2', [clientId, name])).rows[0];
      groups[k] = found?.id ?? randomUUID();
      if (!found) await tx.query('insert into kam.network_group(client_id, id, name) values ($1,$2,$3)', [clientId, groups[k], name]);
    }

    const nets: { id: string; name: string; kam: string; entities: string[] }[] = [];
    const usedInn = new Set<string>();
    // Регион сети: название встроенного справочника → код → название в справочнике компании (её язык, копия MDM).
    const country = ((await tx.query<{ country: Country }>('select country from kam.client where id=$1', [clientId])).rows[0]?.country ?? 'RU');
    const codeOf = new Map(REGIONS[country].map(([code, name]) => [name, code]));
    const labelOf = new Map((await companyRegions(tx, clientId)).map((x) => [x.code, x.name]));
    const regionLabel = (name: string) => labelOf.get(codeOf.get(name) ?? '') ?? name;
    for (const [rawName, rawRegions, group, kam, prefix] of m.networks) {
      const id = randomUUID();
      const name = tr(rawName);
      const regions = rawRegions.map(regionLabel);
      await tx.query('insert into kam.network(client_id, id, name, regions, group_id) values ($1,$2,$3,$4,$5)', [clientId, id, name, regions, groups[group]]);
      const count = group === 'fed' ? 2 + Math.floor(r() * 2) : 1 + Math.floor(r() * 2);
      const suffixes = ['', tt(' Центр'), tt(' Регион'), tt(' Плюс')];
      const forms = m.forms.map(tr);
      const entities: string[] = [];
      for (let i = 0; i < count; i++) {
        let inn = m.taxId(prefix, r);
        while (usedInn.has(inn)) inn = m.taxId(prefix, r);
        usedInn.add(inn);
        const le = randomUUID();
        await tx.query('insert into kam.legal_entity(client_id, id, network_id, inn, name) values ($1,$2,$3,$4,$5)',
          [clientId, le, id, inn, tt('{form} «{name}»', { form: forms[i % forms.length], name: `${name}${suffixes[i]}` })]);
        entities.push(le);
      }
      await tx.query(`insert into kam.kam_assignment(client_id, id, user_id, network_id, valid) values ($1,$2,$3,$4, daterange('2025-01-01', null))`,
        [clientId, randomUUID(), userIds[kam], id]);
      nets.push({ id, name, kam, entities });
    }

    // Кампании ---------------------------------------------------------------
    let number = 0;
    let campaigns = 0;
    const made: { id: string; net: (typeof nets)[number]; type: string; from: string; to: string; stage: string; owner: string; times: Date[]; fresh: boolean }[] = [];
    // Контрольные даты идущих переговоров — от дня наполнения: отдельный генератор, чтобы суммы демо не менялись.
    const rc = rng(20261216);
    // Как в модуле, просрочка — у переговоров и согласования; дата не позже конца периода условий.
    const liveControl = (stage: string, natural: string, to: string) => {
      if (!['FRESH', 'NEGOTIATION', 'APPROVAL'].includes(stage) || natural >= day(7)) return natural;
      const d = rc() < 0.18 ? day(-Math.floor(3 + rc() * 10)) : day(7 + Math.floor(rc() * 15));
      return d > to ? to : d;
    };
    const insertCampaign = async (o: { net: (typeof nets)[number]; type: keyof typeof typeIds; title: string; from: string; to: string; control: string; stage: string; created: string; cancel?: string }) => {
      o = { ...o, control: liveControl(o.stage, o.control, o.to) };
      const id = randomUUID();
      number += 1;
      campaigns += 1;
      const owner = userIds[o.net.kam]!;
      // «Свежая» кампания (раньше — этап «Подготовка») — на переговорах, версий почти нет.
      const fresh = o.stage === 'FRESH';
      o = { ...o, stage: fresh ? 'NEGOTIATION' : o.stage };
      // Этапы проходятся по порядку с правдоподобными датами между созданием и сегодняшним днём.
      const target = o.stage === 'CANCELLED' ? 'NEGOTIATION' : o.stage;
      const steps = ORDER.slice(0, ORDER.indexOf(target) + 1);
      const start = Date.parse(o.created + 'T09:00:00Z');
      const end = Math.min(Date.parse(today + 'T18:00:00Z'), start + steps.length * 12 * 86400_000);
      const span = Math.max(1, end - start);
      const times = steps.map((_, i) => new Date(start + (span * i) / Math.max(1, steps.length) + Math.floor(r() * 4) * 3600_000));
      const stageAt = o.stage === 'CANCELLED' ? new Date(end) : times[times.length - 1]!;
      await tx.query(
        `insert into kam.campaign(client_id, id, number, network_id, type_id, title, period_from, period_to, control_date, owner_id, stage, stage_changed_at,
                                  cancel_reason, created_by, created_at, updated_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$10,$14,$12)`,
        [clientId, id, number, o.net.id, typeIds[o.type], o.title, o.from, o.to, o.control, owner, o.stage, stageAt, o.cancel ?? null, times[0]]);
      for (const le of o.net.entities) await tx.query('insert into kam.campaign_legal_entity(client_id, campaign_id, legal_entity_id) values ($1,$2,$3)', [clientId, id, le]);
      const ev = (kind: string, at: Date, actor: string, from: string | null, to: string | null, comment: string | null = null) =>
        tx.query('insert into kam.campaign_event(client_id, id, campaign_id, kind, from_stage, to_stage, comment, actor, at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          [clientId, randomUUID(), id, kind, from, to, comment, actor, at]);
      await ev('CREATED', times[0]!, owner, null, 'NEGOTIATION');
      for (let i = 1; i < steps.length; i++) {
        const to = steps[i]!;
        // Переход «Согласовано внутри» пишет демо-согласование (seedApprovals) — от имени последнего согласующего.
        if (to === 'APPROVED') continue;
        await ev('STAGE', times[i]!, owner, steps[i - 1]!, to, null);
      }
      if (o.stage === 'CANCELLED') await ev('STAGE', stageAt, owner, 'NEGOTIATION', 'CANCELLED', o.cancel ?? null);
      made.push({ id, net: o.net, type: o.type, from: o.from, to: o.to, stage: o.stage, owner, times: o.stage === 'CANCELLED' ? [...times, stageAt] : times, fresh });
    };

    // Годовые условия 2027: основной поток переговоров в ноябре.
    const annual2027 = ['FRESH', 'NEGOTIATION', 'NEGOTIATION', 'NEGOTIATION', 'APPROVAL', 'APPROVAL', 'APPROVED', 'CONFIRMED', 'FINAL'];
    // У каждого КАМа одна сеть ещё без условий на 2027 год — с неё показывают «Планирование» (24.12.2026): в Украине четвёртая
    // сеть КАМа, в России и Казахстане, где сетей на КАМа меньше, — последняя.
    const perKam = new Map<string, string[]>();
    for (const n of nets) perKam.set(n.kam, [...(perKam.get(n.kam) ?? []), n.id]);
    const free = new Set([...perKam.values()].filter((x) => x.length > 1).map((x) => (m.cycles ? x[3] : x[x.length - 1])).filter((x): x is string => Boolean(x)));
    if (m.cycles) {
      // Украина: у двух сетей годовые условия по циклам (исключения 2027 года), у остальных — условия на цикл.
      // Переговоры по I циклу 2027 начинаются за полмесяца до цикла; 2026 год — три закрытых цикла.
      const yearly = new Set(nets.slice(0, 2).map((n) => n.id));
      const CYC = [['I', '01-01', '04-30'], ['II', '05-01', '08-31'], ['III', '09-01', '12-31']] as const;
      for (const net of nets) {
        if (free.has(net.id)) continue;
        const stage = pick(annual2027);
        const control = r() < 0.18 ? day(-Math.floor(3 + r() * 10)) : '2026-12-16';
        if (yearly.has(net.id)) await insertCampaign({ net, type: 'annual', title: tt('Годовые условия 2027'), from: '2027-01-01', to: '2027-12-31', control, stage, created: day(-Math.floor(20 + r() * 45)) });
        else await insertCampaign({ net, type: 'cycle', title: tt('Цикл {p0} {y}', { p0: 'I', y: 2027 }), from: '2027-01-01', to: '2027-04-30', control, stage, created: day(-Math.floor(10 + r() * 25)) });
      }
      for (const net of nets) {
        if (yearly.has(net.id)) {
          await insertCampaign({ net, type: 'annual', title: tt('Годовые условия 2026'), from: '2026-01-01', to: '2026-12-31', control: '2025-12-01', stage: r() < 0.85 ? 'CLOSED' : 'FINAL', created: '2025-10-' + String(5 + Math.floor(r() * 20)).padStart(2, '0') });
          continue;
        }
        for (const [no, from, to] of CYC) {
          const created = new Date(Date.parse(`2026-${from}T00:00:00Z`) - (30 + Math.floor(r() * 20)) * 86400_000).toISOString().slice(0, 10);
          const control = new Date(Date.parse(`2026-${from}T00:00:00Z`) - 15 * 86400_000).toISOString().slice(0, 10);
          await insertCampaign({ net, type: 'cycle', title: tt('Цикл {p0} {y}', { p0: no, y: 2026 }), from: `2026-${from}`, to: `2026-${to}`, control,
            stage: no === 'III' && r() < 0.3 ? 'FINAL' : 'CLOSED', created });
        }
      }
    }
    for (const net of m.cycles ? [] : nets) {
      if (free.has(net.id)) continue;
      const stage = pick(annual2027);
      // Контрольная дата: у идущих переговоров её пересчитывает liveControl от дня наполнения (v0.9.4) — через 1–3 недели,
      // примерно у каждой шестой уже прошла. Раньше у всех стояло 01.12.2026, и демо, наполненное в середине декабря,
      // показывало почти все кампании просроченными.
      const control = r() < 0.18 ? day(-Math.floor(3 + r() * 10)) : '2026-12-01';
      await insertCampaign({ net, type: 'annual', title: tt('Годовые условия 2027'), from: '2027-01-01', to: '2027-12-31', control, stage, created: day(-Math.floor(20 + r() * 45)) });
    }
    // Годовые условия 2026: история прошлого периода.
    for (const net of m.cycles ? [] : nets) {
      await insertCampaign({ net, type: 'annual', title: tt('Годовые условия 2026'), from: '2026-01-01', to: '2026-12-31', control: '2025-12-01', stage: r() < 0.85 ? 'CLOSED' : 'FINAL', created: '2025-10-' + String(5 + Math.floor(r() * 20)).padStart(2, '0') });
    }
    // Разовые акции и пересмотры. Сеть без условий на 2027 год пропускается — акция уходит следующей сети.
    const busy = (i: number, from: string) => { let k = i % nets.length; while (from >= '2027' && free.has(nets[k]!.id)) k = (k + 1) % nets.length; return nets[k]!; };
    const promos = m.promos;
    const promoStages = ['FRESH', 'NEGOTIATION', 'APPROVAL', 'APPROVED', 'CONFIRMED', 'FINAL', 'CANCELLED'];
    for (let i = 0; i < m.promoCount; i++) {
      const [title, from, to] = promos[i % promos.length]!;
      const net = busy(i * 7, from);
      const stage = pick(promoStages);
      await insertCampaign({ net, type: 'promo', title: tr(title), from, to, control: day(Math.floor(-5 + r() * 40)) < from ? day(Math.floor(-5 + r() * 40)) : from, stage,
        created: day(-Math.floor(5 + r() * 30)), cancel: stage === 'CANCELLED' ? tt('Сеть отказалась от участия в акции.') : undefined });
    }
    for (let i = 0; i < m.otherCount; i++) {
      const isAssort = i % 2 === 1;
      const net = busy(i * 5 + 3, isAssort ? '2027' : '2026');
      await insertCampaign({ net, type: isAssort ? 'assort' : 'review', title: isAssort ? tt('Расширение ассортимента 2027') : tt('Пересмотр условий IV кв. 2026'),
        from: isAssort ? '2027-01-01' : '2026-10-01', to: isAssort ? '2027-06-30' : '2026-12-31', control: isAssort ? '2026-12-10' : '2026-09-20',
        stage: isAssort ? pick(['FRESH', 'NEGOTIATION', 'APPROVAL']) : pick(['FINAL', 'CONFIRMED', 'CLOSED']), created: day(-Math.floor(10 + r() * 70)) });
    }
    await tx.query('insert into kam.campaign_counter(client_id, last_no) values ($1,$2)', [clientId, number]);
    // Структура условий компании (решение Сергея 14.12.2026): демо-кампании идут в ней же — по SKU, в упаковках и процентах,
    // если так выбрано при создании компании. Справочник цен кампании — основной, как у новой кампании в модуле.
    const profile = await offerProfile(tx, clientId);
    const sku = profile.rows === 'SKU' ? await demoSkuCatalog(tx, clientId) : null;
    if (!isDefaultProfile(profile)) {
      await tx.query('update kam.campaign set offer_profile=$2, price_list_id=$3 where client_id=$1',
        [clientId, JSON.stringify(profile), profile.volume === 'QTY' ? sku?.priceListId ?? null : null]);
    }
    await seedVersions(tx, { clientId, nets, made, brandIds, userIds, big: m.big.map(tr), scale, currency, typeSplit: Object.fromEntries(types.map((t) => [t.key, t.split])), filesDir: opts.filesDir ?? filesDir(),
      profile, sku });
    await seedRoutes(tx, { clientId, roleIds, typeIds, userIds, today, market: m, scale, sign: CURRENCY_SIGN[currency], show: Boolean(opts.keyEmails && Object.keys(opts.keyEmails).length) });
    await seedApprovals(tx, { clientId, made, today });
    await seedCommunications(tx, { clientId, made, nets, userIds, today, market: m, filesDir: opts.filesDir ?? filesDir() });
    await seedPriorSku(tx, clientId);
    await seedMarket(tx, clientId, nets, brandIds, m.pharmacies);
    await writeSetting(tx, clientId, 'demo', { filled_on: today });
    return { users: m.users.length, campaigns };
  }
}

/** Полностью удаляет данные клиента (только для пересоздания демо-набора). Журнал обычно неизменяем — триггер временно отключается. */
/**
 * ТЗ v0.3: справочник SKU и основной справочник цен демо-компании — чтобы модель «SKU, упаковки, %» включалась
 * в настройках одним переключателем. Как бренды — настройки: создаются, если их нет, и не трогаются при сбросе демо-данных.
 * Модель предложения демо-компании не меняется: по умолчанию — бренды в деньгах.
 */
const DEMO_SKUS: [brand: string, name: string, code: string, price: number][] = [
  // Те же SKU и коды ERP, что у демо-клиента DEMO в MDM (truedata-mdm src/demo.ts, KAM_DEMO_BRANDS) — буква в букву:
  // по коду «Переговоры» сопоставят свои SKU с MDM при подключении. Цены — вымышленные учётные.
  ['Кардиовел', 'Кардиовел таблетки 5 мг №30', 'KAM-1001', 158.94], ['Кардиовел', 'Кардиовел таблетки 10 мг №30', 'KAM-1002', 245.1],
  ['Нейроспан', 'Нейроспан капсулы 150 мг №56', 'KAM-1003', 512.3],
  ['Гастрофикс', 'Гастрофикс таблетки 20 мг №28', 'KAM-1004', 214.5], ['Гастрофикс', 'Гастрофикс суспензия 10 мг/мл 150 мл', 'KAM-1005', 389],
  ['Иммунорм', 'Иммунорм капсулы 250 мг №20', 'KAM-1006', 436.8], ['Иммунорм', 'Иммунорм капли 25 мг/мл 30 мл', 'KAM-1007', 389.9],
  ['Артросил', 'Артросил гель 5% 50 г', 'KAM-1008', 427], ['Артросил', 'Артросил капсулы 500 мг №60', 'KAM-1009', 835],
  ['Респивент', 'Респивент сироп 3 мг/мл 100 мл', 'KAM-1010', 276.4], ['Респивент', 'Респивент спрей назальный 50 мкг/доза 120 доз', 'KAM-1011', 498],
  ['Дермалайт', 'Дермалайт крем 1% 30 г', 'KAM-1012', 318], ['Дермалайт', 'Дермалайт мазь 1% 30 г', 'KAM-1013', 324],
  ['Венотон', 'Венотон гель 1000 ЕД/г 40 г', 'KAM-1014', 412], ['Венотон', 'Венотон таблетки 500 мг №60', 'KAM-1015', 1124],
  ['Аллергофри', 'Аллергофри таблетки 10 мг №10', 'KAM-1016', 189.9], ['Аллергофри', 'Аллергофри капли 10 мг/мл 20 мл', 'KAM-1017', 296],
  ['Пульмодил', 'Пульмодил аэрозоль 100 мкг/доза 200 доз', 'KAM-1018', 598],
];
/** Коды первого демо-набора v0.8.1 (свои названия, не совпадавшие с MDM) — заменяются набором MDM, если не использованы. */
const OLD_DEMO_SKU_CODES = ['KV-10-30', 'KV-20-30', 'KV-20-90', 'NS-300-30', 'NS-300-60', 'GF-20-14', 'GF-40-28', 'IM-20', 'AR-50', 'AR-C30', 'RV-100', 'DL-30', 'VT-500-60', 'AF-5-10', 'PD-200'];
async function ensureSkus(tx: Tx, clientId: string, brandIds: Record<string, string>, perRub: number) {
  if ((await tx.query('select 1 from kam.sku where client_id=$1 limit 1', [clientId])).rowCount) return;
  const ids: [string, number][] = [];
  for (const [brand, name, code, price] of DEMO_SKUS) {
    if (!brandIds[brand]) continue; // бренд демо переименован или удалён — его SKU не заводим
    const id = randomUUID();
    await tx.query('insert into kam.sku(client_id, id, brand_id, code, name) values ($1,$2,$3,$4,$5)', [clientId, id, brandIds[brand], code, tr(name)]);
    ids.push([id, Math.round(price * perRub * 100) / 100]);
  }
  // Цены — в основной справочник; если справочников нет, заводится «Учётные цены».
  let pl = (await tx.query<{ id: string }>('select id from kam.price_list where client_id=$1 and is_main limit 1', [clientId])).rows[0]?.id;
  if (!pl) {
    if ((await tx.query('select 1 from kam.price_list where client_id=$1 limit 1', [clientId])).rowCount) return;
    pl = randomUUID();
    await tx.query('insert into kam.price_list(client_id, id, name, is_main) values ($1,$2,$3,true)', [clientId, pl, tt('Учётные цены')]);
  }
  for (const [id, price] of ids) await tx.query('insert into kam.price_list_item(client_id, price_list_id, sku_id, price) values ($1,$2,$3,$4)', [clientId, pl, id, price]);
}

/**
 * Демо-компании, наполненные до v0.8.1, получают справочник SKU и «Учётные цены» при запуске новой версии —
 * без повторного наполнения и без сброса данных. Модель предложения не меняется. Повторный запуск ничего не делает.
 */
export async function ensureDemoSkusAll(db: Db): Promise<number> {
  // Демо с первым набором SKU (v0.8.1, не совпадал с MDM): набор заменяется, если его SKU нигде не использованы.
  const { rows: old } = await db.query<{ id: string }>(
    `select c.id from kam.client c where c.demo and c.mdm_catalog_synced_at is null
        and exists (select 1 from kam.sku s where s.client_id = c.id)
        and not exists (select 1 from kam.sku s where s.client_id = c.id and (s.code is null or not s.code = any($1::text[])))
        and not exists (select 1 from kam.offer_version_cell x where x.client_id = c.id and x.sku_id is not null)
        and not exists (select 1 from kam.prior_period_sku x where x.client_id = c.id)`, [OLD_DEMO_SKU_CODES]);
  for (const c of old) await withTx(db, async (tx) => { await tx.query('delete from kam.sku where client_id=$1', [c.id]); });
  const { rows } = await db.query<{ id: string; currency: Currency }>(
    'select c.id, c.currency from kam.client c where c.demo and c.mdm_catalog_synced_at is null and not exists (select 1 from kam.sku s where s.client_id = c.id)');
  for (const c of rows) {
    await withTx(db, async (tx) => {
      const brandIds = Object.fromEntries((await tx.query<{ id: string; name: string }>('select id, name from kam.brand where client_id=$1 and not archived', [c.id])).rows.map((b) => [b.name, b.id]));
      if (Object.keys(brandIds).length) await ensureSkus(tx, c.id, brandIds, PER_RUB[c.currency] ?? 1);
    });
  }
  // Прошлый год по SKU для демо, наполненных раньше (v0.8.10) — в том числе с брендами и SKU из MDM: это данные, не справочник.
  const { rows: noSkuPrior } = await db.query<{ id: string }>(
    `select c.id from kam.client c where c.demo
        and exists (select 1 from kam.prior_period p where p.client_id = c.id)
        and exists (select 1 from kam.sku s where s.client_id = c.id and not s.archived)
        and not exists (select 1 from kam.prior_period_sku x where x.client_id = c.id)`);
  for (const c of noSkuPrior) await withTx(db, (tx) => seedPriorSku(tx, c.id));
  return rows.length;
}

/**
 * Прошлый год демо по SKU (v0.8.10): строки брендов делятся между действующими SKU бренда по постоянным весам
 * (первый SKU — больше). Деньги — до копеек, остаток — последнему SKU, поэтому сумма SKU равна строке бренда и
 * строки брендов не меняются. Упаковки — оборот ÷ цена основного справочника; нет цены — упаковок нет.
 */
export async function seedPriorSku(tx: Tx, clientId: string): Promise<number> {
  if ((await tx.query('select 1 from kam.prior_period_sku where client_id=$1 limit 1', [clientId])).rowCount) return 0;
  const skus = (await tx.query<{ id: string; brand_id: string; price: number | null }>(
    `select s.id, s.brand_id, pi.price::float8 price from kam.sku s
       left join kam.price_list pl on pl.client_id = s.client_id and pl.is_main
       left join kam.price_list_item pi on pi.client_id = s.client_id and pi.price_list_id = pl.id and pi.sku_id = s.id
      where s.client_id=$1 and not s.archived order by s.code nulls last, s.name`, [clientId])).rows;
  const byBrand = new Map<string, typeof skus>();
  for (const k of skus) byBrand.set(k.brand_id, [...(byBrand.get(k.brand_id) ?? []), k]);
  const rows = (await tx.query<{ network_id: string; brand_id: string; year: number; quarter: number; plan_investment: number | null; fact_investment: number | null; plan_turnover: number | null; fact_turnover: number | null }>(
    `select network_id, brand_id, year, quarter, plan_investment::float8 plan_investment, fact_investment::float8 fact_investment,
            plan_turnover::float8 plan_turnover, fact_turnover::float8 fact_turnover from kam.prior_period where client_id=$1`, [clientId])).rows;
  let n = 0;
  for (const r of rows) {
    const list = byBrand.get(r.brand_id);
    if (!list?.length) continue;
    const w = list.map((_, i) => list.length - i), total = w.reduce((a, x) => a + x, 0);
    const split = (v: number | null) => {
      if (v === null) return list.map(() => null);
      const parts = w.slice(0, -1).map((x) => Math.round((v * x / total) * 100) / 100);
      return [...parts, Math.round((v - parts.reduce((a, x) => a + x, 0)) * 100) / 100];
    };
    const [pi, fi, pt, ft] = [split(r.plan_investment), split(r.fact_investment), split(r.plan_turnover), split(r.fact_turnover)];
    for (const [i, k] of list.entries()) {
      const qty = (t: number | null) => (t !== null && k.price ? Math.round(t / k.price) : null);
      await tx.query(
        `insert into kam.prior_period_sku(client_id, network_id, brand_id, sku_id, year, quarter, plan_qty, fact_qty, plan_investment, fact_investment, plan_turnover, fact_turnover)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [clientId, r.network_id, r.brand_id, k.id, r.year, r.quarter, qty(pt[i]!), qty(ft[i]!), pi[i], fi[i], pt[i], ft[i]]);
      n++;
    }
  }
  return n;
}

/**
 * Паспорт сети в демо (24.12.2026): доли рынка, категории и число аптек вымышлены — об этом говорит «Источник» рядом с цифрами.
 * Доля рынка идёт за оборотом сети с разбросом; вторая сеть каждого КАМа на рынке заметно крупнее, чем в наших продажах
 * (первая обычно самая большая у КАМа — её доля среди его сетей и так близка к целому, расхождение не видно).
 */
async function seedMarket(tx: Tx, clientId: string, nets: { id: string; kam: string }[], brandIds: Record<string, string>, pharmacies: number) {
  const r = rng(20261224);
  for (const c of CATEGORIES) for (const b of c.brands) await tx.query('update kam.brand set category=$3 where client_id=$1 and id=$2', [clientId, brandIds[b], c.name()]);
  const turn = new Map((await tx.query<{ network_id: string; t: number }>('select network_id, sum(fact_turnover)::float8 t from kam.prior_period where client_id=$1 and year=2026 group by 1', [clientId])).rows.map((x) => [x.network_id, x.t]));
  const seen = new Map<string, number>(), second = new Set<string>();
  for (const n of nets) { const k = (seen.get(n.kam) ?? 0) + 1; seen.set(n.kam, k); if (k === 2) second.add(n.id); }
  const weight = nets.map((n) => (turn.get(n.id) ?? 0) * (second.has(n.id) ? 2.2 + r() * 0.5 : 0.75 + r() * 0.4));
  const total = weight.reduce((a, x) => a + x, 0);
  const notes = [tt('Дискаунтер: в переговорах решает цена, выкладка вторична.'), tt('Сильный госпитальный канал, часть закупок — через тендеры.'), tt('Развивает собственные марки, место на полке ограничено.'), tt('Делает ставку на интернет-заказ и программу лояльности.')];
  const rows = nets.map((n, i) => {
    const share = Math.max(0.1, Math.round((weight[i]! / total) * 620) / 10);
    return { network_id: n.id, share_pct: share, pharmacies: Math.max(5, Math.round((share / 100) * pharmacies * (0.5 + r() * 0.5))), note: r() < 0.5 ? notes[Math.floor(r() * notes.length)]! : null };
  });
  // Та же вторая сеть каждого КАМа сильна в категории, где у неё нет нашего бренда: с этого примера паспорт понятен сразу.
  const sold = new Set((await tx.query<{ k: string }>("select distinct network_id || '|' || brand_id k from kam.prior_period where client_id=$1 and year=2026 and fact_turnover > 0", [clientId])).rows.map((x) => x.k));
  const cats = rows.flatMap((n, i) => {
    let strong = [...CATEGORIES.keys()].sort(() => r() - 0.5).slice(0, 2);
    if (second.has(nets[i]!.id)) {
      const gap = CATEGORIES.findIndex((c) => c.brands.length > 0 && c.brands.some((b) => !sold.has(`${n.network_id}|${brandIds[b]}`)));
      if (gap >= 0) strong = [gap, strong.find((x) => x !== gap)!];
    }
    return CATEGORIES.map((c, i) => ({ network_id: n.network_id, category: c.name(), share_pct: Math.round(n.share_pct * (strong.includes(i) ? 1.35 + r() * 0.35 : 0.65 + r() * 0.45) * 10) / 10 }));
  });
  await saveMarket(tx, clientId, 2026, tt('Условные данные для демонстрации'), rows, cats, null);
}

async function purgeClient(tx: Tx, clientId: string) {
  await tx.query('alter table kam.audit_event disable trigger audit_event_no_update');
  await tx.query("select set_config('kam.purge', 'on', true)");
  await tx.query('update kam.campaign set confirmation_document_id=null, final_document_id=null, confirmed_version_id=null, final_version_id=null where client_id=$1', [clientId]);
  for (const t of ['email_outbox', 'notification', 'notification_pref', 'campaign_comment', 'activity', 'network_contact', 'approval_step', 'approval', 'route_rule', 'route_template', 'substitution', 'campaign_contract_cancel', 'campaign_contract', 'offer_version_document', 'offer_version_brand_note', 'offer_version_cell', 'offer_version', 'document', 'network_market_category', 'network_market', 'prior_period_sku', 'prior_period', 'client_setting', 'campaign_event', 'campaign_legal_entity', 'campaign', 'campaign_counter', 'kam_assignment', 'legal_entity', 'network', 'network_group',
    'user_brand', 'price_list_item', 'price_list', 'sku', 'brand', 'user_manager', 'user_business_role', 'business_role', 'campaign_type', 'idempotency_request', 'audit_event', 'membership']) {
    await tx.query(`delete from kam.${t} where client_id = $1`, [clientId]);
  }
  await tx.query('alter table kam.audit_event enable trigger audit_event_no_update');
}

/** Таблицы демо-данных в порядке удаления (§13.5 «Сбросить демо-данные»): компания, роли, сотрудники, типы и маршруты остаются. */
// Группы сетей, бренды и бренды сотрудников — настройки: правила маршрутов по группам и область «Свои бренды» сохраняются.
const DATA_TABLES = ['email_outbox', 'notification', 'campaign_comment', 'activity', 'network_contact', 'approval_step', 'approval', 'substitution',
  'campaign_contract_cancel', 'campaign_contract', 'offer_version_document', 'offer_version_brand_note', 'offer_version_cell', 'offer_version', 'document', 'network_market_category', 'network_market', 'prior_period_sku', 'prior_period', 'campaign_event',
  'campaign_legal_entity', 'campaign', 'campaign_counter', 'kam_assignment', 'legal_entity', 'network', 'idempotency_request'];

/** Удаляет демо-данные компании и её файлы; сохраняет компанию, настройки, роли, сотрудников и привязки учётных записей. */
export async function resetDemoData(tx: Tx, clientId: string, dir = filesDir()): Promise<() => Promise<void>> {
  await tx.query("select set_config('kam.purge', 'on', true)");
  await tx.query('update kam.campaign set confirmation_document_id=null, final_document_id=null, confirmed_version_id=null, final_version_id=null where client_id=$1', [clientId]);
  for (const t of DATA_TABLES) await tx.query(`delete from kam.${t} where client_id = $1`, [clientId]);
  await tx.query(`update kam.client_setting set settings = settings - 'demo' where client_id=$1`, [clientId]);
  // Файлы удаляются после фиксации транзакции: документов компании в базе больше нет.
  return () => rm(path.join(dir, clientId), { recursive: true, force: true });
}

/** Колонки дат демо-данных, которые сдвигаются вместе (§13.5). Периоды условий и прошлый год не сдвигаются: они привязаны к кварталам. */
const SHIFT: Record<string, string[]> = {
  campaign: ['created_at', 'updated_at', 'stage_changed_at', 'confirmed_at', 'finalized_at', 'control_overdue_notified_at'],
  campaign_event: ['at'],
  offer_version: ['created_at'],
  document: ['uploaded_at', 'archived_at'],
  approval: ['submitted_at', 'finished_at'],
  approval_step: ['activated_at', 'decided_at', 'reminded_at', 'overdue_notified_at', 'due_date'],
  activity: ['at', 'done_at', 'created_at'],
  campaign_comment: ['created_at'],
  network_contact: ['created_at', 'updated_at', 'archived_at'],
  notification: ['created_at', 'read_at'],
  campaign_contract: ['linked_at', 'unlinked_at'],
  campaign_contract_cancel: ['cancelled_at'],
};

/** Сдвигает даты демо-данных так, чтобы день наполнения стал сегодняшним. Возвращает сдвиг в днях. */
export async function shiftDemoDates(tx: Tx, clientId: string, today = todayIso()): Promise<number> {
  const s = (await tx.query<{ d: string | null }>(`select settings->'demo'->>'filled_on' d from kam.client_setting where client_id=$1`, [clientId])).rows[0]?.d;
  if (!s) throw new Error('NO_DEMO_DATA');
  const days = Math.round((Date.parse(today) - Date.parse(s)) / 86400_000);
  if (days <= 0) return 0;
  await tx.query("select set_config('kam.purge', 'on', true)");
  for (const [table, cols] of Object.entries(SHIFT)) {
    const set = cols.map((c) => `${c} = ${c} + make_interval(days => $2)`).join(', ');
    await tx.query(`update kam.${table} set ${set} where client_id=$1`, [clientId, days]);
  }
  // Контрольная дата сдвигается, но не позже окончания периода условий: иначе карточку нельзя было бы редактировать.
  await tx.query('update kam.campaign set control_date = least(control_date + $2::int, period_to) where client_id=$1', [clientId, days]);
  await tx.query(`update kam.substitution set valid = daterange(lower(valid) + $2::int, upper(valid) + $2::int, '[)') where client_id=$1`, [clientId, days]);
  await writeSetting(tx, clientId, 'demo', { filled_on: today, shifted_days: days });
  return days;
}

// Версии, прошлый период и документы демо-набора -----------------------------

const JUSTIFY = () => [
  tt('Рост инвестиций обеспечен расширением выкладки и участием сети в сезонной программе; ожидаемый оборот опирается на факт прошлого года.'),
  tt('Сеть открывает новые аптеки в регионе — планируем рост оборота при сохранении ставки. Инвестиции по брендам перераспределены в пользу лидеров продаж.'),
  tt('Условия сопоставимы с прошлым годом; увеличен бюджет на приоритетные бренды, по остальным — фиксированная ставка.'),
  tt('Сеть не выполнила план прошлого года по части брендов: снижаем ставку и вводим ступенчатую шкалу за выполнение.'),
];

/** SKU демо-компании с ценами основного справочника — для версий по SKU. */
interface DemoSkuCatalog { priceListId: string | null; priceListName: string | null;
  items: { id: string; brand_id: string; brand: string; name: string; code: string | null; price: number | null }[] }

async function demoSkuCatalog(tx: Tx, clientId: string): Promise<DemoSkuCatalog> {
  const pl = (await tx.query<{ id: string; name: string }>('select id, name from kam.price_list where client_id=$1 and is_main limit 1', [clientId])).rows[0];
  const items = (await tx.query<DemoSkuCatalog['items'][number]>(
    `select s.id, s.brand_id, b.name brand, s.name, s.code, pi.price::float8 price
       from kam.sku s join kam.brand b on b.client_id = s.client_id and b.id = s.brand_id
       left join kam.price_list_item pi on pi.client_id = s.client_id and pi.price_list_id = $2 and pi.sku_id = s.id
      where s.client_id=$1 and not s.archived order by b.name, s.code nulls last, s.name`, [clientId, pl?.id ?? null])).rows;
  return { priceListId: pl?.id ?? null, priceListName: pl?.name ?? null, items };
}

type BrandCell = { brand_id: string; period_key: string; investment: number; turnover: number };
type SkuCell = BrandCell & { sku_id: string | null; qty: number | null; price: number | null; invest_pct: number | null };

/**
 * Разбивает ячейки бренда по SKU. Доли SKU — свои у каждой версии, но постоянные по периодам. Упаковки — целые,
 * оборот = упаковки × цена; процент инвестиций — один на бренд в версии (в шаблоне Excel процент — один на строку),
 * инвестиции = оборот × процент, как считает редактор. Бренд без SKU (или без цены при упаковках) в версию не попадает.
 */
function skuCells(cells: BrandCell[], cat: DemoSkuCatalog, p: OfferProfile, r: () => number): SkuCell[] {
  const money = (v: number) => Math.round(v * 100) / 100;
  const out: SkuCell[] = [];
  for (const brandId of [...new Set(cells.map((x) => x.brand_id))]) {
    const skus = cat.items.filter((k) => k.brand_id === brandId && (p.volume !== 'QTY' || (k.price ?? 0) > 0));
    if (!skus.length) continue;
    const raw = skus.map(() => 0.5 + r());
    const sum = raw.reduce((a, x) => a + x, 0);
    const share = raw.map((x) => x / sum);
    const mine = cells.filter((x) => x.brand_id === brandId);
    const inv = mine.reduce((a, x) => a + x.investment, 0), turn = mine.reduce((a, x) => a + x.turnover, 0);
    const pct = turn > 0 ? Math.min(100, Math.round((inv / turn) * 1000) / 10) : 0;
    for (const x of mine) {
      skus.forEach((k, i) => {
        const target = x.turnover * share[i]!;
        const qty = p.volume === 'QTY' ? Math.max(1, Math.round(target / k.price!)) : null;
        const turnover = qty !== null ? money(qty * k.price!) : money(target);
        const investment = p.invest === 'PCT' ? money(turnover * pct / 100) : money(x.investment * share[i]!);
        out.push({ brand_id: brandId, period_key: x.period_key, sku_id: k.id, qty, price: qty !== null ? k.price : null,
          invest_pct: p.invest === 'PCT' ? pct : null, investment, turnover });
      });
    }
  }
  return out;
}

async function seedVersions(tx: Tx, o: {
  clientId: string; nets: { id: string; name: string; kam: string }[];
  made: { id: string; net: { id: string; name: string }; type: string; from: string; to: string; stage: string; owner: string; times: Date[]; fresh?: boolean }[];
  brandIds: Record<string, string>; userIds: Record<string, string>; typeSplit: Record<string, string>; filesDir: string;
  big: string[]; scale: number; currency: Currency;
  profile?: OfferProfile; sku?: DemoSkuCatalog | null;
}) {
  const r = rng(20261117);
  const profile = o.profile ?? { rows: 'BRAND', volume: 'MONEY', invest: 'MONEY' } as OfferProfile;
  const bySku = profile.rows === 'SKU' && o.sku !== null && o.sku !== undefined;
  const between = (a: number, b: number) => a + r() * (b - a);
  // Шаг округления по масштабу сумм: рубли и тенге — до тысячи, евро и доллары — до единиц.
  const unit = 10 ** Math.max(0, Math.min(3, Math.floor(Math.log10(1000 * o.scale))));
  const round = (v: number) => Math.round(v / unit) * unit;
  const brandNames = Object.keys(o.brandIds);
  // Прошлый период 2026: у каждой сети свой набор брендов и масштаб.
  const portfolio = new Map<string, { brand: string; q: { planInv: number; factInv: number; planTurn: number; factTurn: number }[] }[]>();
  for (const n of o.nets) {
    const big = o.big.includes(n.name);
    const count = big ? 5 + Math.floor(r() * 3) : 3 + Math.floor(r() * 3);
    const brands = [...brandNames].sort(() => r() - 0.5).slice(0, count);
    const rows = brands.map((brand) => {
      const base = big ? between(0.9, 3.2) : between(0.25, 1.1);
      const roiPlan = between(7, 14);
      const execution = between(0.72, 1.12);
      return {
        brand,
        q: [0.9, 1.05, 0.95, 1.1].map((season) => {
          const planInv = round(base * season * 1e6 * o.scale);
          const factInv = round(planInv * between(0.85, 1.08));
          const planTurn = round(planInv * roiPlan);
          return { planInv, factInv, planTurn, factTurn: round(planTurn * execution * between(0.95, 1.05)) };
        }),
      };
    });
    portfolio.set(n.id, rows);
    for (const row of rows) {
      for (const [i, q] of row.q.entries()) {
        await tx.query(
          `insert into kam.prior_period(client_id, network_id, brand_id, year, quarter, plan_investment, fact_investment, plan_turnover, fact_turnover, source)
           values ($1,$2,$3,2026,$4,$5,$6,$7,$8,'DEMO')`, [o.clientId, n.id, o.brandIds[row.brand], i + 1, q.planInv, q.factInv, q.planTurn, q.factTurn]);
      }
    }
  }
  // 2025 год — для динамики в «Планировании» и «О сети» (24.12.2026). Свой счётчик случайных чисел: остальной набор не меняется.
  // У части сетей инвестиции росли без роста оборота — есть на чём показать «Отдачу прироста».
  const h = rng(20251231);
  const seen = new Map<string, number>();
  for (const n of o.nets) {
    // Третья сеть каждого КАМа — та самая «вложили больше, оборот не вырос»: пример есть в списке любого КАМа.
    const k = (seen.get(n.kam) ?? 0) + 1; seen.set(n.kam, k);
    const flat = k === 3, gi = flat ? 1.08 + h() * 0.1 : 0.92 + h() * 0.3, gt = flat ? 0.93 + h() * 0.05 : gi * (0.95 + h() * 0.17);
    for (const row of portfolio.get(n.id) ?? []) {
      const e = 0.84 + h() * 0.2;
      for (const [i, q] of row.q.entries()) {
        const fi = round(q.factInv / gi), ft = round(q.factTurn / gt);
        await tx.query(
          `insert into kam.prior_period(client_id, network_id, brand_id, year, quarter, plan_investment, fact_investment, plan_turnover, fact_turnover, source)
           values ($1,$2,$3,2025,$4,$5,$6,$7,$8,'DEMO')`, [o.clientId, n.id, o.brandIds[row.brand], i + 1, round(fi * 1.03), fi, round(ft / e), ft]);
      }
    }
    // Цель следует из фактов сети; примерно у пятой части кампаний 2027 года не указана, как и бывает.
    const qs = (portfolio.get(n.id) ?? []).flatMap((x) => x.q), done = qs.reduce((a, q) => a + q.factTurn, 0) / Math.max(1, qs.reduce((a, q) => a + q.planTurn, 0));
    const goal = h() < 0.2 ? null : done < 0.9 ? 'RECOVER' : flat ? 'RETAIN' : (portfolio.get(n.id)?.length ?? 0) <= 5 && h() < 0.5 ? 'NEW_BRAND' : 'GROW';
    if (goal) await tx.query("update kam.campaign set goal=$3 where client_id=$1 and network_id=$2 and period_from >= '2027-01-01'", [o.clientId, n.id, goal]);
  }

  const brandList = brandNames.map((name) => ({ id: o.brandIds[name]!, name: brandLabel(name) }));
  for (const c of o.made) {
    const split = o.typeSplit[c.type] as Split;
    const periods = periodsFor(split, c.from, c.to);
    const prior = portfolio.get(c.net.id) ?? [];
    let count = 0;
    const history = (c.type === 'annual' || c.type === 'cycle') && c.from.startsWith('2026');
    if (history) count = 1;
    else if (c.fresh) count = r() < 0.3 ? 1 : 0;
    else if (c.stage === 'NEGOTIATION' || c.stage === 'CANCELLED') count = 1 + Math.floor(r() * 3);
    else count = 2 + Math.floor(r() * 2);
    if (!count) continue;
    // Основа версии: факт прошлого года с ростом; разовые акции — 1–2 бренда помесячно.
    const brands = c.type === 'annual' || c.type === 'cycle' ? prior : prior.sort(() => r() - 0.5).slice(0, c.type === 'promo' ? 1 + Math.floor(r() * 2) : 2 + Math.floor(r() * 2));
    const growth = new Map(brands.map((b) => [b.brand, between(0.95, 1.3)]));
    const roiShift = new Map(brands.map((b) => [b.brand, between(0.88, 1.08)]));
    const stamp = (i: number) => {
      const t = c.times;
      const a = t[0]!.getTime();
      const b = (t[Math.min(t.length - 1, 2)] ?? t[0]!).getTime();
      return new Date(a + ((b - a) * (i + 1)) / (count + 1) + 3600_000);
    };
    for (let v = 1; v <= count; v++) {
      const step = 1 + (v - count) * 0.04; // ранние версии чуть скромнее, последняя — итоговая
      const cells: { brand_id: string; period_key: string; investment: number; turnover: number }[] = [];
      for (const b of brands) {
        const factYear = b.q.reduce((a, q) => a + q.factInv, 0);
        const roiFact = b.q.reduce((a, q) => a + q.factTurn, 0) / Math.max(1, factYear);
        for (const p of periods) {
          let inv: number;
          // Месяцы периода: план прошлого года хранится по кварталам, на месяц — треть квартала (циклы и месяцы, v0.10.2).
          const ms = Array.from({ length: Number(p.to.slice(5, 7)) - Number(p.from.slice(5, 7)) + 1 }, (_, i) => Number(p.from.slice(5, 7)) + i);
          const byMonths = (f: (q: (typeof b.q)[number]) => number) => ms.reduce((a, mm) => a + f(b.q[Math.floor((mm - 1) / 3)]!) / 3, 0);
          if (history && split === 'QUARTER') {
            const q = b.q[Number(p.key.slice(6)) - 1]!;
            cells.push({ brand_id: o.brandIds[b.brand]!, period_key: p.key, investment: q.planInv, turnover: q.planTurn });
            continue;
          }
          if (history) {
            cells.push({ brand_id: o.brandIds[b.brand]!, period_key: p.key, investment: round(byMonths((q) => q.planInv)), turnover: round(byMonths((q) => q.planTurn)) });
            continue;
          }
          if ((c.type === 'annual' || c.type === 'cycle') && split !== 'QUARTER') inv = byMonths((q) => q.factInv) * growth.get(b.brand)! * step;
          else if (split === 'QUARTER' && c.type === 'annual') inv = b.q[Number(p.key.slice(6)) - 1]!.factInv * growth.get(b.brand)! * step;
          else if (split === 'QUARTER') inv = (factYear / 4) * between(0.3, 0.6) * step;
          else inv = (factYear / 12) * between(0.15, 0.35) * step;
          const investment = round(inv);
          cells.push({ brand_id: o.brandIds[b.brand]!, period_key: p.key, investment, turnover: round(investment * roiFact * roiShift.get(b.brand)!) });
        }
      }
      // По SKU: сумма бренда делится между его SKU; упаковки — по цене основного справочника, процент — один на бренд.
      const rows = bySku ? skuCells(cells, o.sku!, profile, r) : cells.map((x) => ({ ...x, sku_id: null, qty: null, price: null, invest_pct: null }));
      if (!rows.length) continue;
      const id = randomUUID();
      const at = stamp(v - 1);
      const totalInv = Math.round(rows.reduce((a, x) => a + x.investment, 0) * 100) / 100;
      const totalTurn = Math.round(rows.reduce((a, x) => a + x.turnover, 0) * 100) / 100;
      await tx.query(
        `insert into kam.offer_version(client_id, id, campaign_id, number, periods, total_investment, total_turnover, justification, comment, created_by, created_at, price_list_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [o.clientId, id, c.id, v, JSON.stringify(periods), totalInv, totalTurn, v === count ? JUSTIFY()[Math.floor(r() * JUSTIFY().length)]! : '',
          v === 1 ? tt('Первое предложение сети.') : tt('Учтены комментарии сети.'), c.owner, at, bySku && profile.volume === 'QTY' ? o.sku!.priceListId : null]);
      await tx.query(
        `insert into kam.offer_version_cell(client_id, version_id, brand_id, period_key, investment, turnover, sku_id, qty, price, invest_pct, volume_input, invest_input)
         select $1, $2, x.brand_id, x.period_key, x.investment, x.turnover, x.sku_id, x.qty, x.price, x.invest_pct, $4, $5
           from jsonb_to_recordset($3::jsonb) as x(brand_id uuid, period_key text, investment numeric, turnover numeric, sku_id uuid, qty numeric, price numeric, invest_pct numeric)`,
        [o.clientId, id, JSON.stringify(rows), bySku ? profile.volume : 'MONEY', bySku ? profile.invest : 'MONEY']);
      // Файл предложения версии — в том же шаблоне, что скачивает КАМ.
      const fileName = tt('{net} — условия, версия {v}.xlsx', { net: c.net.name, v });
      const title = tt('{net}: предложение, версия {v}', { net: c.net.name, v });
      const buf = bySku
        ? await positionTemplate({ title, periods, profile, currency: o.currency, priceList: profile.volume === 'QTY' ? o.sku!.priceListName : null,
          rows: o.sku!.items.filter((k) => rows.some((x) => x.sku_id === k.id)).map((k) => ({ id: k.id, brand: k.brand, name: k.name, code: k.code, price: k.price })),
          cells: rows.map((x) => ({ row_id: x.sku_id!, period_key: x.period_key, volume: profile.volume === 'QTY' ? x.qty! : x.turnover,
            investment: profile.invest === 'PCT' ? null : x.investment, invest_pct: x.invest_pct })) })
        : await versionTemplate({ title, periods, brands: brandList.filter((b) => cells.some((x) => x.brand_id === b.id)), cells, currency: o.currency });
      const stored = await storeBuffer(o.filesDir, o.clientId, buf);
      const docId = randomUUID();
      await tx.query(
        `insert into kam.document(client_id, id, campaign_id, kind, file_name, mime, size_bytes, sha256, stage, uploaded_by, uploaded_at)
         values ($1,$2,$3,'OUR_OFFER',$4,$5,$6,$7,'NEGOTIATION',$8,$9)`,
        [o.clientId, docId, c.id, fileName, mimeOf(fileName), stored.size, stored.sha256, c.owner, at]);
      await tx.query('insert into kam.offer_version_document(client_id, version_id, document_id) values ($1,$2,$3)', [o.clientId, id, docId]);
      await tx.query(
        `insert into kam.campaign_event(client_id, id, campaign_id, kind, comment, payload, actor, at) values ($1,$2,$3,'VERSION_CREATED',$4,$5,$6,$7)`,
        [o.clientId, randomUUID(), c.id, v === 1 ? tt('Первое предложение сети.') : tt('Учтены комментарии сети.'), JSON.stringify({ number: v, total_investment: totalInv, total_turnover: totalTurn }), c.owner, at]);
    }
  }
}

// Маршруты и согласования демо-набора ------------------------------------------

/** Каноническая запись JSON (ключи по алфавиту) для сравнения настроек маршрута. */
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

type RouteTemplateSeed = { key: string; name: string; description: string; def: boolean; tolInv: number; tolTurn: number; steps: { title: string; assignee: Record<string, unknown>; conditions: { kind: string; amount: number }[]; deadline_days: number }[] };

/**
 * Штатные маршруты демо-набора для масштаба сумм (рынок × валюта) и режима показа. Пороги — 10 млн ₽ и 250 тыс. ₽
 * российского набора, пересчитанные в валюту компании и округлённые до «круглых» сумм.
 */
function routeTemplates(roleIds: Record<string, string>, scale: number, sign: string, show: boolean, country = false): RouteTemplateSeed[] {
  const cfoAt = scale === 1 ? 10_000_000 : niceAmount(10_000_000 * scale);
  const ctrlAt = scale === 1 ? 250_000 : niceAmount(250_000 * scale);
  const cfoLabel = amountLabel(cfoAt, sign);
  const ctrlLabel = amountLabel(ctrlAt, sign);
  // Казахстан и Украина (решение Сергея 21.12.2026, по встрече с Софармой): каждую цифру согласует национальный КАМ —
  // руководитель КАМа; крупное и нестандартное — кантри-менеджер, следующий уровень. Финансового директора в пути нет.
  // Кантри-менеджер в демо вымышленный: на показе администратор решает его шаг, войдя под ним (§13.5.1).
  if (country) {
    const nat = () => ({ title: tt('Национальный КАМ'), assignee: { kind: 'MANAGER' as const, level: 1 }, conditions: [], deadline_days: 3 });
    const cm = (amount: number, days: number) => ({ title: tt('Кантри-менеджер'), assignee: { kind: 'MANAGER' as const, level: 2 }, conditions: [{ kind: 'INVESTMENT_GTE' as const, amount }], deadline_days: days });
    return [
      { key: 'annual', name: tt('Годовые условия'), description: tt('Национальный КАМ → кантри-менеджер при инвестициях от {p0}.', { p0: cfoLabel }), def: false, tolInv: 2, tolTurn: 5,
        steps: [nat(), cm(cfoAt, 3)] },
      { key: 'promo', name: tt('Разовая акция'), description: tt('Национальный КАМ → кантри-менеджер при инвестициях от {p0}.', { p0: ctrlLabel }), def: false, tolInv: 0, tolTurn: 0,
        steps: [{ ...nat(), deadline_days: 2 }, cm(ctrlAt, 3)] },
      { key: 'default', name: tt('По умолчанию'), description: tt('Для типов без отдельного правила: согласует национальный КАМ.'), def: true, tolInv: 0, tolTurn: 0,
        steps: [nat()] },
    ];
  }
  const templates: RouteTemplateSeed[] = [
    { key: 'annual', name: tt('Годовые условия'), description: tt('Руководитель КАМ → национальный руководитель → финансовый директор при инвестициях от {p0}.', { p0: cfoLabel }), def: false, tolInv: 2, tolTurn: 5,
      steps: [
        { title: tt('Руководитель КАМ'), assignee: { kind: 'MANAGER', level: 1 }, conditions: [], deadline_days: 3 },
        { title: tt('Национальный руководитель'), assignee: { kind: 'MANAGER', level: 2 }, conditions: [], deadline_days: 3 },
        { title: tt('Финансовый директор'), assignee: { kind: 'ROLE', role_id: roleIds.cfo, scoped: false }, conditions: [{ kind: 'INVESTMENT_GTE', amount: cfoAt }], deadline_days: 5 },
      ] },
    { key: 'promo', name: tt('Разовая акция'), description: tt('Руководитель КАМ → финансовый контролёр при инвестициях от {p0}.', { p0: ctrlLabel }), def: false, tolInv: 0, tolTurn: 0,
      steps: [
        { title: tt('Руководитель КАМ'), assignee: { kind: 'MANAGER', level: 1 }, conditions: [], deadline_days: 2 },
        { title: tt('Финансовый контролёр'), assignee: { kind: 'ROLE', role_id: roleIds.controller, scoped: false }, conditions: [{ kind: 'INVESTMENT_GTE', amount: ctrlAt }], deadline_days: 3 },
      ] },
    { key: 'default', name: tt('По умолчанию'), description: tt('Для типов без отдельного правила: согласует руководитель КАМ.'), def: true, tolInv: 0, tolTurn: 0,
      steps: [{ title: tt('Руководитель КАМ'), assignee: { kind: 'MANAGER', level: 1 }, conditions: [], deadline_days: 3 }] },
  ];
  // Показ из платформы (§13.5): путь «КАМ → руководитель КАМ → финансовый директор» проходят три учётные записи платформы,
  // поэтому шагов вымышленных национального руководителя и финансового контролёра в маршрутах нет.
  if (show) {
    templates[0]!.description = tt('Руководитель КАМ → финансовый директор при инвестициях от {p0}.', { p0: cfoLabel });
    templates[0]!.steps = templates[0]!.steps.filter((s) => s.title !== tt('Национальный руководитель'));
    templates[1]!.description = tt('Руководитель КАМ → финансовый директор при инвестициях от {p0}.', { p0: ctrlLabel });
    templates[1]!.steps = [templates[1]!.steps[0]!, { title: tt('Финансовый директор'), assignee: { kind: 'ROLE', role_id: roleIds.cfo, scoped: false }, conditions: [{ kind: 'INVESTMENT_GTE', amount: ctrlAt }], deadline_days: 3 }];
  }
  return templates;
}

async function seedRoutes(tx: Tx, o: { clientId: string; roleIds: Record<string, string>; typeIds: Record<string, string>; userIds: Record<string, string>; today: string;
  market: DemoMarket; scale: number; sign: string; show?: boolean }) {
  const day = (offset: number) => new Date(Date.parse(o.today + 'T00:00:00Z') + offset * 86400_000).toISOString().slice(0, 10);
  const templates = routeTemplates(o.roleIds, o.scale, o.sign, Boolean(o.show), Boolean(o.market.countryRoutes));
  // Штатные маршруты в том виде, как их мог создать генератор: при любом рынке и валюте компании (до сброса её
  // страну и валюту могли сменить) и, при наполнении для показа, в обоих режимах. Такие маршруты повторное
  // наполнение приводит к текущим валюте и режиму, если администратор их не создавал и не правил.
  // Сравнивается полный набор настроек: описание, шаги с исполнителями, условиями и сроками, допуски, признак «по умолчанию».
  const sig = (t: { description: string | null; steps: unknown; tolInv: number; tolTurn: number; def: boolean }) =>
    canonical([t.description, t.steps, Number(t.tolInv), Number(t.tolTurn), t.def]);
  const standard = new Map<string, Set<string>>();
  for (const market of Object.values(DEMO_MARKETS)) {
    for (const cur of Object.keys(PER_RUB) as Currency[]) {
      for (const show of o.show ? [false, true] : [false]) {
        for (const t of [...routeTemplates(o.roleIds, market.scale * PER_RUB[cur], CURRENCY_SIGN[cur], show), ...routeTemplates(o.roleIds, market.scale * PER_RUB[cur], CURRENCY_SIGN[cur], show, true)]) {
          if (!standard.has(t.name)) standard.set(t.name, new Set());
          standard.get(t.name)!.add(sig(t));
        }
      }
    }
  }
  // Маршруты — настройки компании: повторное наполнение после сброса их не дублирует.
  const ids: Record<string, string> = {};
  for (const t of templates) {
    const found = (await tx.query<{ id: string; description: string | null; steps: unknown; tol_inv: string; tol_turn: string; is_default: boolean }>(
      `select id, description, steps, tolerance_investment_pct tol_inv, tolerance_turnover_pct tol_turn, is_default from kam.route_template
        where client_id=$1 and ${t.def ? 'is_default' : 'name=$2'} and not archived`, t.def ? [o.clientId] : [o.clientId, t.name])).rows[0];
    ids[t.key] = found?.id ?? randomUUID();
    if (found) {
      const current = sig({ description: found.description, steps: found.steps, tolInv: Number(found.tol_inv), tolTurn: Number(found.tol_turn), def: found.is_default });
      // Совпадение со штатным вариантом другой валюты или рынка может быть и ручной настройкой (администратор снизил
      // порог ровно до казахстанского). Поэтому маршрут, который администратор создавал или правил, — по журналу
      // изменений, он переживает сброс демо-данных, — генератор не трогает никогда.
      const edited = (await tx.query(
        `select 1 from kam.audit_event where client_id=$1 and entity_type='route_template' and entity_id=$2 and action in ('CREATE', 'UPDATE') limit 1`,
        [o.clientId, found.id])).rowCount;
      if (!edited && standard.get(t.name)?.has(current) && current !== sig(t)) {
        await tx.query('update kam.route_template set description=$3, steps=$4, revision=revision+1, updated_at=now() where client_id=$1 and id=$2', [o.clientId, found.id, t.description, JSON.stringify(t.steps)]);
      }
      continue;
    }
    await tx.query(
      `insert into kam.route_template(client_id, id, name, description, is_default, steps, tolerance_investment_pct, tolerance_turnover_pct) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [o.clientId, ids[t.key], t.name, t.description, t.def, JSON.stringify(t.steps), t.tolInv, t.tolTurn]);
  }
  // Тип → шаблон. Дополнительные условия (допсоглашение посреди года) идут по пути годовых условий: от порога — финансовый директор.
  for (const [priority, typeKey, templateKey] of [[10, 'annual', 'annual'], [12, 'cycle', 'annual'], [15, 'extra', 'annual'], [20, 'promo', 'promo']] as const) {
    if (!o.typeIds[typeKey]) continue;
    const has = (await tx.query('select 1 from kam.route_rule where client_id=$1 and campaign_type_id=$2', [o.clientId, o.typeIds[typeKey]])).rowCount;
    if (!has) {
      await tx.query('insert into kam.route_rule(client_id, id, priority, template_id, campaign_type_id) values ($1,$2,$3,$4,$5)',
        [o.clientId, randomUUID(), priority, ids[templateKey], o.typeIds[typeKey]]);
    }
  }
  // Финансовый директор в отпуске — его шаги решает финансовый контролёр.
  await tx.query(`insert into kam.substitution(client_id, id, user_id, deputy_id, valid, comment, created_by) values ($1,$2,$3,$4, daterange($5::date, $6::date, '[]'), $7, $3)`,
    [o.clientId, randomUUID(), o.userIds[o.market.cfo], o.userIds[o.market.controller], day(-2), day(9), tt('Отпуск')]);
}

const APPROVE_NOTES = () => ['', '', tt('Согласовано.'), tt('Ок, при условии выполнения плана по ключевым брендам.'), tt('Экономика в норме.'), ''];
const REJECT_NOTES = () => [
  tt('Рост инвестиций выше факта прошлого года не обоснован. Снизьте ставку по брендам с невыполненным планом.'),
  tt('ROI ниже прошлого года — пересмотрите распределение по брендам.'),
  tt('Нужна ступенчатая шкала за выполнение плана, фиксированная ставка не подходит.'),
];

async function seedApprovals(tx: Tx, o: { clientId: string; today: string; made: { id: string; stage: string; owner: string; times: Date[] }[] }) {
  const r = rng(20271201);
  const pick = <T>(a: readonly T[]) => a[Math.floor(r() * a.length)]!;
  const now = Date.parse(o.today + 'T18:00:00Z');
  const ev = (campaignId: string, kind: string, at: Date, actor: string, extra: { from?: string; to?: string; comment?: string | null; payload?: unknown } = {}) =>
    tx.query('insert into kam.campaign_event(client_id, id, campaign_id, kind, from_stage, to_stage, comment, payload, actor, at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [o.clientId, randomUUID(), campaignId, kind, extra.from ?? null, extra.to ?? null, extra.comment ?? null, extra.payload === undefined ? null : JSON.stringify(extra.payload), actor, at]);
  const after = ['APPROVAL', 'APPROVED', 'CONFIRMED', 'FINAL', 'CLOSED'];

  const round = async (c: { id: string; owner: string }, v: { id: string; number: number; investment: number; turnover: number }, n: number,
    submittedAt: Date, mode: 'progress' | 'approved' | 'rejected', endAt: Date) => {
    const route = await computeRoute(tx, o.clientId, c.id, v.id, c.owner);
    if (route.steps.some((s) => s.included && s.error)) return null;
    const included = route.steps.filter((s) => s.included);
    const decideCount = mode === 'approved' ? included.length : mode === 'rejected' ? 1 + Math.floor(r() * included.length)
      : r() < 0.5 ? included.length - 1 : Math.floor(r() * included.length);
    const span = Math.max(3600_000, endAt.getTime() - submittedAt.getTime());
    const stamps = included.map((_, i) => new Date(submittedAt.getTime() + (span * (i + 1)) / (included.length + (mode === 'progress' ? 1 : 0)) - 1800_000));
    const status = mode === 'approved' ? 'APPROVED' : mode === 'rejected' ? 'REJECTED' : 'IN_PROGRESS';
    const approvalId = randomUUID();
    await tx.query(
      `insert into kam.approval(client_id, id, campaign_id, version_id, round, template_id, template_name, status, submitted_by, submitted_at, finished_at,
                                total_investment, total_turnover, tolerance_investment_pct, tolerance_turnover_pct)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [o.clientId, approvalId, c.id, v.id, n, route.template.id, route.template.name, status, c.owner, submittedAt, status === 'IN_PROGRESS' ? null : stamps[decideCount - 1],
        v.investment, v.turnover, route.template.tolerance_investment_pct, route.template.tolerance_turnover_pct]);
    await ev(c.id, 'APPROVAL_SUBMITTED', submittedAt, c.owner, { payload: { round: n, version: v.number, template: route.template.name, steps: included.length, skipped: route.steps.length - included.length } });
    let idx = 0;
    let last: { actor: string; at: Date } | null = null;
    for (const s of route.steps) {
      let st = 'SKIPPED', decidedBy: string | null = null, at: Date | null = null, comment: string | null = null, activated: Date | null = null, due: string | null = null;
      if (s.included) {
        const i = idx++;
        activated = i === 0 ? submittedAt : stamps[i - 1]!;
        if (i < decideCount) {
          const rejecting = mode === 'rejected' && i === decideCount - 1;
          st = rejecting ? 'REJECTED' : 'APPROVED';
          decidedBy = pick(s.candidates).id;
          at = stamps[i]!;
          comment = rejecting ? pick(REJECT_NOTES()) : pick(APPROVE_NOTES()) || null;
          last = { actor: decidedBy, at };
        } else if (i === decideCount && mode === 'progress') st = 'ACTIVE';
        else st = mode === 'rejected' ? 'CANCELLED' : 'WAITING';
        if (st !== 'WAITING' && st !== 'CANCELLED') due = addWorkdays(activated.toISOString().slice(0, 10), s.deadline_days);
        else activated = null;
      }
      await tx.query(
        `insert into kam.approval_step(client_id, id, approval_id, campaign_id, position, title, assignee_rule, condition_text, status, skip_reason, candidates, assign_note,
                                       deadline_days, activated_at, due_date, decided_by, decision_comment, decided_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)`,
        [o.clientId, randomUUID(), approvalId, c.id, s.position, s.title, s.assignee_rule, s.condition_text, st, s.skip_reason, s.candidates.map((x) => x.id), s.assign_note,
          s.deadline_days, activated, due, decidedBy, comment, at]);
      if (decidedBy && at) {
        await ev(c.id, 'APPROVAL_DECISION', at, decidedBy, { comment, payload: { round: n, step: s.position, title: s.title, decision: st === 'APPROVED' ? 'APPROVE' : 'REJECT', for_user: null } });
      }
    }
    return last;
  };

  for (const c of o.made) {
    const versions = (await tx.query<{ id: string; number: number; investment: number; turnover: number; created_at: Date }>(
      'select id, number, total_investment::float8 investment, total_turnover::float8 turnover, created_at from kam.offer_version where client_id=$1 and campaign_id=$2 order by number',
      [o.clientId, c.id])).rows;
    if (!versions.length) continue;
    const latest = versions[versions.length - 1]!;
    let n = 0;
    // Отклонённый раунд по предыдущей версии: у части кампаний в переговорах и дальше.
    if (versions.length >= 2 && (c.stage === 'NEGOTIATION' || after.includes(c.stage)) && r() < 0.45) {
      const prev = versions[versions.length - 2]!;
      const from = new Date(prev.created_at.getTime() + 3600_000);
      const to = new Date(Math.max(from.getTime() + 7200_000, latest.created_at.getTime() - 3600_000));
      const res = await round(c, prev, ++n, from, 'rejected', to);
      if (res) {
        await ev(c.id, 'STAGE', from, c.owner, { from: 'NEGOTIATION', to: 'APPROVAL' });
        await ev(c.id, 'STAGE', res.at, res.actor, { from: 'APPROVAL', to: 'NEGOTIATION', comment: tt('Отклонено согласующим — нужна новая версия.') });
      } else n--;
    }
    if (!after.includes(c.stage)) continue;
    const t = c.times;
    const submittedAt = t[2] ?? t[t.length - 1]!;
    if (submittedAt.getTime() < latest.created_at.getTime()) continue;
    if (c.stage === 'APPROVAL') {
      await round(c, latest, ++n, submittedAt, 'progress', new Date(now));
    } else {
      const res = await round(c, latest, ++n, submittedAt, 'approved', t[3] ?? new Date(now));
      if (res) await ev(c.id, 'STAGE', t[3] ?? res.at, res.actor, { from: 'APPROVAL', to: 'APPROVED', comment: tt('Все шаги маршрута согласованы.') });
    }
  }
}

// Контакты, активности, переписка, подтверждения сети и уведомления демо-набора ------------

const POSITIONS = () => [tt('Директор по закупкам'), tt('Категорийный менеджер'), tt('Коммерческий директор'), tt('Руководитель маркетинга'), tt('Менеджер по работе с поставщиками')];
const PURPOSES = () => [tt('Обсудить ставку за выкладку и маркетинговый бюджет'), tt('Согласовать список брендов в программе'), tt('Обсудить встречное предложение сети'), tt('Уточнить план закупок по кварталам')];
const OUTCOMES = () => [
  tt('Сеть просит повысить ставку по лидерам продаж; готовы обсуждать при росте плана закупок.'),
  tt('Договорились о ступенчатой шкале за выполнение плана; ждём расчёт от сети.'),
  tt('Сеть согласна с перечнем брендов, вопрос по срокам выплат остаётся открытым.'),
  tt('Получили встречное предложение по почте, передал на расчёт.'),
  tt('Обсудили итоги прошлого года: невыполнение по двум брендам, сеть готова компенсировать выкладкой.'),
];
const COMMENTS = () => [
  tt('Сеть настаивает на ставке выше прошлогодней — прошу посмотреть расчёт до встречи.'),
  tt('По двум брендам план прошлого года не выполнен, рост инвестиций обоснован новыми аптеками.'),
  tt('Подготовил сравнение с прошлым годом, приложил в документы.'),
  tt('Ок, жду обновлённую версию после встречи с сетью.'),
];

async function seedCommunications(tx: Tx, o: {
  clientId: string; today: string; filesDir: string;
  made: { id: string; net: { id: string; name: string }; stage: string; owner: string; times: Date[] }[];
  nets: { id: string; name: string; kam: string }[]; userIds: Record<string, string>; market: DemoMarket;
}) {
  const r = rng(20271215);
  const FIRST = o.market.first.map(tr);
  const LAST = o.market.last.map(tr);
  const POS = POSITIONS(), PUR = PURPOSES(), OUT = OUTCOMES(), COM = COMMENTS();
  const product = PUBLISH_BRANDS[(await tx.query<{ brand: BrandCode }>('select brand from kam.client where id=$1', [o.clientId])).rows[0]?.brand ?? 'TRUEDATA'].product;
  const pick = <T>(a: readonly T[]) => a[Math.floor(r() * a.length)]!;
  const now = Date.parse(o.today + 'T12:00:00Z');
  // Рабочие часы — по часовому поясу компании (v0.10.0), а не по стране.
  const tz = (await tx.query<{ tz: string }>('select time_zone tz from kam.client where id=$1', [o.clientId])).rows[0]?.tz ?? 'Europe/Moscow';
  const tzOffset = zoneOffsetHours(tz, new Date(now));
  const contacts = new Map<string, string[]>();
  for (const n of o.nets) {
    const ids: string[] = [];
    const count = 2 + Math.floor(r() * 2);
    for (let i = 0; i < count; i++) {
      const id = randomUUID();
      const female = r() < 0.5;
      const first = pick(FIRST.filter((_, k) => (k % 2 === 1) === female));
      const last = pick(LAST.filter((_, k) => (k % 2 === 1) === female));
      await tx.query(
        `insert into kam.network_contact(client_id, id, network_id, name, position, phone, email, is_key, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [o.clientId, id, n.id, `${first} ${last}`, POS[(i + Math.floor(r() * 2)) % POS.length], o.market.phone(r),
          '', i === 0, o.userIds[n.kam], new Date('2025-06-01T09:00:00Z')]);
      ids.push(id);
    }
    contacts.set(n.id, ids);
  }
  const ev = (campaignId: string, kind: string, at: Date, actor: string, comment: string | null, payload: unknown) =>
    tx.query('insert into kam.campaign_event(client_id, id, campaign_id, kind, comment, payload, actor, at) values ($1,$2,$3,$4,$5,$6,$7,$8)',
      [o.clientId, randomUUID(), campaignId, kind, comment, JSON.stringify(payload), actor, at]);
  const active = ['NEGOTIATION', 'APPROVAL', 'APPROVED', 'CONFIRMED', 'FINAL', 'CLOSED'];
  const KL: Record<string, string> = { MEETING: tt('Встреча'), CALL: tt('Звонок'), EMAIL: tt('Письмо') };
  for (const c of o.made) {
    if (!active.includes(c.stage) && c.stage !== 'CANCELLED') continue;
    const cs = contacts.get(c.net.id) ?? [];
    const start = c.times[1]?.getTime() ?? c.times[0]!.getTime();
    const end = Math.min(now, (c.times[3] ?? new Date(now)).getTime());
    const done = 1 + Math.floor(r() * 3);
    for (let i = 0; i < done; i++) {
      const at = new Date(Math.min(workHours(new Date(start + ((end - start) * (i + 1)) / (done + 1)), tzOffset, r).getTime(), now - 3600_000));
      const kind = pick(['MEETING', 'CALL', 'CALL', 'EMAIL']);
      const outcome = pick(OUT);
      await tx.query(
        `insert into kam.activity(client_id, id, campaign_id, kind, at, contact_id, status, purpose, outcome, created_by, created_at, done_by, done_at)
         values ($1,$2,$3,$4,$5,$6,'DONE',$7,$8,$9,$5,$9,$5)`, [o.clientId, randomUUID(), c.id, kind, at, pick(cs), pick(PUR), outcome, c.owner]);
      await ev(c.id, 'ACTIVITY_DONE', at, c.owner, outcome, { kind, kind_label: KL[kind], at: at.toISOString() });
    }
    if (['NEGOTIATION', 'APPROVAL'].includes(c.stage) && r() < 0.6) {
      const at = workHours(new Date(now + Math.floor(1 + r() * 10) * 86400_000), tzOffset, r);
      await tx.query(`insert into kam.activity(client_id, id, campaign_id, kind, at, contact_id, status, purpose, created_by) values ($1,$2,$3,'MEETING',$4,$5,'PLANNED',$6,$7)`,
        [o.clientId, randomUUID(), c.id, at, cs[0] ?? null, pick(PUR), c.owner]);
    }
  }

  // Переписка: по кампаниям на согласовании — КАМ и исполнитель шага.
  const { rows: inApproval } = await tx.query<{ campaign_id: string; candidates: string[]; activated_at: Date; owner_id: string }>(
    `select s.campaign_id, s.candidates, s.activated_at, c.owner_id from kam.approval_step s join kam.campaign c on c.client_id = s.client_id and c.id = s.campaign_id
      where s.client_id=$1 and s.status='ACTIVE'`, [o.clientId]);
  const names = new Map((await tx.query<{ id: string; display_name: string }>('select id, display_name from kam.app_user where id = any($1::uuid[])', [Object.values(o.userIds)])).rows.map((x) => [x.id, x.display_name]));
  for (const s of inApproval) {
    const approver = s.candidates[0]!;
    const t0 = new Date(s.activated_at).getTime();
    await tx.query('insert into kam.campaign_comment(client_id, id, campaign_id, author_id, body, mentions, created_at) values ($1,$2,$3,$4,$5,$6,$7)',
      [o.clientId, randomUUID(), s.campaign_id, s.owner_id, `@${names.get(approver)} ${pick(COM.slice(0, 3))}`, [approver], new Date(t0 + 1800_000)]);
    if (r() < 0.5) {
      await tx.query('insert into kam.campaign_comment(client_id, id, campaign_id, author_id, body, mentions, created_at) values ($1,$2,$3,$4,$5,$6,$7)',
        [o.clientId, randomUUID(), s.campaign_id, approver, COM[3], [], new Date(t0 + 5 * 3600_000)]);
    }
  }

  // Подтверждение сетью и финальные условия — документы этапов 5 и 6.
  for (const c of o.made.filter((x) => ['CONFIRMED', 'FINAL', 'CLOSED'].includes(x.stage))) {
    const docs: [string, string, string, Date][] = [['NETWORK_CONFIRMATION', tt('{net} — подтверждение условий.xlsx', { net: c.net.name }), 'confirmation_document_id', c.times[4] ?? c.times[c.times.length - 1]!]];
    if (c.stage !== 'CONFIRMED') docs.push(['FINAL_TERMS', tt('{net} — финальные условия.xlsx', { net: c.net.name }), 'final_document_id', c.times[5] ?? c.times[c.times.length - 1]!]);
    for (const [kind, name, col, at] of docs) {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet(kind === 'FINAL_TERMS' ? tt('Финальные условия') : tt('Подтверждение'));
      ws.addRow([kind === 'FINAL_TERMS' ? tt('Финальные условия, согласованные с сетью') : tt('Сеть подтверждает условия, согласованные внутри компании')]);
      ws.addRow([tt('Сеть'), c.net.name]);
      ws.addRow([tt('Дата'), at.toISOString().slice(0, 10)]);
      const stored = await storeBuffer(o.filesDir, o.clientId, Buffer.from(await wb.xlsx.writeBuffer()));
      const id = randomUUID();
      await tx.query(
        `insert into kam.document(client_id, id, campaign_id, kind, file_name, mime, size_bytes, sha256, stage, uploaded_by, uploaded_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [o.clientId, id, c.id, kind, name, mimeOf(name), stored.size, stored.sha256, kind === 'FINAL_TERMS' ? 'CONFIRMED' : 'APPROVED', c.owner, at]);
      await tx.query(`update kam.campaign set ${col} = $3, ${col === 'final_document_id' ? 'finalized_at' : 'confirmed_at'} = $4 where client_id=$1 and id=$2`, [o.clientId, c.id, id, at]);
    }
  }
  // Подтверждённая и финальная версия — последняя версия кампании (после «Согласовано внутри» версии не меняются).
  for (const [col, doc] of [['confirmed_version_id', 'confirmation_document_id'], ['final_version_id', 'final_document_id']] as const) {
    await tx.query(
      `update kam.campaign c set ${col} = (select v.id from kam.offer_version v where v.client_id = c.client_id and v.campaign_id = c.id order by v.number desc limit 1)
        where c.client_id=$1 and c.${doc} is not null`, [o.clientId]);
  }

  // Центр уведомлений: шаги, которые ждут решения, и возвраты на доработку.
  const note = async (user: string, kind: string, campaignId: string, title: string, body: string, at: Date, read: boolean, actor: string | null) => {
    const id = randomUUID();
    await tx.query('insert into kam.notification(client_id, id, user_id, kind, campaign_id, title, body, actor_id, created_at, read_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
      [o.clientId, id, user, kind, campaignId, title, body, actor, at, read ? new Date(at.getTime() + 3600_000) : null]);
    const email = (await tx.query<{ email: string }>('select email from kam.app_user where id=$1', [user])).rows[0]!.email;
    await tx.query(`insert into kam.email_outbox(client_id, id, notification_id, user_id, to_email, subject, body, status, created_at) values ($1,$2,$3,$4,$5,$6,$7,'NO_CHANNEL',$8)`,
      [o.clientId, randomUUID(), id, user, email, `${product} · ${title}`, `${title}\n${body}`, at]);
  };
  const { rows: steps } = await tx.query<{ campaign_id: string; title: string; candidates: string[]; activated_at: Date; due_date: string; label: string; owner_id: string }>(
    `select s.campaign_id, s.title, s.candidates, s.activated_at, s.due_date::text due_date, n.name || ' — ' || c.title label, c.owner_id
       from kam.approval_step s join kam.campaign c on c.client_id = s.client_id and c.id = s.campaign_id join kam.network n on n.client_id = c.client_id and n.id = c.network_id
      where s.client_id=$1 and s.status='ACTIVE'`, [o.clientId]);
  for (const s of steps) {
    for (const u of s.candidates) {
      await note(u, 'STEP_ASSIGNED', s.campaign_id, tt('Нужно ваше решение: {label}', { label: s.label }), tt('Шаг «{title}», срок — {due}.', { title: s.title, due: s.due_date.split('-').reverse().join('.') }), new Date(s.activated_at), false, s.owner_id);
      await note(u, 'MENTION', s.campaign_id, tt('Вас упомянули в переписке: {label}', { label: s.label }), tt('{name}: посмотрите расчёт до решения.', { name: names.get(s.owner_id) }), new Date(new Date(s.activated_at).getTime() + 1800_000), false, s.owner_id);
    }
  }
  const { rows: rejected } = await tx.query<{ campaign_id: string; owner_id: string; label: string; decided_by: string; title: string; decision_comment: string; decided_at: Date }>(
    `select distinct on (a.campaign_id) a.campaign_id, c.owner_id, n.name || ' — ' || c.title label, s.decided_by, s.title, s.decision_comment, s.decided_at
       from kam.approval a join kam.approval_step s on s.client_id = a.client_id and s.approval_id = a.id and s.status='REJECTED'
       join kam.campaign c on c.client_id = a.client_id and c.id = a.campaign_id join kam.network n on n.client_id = c.client_id and n.id = c.network_id
      where a.client_id=$1 and a.status='REJECTED' order by a.campaign_id, a.round desc`, [o.clientId]);
  for (const x of rejected) {
    await note(x.owner_id, 'RETURNED', x.campaign_id, tt('Возвращено на доработку: {label}', { label: x.label }), tt('{name}, шаг «{title}»: {comment}', { name: names.get(x.decided_by), title: x.title, comment: x.decision_comment }), new Date(x.decided_at), r() < 0.6, x.decided_by);
  }
  // Просроченные шаги и контрольные даты, по которым демо-набор уже «уведомил», не дублируются планировщиком.
  await tx.query("update kam.approval_step set reminded_at = now(), overdue_notified_at = case when due_date < current_date then now() end where client_id=$1 and status='ACTIVE' and due_date <= current_date", [o.clientId]);
}

/** Демо-встречи и звонки — в рабочие часы компании (10:00–16:30 по её часовому поясу), а не ночью. */
function workHours(d: Date, tzOffset: number, r: () => number): Date {
  const local = new Date(d.getTime() + tzOffset * 3600_000);
  local.setUTCHours(10 + Math.floor(r() * 7), r() < 0.5 ? 0 : 30, 0, 0);
  return new Date(local.getTime() - tzOffset * 3600_000);
}
