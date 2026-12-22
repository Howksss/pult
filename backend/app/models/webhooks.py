from sqlalchemy import ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, CreatedAtMixin, pg_check


class Webhook(CreatedAtMixin, Base):
    __tablename__ = "webhook"
    __table_args__ = (
        pg_check("url ~ '^https?://'", "ck_webhook_url_http"),
        UniqueConstraint("project_id", "url", name="uq_webhook_project_url"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("project.id", ondelete="CASCADE"))
    url: Mapped[str] = mapped_column(String(500))
    secret: Mapped[str] = mapped_column(String(64))
