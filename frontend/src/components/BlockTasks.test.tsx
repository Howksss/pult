import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../problems";
import { BlockTasks } from "./BlockTasks";
import { makeTask, tasksApi } from "./taskFixtures";

function setup(api = tasksApi()) {
  let counter = 0;
  const makeKey = vi.fn(() => `key-${++counter}`);
  render(
    <BlockTasks projectId={1} blockId={5} blockName="POS-система" api={api} makeKey={makeKey} />,
  );
  return api;
}

function fillAndSend(title: string) {
  fireEvent.change(screen.getByLabelText("Что случилось"), { target: { value: title } });
  fireEvent.change(screen.getByLabelText("Подробности"), { target: { value: "с утра" } });
  fireEvent.click(screen.getByRole("button", { name: "Поставить" }));
}

describe("BlockTasks", () => {
  it("ставит задачу, показывает ссылку и очищает форму", async () => {
    const api = setup();
    fillAndSend("POS не отвечает");
    expect(screen.getByRole("button", { name: "Отправляем…" })).toBeDisabled();
    expect(await screen.findByRole("status")).toHaveTextContent("Задача #12 поставлена");
    expect(screen.getByRole("link", { name: "#12" })).toHaveAttribute("href", "#/tasks/12");
    expect(api.create).toHaveBeenCalledWith(5, "POS не отвечает", "с утра", "key-1");
    expect(screen.getByLabelText("Что случилось")).toHaveValue("");
    expect(api.list).toHaveBeenCalledTimes(2);
  });

  it("после сбоя повторяет с тем же ключом и сохраняет введённое", async () => {
    const api = tasksApi({
      create: vi
        .fn()
        .mockRejectedValueOnce(new ApiError(0, "Нет связи с сервером"))
        .mockResolvedValueOnce(makeTask()),
    });
    setup(api);
    fillAndSend("POS не отвечает");
    expect(await screen.findByRole("alert")).toHaveTextContent("Нет связи с сервером");
    expect(screen.getByLabelText("Что случилось")).toHaveValue("POS не отвечает");
    fireEvent.click(screen.getByRole("button", { name: "Поставить" }));
    await screen.findByRole("status");
    expect(api.create).toHaveBeenNthCalledWith(1, 5, "POS не отвечает", "с утра", "key-1");
    expect(api.create).toHaveBeenNthCalledWith(2, 5, "POS не отвечает", "с утра", "key-1");
  });

  it("ошибку поля показывает рядом с полем", async () => {
    const api = tasksApi({
      create: vi
        .fn()
        .mockRejectedValue(new ApiError(422, "Проверьте", { title: "Опишите задачу" })),
    });
    setup(api);
    fillAndSend(" ");
    const input = screen.getByLabelText("Что случилось");
    await waitFor(() => expect(input).toHaveAttribute("aria-invalid", "true"));
    expect(screen.getByText("Опишите задачу")).toHaveAttribute("id", "task-title-error");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("не ApiError тоже показывает", async () => {
    setup(tasksApi({ create: vi.fn().mockRejectedValue("boom") }));
    fillAndSend("x");
    expect(await screen.findByRole("alert")).toHaveTextContent("boom");
  });

  it("показывает последние задачи блока", async () => {
    setup(
      tasksApi({
        list: vi.fn().mockResolvedValue({ items: [makeTask({ status: "running" })], total: 1 }),
      }),
    );
    const link = await screen.findByRole("link", { name: /POS-система не отвечает/ });
    expect(link).toHaveAttribute("href", "#/tasks/12");
    expect(link).toHaveTextContent("в работе");
  });

  it("без списка, если загрузка не удалась", async () => {
    const api = tasksApi({ list: vi.fn().mockRejectedValue(new Error("down")) });
    setup(api);
    await waitFor(() => expect(api.list).toHaveBeenCalled());
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });
});
