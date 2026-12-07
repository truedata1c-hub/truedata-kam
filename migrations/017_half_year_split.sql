-- Деление периода «по полугодиям» для типов кампаний (решение Сергея 07.12.2026).
alter table kam.campaign_type drop constraint campaign_type_period_split_check;
alter table kam.campaign_type add constraint campaign_type_period_split_check
  check (period_split in ('MONTH', 'QUARTER', 'FOUR_MONTHS', 'HALF_YEAR', 'WHOLE'));
