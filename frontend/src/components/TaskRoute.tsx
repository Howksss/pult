import { ROUTE_STEPS, routeStep, TASK_LABELS, type TaskStatus } from "../tasks";

function stepClass(index: number, current: number, rejected: boolean): string {
  if (rejected && index === current) {
    return "route__step route__step--stopped";
  }
  if (index < current || (index === current && current === ROUTE_STEPS.length - 1)) {
    return "route__step route__step--done";
  }
  if (index === current) {
    return "route__step route__step--current";
  }
  return "route__step";
}

export function RouteBar({ status }: { status: TaskStatus }) {
  const current = routeStep(status);
  const rejected = status === "rejected";
  return (
    <span
      className="route-bar"
      role="img"
      aria-label={`Шаг ${current + 1} из ${ROUTE_STEPS.length}`}
    >
      {ROUTE_STEPS.map((step, index) => (
        <span key={step} className={stepClass(index, current, rejected)} />
      ))}
    </span>
  );
}

export function RouteSteps({ status }: { status: TaskStatus }) {
  const current = routeStep(status);
  const rejected = status === "rejected";
  return (
    <ol className="route" aria-label="Маршрут задачи">
      {ROUTE_STEPS.map((step, index) => (
        <li
          key={step}
          className={stepClass(index, current, rejected)}
          aria-current={index === current ? "step" : undefined}
        >
          <span className="route__mark" aria-hidden="true" />
          <span className="route__label">
            {rejected && index === current ? TASK_LABELS.rejected : step}
          </span>
        </li>
      ))}
    </ol>
  );
}
