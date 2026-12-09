-- Демо-активности попадали на любое время суток (письмо в 03:00). Переносим на рабочие часы компании (10:00–16:30
-- по Москве или Алматы) в тот же день; событие «Активность» в истории двигается вместе с ней.
with t as (
  select a.client_id, a.id, a.campaign_id, a.at old_at, case c.country when 'KZ' then 'Asia/Almaty' else 'Europe/Moscow' end tz
    from kam.activity a join kam.client c on c.id = a.client_id
   where c.demo
), n as (
  select t.*, ((date_trunc('day', old_at at time zone tz)
           + make_interval(hours => 10 + (extract(epoch from old_at)::bigint % 7)::int,
                           mins => case when extract(epoch from old_at)::bigint % 2 = 0 then 0 else 30 end)) at time zone tz) new_at
    from t where extract(hour from old_at at time zone tz) not between 9 and 18
), ev as (
  update kam.campaign_event e set at = n.new_at,
         payload = case when e.payload ? 'at' then jsonb_set(e.payload, '{at}', to_jsonb(to_char(n.new_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) else e.payload end
    from n where e.client_id = n.client_id and e.campaign_id = n.campaign_id and e.kind = 'ACTIVITY_DONE' and e.at = n.old_at
  returning 1
)
update kam.activity a
   set at = n.new_at,
       done_at = case when a.done_at = n.old_at then n.new_at else a.done_at end,
       created_at = case when a.created_at = n.old_at then n.new_at else a.created_at end
  from n where a.client_id = n.client_id and a.id = n.id;
