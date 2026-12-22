# Запуск Pult в контейнерах

Инструкция рассчитана на чистую машину с Docker. Устные пояснения не нужны: все команды выполняются из корня репозитория.

## Что нужно

- Docker Engine 24+ с плагином Compose v2 (`docker compose version`), на Windows — Docker Desktop.
- Git и свободные порты 8000 и 8080 на 127.0.0.1.
- Для проверки — `curl` и `bash` (на Windows — Git Bash).

## Переменные окружения

Реальные значения хранятся в `deploy/.env`. Файл в `.gitignore`, в репозиторий и в образы он не попадает. Шаблон — `deploy/.env.example`.

| Переменная | Обязательна | Значение по умолчанию | Назначение |
|---|---|---|---|
| `POSTGRES_PASSWORD` | да | нет, без неё compose не стартует | пароль базы; из него собирается `DATABASE_URL` для API |
| `POSTGRES_DB` | нет | `pult` | имя базы |
| `POSTGRES_USER` | нет | `pult` | пользователь базы |
| `API_PORT` | нет | `8000` | порт API на 127.0.0.1 |
| `WEB_PORT` | нет | `8080` | порт интерфейса на 127.0.0.1 |
| `PROMETHEUS_PORT` | нет | `9090` | порт Prometheus, профиль `monitoring` |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | нет | пусто | уведомления о сбоях в Telegram |
| `BACKEND_IMAGE`, `FRONTEND_IMAGE` | нет | локальная сборка | готовые образы из реестра вместо сборки |

## Запуск

```bash
git clone https://github.com/Howksss/pult.git
cd pult
cp deploy/.env.example deploy/.env
# в deploy/.env заменить POSTGRES_PASSWORD=change-me на свой пароль
docker compose -f deploy/docker-compose.yml up -d --build
```

Порядок старта задан в compose: `db` → `migrate` (миграции, разовый) → `api` → `frontend`. Первый запуск со сборкой занимает 2–4 минуты.

Запуск готовых образов из реестра без сборки: в `deploy/.env` раскомментировать `BACKEND_IMAGE` и `FRONTEND_IMAGE`, затем `docker compose -f deploy/docker-compose.yml pull && docker compose -f deploy/docker-compose.yml up -d`.

## Проверка работоспособности

1. Все сервисы запущены, `api` и `frontend` в состоянии `healthy`, `migrate` завершился с кодом 0:

   ```bash
   docker compose -f deploy/docker-compose.yml ps -a
   ```

2. Автоматическая проверка:

   ```bash
   deploy/smoke.sh
   ```

   Ожидаемый вывод: `health: {"status":"ok","version":"..."}`, `frontend: index.html served`, `proxy: /api via nginx returns 401 application/problem+json`.

3. Ключевой сценарий — граф системы клиента со статусами. Загрузить демо-данные, зарегистрировать пользователя и сделать его владельцем демо-проекта:

   ```bash
   docker compose -f deploy/docker-compose.yml exec -T db psql -U pult -d pult -v ON_ERROR_STOP=1 -q < backend/scripts/seed_demo.sql
   curl -fsS -c /tmp/jar -H "Content-Type: application/json" \
     -d '{"email":"me@example.com","password":"my-password-123","full_name":"Проверка"}' \
     http://localhost:8080/api/v1/auth/register
   docker compose -f deploy/docker-compose.yml exec -T db psql -U pult -d pult -c \
     "insert into project_member (project_id, user_id, role) select 1, id, 'owner' from app_user where email = 'me@example.com'"
   SMOKE_COOKIE="pult_session=$(awk '$6 == "pult_session" {print $7}' /tmp/jar)" EXPECT_BLOCKS=8 deploy/smoke.sh
   ```

   Ожидаемо в конце: `graph: {...}` с 8 блоками. В браузере: http://localhost:8080, вход `me@example.com` / `my-password-123`, на доске граф из 8 блоков со статусами.

## Сохранность данных

Данные базы лежат в именованном томе `pult_pgdata`. Перезапуск и пересоздание контейнеров их не удаляют:

```bash
docker compose -f deploy/docker-compose.yml down
docker compose -f deploy/docker-compose.yml up -d
deploy/smoke.sh
```

После перезапуска граф и пользователи на месте. Том удаляет только `down -v`.

## Остановка и типовые ошибки

- Остановить: `docker compose -f deploy/docker-compose.yml down`.
- `set POSTGRES_PASSWORD in deploy/.env` — нет файла `deploy/.env` или в нём пустой пароль.
- `port is already allocated` — порт занят, поменять `API_PORT` или `WEB_PORT` в `deploy/.env`.
- `api` в состоянии `unhealthy` — смотреть `docker compose -f deploy/docker-compose.yml logs api migrate`.
