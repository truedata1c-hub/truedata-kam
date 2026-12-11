-- ТЗ v0.3, этап 2: справочники цен (решение Сергея 11.12.2026, как в «Договорах» PharmaCheck).
-- У компании несколько справочников (SKU × цена), один основной. Кампания в упаковках работает в рамках одного
-- справочника; версия запоминает справочник и цены, по которым посчитана, поэтому смена цен не меняет сохранённое.

create table if not exists kam.price_list (
  client_id   uuid not null references kam.client(id),
  id          uuid not null,
  name        text not null check (char_length(name) between 1 and 120),
  is_main     boolean not null default false,
  archived    boolean not null default false,
  created_at  timestamptz not null default now(),
  primary key (client_id, id),
  check (not (is_main and archived))
);
create unique index if not exists price_list_name_uq on kam.price_list (client_id, lower(name)) where not archived;
create unique index if not exists price_list_main_uq on kam.price_list (client_id) where is_main;

create table if not exists kam.price_list_item (
  client_id      uuid not null,
  price_list_id  uuid not null,
  sku_id         uuid not null,
  price          numeric(18,2) not null check (price > 0 and price < 1e12),
  primary key (client_id, price_list_id, sku_id),
  foreign key (client_id, price_list_id) references kam.price_list(client_id, id),
  foreign key (client_id, sku_id) references kam.sku(client_id, id)
);

alter table kam.campaign add column if not exists price_list_id uuid;
alter table kam.campaign add constraint campaign_price_list_fk foreign key (client_id, price_list_id) references kam.price_list(client_id, id);
alter table kam.offer_version add column if not exists price_list_id uuid;
alter table kam.offer_version add constraint offer_version_price_list_fk foreign key (client_id, price_list_id) references kam.price_list(client_id, id);
