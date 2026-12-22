import { useEffect, useState, type FormEvent } from "react";
import { ApiError } from "../problems";
import {
  daysAgo,
  defaultTasksApi,
  isoDay,
  TASK_LABELS,
  type TaskReport as Report,
  type TasksApi,
} from "../tasks";

function hours(value: number | null): string {
  if (value === null) {
    return "—";
  }
  if (value < 1) {
    return `${Math.round(value * 60)} мин`;
  }
  return `${value.toLocaleString("ru-RU", { maximumFractionDigits: 1 })} ч`;
}

interface TaskReportProps {
  projectId: number;
  api?: TasksApi;
  today?: Date;
}

export function TaskReport({
  projectId,
  api = defaultTasksApi,
  today = new Date(),
}: TaskReportProps) {
  const [period, setPeriod] = useState(() => ({ from: daysAgo(29, today), to: isoDay(today) }));
  const [from, setFrom] = useState(period.from);
  const [to, setTo] = useState(period.to);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    setError(null);
    api
      .report(projectId, period.from, period.to)
      .then(setReport)
      .catch((reason: unknown) =>
        setError(reason instanceof ApiError ? reason.message : String(reason)),
      )
      .finally(() => setLoading(false));
  }, [api, projectId, period]);

  const show = (event: FormEvent) => {
    event.preventDefault();
    setPeriod({ from, to });
  };

  return (
    <section className="page" aria-labelledby="report-title">
      <header className="page__head">
        <h1 id="report-title" className="page__title">
          Отчёт по задачам
        </h1>
      </header>
      <form className="filters" onSubmit={show} aria-label="Период">
        <label className="field">
          <span className="field__label">С</span>
          <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
        </label>
        <label className="field">
          <span className="field__label">по</span>
          <input type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </label>
        <button type="submit" className="glass-button" disabled={loading}>
          {loading ? "Считаем…" : "Показать"}
        </button>
      </form>
      {error && (
        <p className="check-form__error" role="alert">
          {error}
        </p>
      )}
      {report && (
        <>
          <dl className="numbers">
            <div className="numbers__item">
              <dt>поставлено</dt>
              <dd>{report.submitted}</dd>
            </div>
            <div className="numbers__item">
              <dt>принято</dt>
              <dd>{report.approved}</dd>
            </div>
            <div className="numbers__item">
              <dt>отклонено</dt>
              <dd>{report.rejected}</dd>
            </div>
            <div className="numbers__item">
              <dt>ещё открыто</dt>
              <dd>{report.open}</dd>
            </div>
            <div className="numbers__item">
              <dt>возвратов на доработку</dt>
              <dd>{report.returned}</dd>
            </div>
            <div className="numbers__item">
              <dt>до решения владельца</dt>
              <dd>{hours(report.avg_hours_to_decision)}</dd>
            </div>
            <div className="numbers__item">
              <dt>до принятия</dt>
              <dd>{hours(report.avg_hours_to_approve)}</dd>
            </div>
          </dl>
          {report.submitted === 0 ? (
            <p className="page__empty">За этот период задач не ставили</p>
          ) : (
            <div className="report-tables">
              <table className="grid">
                <caption>По статусам</caption>
                <thead>
                  <tr>
                    <th scope="col">Статус</th>
                    <th scope="col">Задач</th>
                  </tr>
                </thead>
                <tbody>
                  {report.by_status.map((row) => (
                    <tr key={row.status}>
                      <td>{TASK_LABELS[row.status]}</td>
                      <td className="grid__num">{row.count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <table className="grid">
                <caption>По блокам</caption>
                <thead>
                  <tr>
                    <th scope="col">Блок</th>
                    <th scope="col">Поставлено</th>
                    <th scope="col">Принято</th>
                  </tr>
                </thead>
                <tbody>
                  {report.by_block.map((row) => (
                    <tr key={row.block_id}>
                      <td>{row.block_name}</td>
                      <td className="grid__num">{row.submitted}</td>
                      <td className="grid__num">{row.approved}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <table className="grid">
                <caption>По исполнителям</caption>
                <thead>
                  <tr>
                    <th scope="col">Исполнитель</th>
                    <th scope="col">Назначено</th>
                    <th scope="col">Принято</th>
                    <th scope="col">Возвратов</th>
                  </tr>
                </thead>
                <tbody>
                  {report.by_assignee.map((row) => (
                    <tr key={row.user.id}>
                      <td>{row.user.full_name}</td>
                      <td className="grid__num">{row.assigned}</td>
                      <td className="grid__num">{row.approved}</td>
                      <td className="grid__num">{row.returned}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
