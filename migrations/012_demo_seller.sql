-- Коды, различающиеся только регистром (acme / ACME / AcMe), нельзя привести к верхнему регистру: выпуск
-- останавливается до любых изменений со списком таких кодов (миграция 015 затем создаёт уникальный индекс).
do $$
declare dup text;
begin
  select string_agg(codes, '; ') into dup from (
    select string_agg(code, ', ' order by code) codes from kam.client group by upper(code) having count(*) > 1) d;
  if dup is not null then
    raise exception 'Коды компаний различаются только регистром: %. Переименуйте их и повторите выпуск.', dup;
  end if;
end $$;

-- §13.6: существующая DEMO получает юрлицо-продавца TrueData (миграция 011 оставила поле пустым).
update kam.client set seller_entity = 'TrueData' where code = 'DEMO' and seller_entity is null;
-- Коды компаний хранятся в верхнем регистре, как их передаёт платформа (DEMO, DEMO_KZ).
update kam.client set code = upper(code) where code <> upper(code);
