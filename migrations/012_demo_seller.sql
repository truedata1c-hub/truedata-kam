-- §13.6: существующая DEMO получает юрлицо-продавца TrueData (миграция 011 оставила поле пустым).
update kam.client set seller_entity = 'TrueData' where code = 'DEMO' and seller_entity is null;
-- Коды компаний хранятся в верхнем регистре, как их передаёт платформа (DEMO, DEMO_KZ).
update kam.client c set code = upper(c.code)
 where c.code <> upper(c.code) and not exists (select 1 from kam.client x where x.code = upper(c.code));
