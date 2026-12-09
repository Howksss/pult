import secrets

from fastapi import APIRouter, Response
from sqlalchemy import select

from app.api.access import EDIT, CurrentUser, SessionDep, require_project
from app.api.graph import commit_or_conflict
from app.api.problems import ProblemError, not_found
from app.api.schemas import WebhookCreate, WebhookCreated, WebhookOut
from app.models import Webhook

router = APIRouter(prefix="/api/v1", tags=["tasks"])


def webhook_out(row: Webhook) -> WebhookOut:
    return WebhookOut(id=row.id, url=row.url, created_at=row.created_at)


@router.get("/projects/{project_id}/webhooks", response_model=list[WebhookOut])
def list_webhooks(project_id: int, session: SessionDep, user: CurrentUser) -> list[WebhookOut]:
    require_project(session, user, project_id, EDIT)
    rows = session.scalars(select(Webhook).where(Webhook.project_id == project_id).order_by(Webhook.id))
    return [webhook_out(row) for row in rows]


@router.post("/projects/{project_id}/webhooks", response_model=WebhookCreated, status_code=201)
def create_webhook(
    project_id: int, payload: WebhookCreate, session: SessionDep, user: CurrentUser
) -> WebhookCreated:
    require_project(session, user, project_id, EDIT)
    row = Webhook(project_id=project_id, url=payload.url, secret=secrets.token_hex(32))
    session.add(row)
    commit_or_conflict(session, f"{payload.url} is already subscribed to the project")
    return WebhookCreated(**webhook_out(row).model_dump(), secret=row.secret)


@router.delete("/webhooks/{webhook_id}", status_code=204)
def delete_webhook(webhook_id: int, session: SessionDep, user: CurrentUser) -> Response:
    row = session.get(Webhook, webhook_id)
    if row is None:
        raise not_found("webhook", webhook_id)
    try:
        require_project(session, user, row.project_id, EDIT)
    except ProblemError as error:
        if error.status == 404:
            raise not_found("webhook", webhook_id) from error
        raise
    session.delete(row)
    session.commit()
    return Response(status_code=204)
