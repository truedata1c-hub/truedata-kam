-- Бренды и SKU компании из MDM (решение Сергея 12.12.2026, ТЗ §14, MDM docs/integration-kam.md «Бренды», «SKU»).
-- У бренда и SKU хранится постоянный id MDM; после первой успешной синхронизации справочник компании ведётся только в
-- MDM (mdm_catalog_synced_at не пуст — ручная правка в модуле закрыта). Отключение MDM снова открывает правку.
alter table kam.brand add column mdm_brand_id text;
create unique index brand_mdm_uq on kam.brand (client_id, mdm_brand_id) where mdm_brand_id is not null;
alter table kam.sku add column mdm_sku_id text;
create unique index sku_mdm_uq on kam.sku (client_id, mdm_sku_id) where mdm_sku_id is not null;
alter table kam.client add column mdm_catalog_hash text;
alter table kam.client add column mdm_catalog_date date;
alter table kam.client add column mdm_catalog_next_change date;
alter table kam.client add column mdm_catalog_synced_at timestamptz;
