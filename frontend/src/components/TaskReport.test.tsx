import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../problems";
import { TaskReport } from "./TaskReport";
import { report, tasksApi } from "./taskFixtures";

const today = new Date(2026, 11, 9);

describe("TaskReport", () => {
  it("по умолчанию считает последние 30 дней", async () => {
    const api = tasksApi();
    render(<TaskReport projectId={1} api={api} today={today} />);
    expect(api.report).toHaveBeenCalledWith(1, "2026-11-10", "2026-12-09");
    const numbers = await screen.findByText("поставлено");
    expect(numbers.nextSibling).toHaveTextContent("4");
    expect(screen.getByText("до принятия").nextSibling).toHaveTextContent("26 ч");
    expect(screen.getByText("до решения владельца").nextSibling).toHaveTextContent("1,5 ч");
    const blocks = screen.getByRole("table", { name: "По блокам" });
    expect(within(blocks).getByText("POS-система")).toBeInTheDocument();
    const people = screen.getByRole("table", { name: "По исполнителям" });
    expect(within(people).getByText("Разработчик")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "По статусам" })).toHaveTextContent("принята2");
  });

  it("пересчитывает за выбранный период", async () => {
    const api = tasksApi();
    render(<TaskReport projectId={1} api={api} today={today} />);
    await screen.findByText("поставлено");
    fireEvent.change(screen.getByLabelText("С"), { target: { value: "2026-11-01" } });
    fireEvent.change(screen.getByLabelText("по"), { target: { value: "2026-11-30" } });
    fireEvent.click(screen.getByRole("button", { name: "Показать" }));
    await waitFor(() => expect(api.report).toHaveBeenLastCalledWith(1, "2026-11-01", "2026-11-30"));
  });

  it("пустой период и нет средних", async () => {
    const api = tasksApi({
      report: vi.fn().mockResolvedValue({
        ...report,
        submitted: 0,
        avg_hours_to_decision: null,
        avg_hours_to_approve: null,
      }),
    });
    render(<TaskReport projectId={1} api={api} today={today} />);
    expect(await screen.findByText("За этот период задач не ставили")).toBeInTheDocument();
    expect(screen.getByText("до принятия").nextSibling).toHaveTextContent("—");
  });

  it("короткие сроки показывает минутами", async () => {
    const api = tasksApi({
      report: vi.fn().mockResolvedValue({ ...report, avg_hours_to_decision: 0.05 }),
    });
    render(<TaskReport projectId={1} api={api} today={today} />);
    expect((await screen.findByText("до решения владельца")).nextSibling).toHaveTextContent(
      "3 мин",
    );
  });

  it("показывает ошибку периода", async () => {
    const api = tasksApi({
      report: vi.fn().mockRejectedValue(new ApiError(422, "Начало периода позже конца")),
    });
    render(<TaskReport projectId={1} api={api} today={today} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Начало периода позже конца");
  });

  it("не ApiError показывает текстом", async () => {
    render(
      <TaskReport
        projectId={1}
        api={tasksApi({ report: vi.fn().mockRejectedValue("boom") })}
        today={today}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("boom");
  });
});
