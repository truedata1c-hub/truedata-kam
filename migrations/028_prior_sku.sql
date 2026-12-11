-- ТЗ v0.3, этап 2: прошлый год по SKU в деньгах и упаковках. Только добавление: таблица по брендам остаётся,
-- при загрузке по SKU строки брендов считаются суммой SKU — аналитика и предупреждения работают без изменений.
create table kam.prior_period_sku (
  client_id         uuid not null,
  network_id        uuid not null,
  brand_id          uuid not null,
  sku_id            uuid not null,
  year              integer not null check (year between 2000 and 2100),
  quarter           integer not null check (quarter between 1 and 4),
  plan_qty          numeric(14,0) check (plan_qty >= 0),
  fact_qty          numeric(14,0) check (fact_qty >= 0),
  plan_investment   numeric(18,2) check (plan_investment >= 0),
  fact_investment   numeric(18,2) check (fact_investment >= 0),
  plan_turnover     numeric(18,2) check (plan_turnover >= 0),
  fact_turnover     numeric(18,2) check (fact_turnover >= 0),
  loaded_by         uuid references kam.app_user(id),
  loaded_at         timestamptz not null default now(),
  primary key (client_id, network_id, sku_id, year, quarter),
  foreign key (client_id, network_id) references kam.network(client_id, id),
  foreign key (client_id, brand_id, sku_id) references kam.sku(client_id, brand_id, id)
);
create index prior_period_sku_year_idx on kam.prior_period_sku (client_id, year);
