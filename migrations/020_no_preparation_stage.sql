-- Этап «Подготовка» убран (решение Сергея 08.12.2026): кампания создаётся сразу на этапе «Переговоры с сетью».
-- Кампании, оставшиеся на «Подготовке», переходят в «Переговоры с сетью»; в истории прежние события сохраняются как были.
update kam.campaign set stage = 'NEGOTIATION', stage_changed_at = now() where stage = 'PREPARATION';
alter table kam.campaign drop constraint campaign_stage_check;
alter table kam.campaign add constraint campaign_stage_check
  check (stage in ('NEGOTIATION','APPROVAL','APPROVED','CONFIRMED','FINAL','CANCELLED','CLOSED'));
