-- Совместимость с откатом (как 016 для связей с «Договорами»): очистка компании и сброс демо-данных в прежних
-- версиях не знают таблиц SKU, справочников цен и прошлого года по SKU. Каскад позволяет им удалить сети и бренды.
-- В работе бренды и SKU не удаляются (только архив), поэтому каскад срабатывает только при очистке.
alter table kam.sku drop constraint sku_client_id_brand_id_fkey,
  add constraint sku_client_id_brand_id_fkey foreign key (client_id, brand_id) references kam.brand(client_id, id) on delete cascade;
alter table kam.price_list_item drop constraint price_list_item_client_id_sku_id_fkey,
  add constraint price_list_item_client_id_sku_id_fkey foreign key (client_id, sku_id) references kam.sku(client_id, id) on delete cascade;
alter table kam.prior_period_sku drop constraint prior_period_sku_client_id_network_id_fkey,
  add constraint prior_period_sku_client_id_network_id_fkey foreign key (client_id, network_id) references kam.network(client_id, id) on delete cascade;
alter table kam.prior_period_sku drop constraint prior_period_sku_client_id_brand_id_sku_id_fkey,
  add constraint prior_period_sku_client_id_brand_id_sku_id_fkey foreign key (client_id, brand_id, sku_id) references kam.sku(client_id, brand_id, id) on delete cascade;
