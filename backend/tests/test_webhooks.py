import hashlib
import hmac
import json
from datetime import UTC, datetime, timedelta

import httpx
from jsonschema import Draft202012Validator
from sqlalchemy import select, update

from app import worker
from app.integrations.telegram import TelegramNotifier, format_task_event
from app.models import TaskEvent, Webhook
from app.services.checks import Guard
from app.services.webhooks import MAX_ATTEMPTS, deliver_due, retry_delay, signature
from tests.contract import contract
from tests.test_tasks import approve, submit

PUBLIC = "93.184.216.34"


def public_guard() -> Guard:
    return Guard(resolve=lambda host, port: [PUBLIC])


class Receiver:
    def __init__(self, status_code: int = 200) -> None:
        self.status_code = status_code
        self.requests: list[httpx.Request] = []
        self.client = httpx.Client(transport=httpx.MockTransport(self.handle))

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return httpx.Response(self.status_code)


class FakeNotifier(TelegramNotifier):
    def __init__(self) -> None:
        super().__init__("token", "chat")
        self.texts: list[str] = []

    def send(self, text: str) -> bool:
        self.texts.append(text)
        return True


def subscribe(db, project_id: int, url: str = "https://hooks.example.com/pult") -> None:
    with db() as session:
        session.add(Webhook(project_id=project_id, url=url, secret="s" * 64))
        session.commit()


def queued(db) -> list[TaskEvent]:
    with db() as session:
        return list(session.scalars(select(TaskEvent).order_by(TaskEvent.id)))


def later() -> datetime:
    return datetime.now(UTC) + timedelta(seconds=1)


def test_signature_is_hmac_of_timestamp_and_body():
    expected = hmac.new(b"secret", b"1700000000.{}", hashlib.sha256).hexdigest()
    assert signature("secret", 1_700_000_000, b"{}") == f"sha256={expected}"


def test_retry_delay_doubles():
    assert [retry_delay(attempt).total_seconds() for attempt in range(1, 5)] == [30, 60, 120, 240]


def test_events_reach_subscribers_signed_and_matching_the_contract(client, pilot, team, db):
    subscribe(db, pilot["project"])
    task_id = submit(team["client"].client, pilot["pos"]).json()["id"]
    approve(client, task_id, team)
    receiver = Receiver()
    notifier = FakeNotifier()
    with db() as session:
        assert deliver_due(session, receiver.client, notifier, public_guard(), later()) == 2

    assert [request.url.host for request in receiver.requests] == [PUBLIC, PUBLIC]
    request = receiver.requests[1]
    assert (
        request.headers["host"] == "hooks.example.com"
        and request.headers["x-pult-event"] == "task.status_changed"
    )
    timestamp = int(request.headers["x-pult-timestamp"])
    assert request.headers["x-pult-signature"] == signature("s" * 64, timestamp, request.content)
    payload = json.loads(request.content)
    schema = {
        **contract()["components"]["schemas"]["TaskStatusChanged"],
        "components": contract()["components"],
    }
    assert not list(Draft202012Validator(schema).iter_errors(payload))
    assert payload["change"] == {
        "from_status": "new",
        "to_status": "running",
        "actor": {"id": team["owner"].user_id, "full_name": "Тестер"},
        "comment": None,
    }
    assert payload["task"]["assignee"]["id"] == team["dev"].id
    assert "Исполнитель: dev, проверяет: Тестер" in notifier.texts[1]
    assert all(event.delivered_at is not None for event in queued(db))
    with db() as session:
        assert deliver_due(session, receiver.client, notifier, public_guard(), later()) == 0


def test_failed_delivery_is_retried_later_and_telegram_is_sent_once(client, pilot, team, db):
    subscribe(db, pilot["project"])
    submit(team["client"].client, pilot["pos"])
    broken = Receiver(status_code=503)
    notifier = FakeNotifier()
    first = later()
    with db() as session:
        deliver_due(session, broken.client, notifier, public_guard(), first)
    event = queued(db)[0]
    assert event.delivered_at is None and event.attempts == 1
    with db() as session:
        assert (
            deliver_due(session, broken.client, notifier, public_guard(), first + timedelta(seconds=10)) == 0
        )
        assert (
            deliver_due(session, broken.client, notifier, public_guard(), first + timedelta(seconds=31)) == 1
        )
    assert queued(db)[0].attempts == 2 and len(notifier.texts) == 1

    healthy = Receiver()
    with db() as session:
        deliver_due(session, healthy.client, notifier, public_guard(), first + timedelta(minutes=5))
    assert queued(db)[0].delivered_at is not None and len(healthy.requests) == 1


def test_delivery_stops_after_the_last_attempt(client, pilot, db):
    subscribe(db, pilot["project"])
    submit(client, pilot["pos"])
    with db() as session:
        session.execute(update(TaskEvent).values(attempts=MAX_ATTEMPTS))
        session.commit()
        assert deliver_due(session, Receiver().client, FakeNotifier(), public_guard(), later()) == 0


def test_private_addresses_are_not_called(client, pilot, db):
    subscribe(db, pilot["project"], "http://localhost:9000/hook")
    submit(client, pilot["pos"])
    receiver = Receiver()
    with db() as session:
        deliver_due(
            session, receiver.client, FakeNotifier(), Guard(resolve=lambda host, port: ["127.0.0.1"]), later()
        )
    assert receiver.requests == [] and queued(db)[0].attempts == 1


def test_unreachable_receiver_counts_as_a_failure(client, pilot, db):
    subscribe(db, pilot["project"])
    submit(client, pilot["pos"])

    def refuse(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    refusing = httpx.Client(transport=httpx.MockTransport(refuse))
    with db() as session:
        deliver_due(session, refusing, FakeNotifier(), public_guard(), later())
    assert queued(db)[0].attempts == 1


def test_without_subscribers_the_event_is_done_after_telegram(client, pilot, db):
    submit(client, pilot["pos"])
    notifier = FakeNotifier()
    with db() as session:
        deliver_due(session, Receiver().client, notifier, public_guard(), later())
    assert queued(db)[0].delivered_at is not None
    assert notifier.texts == ["Задача #1 «POS не отвечает», блок «POS-система»: поставлена\nКто: Тестер"]


def test_task_message_text_with_a_comment():
    event = {
        "task": {"id": 3, "title": "План", "block_name": "Расчёт плана", "assignee": None, "reviewer": None},
        "change": {
            "from_status": "awaiting_review",
            "to_status": "running",
            "actor": {"id": 1, "full_name": "Владелец"},
            "comment": "Нет теста",
        },
    }
    assert format_task_event(event) == (
        "Задача #3 «План», блок «Расчёт плана»: на проверке → в работе\nКто: Владелец\nКомментарий: Нет теста"
    )


def test_worker_delivers_events(client, pilot, db):
    submit(client, pilot["pos"])
    assert worker.deliver_events(db, Receiver().client, FakeNotifier(), public_guard()) == 1
