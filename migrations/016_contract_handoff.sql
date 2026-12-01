-- Передача результата переговоров в «Договоры» основной системы (ТЗ §6.4–6.5, решения 01.12.2026).

-- Файл, подготовленный для мастера импорта договора и загруженный из мастера.
alter table kam.document drop constraint document_kind_check;
alter table kam.document add constraint document_kind_check
  check (kind in ('OUR_OFFER','NETWORK_OFFER','MEETING_MINUTES','CALCULATION','NETWORK_CONFIRMATION','SIGNED_CONTRACT','FINAL_TERMS','CONTRACT_FILE','OTHER'));

-- Связь кампании с договором основной системы. Действующая связь у кампании одна; отменённые остаются для истории.
-- Договор основной системы связывается с кампанией один раз: отменённая связь не восстанавливается повтором сообщения.
-- Внешние ключи на кампанию и документ удаляются каскадно: штатная очистка демо-данных и сброс компании прежних версий
-- (до v0.7.3 они не знают этой таблицы) удаляют документы и кампании без ошибки и после отката приложения.
create table kam.campaign_contract (
  client_id         uuid not null,
  id                uuid not null,
  campaign_id       uuid not null,
  contract_id       text not null check (char_length(contract_id) between 1 and 100),
  contract_number   text not null check (char_length(contract_number) between 1 and 100),
  contract_url      text not null check (char_length(contract_url) <= 1000 and contract_url ~ '^https://'),
  document_id       uuid not null,
  file_sha256       text not null,
  final_version_id  uuid,
  linked_by         uuid not null references kam.app_user(id),
  linked_at         timestamptz not null default now(),
  unlinked_by       uuid references kam.app_user(id),
  unlinked_at       timestamptz,
  unlink_reason     text check (unlink_reason is null or char_length(unlink_reason) <= 1000),
  primary key (client_id, id),
  foreign key (client_id, campaign_id) references kam.campaign(client_id, id) on delete cascade,
  foreign key (client_id, document_id) references kam.document(client_id, id) on delete cascade
);
create unique index campaign_contract_active on kam.campaign_contract (client_id, campaign_id) where unlinked_at is null;
create unique index campaign_contract_contract on kam.campaign_contract (client_id, contract_id);

-- Отмена договора, пришедшая раньше сообщения о его создании (порядок доставки не гарантирован): сохраняется,
-- чтобы запоздалое сообщение о создании не открыло связь с уже отменённым договором.
create table kam.campaign_contract_cancel (
  client_id     uuid not null,
  campaign_id   uuid not null,
  contract_id   text not null check (char_length(contract_id) between 1 and 100),
  reason        text check (reason is null or char_length(reason) <= 1000),
  cancelled_by  uuid not null references kam.app_user(id),
  cancelled_at  timestamptz not null default now(),
  primary key (client_id, contract_id),
  foreign key (client_id, campaign_id) references kam.campaign(client_id, id) on delete cascade
);
