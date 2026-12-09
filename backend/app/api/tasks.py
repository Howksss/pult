from collections.abc import Iterable, Sequence
from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Header, Query
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from sqlalchemy import Select, select
from sqlalchemy.orm import Session

from app.api.access import (
    OPERATE,
    VIEW,
    CurrentUser,
    SessionDep,
    member_role,
    require_block,
    require_project,
)
from app.api.graph import commit_or_conflict
from app.api.paging import PageDep
from app.api.problems import ProblemError, not_found
from app.api.schemas import (
    ChangeRequestRef,
    TaskCreate,
    TaskDetail,
    TaskEventOut,
    TaskOut,
    TaskQuery,
    TaskTransition,
    UserRef,
)
from app.models import (
    AgentTask,
    AppUser,
    Block,
    ChangeRequest,
    ChangeRequestStatus,
    ProjectMember,
    TaskEvent,
    TaskStatus,
)
from app.services.graph_status import as_utc
from app.services.task_route import ACTOR_NAMES, FINAL, ROUTE, Step, allowed_moves, can_act

router = APIRouter(prefix="/api/v1", tags=["tasks"])

KEY_REUSED = "Idempotency-Key was already used for another task"


def day_start(day: date) -> datetime:
    return datetime.combine(day, time.min, tzinfo=UTC)


def people(session: Session, user_ids: Iterable[int | None]) -> dict[int, UserRef]:
    wanted = {user_id for user_id in user_ids if user_id is not None}
    rows = session.execute(select(AppUser.id, AppUser.full_name).where(AppUser.id.in_(wanted)))
    return {row.id: UserRef(id=row.id, full_name=row.full_name) for row in rows}


def person(names: dict[int, UserRef], user_id: int | None) -> UserRef | None:
    return names[user_id] if user_id is not None else None


def request_ref(request: ChangeRequest | None) -> ChangeRequestRef | None:
    if request is None:
        return None
    return ChangeRequestRef(
        branch_name=request.branch_name, pr_number=request.pr_number, status=request.status
    )


def task_views(session: Session, user: AppUser, tasks: Sequence[AgentTask]) -> list[TaskOut]:
    if not tasks:
        return []
    names = people(
        session,
        [user_id for task in tasks for user_id in (task.author_id, task.assignee_id, task.reviewer_id)],
    )
    blocks = {
        row.id: row
        for row in session.execute(
            select(Block.id, Block.name, Block.project_id).where(
                Block.id.in_({task.block_id for task in tasks})
            )
        )
    }
    requests = {
        row.task_id: row
        for row in session.scalars(
            select(ChangeRequest).where(ChangeRequest.task_id.in_([task.id for task in tasks]))
        )
    }
    role = member_role(session, user, blocks[tasks[0].block_id].project_id)
    return [
        TaskOut(
            id=task.id,
            project_id=blocks[task.block_id].project_id,
            block_id=task.block_id,
            block_name=blocks[task.block_id].name,
            title=task.title,
            description=task.description,
            status=task.status,
            author=names[task.author_id],
            assignee=person(names, task.assignee_id),
            reviewer=person(names, task.reviewer_id),
            change_request=request_ref(requests.get(task.id)),
            created_at=as_utc(task.created_at),
            finished_at=as_utc(task.finished_at) if task.finished_at else None,
            allowed_transitions=allowed_moves(task, user.id, role),
        )
        for task in tasks
    ]


def task_detail(session: Session, user: AppUser, task: AgentTask) -> TaskDetail:
    view = task_views(session, user, [task])[0]
    events = session.scalars(
        select(TaskEvent).where(TaskEvent.task_id == task.id).order_by(TaskEvent.id)
    ).all()
    names = people(session, [event.actor_id for event in events])
    return TaskDetail(
        **view.model_dump(),
        events=[
            TaskEventOut(
                id=event.id,
                at=as_utc(event.created_at),
                actor=names[event.actor_id],
                from_status=event.from_status,
                to_status=event.to_status,
                comment=event.comment,
            )
            for event in events
        ],
    )


def load_task(session: Session, user: AppUser, task_id: int) -> AgentTask:
    task = session.get(AgentTask, task_id)
    if task is None:
        raise not_found("task", task_id)
    try:
        require_block(session, user, task.block_id, VIEW)
    except ProblemError as error:
        raise not_found("task", task_id) from error
    return task


@router.post("/blocks/{block_id}/tasks", response_model=TaskDetail, status_code=201)
def create_task(
    block_id: int,
    payload: TaskCreate,
    idempotency_key: Annotated[str, Header(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")],
    session: SessionDep,
    user: CurrentUser,
) -> TaskDetail | JSONResponse:
    require_block(session, user, block_id, VIEW)
    existing = session.scalar(
        select(AgentTask).where(AgentTask.author_id == user.id, AgentTask.idempotency_key == idempotency_key)
    )
    if existing is not None:
        if existing.block_id != block_id or existing.title != payload.title:
            raise ProblemError(409, "conflict", "Conflict", KEY_REUSED)
        return JSONResponse(jsonable_encoder(task_detail(session, user, existing)), status_code=200)
    task = AgentTask(
        block_id=block_id,
        author_id=user.id,
        title=payload.title,
        description=payload.description,
        idempotency_key=idempotency_key,
    )
    session.add(task)
    session.flush()
    session.add(TaskEvent(task_id=task.id, actor_id=user.id, from_status=None, to_status=TaskStatus.new))
    commit_or_conflict(session, KEY_REUSED)
    return task_detail(session, user, task)


def filter_tasks(query: Select[tuple[AgentTask]], filters: TaskQuery) -> Select[tuple[AgentTask]]:
    equal: list[tuple[Any, Any]] = [
        (AgentTask.status, filters.status),
        (AgentTask.block_id, filters.block_id),
        (AgentTask.author_id, filters.author_id),
        (AgentTask.assignee_id, filters.assignee_id),
        (AgentTask.reviewer_id, filters.reviewer_id),
    ]
    for column, value in equal:
        if value is not None:
            query = query.where(column == value)
    if filters.created_from is not None:
        query = query.where(AgentTask.created_at >= day_start(filters.created_from))
    if filters.created_to is not None:
        query = query.where(AgentTask.created_at < day_start(filters.created_to + timedelta(days=1)))
    return query


@router.get("/projects/{project_id}/tasks", response_model=list[TaskOut])
def list_tasks(
    project_id: int,
    session: SessionDep,
    user: CurrentUser,
    page: PageDep,
    filters: Annotated[TaskQuery, Query()],
) -> list[TaskOut]:
    require_project(session, user, project_id, VIEW)
    query = filter_tasks(
        select(AgentTask)
        .join(Block, Block.id == AgentTask.block_id)
        .where(Block.project_id == project_id)
        .order_by(AgentTask.id.desc()),
        filters,
    )
    return task_views(session, user, session.scalars(page.query(session, query)).all())


@router.get("/tasks/{task_id}", response_model=TaskDetail)
def get_task(task_id: int, session: SessionDep, user: CurrentUser) -> TaskDetail:
    return task_detail(session, user, load_task(session, user, task_id))


def missing_fields(payload: TaskTransition, step: Step) -> list[dict[str, str]]:
    return [
        {"location": f"body.{name}", "message": "required for this step"}
        for name in step.needs
        if getattr(payload, name) is None
    ]


def assignment_errors(session: Session, project_id: int, payload: TaskTransition) -> list[dict[str, str]]:
    roles = dict(
        session.execute(
            select(ProjectMember.user_id, ProjectMember.role).where(
                ProjectMember.project_id == project_id,
                ProjectMember.user_id.in_([payload.assignee_id, payload.reviewer_id]),
            )
        )
        .tuples()
        .all()
    )
    errors = [
        {"location": f"body.{name}", "message": "must be an owner or developer of the project"}
        for name in ("assignee_id", "reviewer_id")
        if roles.get(getattr(payload, name)) not in OPERATE
    ]
    if payload.assignee_id == payload.reviewer_id:
        errors.append({"location": "body.reviewer_id", "message": "must differ from the assignee"})
    return errors


def submit_change(session: Session, task: AgentTask, branch_name: str, pr_number: int) -> None:
    request = session.scalar(select(ChangeRequest).where(ChangeRequest.task_id == task.id))
    if request is None:
        session.add(ChangeRequest(task_id=task.id, branch_name=branch_name, pr_number=pr_number))
        return
    request.branch_name = branch_name
    request.pr_number = pr_number
    request.status = ChangeRequestStatus.open
    request.reviewer_id = None
    request.reviewed_at = None


def review_change(session: Session, task: AgentTask, user: AppUser, target: TaskStatus) -> None:
    request = session.scalar(select(ChangeRequest).where(ChangeRequest.task_id == task.id))
    if request is None:
        return
    request.status = (
        ChangeRequestStatus.approved
        if target is TaskStatus.approved
        else ChangeRequestStatus.changes_requested
    )
    request.reviewer_id = user.id
    request.reviewed_at = datetime.now(UTC)


def apply_step(session: Session, task: AgentTask, user: AppUser, payload: TaskTransition) -> None:
    source = task.status
    if source is TaskStatus.new and payload.to is TaskStatus.running:
        task.assignee_id = payload.assignee_id
        task.reviewer_id = payload.reviewer_id
    if payload.to is TaskStatus.awaiting_review and payload.branch_name and payload.pr_number:
        submit_change(session, task, payload.branch_name, payload.pr_number)
    if source is TaskStatus.awaiting_review:
        review_change(session, task, user, payload.to)
    task.status = payload.to
    if payload.to in FINAL:
        task.finished_at = datetime.now(UTC)
    session.add(
        TaskEvent(
            task_id=task.id,
            actor_id=user.id,
            from_status=source,
            to_status=payload.to,
            comment=payload.comment,
        )
    )


@router.post("/tasks/{task_id}/transitions", response_model=TaskDetail)
def move_task(task_id: int, payload: TaskTransition, session: SessionDep, user: CurrentUser) -> TaskDetail:
    task = load_task(session, user, task_id)
    step = ROUTE.get((task.status, payload.to))
    if step is None:
        detail = f"task is {task.status.value}, it cannot move to {payload.to.value}"
        raise ProblemError(409, "conflict", "Conflict", detail)
    project_id = session.get_one(Block, task.block_id).project_id
    if not can_act(step, task, user.id, member_role(session, user, project_id)):
        detail = f"only {ACTOR_NAMES[step.actor]} can move the task to {payload.to.value}"
        raise ProblemError(403, "forbidden", "Forbidden", detail)
    errors = missing_fields(payload, step)
    if not errors and "assignee_id" in step.needs:
        errors = assignment_errors(session, project_id, payload)
    if errors:
        raise ProblemError(422, "validation", "Unprocessable Entity", "the step needs other fields", errors)
    apply_step(session, task, user, payload)
    session.commit()
    return task_detail(session, user, task)
