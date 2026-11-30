-- Демо-компании, наполненные для показа из платформы в v0.7.0, получили стандартные маршруты с шагами вымышленных
-- национального руководителя и финансового контролёра: показ останавливался после руководителя КАМ. Переводим только
-- заводские маршруты — совпадающие с генератором v0.7.0 по описанию, всем шагам (исполнители, условия, сроки) и допускам.
-- Маршрут, изменённый администратором хотя бы в одной настройке, остаётся как есть. DEMO не трогаем: у её вымышленных
-- сотрудников есть вход по паролю.

update kam.route_template t
   set description = 'Руководитель КАМ → финансовый директор при инвестициях от 10 млн ₽.',
       steps = jsonb_build_array(t.steps->0, t.steps->2),
       revision = t.revision + 1, updated_at = now()
  from kam.client c, kam.business_role cfo
 where c.id = t.client_id and c.demo and c.code <> 'DEMO' and not t.archived and not t.is_default
   and t.name = 'Годовые условия'
   and t.description = 'Руководитель КАМ → национальный руководитель → финансовый директор при инвестициях от 10 млн ₽.'
   and t.tolerance_investment_pct = 2 and t.tolerance_turnover_pct = 5
   and cfo.client_id = t.client_id and cfo.name = 'Финансовый директор' and cfo.id::text = t.steps->2->'assignee'->>'role_id'
   and t.steps = jsonb_build_array(
     jsonb_build_object('title', 'Руководитель КАМ', 'assignee', jsonb_build_object('kind', 'MANAGER', 'level', 1), 'conditions', '[]'::jsonb, 'deadline_days', 3),
     jsonb_build_object('title', 'Национальный руководитель', 'assignee', jsonb_build_object('kind', 'MANAGER', 'level', 2), 'conditions', '[]'::jsonb, 'deadline_days', 3),
     jsonb_build_object('title', 'Финансовый директор', 'assignee', jsonb_build_object('kind', 'ROLE', 'role_id', cfo.id, 'scoped', false),
       'conditions', jsonb_build_array(jsonb_build_object('kind', 'INVESTMENT_GTE', 'amount', 10000000)), 'deadline_days', 5));

update kam.route_template t
   set description = 'Руководитель КАМ → финансовый директор при инвестициях от 250 тыс. ₽.',
       steps = jsonb_build_array(t.steps->0, jsonb_build_object(
         'title', 'Финансовый директор',
         'assignee', jsonb_build_object('kind', 'ROLE', 'role_id', cfo.id, 'scoped', false),
         'conditions', jsonb_build_array(jsonb_build_object('kind', 'INVESTMENT_GTE', 'amount', 250000)),
         'deadline_days', 3)),
       revision = t.revision + 1, updated_at = now()
  from kam.client c, kam.business_role ctl, kam.business_role cfo
 where c.id = t.client_id and c.demo and c.code <> 'DEMO' and not t.archived and not t.is_default
   and t.name = 'Разовая акция'
   and t.description = 'Руководитель КАМ → финансовый контролёр при инвестициях от 250 тыс. ₽.'
   and t.tolerance_investment_pct = 0 and t.tolerance_turnover_pct = 0
   and ctl.client_id = t.client_id and ctl.name = 'Финансовый контролёр' and ctl.id::text = t.steps->1->'assignee'->>'role_id'
   and cfo.client_id = t.client_id and cfo.name = 'Финансовый директор' and not cfo.archived
   and t.steps = jsonb_build_array(
     jsonb_build_object('title', 'Руководитель КАМ', 'assignee', jsonb_build_object('kind', 'MANAGER', 'level', 1), 'conditions', '[]'::jsonb, 'deadline_days', 2),
     jsonb_build_object('title', 'Финансовый контролёр', 'assignee', jsonb_build_object('kind', 'ROLE', 'role_id', ctl.id, 'scoped', false),
       'conditions', jsonb_build_array(jsonb_build_object('kind', 'INVESTMENT_GTE', 'amount', 250000)), 'deadline_days', 3));
