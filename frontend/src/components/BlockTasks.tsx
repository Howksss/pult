import { useEffect, useRef, useState, type FormEvent } from "react";
import { ApiError } from "../problems";
import { defaultTasksApi, newKey, TASK_LABELS, type Task, type TasksApi } from "../tasks";

interface BlockTasksProps {
  projectId: number;
  blockId: number;
  blockName: string;
  api?: TasksApi;
  makeKey?: () => string;
}

export function BlockTasks({
  projectId,
  blockId,
  blockName,
  api = defaultTasksApi,
  makeKey = newKey,
}: BlockTasksProps) {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [sent, setSent] = useState<Task | null>(null);
  const [version, setVersion] = useState(0);
  const key = useRef("");

  useEffect(() => {
    setTitle("");
    setDescription("");
    setError(null);
    setSent(null);
    key.current = makeKey();
  }, [blockId, makeKey]);

  useEffect(() => {
    const controller = new AbortController();
    api
      .list(projectId, { block_id: blockId, limit: 5 }, controller.signal)
      .then((page) => setTasks(page.items))
      .catch(() => setTasks((current) => current ?? []));
    return () => controller.abort();
  }, [api, projectId, blockId, version]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSending(true);
    setError(null);
    setSent(null);
    api
      .create(blockId, title, description, key.current)
      .then((task) => {
        setSent(task);
        setTitle("");
        setDescription("");
        key.current = makeKey();
        setVersion((value) => value + 1);
      })
      .catch((reason: unknown) =>
        setError(reason instanceof ApiError ? reason : new ApiError(0, String(reason))),
      )
      .finally(() => setSending(false));
  };

  const titleError = error?.fields.title;
  return (
    <section className="inspector__section block-tasks">
      <h3 className="inspector__heading">Задача по блоку</h3>
      <form className="task-form" onSubmit={submit} aria-label="Новая задача">
        <div className="field">
          <label className="field__label" htmlFor="task-title">
            Что случилось
          </label>
          <input
            id="task-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={`Что не так с блоком «${blockName}»`}
            maxLength={200}
            aria-invalid={titleError ? true : undefined}
            aria-describedby={titleError ? "task-title-error" : undefined}
          />
          {titleError && (
            <span id="task-title-error" className="field__error">
              {titleError}
            </span>
          )}
        </div>
        <label className="field">
          <span className="field__label">Подробности</span>
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            rows={3}
            maxLength={4000}
          />
        </label>
        <div className="task-form__foot">
          {sent && (
            <p className="task-form__done" role="status">
              Задача <a href={`#/tasks/${sent.id}`}>#{sent.id}</a> поставлена
            </p>
          )}
          {error && !titleError && (
            <p className="check-form__error" role="alert">
              {error.message}
            </p>
          )}
          <button type="submit" className="glass-button" disabled={sending}>
            {sending ? "Отправляем…" : "Поставить"}
          </button>
        </div>
      </form>
      {tasks && tasks.length > 0 && (
        <ul className="block-tasks__list">
          {tasks.map((task) => (
            <li key={task.id}>
              <a className="block-tasks__item" href={`#/tasks/${task.id}`}>
                <span className="block-tasks__title">{task.title}</span>
                <span className="task-status">{TASK_LABELS[task.status]}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
