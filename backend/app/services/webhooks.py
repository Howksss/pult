import hashlib
import hmac
import json
import logging
import time
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.integrations.telegram import TelegramNotifier, format_task_event
from app.models import AgentTask, AppUser, Block, TaskEvent, Webhook
from app.services.checks import BlockedAddressError, Guard, url_port
from app.services.graph_status import as_utc

EVENT_TYPE = "task.status_changed"
MAX_ATTEMPTS = 6
BATCH = 50
TIMEOUT_SEC = 5
FIRST_DELAY_SEC = 30

logger = logging.getLogger("pult.webhooks")


def signature(secret: str, timestamp: int, body: bytes) -> str:
    message = str(timestamp).encode() + b"." + body
    return "sha256=" + hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()


def retry_delay(attempts: int) -> timedelta:
    return timedelta(seconds=FIRST_DELAY_SEC * 2 ** (attempts - 1))


def user_ref(session: Session, user_id: int | None) -> dict[str, Any] | None:
    if user_id is None:
        return None
    user = session.get_one(AppUser, user_id)
    return {"id": user.id, "full_name": user.full_name}


def event_payload(session: Session, event: TaskEvent) -> dict[str, Any]:
    task = session.get_one(AgentTask, event.task_id)
    block = session.get_one(Block, task.block_id)
    return {
        "id": event.id,
        "type": EVENT_TYPE,
        "occurred_at": as_utc(event.created_at).isoformat(),
        "project_id": block.project_id,
        "task": {
            "id": task.id,
            "title": task.title,
            "block_id": block.id,
            "block_name": block.name,
            "status": event.to_status.value,
            "assignee": user_ref(session, task.assignee_id),
            "reviewer": user_ref(session, task.reviewer_id),
        },
        "change": {
            "from_status": event.from_status.value if event.from_status else None,
            "to_status": event.to_status.value,
            "actor": user_ref(session, event.actor_id),
            "comment": event.comment,
        },
    }


def post_event(client: httpx.Client, guard: Guard, hook: Webhook, body: bytes) -> bool:
    timestamp = int(time.time())
    url = httpx.URL(hook.url)
    headers = {
        "Content-Type": "application/json",
        "Host": url.netloc.decode("ascii"),
        "X-Pult-Event": EVENT_TYPE,
        "X-Pult-Timestamp": str(timestamp),
        "X-Pult-Signature": signature(hook.secret, timestamp, body),
    }
    try:
        address = guard.address(url.host, url_port(url))
        response = client.post(
            url.copy_with(host=address),
            content=body,
            headers=headers,
            extensions={"sni_hostname": url.host},
            timeout=TIMEOUT_SEC,
        )
    except (httpx.HTTPError, OSError, BlockedAddressError) as error:
        logger.warning("webhook %s failed: %s", hook.id, error.__class__.__name__)
        return False
    if not response.is_success:
        logger.warning("webhook %s answered %s", hook.id, response.status_code)
    return response.is_success


def deliver(session: Session, client: httpx.Client, guard: Guard, event: TaskEvent) -> tuple[bool, str]:
    payload = event_payload(session, event)
    body = json.dumps(payload, ensure_ascii=False).encode()
    hooks = session.scalars(select(Webhook).where(Webhook.project_id == payload["project_id"])).all()
    results = [post_event(client, guard, hook, body) for hook in hooks]
    return all(results), format_task_event(payload)


def deliver_due(
    session: Session,
    client: httpx.Client,
    notifier: TelegramNotifier,
    guard: Guard,
    now: datetime | None = None,
) -> int:
    moment = now or datetime.now(UTC)
    events = session.scalars(
        select(TaskEvent)
        .where(
            TaskEvent.delivered_at.is_(None),
            TaskEvent.attempts < MAX_ATTEMPTS,
            TaskEvent.next_attempt_at <= moment,
        )
        .order_by(TaskEvent.id)
        .limit(BATCH)
    ).all()
    for event in events:
        delivered, text = deliver(session, client, guard, event)
        if event.attempts == 0:
            notifier.send(text)
        if delivered:
            event.delivered_at = moment
        else:
            event.attempts += 1
            event.next_attempt_at = moment + retry_delay(event.attempts)
        session.commit()
    return len(events)
