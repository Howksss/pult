import type { Member } from "./api";
import { readProblem, request } from "./problems";

export type TaskStatus =
  "new" | "running" | "awaiting_review" | "approved" | "rejected" | "deployed" | "failed";

export interface UserRef {
  id: number;
  full_name: string;
}

export interface Task {
  id: number;
  project_id: number;
  block_id: number;
  block_name: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  author: UserRef;
  assignee: UserRef | null;
  reviewer: UserRef | null;
  change_request: { branch_name: string; pr_number: number; status: string } | null;
  created_at: string;
  finished_at: string | null;
  allowed_transitions: TaskStatus[];
}

export interface TaskEvent {
  id: number;
  at: string;
  actor: UserRef;
  from_status: TaskStatus | null;
  to_status: TaskStatus;
  comment: string | null;
}

export interface TaskDetail extends Task {
  events: TaskEvent[];
}

export interface Transition {
  to: TaskStatus;
  comment?: string | null;
  assignee_id?: number | null;
  reviewer_id?: number | null;
  branch_name?: string | null;
  pr_number?: number | null;
}

export interface TaskQuery {
  status?: TaskStatus;
  block_id?: number;
  author_id?: number;
  assignee_id?: number;
  reviewer_id?: number;
  created_from?: string;
  created_to?: string;
  limit?: number;
  offset?: number;
}

export interface TaskPage {
  items: Task[];
  total: number;
}

export interface TaskReport {
  date_from: string;
  date_to: string;
  submitted: number;
  approved: number;
  rejected: number;
  open: number;
  returned: number;
  avg_hours_to_decision: number | null;
  avg_hours_to_approve: number | null;
  by_status: { status: TaskStatus; count: number }[];
  by_block: { block_id: number; block_name: string; submitted: number; approved: number }[];
  by_assignee: { user: UserRef; assigned: number; approved: number; returned: number }[];
}

export interface BlockRef {
  id: number;
  name: string;
}

export interface TasksApi {
  create: (blockId: number, title: string, description: string, key: string) => Promise<TaskDetail>;
  list: (projectId: number, query: TaskQuery, signal?: AbortSignal) => Promise<TaskPage>;
  get: (taskId: number, signal?: AbortSignal) => Promise<TaskDetail>;
  move: (taskId: number, transition: Transition) => Promise<TaskDetail>;
  report: (projectId: number, from: string, to: string) => Promise<TaskReport>;
  members: (projectId: number) => Promise<Member[]>;
  blocks: (projectId: number) => Promise<BlockRef[]>;
}

const JSON_HEADERS = { "Content-Type": "application/json" };

function queryString(query: TaskQuery): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") {
      params.set(name, String(value));
    }
  }
  const text = params.toString();
  return text ? `?${text}` : "";
}

export async function listTasks(
  projectId: number,
  query: TaskQuery,
  signal?: AbortSignal,
): Promise<TaskPage> {
  const response = await fetch(`/api/v1/projects/${projectId}/tasks${queryString(query)}`, {
    signal,
  });
  if (!response.ok) {
    throw await readProblem(response);
  }
  return {
    items: (await response.json()) as Task[],
    total: Number(response.headers.get("X-Total-Count") ?? 0),
  };
}

export const defaultTasksApi: TasksApi = {
  create: (blockId, title, description, key) =>
    request<TaskDetail>("POST", `/api/v1/blocks/${blockId}/tasks`, {
      headers: { ...JSON_HEADERS, "Idempotency-Key": key },
      body: JSON.stringify({ title, description: description || null }),
    }),
  list: listTasks,
  get: (taskId, signal) => request<TaskDetail>("GET", `/api/v1/tasks/${taskId}`, { signal }),
  move: (taskId, transition) =>
    request<TaskDetail>("POST", `/api/v1/tasks/${taskId}/transitions`, {
      headers: JSON_HEADERS,
      body: JSON.stringify(transition),
    }),
  report: (projectId, from, to) =>
    request<TaskReport>(
      "GET",
      `/api/v1/projects/${projectId}/task-report?date_from=${from}&date_to=${to}`,
    ),
  members: (projectId) => request<Member[]>("GET", `/api/v1/projects/${projectId}/members`),
  blocks: (projectId) => request<BlockRef[]>("GET", `/api/v1/projects/${projectId}/blocks`),
};

export const TASK_LABELS: Record<TaskStatus, string> = {
  new: "ждёт согласования",
  running: "в работе",
  awaiting_review: "на проверке",
  approved: "принята",
  rejected: "отклонена",
  deployed: "выкачена",
  failed: "не выполнена",
};

export const ROUTE_STEPS = ["Поставлена", "Согласована", "На проверке", "Принята"];

export function routeStep(status: TaskStatus): number {
  const steps: Record<TaskStatus, number> = {
    new: 0,
    running: 1,
    awaiting_review: 2,
    approved: 3,
    deployed: 3,
    rejected: 1,
    failed: 3,
  };
  return steps[status];
}

export type ActionKind = "assign" | "reject" | "submit" | "accept" | "return";

export function actionKind(from: TaskStatus, to: TaskStatus): ActionKind {
  if (from === "new") {
    return to === "rejected" ? "reject" : "assign";
  }
  if (from === "running") {
    return "submit";
  }
  return to === "approved" ? "accept" : "return";
}

export const ACTION_LABELS: Record<ActionKind, string> = {
  assign: "Согласовать и назначить",
  reject: "Отклонить",
  submit: "Отправить на проверку",
  accept: "Принять",
  return: "Вернуть на доработку",
};

export function newKey(): string {
  return crypto.randomUUID();
}

export function formatDate(value: string): string {
  return new Date(value).toLocaleString("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function daysAgo(days: number, today = new Date()): string {
  const moment = new Date(today);
  moment.setDate(moment.getDate() - days);
  return isoDay(moment);
}

export function isoDay(moment: Date): string {
  const month = String(moment.getMonth() + 1).padStart(2, "0");
  const day = String(moment.getDate()).padStart(2, "0");
  return `${moment.getFullYear()}-${month}-${day}`;
}

export type Involvement = "" | "author_id" | "assignee_id" | "reviewer_id";

export interface TaskFilters {
  status: TaskStatus | "";
  blockId: string;
  involvement: Involvement;
  from: string;
  to: string;
}

export const NO_FILTERS: TaskFilters = {
  status: "",
  blockId: "",
  involvement: "",
  from: "",
  to: "",
};

export function toQuery(filters: TaskFilters, userId: number): TaskQuery {
  const query: TaskQuery = {
    status: filters.status || undefined,
    block_id: filters.blockId ? Number(filters.blockId) : undefined,
    created_from: filters.from || undefined,
    created_to: filters.to || undefined,
  };
  if (filters.involvement) {
    query[filters.involvement] = userId;
  }
  return query;
}
