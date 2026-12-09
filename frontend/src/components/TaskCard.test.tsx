import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../problems";
import { TaskCard } from "./TaskCard";
import { developer, makeTask, owner, tasksApi } from "./taskFixtures";

function setup(api = tasksApi()) {
  render(<TaskCard taskId={12} projectId={1} api={api} />);
  return api;
}

describe("TaskCard", () => {
  it("показывает задачу, маршрут и историю", async () => {
    setup(
      tasksApi({
        get: vi.fn().mockResolvedValue(
          makeTask({
            status: "awaiting_review",
            assignee: developer,
            reviewer: owner,
            change_request: { branch_name: "fix/pos", pr_number: 42, status: "open" },
            events: [
              ...makeTask().events,
              {
                id: 2,
                at: "2026-12-09T04:00:00Z",
                actor: owner,
                from_status: "awaiting_review",
                to_status: "running",
                comment: "Нет теста",
              },
            ],
          }),
        ),
      }),
    );
    expect(
      await screen.findByRole("heading", { name: /POS-система не отвечает/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "POS-система" })).toHaveAttribute("href", "#/blocks/5");
    expect(screen.getByText("PR #42, ветка")).toBeInTheDocument();
    const route = screen.getByRole("list", { name: "Маршрут задачи" });
    expect(within(route).getByText("На проверке").closest("li")).toHaveAttribute(
      "aria-current",
      "step",
    );
    expect(screen.getByText("поставил задачу")).toBeInTheDocument();
    expect(screen.getByText("на проверке → в работе")).toBeInTheDocument();
    expect(screen.getByText("Нет теста")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Действия" })).not.toBeInTheDocument();
  });

  it("владелец согласует и назначает исполнителя", async () => {
    const api = setup(
      tasksApi({
        get: vi.fn().mockResolvedValue(makeTask({ allowed_transitions: ["running", "rejected"] })),
        move: vi
          .fn()
          .mockResolvedValue(makeTask({ status: "running", assignee: developer, reviewer: owner })),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Согласовать и назначить" }));
    expect(await screen.findAllByRole("option", { name: "Разработчик, разработчик" })).toHaveLength(
      2,
    );
    fireEvent.change(screen.getByLabelText("Исполнитель"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Проверяет"), { target: { value: "1" } });
    const form = screen.getByRole("form", { name: "Согласовать и назначить" });
    fireEvent.click(within(form).getByRole("button", { name: "Согласовать и назначить" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Готово: задача в работе");
    expect(api.move).toHaveBeenCalledWith(12, { to: "running", assignee_id: 2, reviewer_id: 1 });
    expect(screen.getByText("Разработчик")).toBeInTheDocument();
  });

  it("ошибки полей рядом с полями, выбор сохраняется", async () => {
    setup(
      tasksApi({
        get: vi.fn().mockResolvedValue(makeTask({ allowed_transitions: ["running"] })),
        move: vi.fn().mockRejectedValue(
          new ApiError(422, "Проверьте отмеченные поля", {
            reviewer_id: "Проверяющий не может быть исполнителем",
          }),
        ),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Согласовать и назначить" }));
    fireEvent.change(screen.getByLabelText("Исполнитель"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Проверяет"), { target: { value: "2" } });
    const form = screen.getByRole("form", { name: "Согласовать и назначить" });
    fireEvent.click(within(form).getByRole("button", { name: "Согласовать и назначить" }));
    expect(await screen.findByText("Проверяющий не может быть исполнителем")).toBeInTheDocument();
    expect(screen.getByLabelText("Проверяет")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Исполнитель")).toHaveValue("2");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("исполнитель отправляет на проверку, общая ошибка снизу", async () => {
    const api = setup(
      tasksApi({
        get: vi
          .fn()
          .mockResolvedValue(
            makeTask({ status: "running", allowed_transitions: ["awaiting_review"] }),
          ),
        move: vi
          .fn()
          .mockRejectedValueOnce(new ApiError(409, "Задача уже на проверке"))
          .mockRejectedValueOnce("boom"),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Отправить на проверку" }));
    fireEvent.change(screen.getByLabelText("Ветка"), { target: { value: "fix/pos" } });
    fireEvent.change(screen.getByLabelText("Номер pull request"), { target: { value: "42" } });
    const form = screen.getByRole("form", { name: "Отправить на проверку" });
    fireEvent.click(within(form).getByRole("button", { name: "Отправить на проверку" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Задача уже на проверке");
    expect(api.move).toHaveBeenCalledWith(12, {
      to: "awaiting_review",
      branch_name: "fix/pos",
      pr_number: 42,
    });
    fireEvent.click(within(form).getByRole("button", { name: "Отправить на проверку" }));
    expect(await screen.findByText("boom")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
  });

  it("проверяющий принимает или возвращает с причиной", async () => {
    const api = setup(
      tasksApi({
        get: vi
          .fn()
          .mockResolvedValue(
            makeTask({ status: "awaiting_review", allowed_transitions: ["approved", "running"] }),
          ),
        move: vi.fn().mockResolvedValue(makeTask({ status: "running" })),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Вернуть на доработку" }));
    fireEvent.change(screen.getByLabelText("Причина"), { target: { value: "Нет теста" } });
    const back = screen.getByRole("form", { name: "Вернуть на доработку" });
    fireEvent.click(within(back).getByRole("button", { name: "Вернуть на доработку" }));
    await waitFor(() =>
      expect(api.move).toHaveBeenCalledWith(12, { to: "running", comment: "Нет теста" }),
    );
  });

  it("принять — без полей", async () => {
    const api = setup(
      tasksApi({
        get: vi
          .fn()
          .mockResolvedValue(
            makeTask({ status: "awaiting_review", allowed_transitions: ["approved"] }),
          ),
        move: vi.fn().mockResolvedValue(makeTask({ status: "approved", finished_at: "x" })),
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Принять" }));
    const form = screen.getByRole("form", { name: "Принять" });
    fireEvent.click(within(form).getByRole("button", { name: "Принять" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Готово: задача принята");
    expect(api.move).toHaveBeenCalledWith(12, { to: "approved" });
  });

  it("отклонённая задача зачёркивает шаг", async () => {
    setup(tasksApi({ get: vi.fn().mockResolvedValue(makeTask({ status: "rejected" })) }));
    const route = await screen.findByRole("list", { name: "Маршрут задачи" });
    expect(within(route).getByText("отклонена").closest("li")).toHaveClass("route__step--stopped");
  });

  it("сообщает, если задачу не загрузить", async () => {
    setup(
      tasksApi({
        get: vi.fn().mockRejectedValue(new ApiError(404, "Не найдено: возможно, удалено")),
        members: vi.fn().mockRejectedValue(new Error("down")),
      }),
    );
    expect(screen.getByText("Загружаем задачу…")).toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent("Не найдено");
  });

  it("сбой загрузки не ApiError", async () => {
    setup(tasksApi({ get: vi.fn().mockRejectedValue("boom") }));
    expect(await screen.findByRole("alert")).toHaveTextContent("boom");
  });
});
