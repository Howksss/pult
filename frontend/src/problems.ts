export class ApiError extends Error {
  readonly status: number;
  readonly fields: Record<string, string>;

  constructor(status: number, message: string, fields: Record<string, string> = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fields = fields;
  }

  get fromService(): boolean {
    return this.status === 0 || this.status >= 500;
  }
}

const WHO: Record<string, string> = {
  "project owner": "владелец проекта",
  assignee: "исполнитель",
  reviewer: "проверяющий",
};

const STATE: Record<string, string> = {
  new: "ждёт согласования",
  running: "в работе",
  awaiting_review: "на проверке",
  approved: "принята",
  rejected: "отклонена",
  deployed: "выкачена",
  failed: "не выполнена",
};

const RULES: [RegExp, (match: RegExpMatchArray) => string][] = [
  [
    /^task is (\w+), it cannot move to \w+$/,
    (match) => `Задача уже ${STATE[match[1]] ?? match[1]}, этот шаг недоступен. Обновите страницу`,
  ],
  [
    /^only (?:the )?(project owner|assignee|reviewer) can move the task to \w+$/,
    (match) => `Этот шаг делает ${WHO[match[1]]}`,
  ],
  [
    /^Idempotency-Key was already used for another task$/,
    () => "Эта форма уже отправила другую задачу. Обновите страницу",
  ],
  [/^required for this step$/, () => "Заполните поле"],
  [/^Field required$/, () => "Заполните поле"],
  [/^must differ from the assignee$/, () => "Проверяющий не может быть исполнителем"],
  [/^must be an owner or developer of the project$/, () => "Нужен владелец или разработчик"],
  [/^title must not be blank$/, () => "Опишите задачу"],
  [/^String should have at most (\d+) characters?$/, (match) => `Не длиннее ${match[1]} символов`],
  [/^String should have at least (\d+) characters?$/, (match) => `Не короче ${match[1]} символов`],
  [/^Input should be greater than or equal to 1$/, () => "Нужно число больше нуля"],
  [/^Input should be a valid integer/, () => "Нужно целое число"],
  [/^date_from must not be after date_to$/, () => "Начало периода позже конца"],
  [
    /^the period must not be longer than (\d+) days$/,
    (match) => `Период не длиннее ${match[1]} дней`,
  ],
  [/^role \w+ cannot do this$/, () => "Вашей роли это недоступно"],
  [/^[a-z ]+ \d+ not found$/, () => "Не найдено: возможно, удалено"],
];

const GENERIC = new Set(["request validation failed", "the step needs other fields"]);

const BY_STATUS: Record<number, string> = {
  400: "Сервер не понял запрос",
  401: "Сессия закончилась, войдите снова",
  403: "Вашей роли это недоступно",
  404: "Не найдено: возможно, удалено",
  409: "Данные уже изменились. Обновите страницу",
  422: "Проверьте отмеченные поля",
};

export const SERVICE_DOWN = "Сервис не ответил. Введённое сохранено, попробуйте ещё раз";

export function translate(text: string, status: number): string {
  if (/[А-Яа-яЁё]/.test(text)) {
    return text.replace(/^Value error, /, "");
  }
  for (const [pattern, render] of RULES) {
    const match = text.match(pattern);
    if (match) {
      return render(match);
    }
  }
  return BY_STATUS[status] ?? SERVICE_DOWN;
}

interface Problem {
  detail?: string;
  errors?: { location?: string; message?: string }[];
}

export async function readProblem(response: Response): Promise<ApiError> {
  if (response.status >= 500) {
    return new ApiError(response.status, SERVICE_DOWN);
  }
  let problem: Problem = {};
  try {
    problem = (await response.json()) as Problem;
  } catch {
    problem = {};
  }
  const fields: Record<string, string> = {};
  for (const error of problem.errors ?? []) {
    const field = (error.location ?? "").split(".").pop() ?? "";
    if (field && !(field in fields)) {
      fields[field] = translate(error.message ?? "", response.status);
    }
  }
  const detail = problem.detail ?? "";
  const message = GENERIC.has(detail) ? BY_STATUS[422] : translate(detail, response.status);
  return new ApiError(response.status, message, fields);
}

export async function request<T>(method: string, url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { method, ...init });
  } catch (reason) {
    if (init?.signal?.aborted) {
      throw reason;
    }
    throw new ApiError(0, "Нет связи с сервером. Введённое сохранено, попробуйте ещё раз");
  }
  if (!response.ok) {
    throw await readProblem(response);
  }
  return (await response.json()) as T;
}
