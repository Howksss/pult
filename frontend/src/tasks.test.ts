import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseRoute, useRoute } from "./route";
import {
  actionKind,
  daysAgo,
  defaultTasksApi,
  isoDay,
  NO_FILTERS,
  routeStep,
  toQuery,
} from "./tasks";

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch(body: unknown, headers: Record<string, string> = {}) {
  const fetchMock = vi
    .fn()
    .mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers })),
    );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("маршрут задачи в интерфейсе", () => {
  it("номер шага по статусу", () => {
    expect(routeStep("new")).toBe(0);
    expect(routeStep("running")).toBe(1);
    expect(routeStep("rejected")).toBe(1);
    expect(routeStep("awaiting_review")).toBe(2);
    expect(routeStep("approved")).toBe(3);
  });

  it("вид формы по переходу", () => {
    expect(actionKind("new", "running")).toBe("assign");
    expect(actionKind("new", "rejected")).toBe("reject");
    expect(actionKind("running", "awaiting_review")).toBe("submit");
    expect(actionKind("awaiting_review", "approved")).toBe("accept");
    expect(actionKind("awaiting_review", "running")).toBe("return");
  });
});

describe("фильтры списка", () => {
  it("пустые фильтры не попадают в запрос", () => {
    expect(toQuery(NO_FILTERS, 7)).toEqual({
      status: undefined,
      block_id: undefined,
      created_from: undefined,
      created_to: undefined,
    });
  });

  it("участие подставляет текущего пользователя", () => {
    const query = toQuery(
      { status: "running", blockId: "3", involvement: "reviewer_id", from: "2026-12-01", to: "" },
      7,
    );
    expect(query).toMatchObject({
      status: "running",
      block_id: 3,
      reviewer_id: 7,
      created_from: "2026-12-01",
    });
  });
});

describe("даты", () => {
  it("день в формате ISO и сдвиг назад", () => {
    const today = new Date(2026, 11, 9);
    expect(isoDay(today)).toBe("2026-12-09");
    expect(daysAgo(29, today)).toBe("2026-11-10");
  });
});

describe("адреса экранов", () => {
  it("разбирает хэш", () => {
    expect(parseRoute("#/tasks")).toEqual({ screen: "tasks" });
    expect(parseRoute("#/tasks/12")).toEqual({ screen: "task", taskId: 12 });
    expect(parseRoute("#/report")).toEqual({ screen: "report" });
    expect(parseRoute("#/blocks/5")).toEqual({ screen: "board", blockId: 5 });
    expect(parseRoute("")).toEqual({ screen: "board", blockId: null });
  });

  it("следит за сменой хэша", () => {
    const { result, unmount } = renderHook(() => useRoute());
    act(() => {
      window.location.hash = "#/report";
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    expect(result.current).toEqual({ screen: "report" });
    unmount();
    window.location.hash = "";
  });
});

describe("запросы к API задач", () => {
  it("задача уходит с ключом повтора", async () => {
    const fetchMock = stubFetch({ id: 1 });
    await defaultTasksApi.create(5, "POS не отвечает", "", "key-1");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/v1/blocks/5/tasks");
    expect(init.headers["Idempotency-Key"]).toBe("key-1");
    expect(JSON.parse(init.body)).toEqual({ title: "POS не отвечает", description: null });
  });

  it("список берёт общее число из заголовка", async () => {
    const fetchMock = stubFetch([{ id: 2 }], { "X-Total-Count": "41" });
    const page = await defaultTasksApi.list(1, { status: "new", block_id: undefined, limit: 50 });
    expect(page).toEqual({ items: [{ id: 2 }], total: 41 });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/v1/projects/1/tasks?status=new&limit=50");
  });

  it("список без фильтров и с ошибкой", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 404 })));
    await expect(defaultTasksApi.list(1, {})).rejects.toMatchObject({ status: 404 });
  });

  it("переход, отчёт, участники и блоки", async () => {
    const fetchMock = stubFetch({});
    await defaultTasksApi.move(3, { to: "approved" });
    await defaultTasksApi.get(3);
    await defaultTasksApi.report(1, "2026-11-01", "2026-11-30");
    await defaultTasksApi.members(1);
    await defaultTasksApi.blocks(1);
    expect(fetchMock.mock.calls.map((call) => call[0])).toEqual([
      "/api/v1/tasks/3/transitions",
      "/api/v1/tasks/3",
      "/api/v1/projects/1/task-report?date_from=2026-11-01&date_to=2026-11-30",
      "/api/v1/projects/1/members",
      "/api/v1/projects/1/blocks",
    ]);
  });
});
