from dataclasses import dataclass
from typing import Literal

from app.models import AgentTask, MemberRole, TaskStatus

Actor = Literal["owner", "assignee", "reviewer"]


@dataclass(frozen=True)
class Step:
    actor: Actor
    needs: tuple[str, ...]


ROUTE: dict[tuple[TaskStatus, TaskStatus], Step] = {
    (TaskStatus.new, TaskStatus.running): Step("owner", ("assignee_id", "reviewer_id")),
    (TaskStatus.new, TaskStatus.rejected): Step("owner", ("comment",)),
    (TaskStatus.running, TaskStatus.awaiting_review): Step("assignee", ("branch_name", "pr_number")),
    (TaskStatus.awaiting_review, TaskStatus.approved): Step("reviewer", ()),
    (TaskStatus.awaiting_review, TaskStatus.running): Step("reviewer", ("comment",)),
}

FINAL = frozenset({TaskStatus.approved, TaskStatus.rejected})

ACTOR_NAMES: dict[Actor, str] = {
    "owner": "the project owner",
    "assignee": "the assignee",
    "reviewer": "the reviewer",
}


def can_act(step: Step, task: AgentTask, user_id: int, role: MemberRole | None) -> bool:
    if step.actor == "owner":
        return role is MemberRole.owner
    if step.actor == "assignee":
        return task.assignee_id == user_id
    return task.reviewer_id == user_id


def allowed_moves(task: AgentTask, user_id: int, role: MemberRole | None) -> list[TaskStatus]:
    return [
        target
        for (source, target), step in ROUTE.items()
        if source == task.status and can_act(step, task, user_id, role)
    ]
