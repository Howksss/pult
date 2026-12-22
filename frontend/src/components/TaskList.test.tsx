import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../problems";
import { TaskList } from "./TaskList";
import { developer, makeTask, tasksApi } from "./taskFixtures";

const rows = [
  makeTask({
    id: 14,
    title: "Шаблон не открывается",
    status: "awaiting_review",
    assignee: developer,
  }),
  makeTask({ id: 12, status: "rejected" }),
];

describe("TaskList", () => {
  it("показывает задачи таблицей", async () => {
    const api = tasksApi({ list: vi.fn().mockResolvedValue({ items: rows, total: 2 }) });
    render(<TaskList projectId={1} userId={2} api={api} />);
    const table = await screen.findByRole("table");
    const lines = within(table).getAllByRole("row");
    expect(lines).toHaveLength(3);
    expect(within(lines[1]).getByRole("link", { name: "Шаблон не открывается" })).toHaveAttribute(
      "href",
      "#/tasks/14",
    );
    expect(lines[1]).toHaveTextContent("на проверке");
    expect(lines[1]).toHaveTextContent("Разработчик");
    expect(lines[2]).toHaveTextContent("отклонена");
    expect(lines[2]).toHaveTextContent("—");
    expect(screen.queryByRole("button", { name: "Показать ещё" })).not.toBeInTheDocument();
  });

  it("фильтры уходят в запрос, сброс возвращает всё", async () => {
    const api = tasksApi();
    render(<TaskList projectId={1} userId={2} api={api} />);
    await screen.findByText("Задач нет");
    expect(await screen.findByRole("option", { name: "Расчёт плана" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Статус"), { target: { value: "running" } });
    fireEvent.change(screen.getByLabelText("Блок"), { target: { value: "6" } });
    fireEvent.change(screen.getByLabelText("Участие"), { target: { value: "assignee_id" } });
    fireEvent.change(screen.getByLabelText("Поставлены с"), { target: { value: "2026-12-01" } });
    fireEvent.change(screen.getByLabelText("по"), { target: { value: "2026-12-09" } });
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(
        1,
        {
          status: "running",
          block_id: 6,
          assignee_id: 2,
          created_from: "2026-12-01",
          created_to: "2026-12-09",
          limit: 50,
        },
        expect.any(AbortSignal),
      ),
    );
    fireEvent.click(screen.getByRole("button", { name: "Сбросить" }));
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(
        1,
        expect.objectContaining({ status: undefined, limit: 50 }),
        expect.any(AbortSignal),
      ),
    );
    expect(screen.queryByRole("button", { name: "Сбросить" })).not.toBeInTheDocument();
  });

  it("подгружает следующую страницу", async () => {
    const api = tasksApi({ list: vi.fn().mockResolvedValue({ items: rows, total: 60 }) });
    render(<TaskList projectId={1} userId={2} api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Показать ещё" }));
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(
        1,
        expect.objectContaining({ limit: 100 }),
        expect.any(AbortSignal),
      ),
    );
  });

  it("сообщает об ошибке и живёт без списка блоков", async () => {
    const api = tasksApi({
      list: vi.fn().mockRejectedValue(new ApiError(500, "Сервис не ответил")),
      blocks: vi.fn().mockRejectedValue(new Error("down")),
    });
    render(<TaskList projectId={1} userId={2} api={api} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Сервис не ответил");
  });

  it("не ApiError показывает текстом", async () => {
    render(
      <TaskList
        projectId={1}
        userId={2}
        api={tasksApi({ list: vi.fn().mockRejectedValue("boom") })}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("boom");
  });
});
