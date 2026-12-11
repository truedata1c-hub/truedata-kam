-- ТЗ v0.3 «Настраиваемая модель предложения», этап 1 (решения Сергея 11.12.2026).
-- Только добавление: существующие строки остаются корректными без перезаписи —
-- уровень бренда, объём и инвестиции введены в деньгах, основной вид условия.
-- Деньги (инвестиции, оборот) по-прежнему обязательны в каждой ячейке: маршруты, допуски,
-- ROI и аналитика от профиля не зависят.

-- Справочник SKU (заполняется на этапе 2). SKU всегда принадлежит бренду.
create table if not exists kam.sku (
  client_id   uuid not null references kam.client(id),
  id          uuid not null,
  brand_id    uuid not null,
  code        text check (code is null or char_length(code) between 1 and 64),
  name        text not null check (char_length(name) between 1 and 200),
  archived    boolean not null default false,
  created_at  timestamptz not null default now(),
  primary key (client_id, id),
  unique (client_id, brand_id, id),
  foreign key (client_id, brand_id) references kam.brand(client_id, id)
);
create unique index if not exists sku_code_uq on kam.sku (client_id, lower(code)) where code is not null and not archived;
create unique index if not exists sku_name_uq on kam.sku (client_id, brand_id, lower(name)) where not archived;

-- Ячейка версии: позиция (бренд или SKU бренда) × вид условия × период.
alter table kam.offer_version_cell
  add column if not exists sku_id         uuid,
  add column if not exists condition_kind text not null default 'MAIN',
  add column if not exists qty            numeric(14,0),
  add column if not exists price          numeric(18,2),
  add column if not exists invest_pct     numeric(7,4),
  add column if not exists volume_input   text not null default 'MONEY',
  add column if not exists invest_input   text not null default 'MONEY';

alter table kam.offer_version_cell
  add constraint offer_cell_kind_chk check (condition_kind in ('MAIN')),
  add constraint offer_cell_volume_input_chk check (volume_input in ('MONEY', 'QTY')),
  add constraint offer_cell_invest_input_chk check (invest_input in ('MONEY', 'PCT')),
  add constraint offer_cell_qty_chk check (qty is null or (qty >= 0 and qty < 1e12)),
  add constraint offer_cell_price_chk check (price is null or (price > 0 and price < 1e12)),
  add constraint offer_cell_pct_chk check (invest_pct is null or (invest_pct >= 0 and invest_pct <= 100)),
  -- Введено в упаковках — нужны упаковки и цена; введено в % — нужен процент.
  add constraint offer_cell_qty_input_chk check (volume_input <> 'QTY' or (qty is not null and price is not null)),
  add constraint offer_cell_pct_input_chk check (invest_input <> 'PCT' or invest_pct is not null),
  add constraint offer_cell_sku_fk foreign key (client_id, brand_id, sku_id) references kam.sku(client_id, brand_id, id);

-- Ключ: позиция без SKU — уровень бренда. Первичный ключ не может включать необязательный столбец,
-- поэтому уникальность держит индекс по выражению.
alter table kam.offer_version_cell drop constraint if exists offer_version_cell_pkey;
create unique index if not exists offer_version_cell_uq on kam.offer_version_cell
  (client_id, version_id, brand_id, coalesce(sku_id, '00000000-0000-0000-0000-000000000000'::uuid), condition_kind, period_key);

-- Профиль предложения, с которым создана кампания (снимок настроек компании на момент создания).
alter table kam.campaign
  add column if not exists offer_profile jsonb not null default '{"rows":"BRAND","volume":"MONEY","invest":"MONEY"}'::jsonb;
