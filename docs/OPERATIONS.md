# PharmaCheck · Переговоры — инструкция по эксплуатации

Для того, кто отвечает за сервер. Первоначальная установка стенда описана в [`deploy/README.md`](../deploy/README.md); здесь — как модуль работает, обновляется, резервируется и восстанавливается.

## 1. Из чего состоит

Docker Compose project `truedata-kam` в каталоге `/opt/truedata/kam`:

| Сервис | Что делает |
| --- | --- |
| `db` | PostgreSQL 16, схема `kam`. Данные — `${KAM_DATA_DIR}/pgdata` |
| `api` | Модуль (Node.js): API, интерфейс, сквозной вход, очередь писем, напоминания, ежечасная очистка служебных таблиц. Файлы документов — `${KAM_DATA_DIR}/files` |
| `backup` | Ежедневные резервные копии в `${KAM_DATA_DIR}/backups` |

`KAM_DATA_DIR` на стенде — `/srv/truedata-mdm/kam` (диск данных MDM). Маршрут и сертификат выдаёт Traefik сервера (сеть `coolify`). Секреты — только в `/opt/truedata/kam/.env`, в Git их нет.

Проверка состояния: `https://<адрес>/healthz` → `{"ok":true,"version":"v0.5.0"}`.

## 2. Переменные `.env`

| Переменная | Назначение |
| --- | --- |
| `POSTGRES_PASSWORD` | Пароль базы |
| `KAM_HOST`, `APP_URL` | Адрес модуля; `APP_URL` — для ссылок в письмах |
| `CONTRACT_IMPORT_URL` | Адрес мастера импорта договора основной системы с подстановками `{campaign}` и `{client}` (ТЗ §6.5). Без него передача выключена целиком: кнопки «Передать в договоры» нет, API мастера отвечает 404. API для мастера — [CONTRACT_HANDOFF.md](CONTRACT_HANDOFF.md) |
| `CONTRACT_API_AUDIENCE`, `CONTRACT_URL_ORIGINS` | Адресат (`aud`) токенов сервера основной системы для API мастера, по умолчанию `pharmacheck-kam-contracts` — должен отличаться от `SSO_AUDIENCE`. Дополнительные адреса `https://…` для ссылок на договор, если они не совпадают с адресом мастера |
| `KAM_OMNI_HOST`, `APP_URL_OMNI`, `KAM_HOST_RULE` | Адрес бренда OMNI Digital (§13.3.1): адреса через запятую, адрес для ссылок в письмах компаний этого бренда и правило маршрутизации Traefik для обоих адресов, например ``Host(`kam.demo.truedata.tech`) \|\| Host(`<адрес OMNI>`)``. DNS и сертификат второго адреса настраиваются на сервере; адрес платформы OMNI Digital добавляется в `FRAME_ANCESTORS` |
| `KAM_DATA_DIR` | Каталог данных: `pgdata`, `files`, `backups` |
| `SSO_PUBLIC_KEY`, `SSO_ISSUER`, `SSO_AUDIENCE` | Сквозной вход из платформы (открытый ключ Ed25519, издатель и адресат токена) |
| `FRAME_ANCESTORS` | Адреса платформы, которым разрешено встраивать модуль |
| `DEMO_PLATFORM`, `SSO_DEMO_PRIVATE_KEY`, `DEMO_PLATFORM_PASSWORD` | Страница-имитация платформы `/demo-platform` — инструмент разработчика. Включается только `DEMO_PLATFORM=on` |
| `KAM_DEMO_PASSWORD` | Пароль вымышленных сотрудников DEMO при первой загрузке набора. Выпуск новой версии демо-данные не меняет: их наполняет и сбрасывает администратор TrueData в разделе «Компании» |
| `BACKUP_AT`, `BACKUP_KEEP_DAYS` | Время ежедневной копии (по Москве, по умолчанию `03:15`) и срок хранения дампов (14 дней) |
| `SETTINGS_KEY` | Ключ шифрования секретов клиента (пароль SMTP): `openssl rand -base64 32`. Хранить только в `.env`; без него пароль SMTP хранится открытым текстом. При смене ключа администратору нужно заново ввести пароль SMTP |
| `APP_TIMEZONE` | Часовой пояс модуля для «сегодня», сроков, просрочек и замещений (по умолчанию `Europe/Moscow`) |

После правки `.env`: `cd /opt/truedata/kam && docker compose --env-file .env up -d`.

## 3. Обновление и откат

Выпуск — из GitHub: ветка `release/vX.Y.Z` (или тег `vX.Y.Z`, или ручной запуск workflow `deploy`). Workflow прогоняет тесты, собирает образ, передаёт его на сервер, и `kam-deploy`:

1. проверяет свободное место и каталог данных;
2. берёт `compose.yaml` из того же образа (код и конфигурация не расходятся);
3. поднимает новую версию и ждёт `healthy`;
4. если версия не поднялась — возвращает прежний образ и прежний `compose.yaml`.

Миграции базы применяются при старте `api`. После отката кода ограничение единственного КАМа за сетью продолжает действовать в базе.

Перед выпуском с миграцией `006_network_assignment_period.sql` проверьте пересечения за все даты, включая завершённые периоды.

```sql
select c.code, n.name, u.display_name as kam_1, v.display_name as kam_2,
       a.valid * b.valid as overlap
  from kam.kam_assignment a join kam.kam_assignment b
    on a.client_id=b.client_id and a.network_id=b.network_id and a.id<b.id and a.valid && b.valid
  join kam.client c on c.id=a.client_id
  join kam.network n on (n.client_id,n.id)=(a.client_id,a.network_id)
  join kam.app_user u on u.id=a.user_id join kam.app_user v on v.id=b.user_id;
```

Для каждой найденной пары согласуйте с администратором дату передачи сети и скорректируйте периоды. Миграция устанавливает ограничение после устранения всех пересечений.

Ручной откат на конкретную версию: перезапустить workflow `deploy` для нужной ветки `release/…`.

### Обновление до v0.8.0 (ядро настраиваемой модели предложения, 11.12.2026)

Миграция `026_offer_model_core.sql` только добавляет: таблицу `kam.sku`, колонки ячейки версии (`sku_id`, `condition_kind`, `qty`, `price`, `invest_pct`, `volume_input`, `invest_input`) и `campaign.offer_profile`. Существующие ячейки и суммы не переписываются; первичный ключ ячейки заменён уникальным индексом `offer_version_cell_uq` (позиция без SKU — уровень бренда). Сверка до и после выкладки — числа должны совпасть:

```sql
select count(*), sum(investment), sum(turnover),
       (select count(*) from kam.offer_version), (select sum(total_investment) from kam.offer_version)
  from kam.offer_version_cell;
```

### Обновление до v0.7.39 (правила согласования 10.12.2026)

С v0.7.39 один человек решает только один шаг раунда, а маршрут при отправке не ставит одного человека в два шага. Раунды, отправленные раньше, зафиксированы со старыми исполнителями: если в таком раунде единственный исполнитель ждущего шага уже согласовал другой шаг этого раунда (или стоит единственным исполнителем двух нерешённых шагов), после обновления этот шаг решить будет некому. **До выпуска** найдите такие раунды:

```sql
-- Идущие раунды, где ждущий шаг (ACTIVE/WAITING) достаётся тому, кто уже согласовал шаг этого раунда,
-- или где один человек — единственный кандидат двух ещё не решённых шагов.
select c.code, k.number, k.title campaign, a.round, s.position, s.title step, s.status,
       (select string_agg(u.display_name, ', ') from kam.employee_profile u where u.client_id = s.client_id and u.id = any(s.candidates)) candidates
  from kam.approval a
  join kam.approval_step s on s.client_id = a.client_id and s.approval_id = a.id and s.status in ('ACTIVE','WAITING')
  join kam.campaign k on k.client_id = a.client_id and k.id = a.campaign_id
  join kam.client c on c.id = a.client_id
 where a.status = 'IN_PROGRESS'
   and (exists (select 1 from kam.approval_step d where d.client_id = s.client_id and d.approval_id = s.approval_id
                 and d.status = 'APPROVED' and d.decided_by = any(s.candidates) and cardinality(s.candidates) = 1)
     or exists (select 1 from kam.approval_step e where e.client_id = s.client_id and e.approval_id = s.approval_id
                 and e.position < s.position and e.status in ('ACTIVE','WAITING') and cardinality(e.candidates) = 1
                 and cardinality(s.candidates) = 1 and e.candidates = s.candidates))
 order by c.code, k.number, s.position;
```

Если запрос что-то вернул: администратор компании в «Замещениях» назначает исполнителю такого шага заместителя на сегодня — сотрудника, который в этом раунде ещё не решал; заместитель решает шаг. Либо раунд можно оставить: ответственный КАМ отменит кампанию или, после возврата, отправит новую версию по новому маршруту. На свежих демо-данных запрос пуст (проверено 10.12.2026).

### Обновление с v0.7.0 до v0.7.1

- **Коды компаний.** Миграция `012` приводит коды к верхнему регистру, `015` создаёт уникальность без учёта регистра. Если на стенде есть коды, различающиеся только регистром, миграция `012` до любых изменений остановит выпуск с их списком, и вернётся прежняя версия. Проверка заранее:

  ```sql
  select upper(code), string_agg(code, ', ') from kam.client group by upper(code) having count(*) > 1;
  ```

  После выпуска убедитесь, что индекс есть: `select 1 from pg_indexes where indexname = 'client_code_upper_key';`.
- **Маршруты демо-компаний показа.** Миграция `014` переводит на путь «руководитель КАМ → финансовый директор» только заводские маршруты v0.7.0 (совпадающие по описанию, шагам, исполнителям, условиям, срокам и допускам). Маршрут, изменённый администратором, не меняется.
- **Согласования, начатые до обновления, завершите до выпуска.** Маршрут фиксируется при отправке, поэтому в демо-компании показа раунд, где руководитель КАМ уже подписал, ждёт вымышленного национального руководителя. В v0.7.0 это сотрудник DEMO, а миграция `015` отключает его членство в других демо-компаниях: после обновления его нельзя выбрать в «Замещениях», и даже назначенный заранее заместитель подписать уже не сможет. Поэтому **до выпуска** найдите такие раунды:

  ```sql
  select c.code, k.number, k.title, s.title as step, s.status
    from kam.approval_step s
    join kam.client c on c.id = s.client_id
    join kam.campaign k on k.client_id = s.client_id and k.id = s.campaign_id
   where c.demo and c.code <> 'DEMO' and s.status in ('ACTIVE', 'WAITING')
     and exists (select 1 from kam.app_user u join kam.membership d on d.user_id = u.id
                   join kam.client dc on dc.id = d.client_id and dc.code = 'DEMO'
                  where u.id = any(s.candidates) and u.email like '%@demo.truedata.tech');
  ```

  Для каждого раунда администратор демо-компании в «Замещениях» назначает заместителем национального руководителя на сегодня сотрудника, который в этом раунде ещё не решал шагов (например, администратора демо-компании). Руководитель КАМ, уже согласовавший свой шаг, заместителем не подходит: с 10.12.2026 один человек решает только один шаг раунда. Заместитель решает шаг, затем решает финансовый директор, если шаг входит в маршрут, — история решений сохраняется. Если раунд не нужен, его можно отменить вместе с кампанией. После этого выпускайте v0.7.1. Новые раунды идут по обновлённому маршруту.
- **Вымышленные сотрудники DEMO в других демо-компаниях** отключаются миграцией `015`. Такую демо-компанию сбросьте и наполните заново: у неё появятся свои вымышленные сотрудники. Сама DEMO наполняется как прежде.


## 4. Резервные копии

Служба `backup` каждую ночь:

- снимает дамп базы `pg_dump -Fc` в `backups/db/kam-ГГГГММДД-ЧЧММСС.dump` и сразу проверяет, что он читается (`pg_restore -l`);
- дополняет зеркало файлов документов `backups/files` (файлы хранятся по SHA-256 и не меняются, поэтому копируются только новые);
- удаляет дампы старше `BACKUP_KEEP_DAYS`;
- пишет итог в `backups/status.json`.

Администратор клиента видит состояние в «Настройки переговоров → Настройки → Резервные копии»: время и размер последней копии, предупреждение, если копии старше суток или последняя попытка не удалась.

Копия вне расписания:

```sh
cd /opt/truedata/kam
docker compose --env-file .env exec backup touch /backups/.now   # копия начнётся в течение минуты
docker compose --env-file .env logs --tail 20 backup
```

Копии лежат на том же сервере. Для защиты от потери сервера каталог `backups` нужно регулярно забирать на другое хранилище (например, `rsync` по расписанию на резервный сервер или в объектное хранилище).

## 5. Восстановление

Проверено на копии демо-набора: восстановленная база совпала с исходной по числу кампаний, ячеек разбивки, шагов согласования, уведомлений и документов; зеркало файлов — побайтно.

```sh
cd /opt/truedata/kam
DUMP=/srv/truedata-mdm/kam/backups/db/kam-20261118-031500.dump    # нужный дамп

# 1. Остановить модуль (база остаётся работать)
docker compose --env-file .env stop api

# 2. Восстановить базу целиком одной транзакцией: при ошибке ничего не меняется
docker compose --env-file .env exec -T db pg_restore -U kam -d kam --clean --if-exists --single-transaction --no-owner < "$DUMP"

# 3. Вернуть файлы документов, если каталог files потерян или повреждён
rsync -a /srv/truedata-mdm/kam/backups/files/ /srv/truedata-mdm/kam/files/
chown -R 1000:1000 /srv/truedata-mdm/kam/files

# 4. Запустить модуль и проверить
docker compose --env-file .env start api
curl -s https://kam.demo.truedata.tech/healthz
```

Если сервер потерян полностью: установить стенд по `deploy/README.md`, перенести `.env` и каталог `backups`, выполнить шаги 2–4. Восстановление на другой базе для проверки копии: `createdb kam_check && pg_restore --no-owner -d kam_check "$DUMP"`.

## 6. Почта

Письма отправляет `api` через SMTP клиента, который администратор подключает в «Настройки → Почтовый канал». Пока сервер не подключён, письма копятся в очереди со статусом «канал не настроен»; после подключения уходят в течение минуты. Ошибка отправки — повтор через 1, 2, 4, 8 и 16 минут, затем «не доставлено» с ручным повтором в журнале писем. Пароль SMTP хранится в базе клиента и в интерфейс не возвращается.

С сервера должен быть открыт исходящий доступ к SMTP клиента (порт 587 или 465).

## 7. Журналы и диагностика

```sh
cd /opt/truedata/kam
docker compose --env-file .env ps
docker compose --env-file .env logs --tail 100 api      # запросы, ошибки, очередь писем, напоминания
docker compose --env-file .env logs --tail 50 backup
```

Каждая ошибка API возвращает `request_id`; по нему ищется строка в журнале `api`. Действия пользователей — в «Журнале изменений» модуля (неизменяемый).

## 8. Обслуживание стенда

- Демо-данные наполняет, сбрасывает и сдвигает к сегодняшнему дню администратор TrueData: «TrueData → Компании» → карточка демо-компании → «Демо-данные». Команда `seed-demo --reset` полностью пересоздаёт DEMO вместе с сотрудниками — только для разработки.
- Администратор TrueData (раздел «Компании», ТЗ §13.2): `docker compose --env-file .env exec api node dist/src/cli.js platform-admin <email> on` (`off` — снять). Учётная запись должна существовать: либо вход из платформы, либо `create-user`.
- Заблокировать пользователя: `docker compose --env-file .env exec api node dist/src/cli.js disable-user <email>`; сменить пароль: `docker compose --env-file .env exec -e KAM_PASSWORD='<пароль>' api node dist/src/cli.js set-password <email>`.
- Новую компанию и её первого администратора заводит администратор TrueData в разделе «Компании» (см. [ADMIN.md](ADMIN.md), раздел 0). Команды `create-client` и `grant-admin` остаются для аварийных случаев.
- Место на диске: база демо — единицы мегабайт; дамп ~0,3 МБ; файлы документов — по объёму загрузок (до 50 МБ на файл).

## Очистка служебных таблиц

Модуль раз в час удаляет: истёкшие сессии (через сутки), ключи повтора команд (через 30 дней), попытки входа и использованные токены сквозного входа (через сутки), прочитанные уведомления (через 180 дней) и непрочитанные (через год), завершённые письма — отправленные, недоставленные и устаревшие (через 180 дней). Журнал изменений, история кампаний, версии и документы не удаляются никогда. Сроки — в `src/housekeeping.ts`.
