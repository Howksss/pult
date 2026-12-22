import { vi } from "vitest";
import type { Member } from "../api";
import type { TaskDetail, TaskReport, TasksApi } from "../tasks";

export const owner = { id: 1, full_name: "Владелец проекта" };
export const developer = { id: 2, full_name: "Разработчик" };
export const client = { id: 3, full_name: "Управляющий сети" };

export const members: Member[] = [
  { user_id: 1, email: "owner@example.com", full_name: owner.full_name, role: "owner" },
  { user_id: 2, email: "dev@example.com", full_name: developer.full_name, role: "developer" },
  { user_id: 3, email: "client@example.com", full_name: client.full_name, role: "client" },
];

export function makeTask(patch: Partial<TaskDetail> = {}): TaskDetail {
  return {
    id: 12,
    project_id: 1,
    block_id: 5,
    block_name: "POS-система",
    title: "POS-система не отвечает",
    description: "С утра пустые строки в плане",
    status: "new",
    author: client,
    assignee: null,
    reviewer: null,
    change_request: null,
    created_at: "2026-12-09T03:10:00Z",
    finished_at: null,
    allowed_transitions: [],
    events: [
      {
        id: 1,
        at: "2026-12-09T03:10:00Z",
        actor: client,
        from_status: null,
        to_status: "new",
        comment: null,
      },
    ],
    ...patch,
  };
}

export const report: TaskReport = {
  date_from: "2026-11-10",
  date_to: "2026-12-09",
  submitted: 4,
  approved: 2,
  rejected: 1,
  open: 1,
  returned: 1,
  avg_hours_to_decision: 1.5,
  avg_hours_to_approve: 26,
  by_status: [
    { status: "approved", count: 2 },
    { status: "rejected", count: 1 },
    { status: "new", count: 1 },
  ],
  by_block: [{ block_id: 5, block_name: "POS-система", submitted: 3, approved: 2 }],
  by_assignee: [{ user: developer, assigned: 2, approved: 2, returned: 1 }],
};

export function tasksApi(patch: Partial<TasksApi> = {}): TasksApi {
  return {
    create: vi.fn().mockResolvedValue(makeTask()),
    list: vi.fn().mockResolvedValue({ items: [], total: 0 }),
    get: vi.fn().mockResolvedValue(makeTask()),
    move: vi.fn().mockResolvedValue(makeTask()),
    report: vi.fn().mockResolvedValue(report),
    members: vi.fn().mockResolvedValue(members),
    blocks: vi.fn().mockResolvedValue([
      { id: 5, name: "POS-система" },
      { id: 6, name: "Расчёт плана" },
    ]),
    ...patch,
  };
}
