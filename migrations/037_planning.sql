-- Планирование (решение Сергея 24.12.2026 по встрече с Софармой): цель кампании — зачем идём в сеть.
-- Поле необязательное; включатель страницы «Планирование» и её порог — в настройках компании (client_setting.planning).
alter table kam.campaign add column goal text
  constraint campaign_goal_check check (goal in ('GROW', 'RETAIN', 'NEW_BRAND', 'RECOVER'));
comment on column kam.campaign.goal is 'Цель переговоров: GROW — вырасти, RETAIN — удержать, NEW_BRAND — ввести бренд, RECOVER — исправить невыполнение; null — не указана';
