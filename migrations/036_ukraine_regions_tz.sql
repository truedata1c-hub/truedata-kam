-- v0.10.0: Украина, английские названия регионов и часовой пояс компании (решения Сергея 19.12.2026).
-- Украина: страна UA, гривна (UAH), код юрлиц ЄДРПОУ или РНОКПП ФОП, регионы — первый уровень КАТОТТГ
-- (редакция 25.11.2026: 24 области, АР Крым, Киев, Севастополь).
alter table kam.client drop constraint client_country_check;
alter table kam.client add constraint client_country_check check (country in ('RU', 'KZ', 'UA'));
alter table kam.client drop constraint client_currency_check;
alter table kam.client add constraint client_currency_check check (currency in ('RUB', 'KZT', 'UAH', 'EUR', 'USD'));
-- Код юрлица: ИНН (10/12), БИН (12), ЄДРПОУ (8) или РНОКПП ФОП (10). Контрольную цифру по стране проверяет модуль.
alter table kam.legal_entity drop constraint legal_entity_inn_check;
alter table kam.legal_entity add constraint legal_entity_inn_check check (inn ~ '^([0-9]{8}|[0-9]{10}|[0-9]{12})$');

-- Название региона на английском — для компаний с английским языком; у российских регионов его нет.
alter table kam.region_builtin add column name_en text;
alter table kam.region add column name_en text;
update kam.region_builtin b set name_en = v.en from (values
  ('100000000', 'Abai Region'),
  ('110000000', 'Akmola Region'),
  ('150000000', 'Aktobe Region'),
  ('190000000', 'Almaty Region'),
  ('230000000', 'Atyrau Region'),
  ('270000000', 'West Kazakhstan Region'),
  ('310000000', 'Jambyl Region'),
  ('330000000', 'Jetisu Region'),
  ('350000000', 'Karaganda Region'),
  ('390000000', 'Kostanay Region'),
  ('430000000', 'Kyzylorda Region'),
  ('470000000', 'Mangystau Region'),
  ('550000000', 'Pavlodar Region'),
  ('590000000', 'North Kazakhstan Region'),
  ('610000000', 'Turkistan Region'),
  ('620000000', 'Ulytau Region'),
  ('630000000', 'East Kazakhstan Region'),
  ('710000000', 'Astana'),
  ('750000000', 'Almaty'),
  ('790000000', 'Shymkent')
) v(code, en) where b.country = 'KZ' and b.code = v.code;
insert into kam.region_builtin(country, code, name, name_en, ord) values
  ('UA', 'UA01000000000013043', 'Автономна Республіка Крим', 'Autonomous Republic of Crimea', 0),
  ('UA', 'UA05000000000010236', 'Вінницька область', 'Vinnytsia Oblast', 1),
  ('UA', 'UA07000000000024379', 'Волинська область', 'Volyn Oblast', 2),
  ('UA', 'UA12000000000090473', 'Дніпропетровська область', 'Dnipropetrovsk Oblast', 3),
  ('UA', 'UA14000000000091971', 'Донецька область', 'Donetsk Oblast', 4),
  ('UA', 'UA18000000000041385', 'Житомирська область', 'Zhytomyr Oblast', 5),
  ('UA', 'UA21000000000011690', 'Закарпатська область', 'Zakarpattia Oblast', 6),
  ('UA', 'UA23000000000064947', 'Запорізька область', 'Zaporizhzhia Oblast', 7),
  ('UA', 'UA26000000000069363', 'Івано-Франківська область', 'Ivano-Frankivsk Oblast', 8),
  ('UA', 'UA32000000000030281', 'Київська область', 'Kyiv Oblast', 9),
  ('UA', 'UA35000000000016081', 'Кіровоградська область', 'Kirovohrad Oblast', 10),
  ('UA', 'UA44000000000018893', 'Луганська область', 'Luhansk Oblast', 11),
  ('UA', 'UA46000000000026241', 'Львівська область', 'Lviv Oblast', 12),
  ('UA', 'UA48000000000039575', 'Миколаївська область', 'Mykolaiv Oblast', 13),
  ('UA', 'UA51000000000030770', 'Одеська область', 'Odesa Oblast', 14),
  ('UA', 'UA53000000000028050', 'Полтавська область', 'Poltava Oblast', 15),
  ('UA', 'UA56000000000066151', 'Рівненська область', 'Rivne Oblast', 16),
  ('UA', 'UA59000000000057109', 'Сумська область', 'Sumy Oblast', 17),
  ('UA', 'UA61000000000060328', 'Тернопільська область', 'Ternopil Oblast', 18),
  ('UA', 'UA63000000000041885', 'Харківська область', 'Kharkiv Oblast', 19),
  ('UA', 'UA65000000000030969', 'Херсонська область', 'Kherson Oblast', 20),
  ('UA', 'UA68000000000099709', 'Хмельницька область', 'Khmelnytskyi Oblast', 21),
  ('UA', 'UA71000000000010357', 'Черкаська область', 'Cherkasy Oblast', 22),
  ('UA', 'UA73000000000044923', 'Чернівецька область', 'Chernivtsi Oblast', 23),
  ('UA', 'UA74000000000025378', 'Чернігівська область', 'Chernihiv Oblast', 24),
  ('UA', 'UA80000000000093317', 'м. Київ', 'Kyiv City', 25),
  ('UA', 'UA85000000000065278', 'м. Севастополь', 'Sevastopol City', 26);

-- Справочник регионов компании на её языке: у английской компании — английское название (из MDM, иначе встроенное
-- по коду), иначе основное. Названия регионов у сетей хранятся на языке компании; при смене языка и обновлении
-- копии из MDM они переводятся по коду (src/regions.ts, relabelNetworkRegions).
create or replace function kam.company_regions(p_client uuid) returns table(code text, name text, ord int) language sql stable as $$
  select r.code, case when c.locale = 'en' then coalesce(r.name_en, b.name_en, r.name) else r.name end, r.ord
    from kam.region r join kam.client c on c.id = r.client_id
    left join kam.region_builtin b on b.country = c.country and b.code = r.code
   where r.client_id = p_client
  union all
  select b.code, case when c.locale = 'en' then coalesce(b.name_en, b.name) else b.name end, b.ord
    from kam.region_builtin b join kam.client c on c.id = p_client and b.country = c.country
   where not exists (select 1 from kam.region r where r.client_id = p_client)
$$;

-- Перевод регионов сетей на язык компании по основному названию (копия MDM или встроенный список страны): у компаний
-- с английским языком (появился в 035) сети хранили русские названия, а справочник теперь отдаёт английские. Без
-- перевода триггер стёр бы коды регионов при первом сохранении сети. Регион вне справочника остаётся как есть.
create function kam.network_regions_to_locale(p_client uuid) returns int language sql as $$
  with upd as (
    update kam.network n set regions = (
      select array_agg(distinct_name order by pos) from (
        select coalesce(cr.name, x.v) distinct_name, min(x.pos) pos
          from unnest(n.regions) with ordinality x(v, pos)
          left join lateral (
            select r.code from kam.region r where r.client_id = n.client_id and r.name = x.v
            union all
            select b.code from kam.region_builtin b join kam.client c on c.id = n.client_id and b.country = c.country
             where b.name = x.v and not exists (select 1 from kam.region r2 where r2.client_id = n.client_id)
            limit 1) k on true
          left join kam.company_regions(n.client_id) cr on cr.code = k.code
         group by 1) t)
     where n.client_id = p_client and cardinality(n.regions) > 0
    returning 1)
  select count(*)::int from upd
$$;
select kam.network_regions_to_locale(id) from kam.client where locale = 'en';

-- Часовой пояс компании: «сегодня», сроки шагов, просрочки и контрольные даты считаются по нему. До v0.10.0 пояс
-- был один на установку (APP_TIMEZONE) — на одном сервере компании Казахстана и Украины расходились на 3 часа.
alter table kam.client add column time_zone text;
update kam.client set time_zone = case country when 'KZ' then 'Asia/Almaty' when 'UA' then 'Europe/Kyiv' else 'Europe/Moscow' end;
alter table kam.client alter column time_zone set not null;
-- Новые компании получают пояс по стране при создании (src/companies.ts); значение по умолчанию — для прямых вставок.
alter table kam.client alter column time_zone set default 'Europe/Moscow';
