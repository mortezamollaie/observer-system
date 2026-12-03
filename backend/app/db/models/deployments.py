"""Auto Deploy webhook rules and the deliveries they received."""

from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, String, Text, UniqueConstraint, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class AutoDeploymentProject(Base):
    """A signed Git webhook rule that starts a saved command or command project."""

    __tablename__ = "auto_deployment_projects"
    __table_args__ = (
        Index(
            "uq_auto_deployment_repo_branch_event",
            "provider", "repository_url", "branch", "trigger_event",
            unique=True,
            postgresql_where=text("is_archived = false"),
            sqlite_where=text("is_archived = 0"),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    provider: Mapped[str] = mapped_column(String(20), nullable=False)
    repository_url: Mapped[str] = mapped_column(String(500), nullable=False)
    branch: Mapped[str] = mapped_column(String(255), nullable=False)
    trigger_event: Mapped[str] = mapped_column(String(20), nullable=False)
    command_project_id: Mapped[int] = mapped_column(
        ForeignKey("server_command_projects.id", ondelete="RESTRICT"), index=True
    )
    command_id: Mapped[int | None] = mapped_column(
        ForeignKey("server_commands.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    webhook_id: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    webhook_secret_encrypted: Mapped[str] = mapped_column(Text, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, index=True)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_by_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )


class AutoDeploymentDelivery(Base):
    """Minimal webhook delivery audit and idempotency record; payloads are not retained."""

    __tablename__ = "auto_deployment_deliveries"
    __table_args__ = (
        UniqueConstraint(
            "project_id", "payload_digest", name="uq_auto_deployment_delivery_digest"
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("auto_deployment_projects.id", ondelete="CASCADE"), index=True
    )
    provider_delivery_id: Mapped[str] = mapped_column(String(160), default="")
    payload_digest: Mapped[str] = mapped_column(String(64), nullable=False)
    event_name: Mapped[str] = mapped_column(String(40), default="")
    branch: Mapped[str] = mapped_column(String(255), default="")
    commit_sha: Mapped[str] = mapped_column(String(64), default="")
    status: Mapped[str] = mapped_column(String(20), default="ignored", index=True)
    error_message: Mapped[str] = mapped_column(String(500), default="")
    command_run_id: Mapped[int | None] = mapped_column(
        ForeignKey("server_command_runs.id", ondelete="SET NULL"), nullable=True, index=True
    )
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True
    )
