-- Подключение компании модуля к MDM (решение Сергея 11.12.2026): адрес MDM и ключ API клиента MDM (mdmk_…, только чтение,
-- один клиент). Ключ хранится зашифрованным (SETTINGS_KEY из .env сервера), на экране — только префикс.
alter table kam.client add column mdm_url text check (mdm_url is null or mdm_url ~ '^https://[^\s/]+$');
alter table kam.client add column mdm_key text;
alter table kam.client add column mdm_key_prefix text;
alter table kam.client add column mdm_status jsonb;
