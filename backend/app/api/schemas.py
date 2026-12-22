import json
from datetime import date, datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models import (
    BlockKind,
    ChangeRequestStatus,
    CheckMethod,
    CheckStatus,
    MemberRole,
    ScopeAccess,
    TaskStatus,
)
from app.services.check_config import normalize_config, normalize_target
from app.services.scope import normalize_glob
from app.services.status import BlockStatus

DETAILS_LIMIT = 8000


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class BlockOut(BaseModel):
    id: int
    kind: BlockKind
    name: str
    description: str | None
    x: float
    y: float
    status: BlockStatus
    reason: str | None
    checks_total: int
    checks_problem: int


class BlockCreate(StrictModel):
    kind: BlockKind
    name: str = Field(min_length=1, max_length=100)
    description: str | None = None
    x: float = 0
    y: float = 0


class BlockUpdate(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    description: str | None = None
    x: float | None = None
    y: float | None = None


class LinkOut(BaseModel):
    id: int
    source_block_id: int
    target_block_id: int
    label: str | None


class LinkUpdate(StrictModel):
    label: str | None = Field(max_length=100)


class LinkCreate(StrictModel):
    source_block_id: int
    target_block_id: int
    label: str | None = Field(default=None, max_length=100)


class GraphOut(BaseModel):
    project_id: int
    project_name: str
    generated_at: datetime
    blocks: list[BlockOut]
    links: list[LinkOut]


class ProbeResultIn(StrictModel):
    health_check_id: int
    status: CheckStatus
    checked_at: datetime
    latency_ms: int | None = Field(default=None, ge=0)
    message: str | None = Field(default=None, max_length=2000)
    error_kind: str | None = Field(default=None, pattern=r"^[a-z_]{1,40}$")
    details: dict[str, Any] | None = None

    @field_validator("details")
    @classmethod
    def details_fit(cls, value: dict[str, Any] | None) -> dict[str, Any] | None:
        if value is not None and len(json.dumps(value, ensure_ascii=False)) > DETAILS_LIMIT:
            raise ValueError(f"details must be at most {DETAILS_LIMIT} characters of JSON")
        return value


class ProbeBatchIn(StrictModel):
    results: list[ProbeResultIn] = Field(min_length=1, max_length=500)


class StatusChange(BaseModel):
    block_id: int
    previous: BlockStatus
    current: BlockStatus


class ProbeAccepted(BaseModel):
    accepted: int
    duplicates: int
    status_changes: list[StatusChange]


class ResultOut(BaseModel):
    checked_at: datetime
    status: CheckStatus
    latency_ms: int | None
    message: str | None
    error_kind: str | None
    details: dict[str, Any] | None


class HistoryPoint(BaseModel):
    checked_at: datetime
    status: CheckStatus
    latency_ms: int | None


class TimelineBucket(BaseModel):
    start: datetime
    ok: int
    warn: int
    fail: int


class CheckOut(BaseModel):
    id: int
    title: str
    name: str | None
    method: CheckMethod
    target: str
    interval_sec: int
    timeout_sec: int
    enabled: bool
    config: dict[str, Any]
    status: BlockStatus
    reason: str | None
    error_kind: str | None
    last: ResultOut | None
    history: list[HistoryPoint]
    timeline: list[TimelineBucket]
    failing_since: datetime | None


class BlockChecksOut(BaseModel):
    block_id: int
    generated_at: datetime
    checks: list[CheckOut]


def blank_to_none(value: str | None) -> str | None:
    if value is None:
        return None
    value = value.strip()
    return value or None


class CheckCreate(StrictModel):
    name: str | None = Field(default=None, max_length=120)
    method: CheckMethod
    target: str = Field(min_length=1, max_length=500)
    interval_sec: int = Field(default=60, ge=10, le=604_800)
    timeout_sec: int = Field(default=10, ge=1, le=60)
    enabled: bool = True
    config: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def valid_for_method(self) -> "CheckCreate":
        if self.timeout_sec > self.interval_sec:
            raise ValueError("таймаут не может быть больше интервала проверки")
        self.name = blank_to_none(self.name)
        self.target = normalize_target(self.method, self.target)
        self.config = normalize_config(self.method, self.config)
        return self


class CheckUpdate(StrictModel):
    name: str | None = Field(default=None, max_length=120)
    target: str | None = Field(default=None, min_length=1, max_length=500)
    interval_sec: int | None = Field(default=None, ge=10, le=604_800)
    timeout_sec: int | None = Field(default=None, ge=1, le=60)
    enabled: bool | None = None
    config: dict[str, Any] | None = None

    @model_validator(mode="after")
    def not_empty(self) -> "CheckUpdate":
        if not self.model_fields_set:
            raise ValueError("нужно передать хотя бы одно поле")
        return self


class ScopeOut(BaseModel):
    id: int
    path_glob: str
    access: ScopeAccess


class ScopeCreate(StrictModel):
    path_glob: str = Field(min_length=1, max_length=300)
    access: ScopeAccess = ScopeAccess.read

    @field_validator("path_glob")
    @classmethod
    def relative_glob(cls, value: str) -> str:
        return normalize_glob(value)


class ScopeUpdate(StrictModel):
    access: ScopeAccess


EMAIL = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"


class Credentials(StrictModel):
    email: str = Field(max_length=255, pattern=EMAIL)
    password: str = Field(min_length=1, max_length=200)

    @field_validator("email", mode="before")
    @classmethod
    def lower_email(cls, value: object) -> object:
        return value.strip().lower() if isinstance(value, str) else value


class RegisterIn(Credentials):
    password: str = Field(min_length=10, max_length=200)
    full_name: str = Field(min_length=1, max_length=150)


class MemberProject(BaseModel):
    id: int
    name: str
    role: MemberRole


class MeOut(BaseModel):
    id: int
    email: str
    full_name: str
    projects: list[MemberProject]


class ProjectCreate(StrictModel):
    name: str = Field(min_length=1, max_length=150)
    repo_full_name: str = Field(max_length=200, pattern=r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")


class ProjectCreated(MemberProject):
    probe_token: str


class ProjectOut(MemberProject):
    description: str | None
    repo_full_name: str
    default_branch: str
    created_at: datetime


class ProjectUpdate(StrictModel):
    name: str | None = Field(default=None, min_length=1, max_length=150)
    description: str | None = None
    default_branch: str | None = Field(default=None, min_length=1, max_length=100)

    @model_validator(mode="after")
    def not_empty(self) -> "ProjectUpdate":
        if not self.model_fields_set:
            raise ValueError("нужно передать хотя бы одно поле")
        return self


class MemberOut(BaseModel):
    user_id: int
    email: str
    full_name: str
    role: MemberRole


class MemberAdd(StrictModel):
    email: str = Field(max_length=255, pattern=EMAIL)
    role: MemberRole

    @field_validator("email", mode="before")
    @classmethod
    def lower_email(cls, value: object) -> object:
        return value.strip().lower() if isinstance(value, str) else value


class MemberUpdate(StrictModel):
    role: MemberRole


class ApiKeyCreate(StrictModel):
    name: str = Field(min_length=1, max_length=100)
    expires_in_days: int = Field(default=90, ge=1, le=365)


class ApiKeyOut(BaseModel):
    id: int
    name: str
    prefix: str
    created_at: datetime
    expires_at: datetime
    last_used_at: datetime | None


class ApiKeyCreated(ApiKeyOut):
    key: str


class UserRef(BaseModel):
    id: int
    full_name: str


class ChangeRequestRef(BaseModel):
    branch_name: str
    pr_number: int
    status: ChangeRequestStatus


class TaskCreate(StrictModel):
    title: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=4000)

    @field_validator("title")
    @classmethod
    def title_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("title must not be blank")
        return value.strip()

    @field_validator("description")
    @classmethod
    def description_or_none(cls, value: str | None) -> str | None:
        return blank_to_none(value)


class TaskQuery(BaseModel):
    status: TaskStatus | None = Field(default=None, description="Только задачи в этом статусе")
    block_id: int | None = Field(default=None, ge=1, description="Только задачи этого блока")
    author_id: int | None = Field(default=None, ge=1, description="Только задачи этого автора")
    assignee_id: int | None = Field(default=None, ge=1, description="Только задачи этого исполнителя")
    reviewer_id: int | None = Field(default=None, ge=1, description="Только задачи этого проверяющего")
    created_from: date | None = Field(default=None, description="Поставлены не раньше этой даты")
    created_to: date | None = Field(default=None, description="Поставлены не позже этой даты")


class TaskOut(BaseModel):
    id: int
    project_id: int
    block_id: int
    block_name: str
    title: str
    description: str | None
    status: TaskStatus
    author: UserRef
    assignee: UserRef | None
    reviewer: UserRef | None
    change_request: ChangeRequestRef | None
    created_at: datetime
    finished_at: datetime | None
    allowed_transitions: list[TaskStatus]


class TaskEventOut(BaseModel):
    id: int
    at: datetime
    actor: UserRef
    from_status: TaskStatus | None
    to_status: TaskStatus
    comment: str | None


class TaskDetail(TaskOut):
    events: list[TaskEventOut]


class TaskTransition(StrictModel):
    to: TaskStatus
    comment: str | None = Field(default=None, max_length=1000)
    assignee_id: int | None = Field(default=None, ge=1)
    reviewer_id: int | None = Field(default=None, ge=1)
    branch_name: str | None = Field(default=None, min_length=1, max_length=200)
    pr_number: int | None = Field(default=None, ge=1)

    @field_validator("comment", "branch_name")
    @classmethod
    def text_or_none(cls, value: str | None) -> str | None:
        return blank_to_none(value)


class ReportStatusCount(BaseModel):
    status: TaskStatus
    count: int


class ReportBlock(BaseModel):
    block_id: int
    block_name: str
    submitted: int
    approved: int


class ReportAssignee(BaseModel):
    user: UserRef
    assigned: int
    approved: int
    returned: int


class TaskReport(BaseModel):
    date_from: date
    date_to: date
    submitted: int
    approved: int
    rejected: int
    open: int
    returned: int
    avg_hours_to_decision: float | None
    avg_hours_to_approve: float | None
    by_status: list[ReportStatusCount]
    by_block: list[ReportBlock]
    by_assignee: list[ReportAssignee]


class WebhookCreate(StrictModel):
    url: str = Field(min_length=8, max_length=500)

    @field_validator("url")
    @classmethod
    def http_url(cls, value: str) -> str:
        value = value.strip()
        if not value.startswith(("http://", "https://")) or " " in value:
            raise ValueError("url must start with http:// or https://")
        return value


class WebhookOut(BaseModel):
    id: int
    url: str
    created_at: datetime


class WebhookCreated(WebhookOut):
    secret: str
