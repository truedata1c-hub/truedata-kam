-- Замещение КАМа (ТЗ §9.5): заместитель ведёт кампании отсутствующего, в истории — «Б за А».
alter table kam.campaign_event add column on_behalf_of uuid references kam.app_user(id);
