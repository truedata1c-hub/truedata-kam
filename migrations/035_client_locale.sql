-- v0.9.0: язык модуля компании (решение Сергея 14.12.2026): интерфейс, письма и файлы Excel — на русском или английском.
-- Выбирает администратор компании; выбора языка сотрудником нет.
alter table kam.client add column if not exists locale text not null default 'ru';
alter table kam.client drop constraint if exists client_locale_check;
alter table kam.client add constraint client_locale_check check (locale in ('ru', 'en'));
