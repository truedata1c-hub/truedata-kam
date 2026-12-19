# Отдельная установка OMNI Digital (европейский сервер)

Решения Сергея: 14.12.2026 — компании бренда OMNI Digital (Софарма — Казахстан и Украина) работают на отдельной установке вне России, со своей базой и файлами, на сервере разработки рядом с платформой; 19.12.2026 — сервер `2.29.200.221`, адрес модуля `kam.omni-digital.tech`, компания Софармы заводится заново (данные с российского сервера не переносятся). TrueData (`kam.demo.truedata.tech`) остаётся на сервере Timeweb `185.39.206.103`: персональные данные сотрудников российских клиентов хранятся в России.

Код и версии у установок общие: один выпуск уходит на обе. Различаются только `.env` на сервере, адрес и бренд.

| | TrueData | OMNI Digital |
| --- | --- | --- |
| Адрес модуля | `kam.demo.truedata.tech` | `kam.omni-digital.tech` |
| Платформа (`FRAME_ANCESTORS`) | `app.truedata.tech` | `app.omni-digital.tech` |
| Сервер | Timeweb, `185.39.206.103`, Traefik Coolify | `2.29.200.221`, свой Traefik (`deploy/traefik`) или прокси разработки |
| Окружение GitHub | `stand` | `stand-omni` |
| Бренд | TrueData | только OMNI Digital |
| Часовой пояс модуля | `Europe/Moscow` | `Asia/Almaty` (пока общий на установку) |
| DNS | общая запись `*.demo.truedata.tech` | A-записи `app`, `kam`, `mdm` → `2.29.200.221` в зоне `omni-digital.tech` (SpaceWeb), заведены 19.12.2026 |

Старый адрес `kam.demo.omni-digital.tech` пока ведёт на сервер TrueData; его убираем после запуска нового (раздел 5).

## 1. Ключ и секреты (делает Сергей)

Прямого SSH у агента нет — сервер настраивается задачами GitHub Actions. Ключ один на модуль переговоров и MDM.

На Mac:

```sh
ssh-keygen -q -t ed25519 -N "" -C omni-deploy -f ~/.ssh/omni_deploy
ssh-keyscan -t ed25519 2.29.200.221 > ~/.ssh/omni_known_hosts
cat ~/.ssh/omni_deploy.pub      # открытая часть — разработке, в /root/.ssh/authorized_keys сервера
```

GitHub → репозиторий → Settings → Environments → `stand-omni`, секреты:

| Секрет | Значение |
| --- | --- |
| `VPS_HOST` | `2.29.200.221` |
| `VPS_SSH_KEY` | `pbcopy < ~/.ssh/omni_deploy` |
| `VPS_KNOWN_HOSTS` | `pbcopy < ~/.ssh/omni_known_hosts` |

## 2. Подготовка сервера (агент)

Workflow `omni-server` запускается веткой `ops/omni-run/<шаг>`:

1. `ops/omni-run/inspect` — ОС, Docker, кто слушает 80/443, контейнеры.
2. `ops/omni-run/install` — Docker; Traefik, если 80/443 свободны и нет сети `coolify`; `install.sh` с `KAM_BRAND=omni`, `KAM_HOST=kam.omni-digital.tech`, `FRAME_ANCESTORS=https://app.omni-digital.tech`, `APP_TIMEZONE=Asia/Almaty`. Если 80/443 заняты прокси разработки — шаг останавливается: модуль подключается к их прокси (сеть, входы и выпуск сертификатов — как в `deploy/compose.yaml`).
3. `ops/omni-run/release-<версия>` — первый выпуск; дальше версии уходят задачей `deploy-omni` вместе с выпуском TrueData.
4. `ops/omni-run/admin-<почта>` — первый администратор TrueData. Временный пароль кладётся в `/root/kam-first-admin.txt`, в журнал GitHub не попадает; прочитать: `ssh -i ~/.ssh/omni_deploy root@2.29.200.221 cat /root/kam-first-admin.txt`.

`install.sh` создаёт `/opt/truedata/kam/.env` со своим паролем базы и ключами; секреты TrueData на новый сервер не копируются. Позже в `.env` по [`docs/OPERATIONS.md`](../docs/OPERATIONS.md) §2: `SETTINGS_KEY`, `SSO_PUBLIC_KEY` и `SSO_ISSUER` платформы, `CONTRACT_*`.

## 3. Компании

Демо-набор `DEMO` здесь не загружается: это компания бренда TrueData. Компания Софармы заводится заново в разделе «Компании» с брендом OMNI Digital, английским языком и тенге; компания бренда TrueData на этой установке не откроется.

## 4. Проверка

`https://kam.omni-digital.tech/healthz` отвечает текущей версией с действующим сертификатом (Traefik выпускает его при первом обращении); логотип и название — OMNI Digital; вход работает.

## 5. После запуска

- Запись `kam.demo.omni-digital.tech` в SpaceWeb — удалить или перенаправить на новый адрес.
- В `/opt/truedata/kam/.env` на `185.39.206.103` (сначала `cp .env .env.before-omni`) убрать `KAM_OMNI_HOST`, `APP_URL_OMNI`, `KAM_HOST_RULE`, из `FRAME_ANCESTORS` — адрес DataTrade; затем `docker compose --env-file .env -f compose.yaml up -d`.
- Резервные копии лежат на том же сервере (`/srv/truedata-kam/backups`); копию вне сервера настроить у провайдера.
- Часовой пояс сейчас общий на установку; для Казахстана (UTC+5) и Украины (UTC+2) в одной установке нужен часовой пояс компании — задача в модуле.
