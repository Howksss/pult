# Pult

Пульт для сопровождения небольших продакшен-систем. Система клиента рисуется графом блоков: сервер, задачи по cron, боты, внешние API, конфиги. У каждого блока свой статус. На блоке можно открыть чат с ИИ-агентом. Агент видит только файлы этого блока, а правки предлагает через pull request, который мержит человек.

Зачем это нужно. Сейчас при сбое клиент пишет разработчику в мессенджер, а тот идёт на сервер и ищет по логам, что сломалось. В Pult сразу видно, какой блок упал, и задачу можно поставить прямо на него.

Для кого: малый бизнес со своей автоматизацией (скрипты, боты, интеграции с учётной системой) и разработчики, которые её поддерживают.

Пилот — автопланирование выпечки для небольшой сети пекарен. Скрипт по cron на VPS берёт продажи из POS-системы, учитывает погоду и праздники, собирает Excel-планы и рассылает их ботом в Telegram. Код пилота лежит в отдельном закрытом репозитории.

## Команда

[@Howksss](https://github.com/Howksss), один на все роли: руководитель, аналитик, архитектор, разработчик, тестировщик и деплой.

Задачи ведутся в [GitHub Issues](https://github.com/Howksss/pult/issues).

## Стек

- backend: Python 3.12, FastAPI, SQLAlchemy 2, Alembic, PostgreSQL 16
- frontend: React 18, TypeScript, Vite, React Flow
- агент: Claude API (`anthropic`, модель `claude-opus-5-5`)
- Docker Compose, GitHub Actions, образы в GHCR
- диаграммы: PlantUML (C4, ER) и BPMN (bpmn.io), ручная проверка API — Bruno

## Как устроено

Модульный монолит. Один и тот же код на FastAPI запускается в двух ролях: `api` (отдаёт UI и принимает статусы от probe) и `worker` (выполняет задачи агента и собирает статусы). Очередь и все данные хранятся в Postgres. Код клиента агент меняет только в отдельной ветке через PR, на сервер изменение попадает через CI/CD после ревью.

![Контейнеры](docs/architecture/container_diagram.png)

## Запуск

```bash
cp .env.example .env

cd backend
python -m venv .venv
.venv/Scripts/activate        # Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
alembic -x seed=demo upgrade head   # схема и демо-данные; вход owner@example.com / pult-demo-2026
uvicorn app.main:app --reload
curl http://localhost:8000/api/health

cd ../frontend
npm install
npm run dev
```

Всё сразу в контейнерах: `docker compose -f deploy/docker-compose.yml up --build`.

## Тесты и проверки

```bash
pre-commit install              # один раз: хуки на коммит

cd backend
pytest                          # тесты и покрытие, порог 90 %
ruff check . && ruff format --check . && mypy && pylint app

cd ../frontend
npm test                        # vitest и покрытие
npm run lint && npm run format:check
```

Тесты на Postgres (`test_pg_*`) идут, только если задан `TEST_DATABASE_URL`, иначе пропускаются. В CI они идут всегда. В VS Code те же команды есть в задачах (`.vscode/tasks.json`). Все хуки по всем файлам: `pre-commit run --all-files`.

## Интерфейс

| Экран | Адрес | Кто |
|---|---|---|
| Вход и регистрация | `/` | все |
| Доска проекта со статусами блоков | `/?project=1#/` | все |
| Панель блока: проверки, связи, область агента, задача по блоку | `#/blocks/{id}` | все, настройка — владелец |
| Задачи с фильтрами | `#/tasks` | все |
| Карточка задачи с маршрутом согласования | `#/tasks/{id}` | все, шаги — по маршруту |
| Отчёт по задачам за период | `#/report` | владелец, разработчик |
| Участники | кнопка в шапке доски | все, правка — владелец |

Способ сборки — код на React поверх API v1 ([ADR 006](docs/adr/006_interface_approach.md)). Перечень экранов с операциями API — [ui_spec.md](docs/module7/ui_spec.md), прототип — [docs/module7/prototype](docs/module7/prototype/README.md), автоматизация задач — [docs/module7/automation](docs/module7/automation/README.md).

Среды: локально `http://localhost:5173` (Vite проксирует `/api` на `http://localhost:8000`), рабочий сервер `https://pultops.ru`.

Доступ: вход по email и паролю. Локально после `alembic -x seed=demo upgrade head` есть три пользователя с паролем `pult-demo-2026`: `owner@example.com` (владелец), `dev@example.com` (разработчик), `client@example.com` (заказчик). На рабочем сервере учётную запись и роль в проекте выдаёт владелец через «Участники». Интеграции ходят с ключом `X-API-Key` ([docs/api](docs/api/README.md)).

## Контейнеры и конвейер

Запуск в контейнерах и проверка — [docs/module8/deployment_instruction.md](docs/module8/deployment_instruction.md): `cp deploy/.env.example deploy/.env`, задать `POSTGRES_PASSWORD`, `docker compose -f deploy/docker-compose.yml up -d --build`, `deploy/smoke.sh`.

Конвейер — GitHub Actions, [.github/workflows/ci.yml](.github/workflows/ci.yml). На каждый pull request и push в main:

1. `backend`, `frontend` — сборка, статический анализ (ruff, mypy, pylint, eslint, prettier, tsc), тесты с порогом покрытия;
2. `database` — миграции, откат, резервная копия и восстановление; `security` — аудит зависимостей; `hooks` — pre-commit и lint контракта; `commits` — commitlint;
3. `images` — только после успеха `backend`, `frontend`, `database`, `security` и `hooks`: сборка образов, подъём compose, smoke-тест; на push в main публикация в `ghcr.io/howksss/pult-backend` и `pult-frontend` с тегами `sha-<коммит>` и `main`.

Токен реестра — встроенный `GITHUB_TOKEN`, в файле конвейера его нет. Слияние в main закрыто правилом: только через pull request с зелёными обязательными проверками.

## Документация

- процессы As-Is и To-Be: [описание](docs/bpmn/README.md), [as_is.bpmn](docs/bpmn/as_is.bpmn) / [png](docs/bpmn/as_is.png), [to_be.bpmn](docs/bpmn/to_be.bpmn) / [png](docs/bpmn/to_be.png)
- требования: [функциональные](docs/requirements/functional.md), [нефункциональные](docs/requirements/non_functional.md)
- архитектура: [контекст C4](docs/architecture/context_diagram.puml) / [png](docs/architecture/context_diagram.png), [контейнеры C4](docs/architecture/container_diagram.puml) / [png](docs/architecture/container_diagram.png), [ADR](docs/adr)
- данные: [ER-модель](docs/data/README.md) / [png](docs/data/er_diagram.png), [запросы](docs/data/queries.md), [модуль 5](docs/module5/README.md): [словарь данных](docs/module5/data-dictionary.md), [транзакции](docs/module5/transactions_demo/README.md), [резервные копии](docs/module5/backup_instructions.md), [проверка восстановления](docs/module5/backup_check.md), [ADR 004 о миграциях](docs/adr/004_migration_tool.md)
- API: [docs/api](docs/api/README.md)
- ветки, коммиты и PR: [branching.md](docs/process/branching.md), [ретроспектива](docs/process/retrospective.md)
- качество и тесты: [docs/quality](docs/quality/README.md), [модуль 4](docs/module4/README.md)
- интерфейс и автоматизация: [сценарии](docs/requirements/user_scenarios.md), [модуль 7](docs/module7/README.md), [визуальный язык](docs/ui/README.md), [low-code](docs/lowcode/README.md), [ADR 006](docs/adr/006_interface_approach.md)
- деплой, мониторинг, безопасность: [deploy](docs/deploy/README.md), [ops](docs/ops/monitoring.md), [security](docs/security/threat-model.md)

```
backend/     FastAPI, миграции, тесты
frontend/    React-приложение с графом
deploy/      docker compose, бэкапы, смоук-тест
docs/        требования, модели, архитектура, ADR, отчёты
```
