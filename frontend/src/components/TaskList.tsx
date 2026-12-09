import { useEffect, useState } from "react";
import { ApiError } from "../problems";
import {
  defaultTasksApi,
  formatDate,
  NO_FILTERS,
  TASK_LABELS,
  toQuery,
  type BlockRef,
  type Task,
  type Involvement,
  type TaskFilters,
  type TasksApi,
  type TaskStatus,
} from "../tasks";
import { RouteBar } from "./TaskRoute";

const PAGE = 50;
const STATUSES = Object.keys(TASK_LABELS) as TaskStatus[];

const INVOLVEMENT: { value: Involvement; label: string }[] = [
  { value: "", label: "Все задачи" },
  { value: "author_id", label: "Поставил я" },
  { value: "assignee_id", label: "Исполняю я" },
  { value: "reviewer_id", label: "Проверяю я" },
];

interface TaskListProps {
  projectId: number;
  userId: number;
  api?: TasksApi;
}

export function TaskList({ projectId, userId, api = defaultTasksApi }: TaskListProps) {
  const [filters, setFilters] = useState<TaskFilters>(NO_FILTERS);
  const [blocks, setBlocks] = useState<BlockRef[]>([]);
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [total, setTotal] = useState(0);
  const [limit, setLimit] = useState(PAGE);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .blocks(projectId)
      .then(setBlocks)
      .catch(() => setBlocks([]));
  }, [api, projectId]);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    api
      .list(projectId, { ...toQuery(filters, userId), limit }, controller.signal)
      .then((page) => {
        setTasks(page.items);
        setTotal(page.total);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(reason instanceof ApiError ? reason.message : String(reason));
        }
      });
    return () => controller.abort();
  }, [api, projectId, userId, filters, limit]);

  const change = (patch: Partial<TaskFilters>) => {
    setLimit(PAGE);
    setFilters((current) => ({ ...current, ...patch }));
  };
  const filtered = JSON.stringify(filters) !== JSON.stringify(NO_FILTERS);

  return (
    <section className="page" aria-labelledby="tasks-title">
      <header className="page__head">
        <h1 id="tasks-title" className="page__title">
          Задачи
        </h1>
        <span className="page__count">{tasks ? total : ""}</span>
      </header>
      <div className="filters" role="group" aria-label="Фильтры">
        <label className="field">
          <span className="field__label">Статус</span>
          <select
            value={filters.status}
            onChange={(event) => change({ status: event.target.value as TaskStatus | "" })}
          >
            <option value="">любой</option>
            {STATUSES.map((status) => (
              <option key={status} value={status}>
                {TASK_LABELS[status]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field__label">Блок</span>
          <select
            value={filters.blockId}
            onChange={(event) => change({ blockId: event.target.value })}
          >
            <option value="">любой</option>
            {blocks.map((block) => (
              <option key={block.id} value={block.id}>
                {block.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field__label">Участие</span>
          <select
            value={filters.involvement}
            onChange={(event) => change({ involvement: event.target.value as Involvement })}
          >
            {INVOLVEMENT.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field__label">Поставлены с</span>
          <input
            type="date"
            value={filters.from}
            onChange={(event) => change({ from: event.target.value })}
          />
        </label>
        <label className="field">
          <span className="field__label">по</span>
          <input
            type="date"
            value={filters.to}
            onChange={(event) => change({ to: event.target.value })}
          />
        </label>
        {filtered && (
          <button type="button" className="text-button" onClick={() => change(NO_FILTERS)}>
            Сбросить
          </button>
        )}
      </div>
      {error && (
        <p className="check-form__error" role="alert">
          {error}
        </p>
      )}
      {tasks && tasks.length === 0 && <p className="page__empty">Задач нет</p>}
      {tasks && tasks.length > 0 && (
        <table className="grid">
          <thead>
            <tr>
              <th scope="col">№</th>
              <th scope="col">Задача</th>
              <th scope="col">Статус</th>
              <th scope="col">Исполнитель</th>
              <th scope="col">Поставлена</th>
            </tr>
          </thead>
          <tbody>
            {tasks.map((task) => (
              <tr key={task.id}>
                <td className="grid__num">{task.id}</td>
                <td>
                  <a className="grid__link" href={`#/tasks/${task.id}`}>
                    {task.title}
                  </a>
                  <span className="grid__sub">{task.block_name}</span>
                </td>
                <td>
                  <span className="task-status">{TASK_LABELS[task.status]}</span>
                  <RouteBar status={task.status} />
                </td>
                <td>{task.assignee?.full_name ?? "—"}</td>
                <td className="grid__date">{formatDate(task.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {tasks && tasks.length < total && (
        <button
          type="button"
          className="text-button page__more"
          onClick={() => setLimit(limit + PAGE)}
        >
          Показать ещё
        </button>
      )}
    </section>
  );
}
