-- Доллар США (решение Сергея 30.11.2026): компании OMNI Digital в СНГ — чаще кластеры международных компаний,
-- которые считают в общей валюте: евро или долларах.
alter table kam.client drop constraint client_currency_check;
alter table kam.client add constraint client_currency_check check (currency in ('RUB', 'KZT', 'EUR', 'USD'));
