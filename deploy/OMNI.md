# Отдельная установка OMNI Digital

Решение 14.12.2026 (Сергей): компании бренда OMNI Digital (Софарма — Казахстан и Украина) работают на отдельной установке вне России, со своей базой и файлами. Разработка поднимает сервер для клиентов из СНГ, Украины и Европы; модуль ставится на этот же сервер, рядом с платформой. Перенос начинается, когда сервер готов. TrueData (`kam.demo.truedata.tech`) остаётся на сервере Timeweb `185.39.206.103`: персональные данные сотрудников российских клиентов хранятся в России.

Код и версии у установок общие: один выпуск уходит на обе. Различаются только `.env` на сервере, адрес и бренд.

| | TrueData | OMNI Digital |
| --- | --- | --- |
| Адрес | `kam.demo.truedata.tech` | `kam.demo.omni-digital.tech` |
| Сервер | Timeweb, `185.39.206.103`, Traefik Coolify | новый VPS вне России, свой Traefik (`deploy/traefik`) |
| Окружение GitHub | `stand` | `stand-omni` |
| Бренд | TrueData (и OMNI до переключения) | только OMNI Digital |
| Часовой пояс модуля | `Europe/Moscow` | `Asia/Almaty` (пока часовой пояс общий на установку) |
| DNS | общая запись `*.demo.truedata.tech` | запись `kam.demo` в зоне `omni-digital.tech` (SpaceWeb) |

## 0. Что нужно до начала

- Сервер для клиентов СНГ, Украины и Европы, который поднимает разработка. Модулю на нём нужно 2 vCPU, 4 ГБ памяти и 40 ГБ диска сверх нужд платформы; Ubuntu 24.04, Docker, порты 22, 80, 443. Если на сервере уже есть свой Traefik или другой обратный прокси — шаг с `deploy/traefik` заменяется подключением модуля к нему (сеть, входы и имя выпуска сертификатов — как в `deploy/compose.yaml`).
- Адрес DataTrade, из которой открывается модуль, — для `FRAME_ANCESTORS`.
- Почта для уведомлений Let's Encrypt.
- Доступ к панели SpaceWeb (зона `omni-digital.tech`) и к настройкам репозитория в GitHub.

## 1. За сутки: короткий TTL

В SpaceWeb у записи `kam.demo` (A, сейчас `185.39.206.103`) поставить TTL 300 секунд. Значение пока не менять.

## 2. Сервер

От root на новом сервере:

```sh
apt-get update && apt-get install -y docker.io docker-compose-v2 git openssl
git clone https://github.com/truedata1c-hub/truedata-kam.git /root/kam-src

# Traefik — вместо Coolify на сервере TrueData
install -d /opt/truedata/traefik && cp /root/kam-src/deploy/traefik/compose.yaml /opt/truedata/traefik/
cd /opt/truedata/traefik && ACME_EMAIL=<почта> docker compose up -d
```

## 3. Ключ выпусков и подготовка каталога

На Mac (ключ отдельный от ключа TrueData):

```sh
ssh-keygen -q -t ed25519 -N "" -C kam-deploy-omni -f ~/.ssh/omni_kam_deploy
ssh root@<IP> "KAM_BRAND=omni KAM_HOST=kam.demo.omni-digital.tech FRAME_ANCESTORS=https://<адрес DataTrade> APP_TIMEZONE=Asia/Almaty /root/kam-src/deploy/server/install.sh '$(cat ~/.ssh/omni_kam_deploy.pub)'"
ssh-keyscan -t ed25519 <IP> 2>/dev/null > ~/.ssh/omni_kam_known_hosts
```

`install.sh` создаёт `/opt/truedata/kam/.env` со своим паролем базы и ключами. Для бренда `omni` в нём сразу `KAM_OMNI_HOST`, `APP_URL`, `APP_URL_OMNI` и `APP_TIMEZONE`. Секреты TrueData на новый сервер не копируются.

Остальное в `.env` по [`docs/OPERATIONS.md`](../docs/OPERATIONS.md) §2:
- `SETTINGS_KEY` (`openssl rand -base64 32`) — пароль почты хранится зашифрованным;
- `SSO_PUBLIC_KEY`, `SSO_ISSUER` — ключ и издатель DataTrade, когда платформа будет готова выпускать токены;
- `CONTRACT_*` — мастер «Договоров».

## 4. GitHub

Репозиторий → Settings → Environments → новое окружение `stand-omni`, три секрета:

| Секрет | Значение |
| --- | --- |
| `VPS_HOST` | IP нового сервера |
| `VPS_SSH_KEY` | `pbcopy < ~/.ssh/omni_kam_deploy` |
| `VPS_KNOWN_HOSTS` | `pbcopy < ~/.ssh/omni_kam_known_hosts` |

Settings → Secrets and variables → Actions → Variables: `KAM_OMNI_DEPLOY` = `on`.

Первый выпуск — ручной запуск workflow `deploy` с текущей версией (например `v0.8.10`). Задача `deploy-omni` выпускает ту же версию на новый сервер и проверяет её по IP из секрета, не дожидаясь DNS.

## 5. Первый администратор и компании

```sh
ssh root@<IP>
cd /opt/truedata/kam
dc() { docker compose --env-file .env -f compose.yaml "$@"; }
# Пароль вводит сам владелец учётной записи: read -s не оставляет его в истории команд.
read -rs -p 'Пароль: ' P && dc exec -e KAM_PASSWORD="$P" api node dist/src/cli.js create-user <почта> <Имя Фамилия>; unset P
dc exec api node dist/src/cli.js platform-admin <почта> on
```

Демо-набор `DEMO` здесь не загружается: это компания бренда TrueData. Демо-компания Софармы и рабочие компании создаются в разделе «Компании» с брендом OMNI Digital. Компания бренда TrueData на этой установке не откроется.

**Данные со старого сервера не переносятся** — начинаем с чистой установки. Перед переключением проверить, нет ли на сервере TrueData компаний бренда OMNI с данными, которые жалко потерять:

```sh
ssh root@185.39.206.103 "cd /opt/truedata/kam && docker compose --env-file .env -f compose.yaml exec -T db psql -U kam -d kam -c \"select code, name, demo, created_at from kam.client where brand='OMNI' order by created_at\""
```

Если такие есть — перенос отдельной задачей (выгрузка базы целиком, восстановление на новом сервере, удаление компаний TrueData). Без проверки не переключать.

## 6. Переключение

1. Проверка до переключения, по IP: `curl -k --resolve kam.demo.omni-digital.tech:443:<IP> https://kam.demo.omni-digital.tech/healthz` — версия совпадает с текущей.
2. SpaceWeb: запись `kam.demo` в зоне `omni-digital.tech` → новый IP.
3. Через 5–10 минут: `https://kam.demo.omni-digital.tech/healthz` отвечает с действующим сертификатом (Traefik выпускает его при первом обращении), логотип и название — OMNI Digital, вход работает.

## 7. Сервер TrueData после переключения

В `/opt/truedata/kam/.env` на `185.39.206.103` сначала сохранить копию (`cp .env .env.before-omni`), затем убрать адрес OMNI:
- удалить строки `KAM_OMNI_HOST`, `APP_URL_OMNI`, `KAM_HOST_RULE`;
- из `FRAME_ANCESTORS` убрать адрес DataTrade;
- затем `docker compose --env-file .env -f compose.yaml up -d`.

После этого `kam.demo.truedata.tech` обслуживает только TrueData, а запросы к адресу OMNI на этот сервер больше не приходят.

## 8. Откат

До шага 7 откат — вернуть в SpaceWeb прежнее значение `kam.demo` (`185.39.206.103`). Старый сервер всё ещё обслуживает адрес OMNI.

После шага 7 — ещё и вернуть `.env` из `.env.before-omni` и выполнить `docker compose --env-file .env -f compose.yaml up -d`.

## Что дальше

- Часовой пояс сейчас общий на установку. Для Казахстана (UTC+5) и Украины (UTC+2) в одной установке нужен часовой пояс компании — задача в модуле.
- MDM для OMNI (`mdm-app.demo.omni-digital.tech`) — проверить, где стоит. Если в России, а Софарма будет работать с MDM, его тоже придётся переносить.
- Резервные копии лежат на том же сервере (`/srv/truedata-kam/backups`); копию вне сервера настроить у провайдера.
