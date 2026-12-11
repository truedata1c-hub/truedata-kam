-- ТЗ v0.3, этап 4: связанные кампании. Поведение задаёт тип: самостоятельная, дополняет базовую, пересматривает базовую
-- с даты начала периода. Только добавление: существующие типы — самостоятельные, кампании без связи.
alter table kam.campaign_type add column link_mode text not null default 'STANDALONE' check (link_mode in ('STANDALONE', 'ADDS', 'REVISES'));
alter table kam.campaign add column base_campaign_id uuid;
alter table kam.campaign add column revise_from date;
alter table kam.campaign add constraint campaign_base_fk foreign key (client_id, base_campaign_id) references kam.campaign(client_id, id) on delete cascade;
alter table kam.campaign add constraint campaign_revise_from_chk check (revise_from is null or base_campaign_id is not null);
create index campaign_base_idx on kam.campaign (client_id, base_campaign_id) where base_campaign_id is not null;
