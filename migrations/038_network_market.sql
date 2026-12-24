-- Паспорт сети (решение Сергея 24.12.2026 по встрече с Софармой): данные рынка — число аптек, доля сети на рынке страны
-- и доли по категориям. Загружает администратор из Excel; источник хранится и показывается рядом с цифрами.
-- on delete cascade: прежняя версия модуля очищает демо, не зная этих таблиц.
create table kam.network_market (
  client_id   uuid not null,
  network_id  uuid not null,
  year        integer not null check (year between 2000 and 2100),
  pharmacies  integer check (pharmacies >= 0),
  share_pct   numeric(5,2) check (share_pct between 0 and 100),
  note        text check (char_length(note) <= 500),
  source      text check (char_length(source) <= 200),
  loaded_by   uuid references kam.app_user(id),
  loaded_at   timestamptz not null default now(),
  primary key (client_id, network_id, year),
  foreign key (client_id, network_id) references kam.network(client_id, id) on delete cascade
);
create table kam.network_market_category (
  client_id   uuid not null,
  network_id  uuid not null,
  year        integer not null,
  category    text not null check (char_length(category) between 1 and 120),
  share_pct   numeric(5,2) not null check (share_pct between 0 and 100),
  primary key (client_id, network_id, year, category),
  foreign key (client_id, network_id, year) references kam.network_market(client_id, network_id, year) on delete cascade
);
alter table kam.brand add column category text check (char_length(category) between 1 and 120);
comment on column kam.brand.category is 'Категория рынка: связывает бренд с долями сети по категориям; null — не указана';
