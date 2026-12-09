import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, readProblem, request, SERVICE_DOWN, translate } from "./problems";

function problem(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/problem+json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("translate", () => {
  it("переводит известные ответы сервера", () => {
    expect(translate("task is running, it cannot move to rejected", 409)).toBe(
      "Задача уже в работе, этот шаг недоступен. Обновите страницу",
    );
    expect(translate("only the reviewer can move the task to approved", 403)).toBe(
      "Этот шаг делает проверяющий",
    );
    expect(translate("only the project owner can move the task to running", 403)).toBe(
      "Этот шаг делает владелец проекта",
    );
    expect(translate("String should have at most 200 characters", 422)).toBe(
      "Не длиннее 200 символов",
    );
    expect(translate("task 12 not found", 404)).toBe("Не найдено: возможно, удалено");
    expect(translate("the period must not be longer than 366 days", 422)).toBe(
      "Период не длиннее 366 дней",
    );
  });

  it("оставляет русский текст и убирает приставку pydantic", () => {
    expect(translate("Value error, коды ответа должны быть от 100 до 599", 422)).toBe(
      "коды ответа должны быть от 100 до 599",
    );
  });

  it("неизвестный текст заменяет общим сообщением по коду", () => {
    expect(translate("something odd", 409)).toBe("Данные уже изменились. Обновите страницу");
    expect(translate("something odd", 418)).toBe(SERVICE_DOWN);
  });
});

describe("readProblem", () => {
  it("раскладывает ошибки полей по именам", async () => {
    const error = await readProblem(
      problem(422, {
        detail: "the step needs other fields",
        errors: [
          { location: "body.reviewer_id", message: "must differ from the assignee" },
          { location: "body.reviewer_id", message: "second message is ignored" },
          { location: "body.comment", message: "required for this step" },
        ],
      }),
    );
    expect(error.message).toBe("Проверьте отмеченные поля");
    expect(error.fields).toEqual({
      reviewer_id: "Проверяющий не может быть исполнителем",
      comment: "Заполните поле",
    });
    expect(error.fromService).toBe(false);
  });

  it("ошибку сервиса не показывает пользователю как есть", async () => {
    const error = await readProblem(problem(500, { detail: "unexpected error, see server logs" }));
    expect(error.message).toBe(SERVICE_DOWN);
    expect(error.fromService).toBe(true);
  });

  it("переживает тело не в JSON", async () => {
    const error = await readProblem(new Response("oops", { status: 403 }));
    expect(error.message).toBe("Вашей роли это недоступно");
  });
});

describe("request", () => {
  it("возвращает JSON при успехе", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response('{"id":1}', { status: 200 })));
    await expect(request("GET", "/api/v1/tasks/1")).resolves.toEqual({ id: 1 });
  });

  it("бросает ApiError с переводом", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(problem(403, { detail: "role client cannot do this" })),
    );
    await expect(request("GET", "/x")).rejects.toMatchObject({
      status: 403,
      message: "Вашей роли это недоступно",
    });
  });

  it("сбой сети отличает от ответа сервера", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
    const error = await request("GET", "/x").catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(0);
    expect((error as ApiError).fromService).toBe(true);
  });

  it("прерванный запрос пробрасывает как есть", async () => {
    const controller = new AbortController();
    controller.abort();
    const aborted = new DOMException("aborted", "AbortError");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(aborted));
    await expect(request("GET", "/x", { signal: controller.signal })).rejects.toBe(aborted);
  });
});
