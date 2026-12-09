# Модуль 7. Интерфейс, low-code и автоматизация

| Что | Где |
|---|---|
| Пользовательские сценарии | [docs/requirements/user_scenarios.md](../requirements/user_scenarios.md) |
| Перечень экранов, элементы, операции API, основания UX, ошибки RFC 9457 | [ui_spec.md](ui_spec.md) |
| Кликабельный прототип и протокол проверки с участниками | [prototype/](prototype/README.md) |
| Решение о способе сборки и сравнение трёх способов | [ADR 006](../adr/006_interface_approach.md) — в задании ADR 004, номер занят |
| Реализация | `frontend/src`: `components/BlockTasks.tsx`, `TaskList.tsx`, `TaskCard.tsx`, `TaskReport.tsx`, `problems.ts`, `tasks.ts`; `backend/app`: `api/tasks.py`, `api/task_report.py`, `api/webhooks.py`, `services/task_route.py`, `services/webhooks.py`, миграция `0012_task_route` |
| Автоматизация и скриншоты сквозного сценария | [automation/](automation/README.md) |
| Изменения контракта | [журнал API](../api/changelog.md), версия 1.2.0 |
| Задача | [#109](https://github.com/Howksss/pult/issues/109) |

Экспорта low-code-платформы нет: интерфейс собран кодом, см. ADR 006. Сводка в n8n осталась, она описана в [docs/lowcode](../lowcode/README.md).
