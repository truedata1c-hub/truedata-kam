-- Призывы «Нужно ваше решение», напоминания и просрочки по шагам, которые уже не ждут решения
-- (отозвано, решено, отменено, отправлено заново), отмечаются прочитанными. Дальше это делает код (§8.1).
update kam.notification n set read_at = now()
 where n.read_at is null and n.campaign_id is not null
   and n.kind in ('STEP_ASSIGNED', 'STEP_REMINDER', 'STEP_OVERDUE')
   and not exists (
     select 1 from kam.approval_step s join kam.approval a on a.client_id = s.client_id and a.id = s.approval_id
      where s.client_id = n.client_id and s.campaign_id = n.campaign_id and s.status = 'ACTIVE' and a.status = 'IN_PROGRESS'
        and s.activated_at <= n.created_at);
