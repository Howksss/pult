from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0012"
down_revision: str | None = "0011"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_STATUS_COMMENT = (
    "new — поставлена; running — агент работает; awaiting_review — pull request ждёт ревью; "
    "approved — изменения одобрены; rejected — отклонены; deployed — выкачены; failed — агент не справился"
)

COMMENTS = [
    (
        "TYPE task_status",
        "new — поставлена и ждёт согласования владельцем; running — в работе у исполнителя; "
        "awaiting_review — правка ждёт проверяющего; approved — принята; rejected — отклонена владельцем; "
        "deployed — выкачена; failed — не выполнена",
    ),
    ("COLUMN agent_task.description", "Подробности задачи от автора, если одной строки заголовка мало"),
    (
        "COLUMN agent_task.assignee_id",
        "Исполнитель: владелец назначает его при согласовании, он отправляет правку на проверку",
    ),
    (
        "COLUMN agent_task.reviewer_id",
        "Проверяющий: владелец назначает его при согласовании, он принимает правку или возвращает",
    ),
    (
        "COLUMN agent_task.idempotency_key",
        "Ключ повтора из заголовка Idempotency-Key: повторная отправка той же задачи не создаёт дубликат",
    ),
    (
        "CONSTRAINT agent_task_assignee_id_fkey ON agent_task",
        "Исполнитель — пользователь Pult. Пользователя с назначенными задачами удалить нельзя. RESTRICT",
    ),
    (
        "CONSTRAINT agent_task_reviewer_id_fkey ON agent_task",
        "Проверяющий — пользователь Pult. Пользователя с назначенными задачами удалить нельзя. RESTRICT",
    ),
    (
        "CONSTRAINT ck_agent_task_reviewer_not_assignee ON agent_task",
        "Правку проверяет не тот, кто её сделал",
    ),
    (
        "CONSTRAINT ck_agent_task_assigned_in_work ON agent_task",
        "В работе и на проверке у задачи есть исполнитель и проверяющий",
    ),
    (
        "CONSTRAINT uq_agent_task_author_key ON agent_task",
        "Один ключ повтора — одна задача автора",
    ),
    (
        "TABLE task_event",
        "История переходов задачи по маршруту и очередь их доставки подписчикам и в Telegram",
    ),
    ("COLUMN task_event.id", "Номер события, по нему получатель отбрасывает повторную доставку"),
    ("COLUMN task_event.task_id", "Задача, которая сменила статус"),
    ("COLUMN task_event.actor_id", "Кто сделал переход"),
    ("COLUMN task_event.from_status", "Статус до перехода. NULL — задачу только что поставили"),
    ("COLUMN task_event.to_status", "Статус после перехода"),
    ("COLUMN task_event.comment", "Причина отказа или возврата на доработку"),
    ("COLUMN task_event.created_at", "Момент перехода"),
    ("COLUMN task_event.attempts", "Сколько раз доставка не удалась"),
    ("COLUMN task_event.next_attempt_at", "Не раньше этого момента воркер попробует доставить событие"),
    ("COLUMN task_event.delivered_at", "Когда событие доставлено всем получателям. NULL — ещё в очереди"),
    ("CONSTRAINT task_event_pkey ON task_event", "Событие однозначно определяется номером"),
    (
        "CONSTRAINT task_event_task_id_fkey ON task_event",
        "История удаляется вместе с задачей. CASCADE",
    ),
    (
        "CONSTRAINT task_event_actor_id_fkey ON task_event",
        "Автора перехода нельзя удалить, пока жива история. RESTRICT",
    ),
    (
        "CONSTRAINT ck_task_event_status_changes ON task_event",
        "Переход меняет статус: из статуса в него же не переходят",
    ),
    ("CONSTRAINT ck_task_event_attempts_not_negative ON task_event", "Счётчик попыток не отрицательный"),
    ("INDEX ix_task_event_task_id", "История переходов в карточке задачи и в отчёте"),
    ("INDEX ix_task_event_undelivered", "Очередь доставки: только недоставленные события по сроку попытки"),
    ("TABLE webhook", "Подписка проекта на события: адрес, куда Pult отправляет смену статуса задач"),
    ("COLUMN webhook.id", "Идентификатор подписки"),
    ("COLUMN webhook.project_id", "Проект, события которого получает адрес"),
    ("COLUMN webhook.url", "Адрес http или https получателя"),
    (
        "COLUMN webhook.secret",
        "Секрет подписи HMAC-SHA256. Хранится открыто, потому что им подписывается каждое событие",
    ),
    ("COLUMN webhook.created_at", "Момент создания подписки"),
    ("CONSTRAINT webhook_pkey ON webhook", "Подписка однозначно определяется идентификатором"),
    (
        "CONSTRAINT webhook_project_id_fkey ON webhook",
        "Подписки удаляются вместе с проектом. CASCADE",
    ),
    ("CONSTRAINT ck_webhook_url_http ON webhook", "Получатель доступен по http или https"),
    ("CONSTRAINT uq_webhook_project_url ON webhook", "Один адрес подписан на проект один раз"),
]


def quote(text: str) -> str:
    return "'" + text.replace("'", "''") + "'"


def upgrade() -> None:
    task_status = postgresql.ENUM(name="task_status", create_type=False)
    op.add_column("agent_task", sa.Column("description", sa.Text(), nullable=True))
    op.add_column(
        "agent_task",
        sa.Column(
            "assignee_id", sa.Integer(), sa.ForeignKey("app_user.id", ondelete="RESTRICT"), nullable=True
        ),
    )
    op.add_column(
        "agent_task",
        sa.Column(
            "reviewer_id", sa.Integer(), sa.ForeignKey("app_user.id", ondelete="RESTRICT"), nullable=True
        ),
    )
    op.add_column("agent_task", sa.Column("idempotency_key", sa.String(length=64), nullable=True))
    op.execute(
        "UPDATE agent_task SET status = 'new' "
        "WHERE status IN ('running', 'awaiting_review') AND (assignee_id IS NULL OR reviewer_id IS NULL)"
    )
    op.create_check_constraint(
        "ck_agent_task_reviewer_not_assignee",
        "agent_task",
        "assignee_id IS NULL OR reviewer_id IS NULL OR assignee_id <> reviewer_id",
    )
    op.create_check_constraint(
        "ck_agent_task_assigned_in_work",
        "agent_task",
        "status NOT IN ('running', 'awaiting_review') "
        "OR (assignee_id IS NOT NULL AND reviewer_id IS NOT NULL)",
    )
    op.create_unique_constraint("uq_agent_task_author_key", "agent_task", ["author_id", "idempotency_key"])
    op.create_table(
        "task_event",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "task_id", sa.Integer(), sa.ForeignKey("agent_task.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column(
            "actor_id", sa.Integer(), sa.ForeignKey("app_user.id", ondelete="RESTRICT"), nullable=False
        ),
        sa.Column("from_status", task_status, nullable=True),
        sa.Column("to_status", task_status, nullable=False),
        sa.Column("comment", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("attempts", sa.Integer(), server_default="0", nullable=False),
        sa.Column(
            "next_attempt_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("delivered_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "from_status IS NULL OR from_status <> to_status", name="ck_task_event_status_changes"
        ),
        sa.CheckConstraint("attempts >= 0", name="ck_task_event_attempts_not_negative"),
    )
    op.execute(
        "INSERT INTO task_event (task_id, actor_id, from_status, to_status, created_at, delivered_at) "
        "SELECT id, author_id, NULL, 'new', created_at, now() FROM agent_task"
    )
    op.create_index("ix_task_event_task_id", "task_event", ["task_id"])
    op.create_index(
        "ix_task_event_undelivered",
        "task_event",
        ["next_attempt_at"],
        postgresql_where=sa.text("delivered_at IS NULL"),
    )
    op.create_table(
        "webhook",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "project_id", sa.Integer(), sa.ForeignKey("project.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("url", sa.String(length=500), nullable=False),
        sa.Column("secret", sa.String(length=64), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("url ~ '^https?://'", name="ck_webhook_url_http"),
        sa.UniqueConstraint("project_id", "url", name="uq_webhook_project_url"),
    )
    for target, text in COMMENTS:
        op.execute(f"COMMENT ON {target} IS {quote(text)}")


def downgrade() -> None:
    op.execute(f"COMMENT ON TYPE task_status IS {quote(OLD_STATUS_COMMENT)}")
    op.drop_table("webhook")
    op.drop_index("ix_task_event_undelivered", table_name="task_event")
    op.drop_index("ix_task_event_task_id", table_name="task_event")
    op.drop_table("task_event")
    op.drop_constraint("uq_agent_task_author_key", "agent_task", type_="unique")
    op.drop_constraint("ck_agent_task_assigned_in_work", "agent_task", type_="check")
    op.drop_constraint("ck_agent_task_reviewer_not_assignee", "agent_task", type_="check")
    op.drop_column("agent_task", "idempotency_key")
    op.drop_column("agent_task", "reviewer_id")
    op.drop_column("agent_task", "assignee_id")
    op.drop_column("agent_task", "description")
