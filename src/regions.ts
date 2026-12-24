// Регионы аптечных сетей — субъекты РФ, области/города республиканского значения РК и регионы Украины.
// Коды и названия — как в домене «Территории» MDM, чтобы регионы сетей совпадали с аналитикой:
// Россия — ГАР ФНС, редакция 24.11.2026 (код субъекта, как в МДЛП; название по правилам garSubjectName MDM);
// Казахстан — КАТО НК РК, актуализация 17.11.2026 (9-значный код, название rus_name как в файле);
// Украина — КАТОТТГ Минрегиона, редакция 25.11.2026 (код первого уровня UA…, 19 знаков; 24 области, АР Крым,
// города со специальным статусом Киев и Севастополь; название — по-украински, как в кодификаторе, с типом единицы).
// Третий элемент — название на английском для компаний с английским языком (решение Сергея 19.12.2026; российские
// регионы — с 24.12.2026, миграция 039).
// Встроенный список — для компаний без MDM; он же засеян в kam.region_builtin (миграция 033). У компании с подключённым
// MDM справочник — копия уровня 1 из MDM (kam.region), см. companyRegions и src/mdm.ts.
import type { Country } from './companies.js';
import type { Db, Tx } from './db.js';

export type Region = readonly [code: string, name: string, nameEn?: string];

export const REGIONS: Record<Country, readonly Region[]> = {
  RU: [
  ['01', 'Республика Адыгея', 'Republic of Adygea'],
  ['02', 'Республика Башкортостан', 'Republic of Bashkortostan'],
  ['03', 'Республика Бурятия', 'Republic of Buryatia'],
  ['04', 'Республика Алтай', 'Altai Republic'],
  ['05', 'Республика Дагестан', 'Republic of Dagestan'],
  ['06', 'Республика Ингушетия', 'Republic of Ingushetia'],
  ['07', 'Кабардино-Балкарская Республика', 'Kabardino-Balkarian Republic'],
  ['08', 'Республика Калмыкия', 'Republic of Kalmykia'],
  ['09', 'Карачаево-Черкесская Республика', 'Karachay-Cherkess Republic'],
  ['10', 'Республика Карелия', 'Republic of Karelia'],
  ['11', 'Республика Коми', 'Komi Republic'],
  ['12', 'Республика Марий Эл', 'Mari El Republic'],
  ['13', 'Республика Мордовия', 'Republic of Mordovia'],
  ['14', 'Республика Саха (Якутия)', 'Republic of Sakha (Yakutia)'],
  ['15', 'Республика Северная Осетия - Алания', 'Republic of North Ossetia - Alania'],
  ['16', 'Республика Татарстан', 'Republic of Tatarstan'],
  ['17', 'Республика Тыва', 'Tyva Republic'],
  ['18', 'Удмуртская Республика', 'Udmurt Republic'],
  ['19', 'Республика Хакасия', 'Republic of Khakassia'],
  ['20', 'Чеченская Республика', 'Chechen Republic'],
  ['21', 'Чувашская Республика — Чувашия', 'Chuvash Republic'],
  ['22', 'Алтайский край', 'Altai Territory'],
  ['23', 'Краснодарский край', 'Krasnodar Territory'],
  ['24', 'Красноярский край', 'Krasnoyarsk Territory'],
  ['25', 'Приморский край', 'Primorye Territory'],
  ['26', 'Ставропольский край', 'Stavropol Territory'],
  ['27', 'Хабаровский край', 'Khabarovsk Territory'],
  ['28', 'Амурская область', 'Amur Region'],
  ['29', 'Архангельская область', 'Arkhangelsk Region'],
  ['30', 'Астраханская область', 'Astrakhan Region'],
  ['31', 'Белгородская область', 'Belgorod Region'],
  ['32', 'Брянская область', 'Bryansk Region'],
  ['33', 'Владимирская область', 'Vladimir Region'],
  ['34', 'Волгоградская область', 'Volgograd Region'],
  ['35', 'Вологодская область', 'Vologda Region'],
  ['36', 'Воронежская область', 'Voronezh Region'],
  ['37', 'Ивановская область', 'Ivanovo Region'],
  ['38', 'Иркутская область', 'Irkutsk Region'],
  ['39', 'Калининградская область', 'Kaliningrad Region'],
  ['40', 'Калужская область', 'Kaluga Region'],
  ['41', 'Камчатский край', 'Kamchatka Territory'],
  ['42', 'Кемеровская область - Кузбасс', 'Kemerovo Region - Kuzbass'],
  ['43', 'Кировская область', 'Kirov Region'],
  ['44', 'Костромская область', 'Kostroma Region'],
  ['45', 'Курганская область', 'Kurgan Region'],
  ['46', 'Курская область', 'Kursk Region'],
  ['47', 'Ленинградская область', 'Leningrad Region'],
  ['48', 'Липецкая область', 'Lipetsk Region'],
  ['49', 'Магаданская область', 'Magadan Region'],
  ['50', 'Московская область', 'Moscow Region'],
  ['51', 'Мурманская область', 'Murmansk Region'],
  ['52', 'Нижегородская область', 'Nizhny Novgorod Region'],
  ['53', 'Новгородская область', 'Novgorod Region'],
  ['54', 'Новосибирская область', 'Novosibirsk Region'],
  ['55', 'Омская область', 'Omsk Region'],
  ['56', 'Оренбургская область', 'Orenburg Region'],
  ['57', 'Орловская область', 'Orel Region'],
  ['58', 'Пензенская область', 'Penza Region'],
  ['59', 'Пермский край', 'Perm Territory'],
  ['60', 'Псковская область', 'Pskov Region'],
  ['61', 'Ростовская область', 'Rostov Region'],
  ['62', 'Рязанская область', 'Ryazan Region'],
  ['63', 'Самарская область', 'Samara Region'],
  ['64', 'Саратовская область', 'Saratov Region'],
  ['65', 'Сахалинская область', 'Sakhalin Region'],
  ['66', 'Свердловская область', 'Sverdlovsk Region'],
  ['67', 'Смоленская область', 'Smolensk Region'],
  ['68', 'Тамбовская область', 'Tambov Region'],
  ['69', 'Тверская область', 'Tver Region'],
  ['70', 'Томская область', 'Tomsk Region'],
  ['71', 'Тульская область', 'Tula Region'],
  ['72', 'Тюменская область', 'Tyumen Region'],
  ['73', 'Ульяновская область', 'Ulyanovsk Region'],
  ['74', 'Челябинская область', 'Chelyabinsk Region'],
  ['75', 'Забайкальский край', 'Trans-Baikal Territory'],
  ['76', 'Ярославская область', 'Yaroslavl Region'],
  ['77', 'г. Москва', 'Moscow'],
  ['78', 'г. Санкт-Петербург', 'Saint Petersburg'],
  ['79', 'Еврейская автономная область', 'Jewish Autonomous Region'],
  ['83', 'Ненецкий автономный округ', 'Nenets Autonomous Area'],
  ['86', 'Ханты-Мансийский Автономный округ - Югра', 'Khanty-Mansi Autonomous Area - Yugra'],
  ['87', 'Чукотский автономный округ', 'Chukotka Autonomous Area'],
  ['89', 'Ямало-Ненецкий автономный округ', 'Yamal-Nenets Autonomous Area'],
  ['90', 'Запорожская область', 'Zaporozhye Region'],
  ['91', 'Республика Крым', 'Republic of Crimea'],
  ['92', 'г. Севастополь', 'Sevastopol'],
  ['93', 'Донецкая Народная Республика', "Donetsk People's Republic"],
  ['94', 'Луганская Народная Республика', "Luhansk People's Republic"],
  ['95', 'Херсонская область', 'Kherson Region'],
  ['99', 'г. Байконур', 'Baikonur'],
  ],
  KZ: [
  ['100000000', 'область Абай', 'Abai Region'],
  ['110000000', 'Акмолинская область', 'Akmola Region'],
  ['150000000', 'Актюбинская область', 'Aktobe Region'],
  ['190000000', 'Алматинская область', 'Almaty Region'],
  ['230000000', 'Атырауская область', 'Atyrau Region'],
  ['270000000', 'Западно-Казахстанская область', 'West Kazakhstan Region'],
  ['310000000', 'Жамбылская область', 'Jambyl Region'],
  ['330000000', 'область Жетісу', 'Jetisu Region'],
  ['350000000', 'Карагандинская область', 'Karaganda Region'],
  ['390000000', 'Костанайская область', 'Kostanay Region'],
  ['430000000', 'Кызылординская область', 'Kyzylorda Region'],
  ['470000000', 'Мангистауская область', 'Mangystau Region'],
  ['550000000', 'Павлодарская область', 'Pavlodar Region'],
  ['590000000', 'Северо-Казахстанская область', 'North Kazakhstan Region'],
  ['610000000', 'Туркестанская область', 'Turkistan Region'],
  ['620000000', 'область Ұлытау', 'Ulytau Region'],
  ['630000000', 'Восточно-Казахстанская область', 'East Kazakhstan Region'],
  ['710000000', 'г.Астана', 'Astana'],
  ['750000000', 'г.Алматы', 'Almaty'],
  ['790000000', 'г.Шымкент', 'Shymkent'],
  ],
  UA: [
  ['UA01000000000013043', 'Автономна Республіка Крим', 'Autonomous Republic of Crimea'],
  ['UA05000000000010236', 'Вінницька область', 'Vinnytsia Oblast'],
  ['UA07000000000024379', 'Волинська область', 'Volyn Oblast'],
  ['UA12000000000090473', 'Дніпропетровська область', 'Dnipropetrovsk Oblast'],
  ['UA14000000000091971', 'Донецька область', 'Donetsk Oblast'],
  ['UA18000000000041385', 'Житомирська область', 'Zhytomyr Oblast'],
  ['UA21000000000011690', 'Закарпатська область', 'Zakarpattia Oblast'],
  ['UA23000000000064947', 'Запорізька область', 'Zaporizhzhia Oblast'],
  ['UA26000000000069363', 'Івано-Франківська область', 'Ivano-Frankivsk Oblast'],
  ['UA32000000000030281', 'Київська область', 'Kyiv Oblast'],
  ['UA35000000000016081', 'Кіровоградська область', 'Kirovohrad Oblast'],
  ['UA44000000000018893', 'Луганська область', 'Luhansk Oblast'],
  ['UA46000000000026241', 'Львівська область', 'Lviv Oblast'],
  ['UA48000000000039575', 'Миколаївська область', 'Mykolaiv Oblast'],
  ['UA51000000000030770', 'Одеська область', 'Odesa Oblast'],
  ['UA53000000000028050', 'Полтавська область', 'Poltava Oblast'],
  ['UA56000000000066151', 'Рівненська область', 'Rivne Oblast'],
  ['UA59000000000057109', 'Сумська область', 'Sumy Oblast'],
  ['UA61000000000060328', 'Тернопільська область', 'Ternopil Oblast'],
  ['UA63000000000041885', 'Харківська область', 'Kharkiv Oblast'],
  ['UA65000000000030969', 'Херсонська область', 'Kherson Oblast'],
  ['UA68000000000099709', 'Хмельницька область', 'Khmelnytskyi Oblast'],
  ['UA71000000000010357', 'Черкаська область', 'Cherkasy Oblast'],
  ['UA73000000000044923', 'Чернівецька область', 'Chernivtsi Oblast'],
  ['UA74000000000025378', 'Чернігівська область', 'Chernihiv Oblast'],
  ['UA80000000000093317', 'м. Київ', 'Kyiv City'],
  ['UA85000000000065278', 'м. Севастополь', 'Sevastopol City'],
  ],
};

/** Прежние написания → название справочника (ручной ввод до 07.12.2026, демо-данные). */
export const REGION_ALIASES: Record<string, string> = {
  'Москва': 'г. Москва', 'Санкт-Петербург': 'г. Санкт-Петербург', 'Севастополь': 'г. Севастополь', 'Байконур': 'г. Байконур',
  'Кемеровская область': 'Кемеровская область - Кузбасс', 'Ханты-Мансийский автономный округ': 'Ханты-Мансийский Автономный округ - Югра',
  'Чувашская Республика': 'Чувашская Республика — Чувашия', 'Республика Северная Осетия': 'Республика Северная Осетия - Алания',
  'Республика Саха': 'Республика Саха (Якутия)', 'Якутия': 'Республика Саха (Якутия)',
  'Астана': 'г.Астана', 'Алматы': 'г.Алматы', 'Шымкент': 'г.Шымкент', 'Абайская область': 'область Абай', 'Улытауская область': 'область Ұлытау',
  'Жетысуская область': 'область Жетісу',
};

export const regionNames = (country: Country) => REGIONS[country].map((r) => r[1]);

/** Название региона → код по текущему справочнику компании (до смены языка или копии MDM). */
export async function regionCodesByName(q: Db | Tx, clientId: string): Promise<Map<string, string>> {
  return new Map((await companyRegions(q, clientId)).map((r) => [r.name, r.code]));
}

/**
 * Названия регионов у сетей хранятся на языке компании. После смены языка или обновления копии MDM они переводятся
 * по коду: прежнее название → код (before) → название в текущем справочнике. Регион вне справочника остаётся как есть.
 */
export async function relabelNetworkRegions(tx: Tx, clientId: string, before: Map<string, string>): Promise<{ renamed: number; missing: string[] }> {
  const byCode = new Map((await companyRegions(tx, clientId)).map((r) => [r.code, r.name]));
  const known = new Set(byCode.values());
  let renamed = 0;
  const missing = new Set<string>();
  const nets = (await tx.query<{ id: string; regions: string[] }>('select id, regions from kam.network where client_id=$1 and cardinality(regions) > 0 for update', [clientId])).rows;
  for (const n of nets) {
    const next = [...new Set(n.regions.map((r) => { const code = before.get(r); return (code && byCode.get(code)) || r; }))];
    next.filter((r) => !known.has(r)).forEach((r) => missing.add(r));
    // Пересчёт кодов делает триггер kam.network_region_codes даже без смены названий.
    await tx.query('update kam.network set regions=$3 where client_id=$1 and id=$2', [clientId, n.id, next]);
    if (next.join('\u0000') !== n.regions.join('\u0000')) renamed++;
  }
  return { renamed, missing: [...missing] };
}

/** Справочник регионов компании: копия MDM, если есть, иначе встроенный список страны (функция kam.company_regions). */
export async function companyRegions(q: Db | Tx, clientId: string): Promise<{ code: string; name: string }[]> {
  return (await q.query<{ code: string; name: string }>('select code, name from kam.company_regions($1) order by ord', [clientId])).rows;
}
