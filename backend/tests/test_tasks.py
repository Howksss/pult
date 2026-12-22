from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, update

from app.main import app
from app.models import AgentTask, MemberRole, TaskEvent, TaskStatus
from tests.conftest import Member
from tests.test_api import call

TASKS = "/api/v1/blocks/{block_id}/tasks"
PROJECT_TASKS = "/api/v1/projects/{project_id}/tasks"
TASK = "/api/v1/tasks/{task_id}"
MOVE = "/api/v1/tasks/{task_id}/transitions"
REPORT = "/api/v1/projects/{project_id}/task-report"
HOOKS = "/api/v1/projects/{project_id}/webhooks"
HOOK = "/api/v1/webhooks/{webhook_id}"


def submit(client, block_id, title="POS не отвечает", key="key-00000001", description=None, expected=201):
    body = {"title": title, "description": description}
    return call(
        client, "POST", TASKS, expected, json=body, headers={"Idempotency-Key": key}, block_id=block_id
    )


def move(client, task_id, expected=200, **body):
    return call(client, "POST", MOVE, expected, json=body, task_id=task_id)


def events(db, task_id):
    with db() as session:
        return session.scalar(select(func.count()).select_from(TaskEvent).where(TaskEvent.task_id == task_id))


def test_client_submits_a_task_and_it_waits_for_the_owner(client, pilot, team):
    task = submit(team["client"].client, pilot["pos"], description="  пустые строки в плане  ").json()
    assert task["status"] == "new" and task["block_name"] == "POS-система"
    assert task["description"] == "пустые строки в плане" and task["allowed_transitions"] == []
    assert [(item["from_status"], item["to_status"]) for item in task["events"]] == [(None, "new")]
    seen_by_owner = call(client, "GET", TASK, 200, task_id=task["id"]).json()
    assert seen_by_owner["allowed_transitions"] == ["running", "rejected"]


def test_repeated_submission_with_the_same_key_does_not_create_a_duplicate(client, pilot, db):
    first = submit(client, pilot["pos"]).json()
    again = submit(client, pilot["pos"], expected=200).json()
    assert again["id"] == first["id"]
    with db() as session:
        assert session.scalar(select(func.count()).select_from(AgentTask)) == 1
    assert events(db, first["id"]) == 1


def test_same_key_for_another_task_is_a_conflict(client, pilot):
    submit(client, pilot["pos"])
    body = submit(client, pilot["pos"], title="Другая задача", expected=409).json()
    assert body["detail"] == "Idempotency-Key was already used for another task"
    submit(client, pilot["job"], expected=409)


def test_submission_needs_a_key_and_a_title(client, pilot):
    response = client.post(TASKS.format(block_id=pilot["pos"]), json={"title": "без ключа"})
    assert response.status_code == 422
    submit(client, pilot["pos"], key="short", expected=422)
    body = submit(client, pilot["pos"], title="   ", expected=422).json()
    assert body["errors"][0]["location"] == "body.title"


def test_tasks_of_a_foreign_project_are_not_visible(client, pilot, team):
    submit(client, pilot["foreign"], expected=404)
    task = submit(team["client"].client, pilot["pos"]).json()
    outsider = TestClient(app)
    outsider.cookies.set("pult_session", "nope")
    call(outsider, "GET", TASK, 401, task_id=task["id"])
    call(client, "GET", TASK, 404, task_id=999)
    call(client, "GET", PROJECT_TASKS, 404, project_id=pilot["other"])


def approve(client, task_id, team):
    return move(client, task_id, to="running", assignee_id=team["dev"].id, reviewer_id=team["owner"].user_id)


def test_full_route_with_a_return_for_rework(client, pilot, team, db):
    task_id = submit(team["client"].client, pilot["pos"]).json()["id"]
    running = approve(client, task_id, team).json()
    assert running["assignee"]["id"] == team["dev"].id and running["reviewer"]["id"] == team["owner"].user_id
    assert running["allowed_transitions"] == []

    dev = team["dev"].client
    assert call(dev, "GET", TASK, 200, task_id=task_id).json()["allowed_transitions"] == ["awaiting_review"]
    review = move(dev, task_id, to="awaiting_review", branch_name="fix/pos-timeout", pr_number=42).json()
    assert review["change_request"] == {"branch_name": "fix/pos-timeout", "pr_number": 42, "status": "open"}
    assert review["allowed_transitions"] == []

    returned = move(client, task_id, to="running", comment="Нет теста на пустой ответ").json()
    assert returned["status"] == "running" and returned["change_request"]["status"] == "changes_requested"
    move(dev, task_id, to="awaiting_review", branch_name="fix/pos-timeout", pr_number=43)
    done = move(client, task_id, to="approved").json()
    assert done["status"] == "approved" and done["finished_at"] is not None
    assert done["change_request"] == {"branch_name": "fix/pos-timeout", "pr_number": 43, "status": "approved"}
    assert [item["to_status"] for item in done["events"]] == [
        "new",
        "running",
        "awaiting_review",
        "running",
        "awaiting_review",
        "approved",
    ]
    assert done["events"][3]["comment"] == "Нет теста на пустой ответ"
    assert events(db, task_id) == 6


def test_owner_rejects_with_a_reason(client, pilot, team):
    task_id = submit(team["client"].client, pilot["pos"]).json()["id"]
    body = move(client, task_id, 422, to="rejected").json()
    assert body["errors"] == [{"location": "body.comment", "message": "required for this step"}]
    rejected = move(client, task_id, to="rejected", comment="Это не сбой, POS обновлялась").json()
    assert rejected["status"] == "rejected" and rejected["finished_at"] is not None
    move(client, task_id, 409, to="running", assignee_id=team["dev"].id, reviewer_id=team["owner"].user_id)


def test_steps_are_done_only_by_their_participants(client, pilot, team, db):
    task_id = submit(team["client"].client, pilot["pos"]).json()["id"]
    body = move(team["client"].client, task_id, 403, to="rejected", comment="сам отменю").json()
    assert body["detail"] == "only the project owner can move the task to rejected"
    approve(client, task_id, team)
    move(team["second"].client, task_id, 403, to="awaiting_review", branch_name="fix", pr_number=1)
    move(team["dev"].client, task_id, to="awaiting_review", branch_name="fix", pr_number=1)
    move(team["dev"].client, task_id, 403, to="approved")
    assert events(db, task_id) == 3


def test_failed_steps_leave_no_event(client, pilot, team, db):
    task_id = submit(team["client"].client, pilot["pos"]).json()["id"]
    body = move(client, task_id, 409, to="approved").json()
    assert body["detail"] == "task is new, it cannot move to approved"
    move(client, task_id, 422, to="running", assignee_id=team["dev"].id)
    body = move(
        client, task_id, 422, to="running", assignee_id=team["dev"].id, reviewer_id=team["dev"].id
    ).json()
    assert body["errors"] == [{"location": "body.reviewer_id", "message": "must differ from the assignee"}]
    body = move(
        client, task_id, 422, to="running", assignee_id=team["client"].id, reviewer_id=team["dev"].id
    ).json()
    assert body["errors"][0]["location"] == "body.assignee_id"
    move(client, task_id, 422, to="running", assignee_id=999, reviewer_id=team["dev"].id)
    assert events(db, task_id) == 1
    with db() as session:
        assert session.get_one(AgentTask, task_id).status is TaskStatus.new


def test_list_filters_and_total(client, pilot, team):
    first = submit(team["client"].client, pilot["pos"], key="key-00000001").json()["id"]
    second = submit(client, pilot["job"], title="План не ушёл", key="key-00000002").json()["id"]
    approve(client, first, team)
    response = call(client, "GET", PROJECT_TASKS, 200, project_id=pilot["project"])
    assert [item["id"] for item in response.json()] == [second, first]
    assert response.headers["X-Total-Count"] == "2"

    def ids(**query):
        rows = call(client, "GET", PROJECT_TASKS, 200, query=query, project_id=pilot["project"]).json()
        return [item["id"] for item in rows]

    assert ids(status="running") == [first]
    assert ids(block_id=pilot["job"]) == [second]
    assert ids(assignee_id=team["dev"].id) == [first]
    assert ids(reviewer_id=team["owner"].user_id) == [first]
    assert ids(author_id=team["client"].id) == [first]
    today = datetime.now(UTC).date()
    assert ids(created_from=today.isoformat(), created_to=today.isoformat()) == [second, first]
    assert ids(created_to=(today - timedelta(days=1)).isoformat()) == []
    assert ids(limit=1, offset=1) == [first]
    call(client, "GET", PROJECT_TASKS, 422, query={"status": "lost"}, project_id=pilot["project"])


def age_task(db, task_id: int, created: datetime) -> None:
    with db() as session:
        session.execute(update(AgentTask).where(AgentTask.id == task_id).values(created_at=created))
        session.commit()


def test_report_for_a_period(client, pilot, team, db):
    accepted = submit(team["client"].client, pilot["pos"], key="key-00000001").json()["id"]
    age_task(db, accepted, datetime.now(UTC) - timedelta(hours=2))
    approve(client, accepted, team)
    move(team["dev"].client, accepted, to="awaiting_review", branch_name="fix", pr_number=7)
    move(client, accepted, to="running", comment="ещё раз")
    move(team["dev"].client, accepted, to="awaiting_review", branch_name="fix", pr_number=8)
    move(client, accepted, to="approved")
    rejected = submit(team["client"].client, pilot["job"], title="Лишняя", key="key-00000002").json()["id"]
    move(client, rejected, to="rejected", comment="дубль")
    submit(team["client"].client, pilot["pos"], title="Висит", key="key-00000003")
    old = submit(team["client"].client, pilot["pos"], title="Старая", key="key-00000004").json()["id"]
    age_task(db, old, datetime.now(UTC) - timedelta(days=40))

    report = call(client, "GET", REPORT, 200, project_id=pilot["project"]).json()
    assert (report["submitted"], report["approved"], report["rejected"], report["open"]) == (3, 1, 1, 1)
    assert report["returned"] == 1
    assert report["avg_hours_to_decision"] == pytest.approx(1.0, abs=0.1)
    assert report["avg_hours_to_approve"] == pytest.approx(2.0, abs=0.1)
    assert {item["status"]: item["count"] for item in report["by_status"]} == {
        "approved": 1,
        "rejected": 1,
        "new": 1,
    }
    assert report["by_block"][0] == {
        "block_id": pilot["pos"],
        "block_name": "POS-система",
        "submitted": 2,
        "approved": 1,
    }
    assert report["by_assignee"] == [
        {"user": {"id": team["dev"].id, "full_name": "dev"}, "assigned": 1, "approved": 1, "returned": 1}
    ]
    longer = {"date_from": (date.today() - timedelta(days=60)).isoformat()}
    assert (
        call(client, "GET", REPORT, 200, query=longer, project_id=pilot["project"]).json()["submitted"] == 4
    )


def test_report_rights_and_period_checks(client, pilot, team):
    call(team["client"].client, "GET", REPORT, 403, project_id=pilot["project"])
    call(team["dev"].client, "GET", REPORT, 200, project_id=pilot["project"])
    reversed_period = {"date_from": "2026-12-09", "date_to": "2026-12-01"}
    call(client, "GET", REPORT, 422, query=reversed_period, project_id=pilot["project"])
    too_long = {"date_from": "2025-01-01", "date_to": "2026-12-01"}
    call(client, "GET", REPORT, 422, query=too_long, project_id=pilot["project"])
    empty = call(
        client, "GET", REPORT, 200, query={"date_to": "2020-01-31"}, project_id=pilot["project"]
    ).json()
    assert empty["date_from"] == "2020-01-02" and empty["submitted"] == 0
    assert empty["avg_hours_to_decision"] is None and empty["by_status"] == []


def test_webhook_subscriptions_are_managed_by_the_owner(client, pilot, team):
    created = call(
        client, "POST", HOOKS, 201, json={"url": "https://n8n.example.com/hook"}, project_id=pilot["project"]
    ).json()
    assert len(created["secret"]) == 64
    listed = call(client, "GET", HOOKS, 200, project_id=pilot["project"]).json()
    assert [item["url"] for item in listed] == ["https://n8n.example.com/hook"] and "secret" not in listed[0]
    call(
        client, "POST", HOOKS, 409, json={"url": "https://n8n.example.com/hook"}, project_id=pilot["project"]
    )
    call(client, "POST", HOOKS, 422, json={"url": "ftp://files.example.com"}, project_id=pilot["project"])
    call(team["dev"].client, "GET", HOOKS, 403, project_id=pilot["project"])
    call(team["dev"].client, "DELETE", HOOK, 403, webhook_id=created["id"])
    call(client, "GET", HOOKS, 404, project_id=pilot["other"])
    call(client, "DELETE", HOOK, 204, webhook_id=created["id"])
    call(client, "DELETE", HOOK, 404, webhook_id=created["id"])


def test_webhook_of_a_foreign_project_is_not_found(client, pilot, db):
    owner = Member(db, pilot["other"], "other@example.com", MemberRole.owner)
    hook = call(
        owner.client, "POST", HOOKS, 201, json={"url": "https://other.example.com"}, project_id=pilot["other"]
    ).json()
    call(client, "DELETE", HOOK, 404, webhook_id=hook["id"])
