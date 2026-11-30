-- Управление компаниями (ТЗ §13, решения Сергея 20–21.11.2026 и 29.11.2026).
-- Администратор TrueData — роль уровня стенда, выдаётся только командой platform-admin.
alter table kam.app_user add column platform_admin boolean not null default false;

-- Карточка компании. Значения по умолчанию сохраняют работу существующих компаний: Россия, RUB, TrueData,
-- вход «платформа и пароль». Новые компании из раздела «Компании» по умолчанию получают вход только через платформу.
alter table kam.client add column country text not null default 'RU' check (country in ('RU', 'KZ'));
alter table kam.client add column currency text not null default 'RUB' check (currency in ('RUB', 'KZT', 'EUR'));
alter table kam.client add column seller_entity text check (seller_entity is null or char_length(seller_entity) between 1 and 200);
alter table kam.client add column brand text not null default 'TRUEDATA' check (brand in ('TRUEDATA', 'OMNI'));
alter table kam.client add column demo boolean not null default false;
alter table kam.client add column login_mode text not null default 'PLATFORM_AND_PASSWORD' check (login_mode in ('PLATFORM', 'PLATFORM_AND_PASSWORD'));
alter table kam.client add column disabled boolean not null default false;
alter table kam.client add column created_by uuid references kam.app_user(id);

-- Текущая демо-компания стенда становится обычной демо-компанией (§13.6).
update kam.client set demo = true where code = 'DEMO';

-- Общий журнал стенда: действия администратора TrueData над компаниями.
create table kam.platform_event (
  id           uuid primary key,
  client_id    uuid references kam.client(id),
  action       text not null,
  before       jsonb,
  after        jsonb,
  actor        uuid not null references kam.app_user(id),
  request_id   text not null,
  recorded_at  timestamptz not null default now()
);
create index platform_event_client_idx on kam.platform_event(client_id, recorded_at desc);

-- Идемпотентность команд раздела «Компании» (они не принадлежат одной компании).
create table kam.platform_idempotency (
  actor_id       uuid not null references kam.app_user(id),
  key            uuid not null,
  method         text not null,
  path           text not null,
  body_hash      text not null,
  result_status  int not null,
  result_body    jsonb not null,
  created_at     timestamptz not null default now(),
  primary key (actor_id, key)
);

-- День наполнения текущего DEMO для «Сдвинуть даты»: набор пересоздавался при выпуске, точной даты нет —
-- берётся последняя смена этапа в наборе (генератор ставит её не позже дня наполнения).
update kam.client_setting s
   set settings = (s.settings - 'demo_version') || jsonb_build_object('demo', jsonb_build_object('filled_on',
         (select coalesce(max(k.stage_changed_at)::date, current_date)::text from kam.campaign k where k.client_id = s.client_id)))
 where s.client_id in (select id from kam.client where code = 'DEMO') and s.settings ? 'demo_version';
