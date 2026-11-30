-- Демо-компании, наполненные для показа из платформы в v0.7.0, получили стандартные маршруты с шагами вымышленных
-- национального руководителя и финансового контролёра: показ останавливался после руководителя КАМ. Переводим только
-- неизменённые стандартные маршруты (описание и шаги как у генератора) на путь «руководитель КАМ → финансовый директор».
-- DEMO не трогаем: у её вымышленных сотрудников есть вход по паролю.
with titles as (
  select t.client_id, t.id, (select string_agg(s->>'title', '|' order by n) from jsonb_array_elements(t.steps) with ordinality e(s, n)) titles
    from kam.route_template t join kam.client c on c.id = t.client_id
   where c.demo and c.code <> 'DEMO' and not t.archived
)
update kam.route_template t
   set description = 'Руководитель КАМ → финансовый директор при инвестициях от 10 млн ₽.',
       steps = (select jsonb_agg(s order by n) from jsonb_array_elements(t.steps) with ordinality e(s, n) where s->>'title' <> 'Национальный руководитель'),
       revision = t.revision + 1, updated_at = now()
  from titles x
 where x.client_id = t.client_id and x.id = t.id and t.name = 'Годовые условия'
   and t.description = 'Руководитель КАМ → национальный руководитель → финансовый директор при инвестициях от 10 млн ₽.'
   and x.titles = 'Руководитель КАМ|Национальный руководитель|Финансовый директор';

with titles as (
  select t.client_id, t.id, (select string_agg(s->>'title', '|' order by n) from jsonb_array_elements(t.steps) with ordinality e(s, n)) titles
    from kam.route_template t join kam.client c on c.id = t.client_id
   where c.demo and c.code <> 'DEMO' and not t.archived
)
update kam.route_template t
   set description = 'Руководитель КАМ → финансовый директор при инвестициях от 250 тыс. ₽.',
       steps = jsonb_build_array(t.steps->0, jsonb_build_object(
         'title', 'Финансовый директор',
         'assignee', jsonb_build_object('kind', 'ROLE', 'role_id', r.id, 'scoped', false),
         'conditions', jsonb_build_array(jsonb_build_object('kind', 'INVESTMENT_GTE', 'amount', 250000)),
         'deadline_days', 3)),
       revision = t.revision + 1, updated_at = now()
  from titles x, kam.business_role r
 where x.client_id = t.client_id and x.id = t.id and t.name = 'Разовая акция'
   and t.description = 'Руководитель КАМ → финансовый контролёр при инвестициях от 250 тыс. ₽.'
   and x.titles = 'Руководитель КАМ|Финансовый контролёр'
   and r.client_id = t.client_id and r.name = 'Финансовый директор' and not r.archived;
