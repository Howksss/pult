import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { Member } from "../api";
import { ApiError } from "../problems";
import {
  ACTION_LABELS,
  actionKind,
  defaultTasksApi,
  formatDate,
  TASK_LABELS,
  type ActionKind,
  type TaskDetail,
  type TaskEvent,
  type TasksApi,
  type TaskStatus,
  type Transition,
} from "../tasks";
import { RouteSteps } from "./TaskRoute";

const ROLE_NAMES: Record<string, string> = {
  owner: "владелец",
  developer: "разработчик",
  client: "заказчик",
};

interface Draft {
  assignee: string;
  reviewer: string;
  comment: string;
  branch: string;
  pr: string;
}

const EMPTY: Draft = { assignee: "", reviewer: "", comment: "", branch: "", pr: "" };

function toTransition(to: TaskStatus, kind: ActionKind, draft: Draft): Transition {
  if (kind === "assign") {
    return {
      to,
      assignee_id: draft.assignee ? Number(draft.assignee) : null,
      reviewer_id: draft.reviewer ? Number(draft.reviewer) : null,
    };
  }
  if (kind === "submit") {
    return { to, branch_name: draft.branch, pr_number: draft.pr ? Number(draft.pr) : null };
  }
  if (kind === "accept") {
    return { to };
  }
  return { to, comment: draft.comment };
}

function eventText(event: TaskEvent): string {
  if (event.from_status === null) {
    return "поставил задачу";
  }
  return `${TASK_LABELS[event.from_status]} → ${TASK_LABELS[event.to_status]}`;
}

interface FieldProps {
  label: string;
  error?: string;
  name: string;
  children: ReactNode;
}

function Field({ label, error, name, children }: FieldProps) {
  return (
    <div className="field">
      <label className="field__label" htmlFor={`field-${name}`}>
        {label}
      </label>
      {children}
      {error && (
        <span id={`${name}-error`} className="field__error">
          {error}
        </span>
      )}
    </div>
  );
}

function controlProps(error: ApiError | null, name: string) {
  const text = error?.fields[name];
  return text
    ? { id: `field-${name}`, "aria-invalid": true, "aria-describedby": `${name}-error` }
    : { id: `field-${name}` };
}

interface TaskCardProps {
  taskId: number;
  projectId: number;
  api?: TasksApi;
}

export function TaskCard({ taskId, projectId, api = defaultTasksApi }: TaskCardProps) {
  const [task, setTask] = useState<TaskDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [open, setOpen] = useState<TaskStatus | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    api
      .get(taskId, controller.signal)
      .then(setTask)
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setLoadError(reason instanceof Error ? reason.message : String(reason));
        }
      });
    return () => controller.abort();
  }, [api, taskId]);

  useEffect(() => {
    api
      .members(projectId)
      .then(setMembers)
      .catch(() => setMembers([]));
  }, [api, projectId]);

  if (!task) {
    return (
      <section className="page">
        <a className="page__back" href="#/tasks">
          ← Все задачи
        </a>
        <p
          className={loadError ? "check-form__error" : "page__empty"}
          role={loadError ? "alert" : undefined}
        >
          {loadError ?? "Загружаем задачу…"}
        </p>
      </section>
    );
  }

  const choose = (to: TaskStatus) => {
    setOpen(to);
    setError(null);
    setDone(null);
  };

  const confirm = (event: FormEvent) => {
    event.preventDefault();
    if (!open) {
      return;
    }
    const kind = actionKind(task.status, open);
    setSending(true);
    setError(null);
    api
      .move(task.id, toTransition(open, kind, draft))
      .then((updated) => {
        setTask(updated);
        setOpen(null);
        setDraft(EMPTY);
        setDone(`Готово: задача ${TASK_LABELS[updated.status]}`);
      })
      .catch((reason: unknown) =>
        setError(reason instanceof ApiError ? reason : new ApiError(0, String(reason))),
      )
      .finally(() => setSending(false));
  };

  const set = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
  const kind = open ? actionKind(task.status, open) : null;
  const fieldErrors = error ? Object.keys(error.fields).length : 0;

  return (
    <article className="page task-card" aria-labelledby="task-title">
      <a className="page__back" href="#/tasks">
        ← Все задачи
      </a>
      <header className="page__head">
        <h1 id="task-title" className="page__title">
          <span className="page__num">#{task.id}</span> {task.title}
        </h1>
        <span className="task-status task-status--big">{TASK_LABELS[task.status]}</span>
      </header>
      <RouteSteps status={task.status} />
      <dl className="facts">
        <dt>Блок</dt>
        <dd>
          <a href={`#/blocks/${task.block_id}`}>{task.block_name}</a>
        </dd>
        <dt>Поставил</dt>
        <dd>
          {task.author.full_name}, {formatDate(task.created_at)}
        </dd>
        <dt>Исполнитель</dt>
        <dd>{task.assignee?.full_name ?? "не назначен"}</dd>
        <dt>Проверяет</dt>
        <dd>{task.reviewer?.full_name ?? "не назначен"}</dd>
        {task.change_request && (
          <>
            <dt>Правка</dt>
            <dd>
              PR #{task.change_request.pr_number}, ветка{" "}
              <code>{task.change_request.branch_name}</code>
            </dd>
          </>
        )}
        {task.description && (
          <>
            <dt>Подробности</dt>
            <dd className="facts__text">{task.description}</dd>
          </>
        )}
      </dl>
      {task.allowed_transitions.length > 0 && (
        <section className="actions" aria-label="Действия">
          <div className="actions__buttons">
            {task.allowed_transitions.map((to) => (
              <button
                key={to}
                type="button"
                className={open === to ? "glass-button is-active" : "glass-button"}
                onClick={() => choose(to)}
              >
                {ACTION_LABELS[actionKind(task.status, to)]}
              </button>
            ))}
          </div>
          {open && kind && (
            <form className="action-form" onSubmit={confirm} aria-label={ACTION_LABELS[kind]}>
              {kind === "assign" && (
                <>
                  <Field label="Исполнитель" name="assignee_id" error={error?.fields.assignee_id}>
                    <select
                      value={draft.assignee}
                      onChange={(event) => set({ assignee: event.target.value })}
                      {...controlProps(error, "assignee_id")}
                    >
                      <option value="">выберите</option>
                      {members.map((member) => (
                        <option key={member.user_id} value={member.user_id}>
                          {member.full_name}, {ROLE_NAMES[member.role]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Проверяет" name="reviewer_id" error={error?.fields.reviewer_id}>
                    <select
                      value={draft.reviewer}
                      onChange={(event) => set({ reviewer: event.target.value })}
                      {...controlProps(error, "reviewer_id")}
                    >
                      <option value="">выберите</option>
                      {members.map((member) => (
                        <option key={member.user_id} value={member.user_id}>
                          {member.full_name}, {ROLE_NAMES[member.role]}
                        </option>
                      ))}
                    </select>
                  </Field>
                </>
              )}
              {kind === "submit" && (
                <>
                  <Field label="Ветка" name="branch_name" error={error?.fields.branch_name}>
                    <input
                      value={draft.branch}
                      onChange={(event) => set({ branch: event.target.value })}
                      placeholder="fix/pos-timeout"
                      {...controlProps(error, "branch_name")}
                    />
                  </Field>
                  <Field
                    label="Номер pull request"
                    name="pr_number"
                    error={error?.fields.pr_number}
                  >
                    <input
                      value={draft.pr}
                      onChange={(event) => set({ pr: event.target.value })}
                      inputMode="numeric"
                      {...controlProps(error, "pr_number")}
                    />
                  </Field>
                </>
              )}
              {(kind === "reject" || kind === "return") && (
                <Field label="Причина" name="comment" error={error?.fields.comment}>
                  <textarea
                    value={draft.comment}
                    onChange={(event) => set({ comment: event.target.value })}
                    rows={3}
                    maxLength={1000}
                    {...controlProps(error, "comment")}
                  />
                </Field>
              )}
              {error && fieldErrors === 0 && (
                <p className="check-form__error" role="alert">
                  {error.message}
                </p>
              )}
              <div className="action-form__foot">
                <button type="button" className="text-button" onClick={() => setOpen(null)}>
                  Отмена
                </button>
                <button type="submit" className="glass-button" disabled={sending}>
                  {sending ? "Сохраняем…" : ACTION_LABELS[kind]}
                </button>
              </div>
            </form>
          )}
        </section>
      )}
      {done && (
        <p className="task-card__done" role="status">
          {done}
        </p>
      )}
      <section aria-labelledby="history-title">
        <h2 id="history-title" className="page__subtitle">
          История
        </h2>
        <ol className="history">
          {task.events.map((event) => (
            <li key={event.id} className="history__item">
              <span className="history__time">{formatDate(event.at)}</span>
              <span className="history__who">{event.actor.full_name}</span>
              <span className="history__what">{eventText(event)}</span>
              {event.comment && <span className="history__comment">{event.comment}</span>}
            </li>
          ))}
        </ol>
      </section>
    </article>
  );
}
