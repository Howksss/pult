from collections import Counter
from collections.abc import Sequence
from datetime import UTC, date, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select

from app.api.access import OPERATE, CurrentUser, SessionDep, require_project
from app.api.problems import ProblemError
from app.api.schemas import ReportAssignee, ReportBlock, ReportStatusCount, TaskReport, UserRef
from app.api.tasks import day_start, people
from app.models import AgentTask, Block, TaskEvent, TaskStatus
from app.services.graph_status import as_utc

router = APIRouter(prefix="/api/v1", tags=["tasks"])

DEFAULT_DAYS = 30
MAX_DAYS = 366
OPEN = frozenset({TaskStatus.new, TaskStatus.running, TaskStatus.awaiting_review})


class ReportPeriod:
    def __init__(
        self,
        date_from: Annotated[date | None, Query(description="Первый день периода")] = None,
        date_to: Annotated[date | None, Query(description="Последний день периода")] = None,
    ) -> None:
        self.date_to = date_to or datetime.now(UTC).date()
        self.date_from = date_from or self.date_to - timedelta(days=DEFAULT_DAYS - 1)
        if self.date_from > self.date_to:
            raise ProblemError(
                422, "validation", "Unprocessable Entity", "date_from must not be after date_to"
            )
        if (self.date_to - self.date_from).days >= MAX_DAYS:
            raise ProblemError(
                422,
                "validation",
                "Unprocessable Entity",
                f"the period must not be longer than {MAX_DAYS} days",
            )


def hours_between(start: datetime, end: datetime) -> float:
    return (as_utc(end) - as_utc(start)).total_seconds() / 3600


def average(values: list[float]) -> float | None:
    return round(sum(values) / len(values), 2) if values else None


class Timings:
    def __init__(self, tasks: Sequence[AgentTask], events: Sequence[TaskEvent]) -> None:
        created = {task.id: task.created_at for task in tasks}
        self.decisions: list[float] = []
        self.returned: Counter[int] = Counter()
        for event in events:
            if event.from_status is TaskStatus.new:
                self.decisions.append(hours_between(created[event.task_id], event.created_at))
            if event.from_status is TaskStatus.awaiting_review and event.to_status is TaskStatus.running:
                self.returned[event.task_id] += 1
        self.approvals = [
            hours_between(task.created_at, task.finished_at)
            for task in tasks
            if task.status is TaskStatus.approved and task.finished_at is not None
        ]


def by_block(tasks: Sequence[AgentTask], names: dict[int, str]) -> list[ReportBlock]:
    submitted = Counter(task.block_id for task in tasks)
    approved = Counter(task.block_id for task in tasks if task.status is TaskStatus.approved)
    return [
        ReportBlock(
            block_id=block_id, block_name=names[block_id], submitted=count, approved=approved[block_id]
        )
        for block_id, count in submitted.most_common()
    ]


def by_assignee(
    tasks: Sequence[AgentTask], users: dict[int, UserRef], returned: Counter[int]
) -> list[ReportAssignee]:
    assigned: Counter[int] = Counter()
    approved: Counter[int] = Counter()
    returns: Counter[int] = Counter()
    for task in tasks:
        if task.assignee_id is None:
            continue
        assigned[task.assignee_id] += 1
        if task.status is TaskStatus.approved:
            approved[task.assignee_id] += 1
        returns[task.assignee_id] += returned[task.id]
    return [
        ReportAssignee(
            user=users[user_id], assigned=count, approved=approved[user_id], returned=returns[user_id]
        )
        for user_id, count in assigned.most_common()
    ]


@router.get("/projects/{project_id}/task-report", response_model=TaskReport)
def task_report(
    project_id: int,
    session: SessionDep,
    user: CurrentUser,
    period: Annotated[ReportPeriod, Depends()],
) -> TaskReport:
    require_project(session, user, project_id, OPERATE)
    tasks = session.scalars(
        select(AgentTask)
        .join(Block, Block.id == AgentTask.block_id)
        .where(
            Block.project_id == project_id,
            AgentTask.created_at >= day_start(period.date_from),
            AgentTask.created_at < day_start(period.date_to + timedelta(days=1)),
        )
        .order_by(AgentTask.id)
    ).all()
    events = session.scalars(
        select(TaskEvent).where(TaskEvent.task_id.in_([task.id for task in tasks])).order_by(TaskEvent.id)
    ).all()
    block_names = dict(
        session.execute(select(Block.id, Block.name).where(Block.project_id == project_id)).tuples().all()
    )
    timings = Timings(tasks, events)
    statuses = Counter(task.status for task in tasks)
    return TaskReport(
        date_from=period.date_from,
        date_to=period.date_to,
        submitted=len(tasks),
        approved=statuses[TaskStatus.approved],
        rejected=statuses[TaskStatus.rejected],
        open=sum(statuses[status] for status in OPEN),
        returned=sum(timings.returned.values()),
        avg_hours_to_decision=average(timings.decisions),
        avg_hours_to_approve=average(timings.approvals),
        by_status=[ReportStatusCount(status=status, count=count) for status, count in statuses.most_common()],
        by_block=by_block(tasks, block_names),
        by_assignee=by_assignee(
            tasks, people(session, [task.assignee_id for task in tasks]), timings.returned
        ),
    )
