-- Вход администратора под сотрудником в демо-компании (v0.7.15).
-- Сессия «от имени» хранит, кто вошёл на самом деле и в какой компании она действует; журнал и история кампании
-- записывают действие на сотрудника с пометкой, кто нажимал.
alter table kam.session add column impersonator_id uuid references kam.app_user(id);
alter table kam.session add column client_id uuid references kam.client(id);
alter table kam.session add constraint session_impersonation_scope check ((impersonator_id is null) = (client_id is null));
alter table kam.audit_event add column impersonator uuid references kam.app_user(id);
alter table kam.campaign_event add column impersonator uuid references kam.app_user(id);
