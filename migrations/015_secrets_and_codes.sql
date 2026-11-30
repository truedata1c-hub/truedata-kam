-- Временные пароли показываются один раз (§13.4): ответы команд, сохранённые для повтора в v0.7.0, содержали
-- выданный пароль. Убираем его из обеих служебных таблиц; повтор вернёт temporary_password: null.
update kam.idempotency_request
   set result_body = regexp_replace(result_body::text, '"temporary_password": *"[^"]*"', '"temporary_password": null, "temporary_password_issued": true', 'g')::jsonb
 where result_body::text ~ '"temporary_password": *"';
update kam.platform_idempotency
   set result_body = regexp_replace(result_body::text, '"temporary_password": *"[^"]*"', '"temporary_password": null, "temporary_password_issued": true', 'g')::jsonb
 where result_body::text ~ '"temporary_password": *"';

-- Вымышленные сотрудники DEMO (адреса @demo.truedata.tech, у них есть пароль), которых v0.7.0 подключал к другим
-- демо-компаниям: их членство там отключается. Данные этих компаний сохраняются; чтобы у компании были свои
-- вымышленные сотрудники, её демо-данные сбрасывают и наполняют заново.
update kam.membership m set active = false
  from kam.app_user u, kam.client c
 where u.id = m.user_id and c.id = m.client_id and m.active
   and c.code <> 'DEMO' and c.demo and u.email like '%@demo.truedata.tech'
   and exists (select 1 from kam.membership d join kam.client dc on dc.id = d.client_id where d.user_id = u.id and dc.code = 'DEMO');

-- Код компании уникален без учёта регистра — и для раздела «Компании», и для аварийной команды create-client.
do $$
begin
  if not exists (select upper(code) from kam.client group by upper(code) having count(*) > 1) then
    create unique index client_code_upper_key on kam.client (upper(code));
  else
    raise notice 'client codes differ only by case; unique index client_code_upper_key not created';
  end if;
end $$;
