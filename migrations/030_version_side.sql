-- ТЗ v0.3, этап 3: чьё предложение в версии — наше или ответ сети. Признак самой версии, после сохранения не меняется.
-- Существующие версии — «наше» (так их и вводили).
alter table kam.offer_version add column side text not null default 'OUR' check (side in ('OUR', 'NETWORK'));
