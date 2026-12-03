"""Saved command projects, their steps, folders, tags and run history."""

from datetime import datetime, timezone

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Index, String, Text, UniqueConstraint, func, text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base


class ServerCommandTag(Base):
    """A reusable label for grouping command projects across servers."""

    __tablename__ = "server_command_tags"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )

    __table_args__ = (Index("uq_server_command_tags_name_lower", func.lower(name), unique=True),)


class ServerCommandFolder(Base):
    """A persistent folder in the shared command library."""

    __tablename__ = "server_command_folders"
    __table_args__ = (
        Index("uq_command_folder_root_name", func.lower(text("name")), unique=True, postgresql_where=text("parent_id IS NULL"), sqlite_where=text("parent_id IS NULL")),
        Index("uq_command_folder_child_name", "parent_id", func.lower(text("name")), unique=True, postgresql_where=text("parent_id IS NOT NULL"), sqlite_where=text("parent_id IS NOT NULL")),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    parent_id: Mapped[int | None] = mapped_column(ForeignKey("server_command_folders.id", ondelete="RESTRICT"), nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class ServerCommandProject(Base):
    """An administrator-managed ordered sequence of operational commands."""

    __tablename__ = "server_command_projects"
    __table_args__ = (
        UniqueConstraint("server_id", "name", name="uq_server_command_projects_server_name"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    project_type: Mapped[str] = mapped_column(String(3), default="SSC", nullable=False)
    server_id: Mapped[int] = mapped_column(
        ForeignKey("monitored_servers.id", ondelete="CASCADE"), index=True
    )
    tag_id: Mapped[int | None] = mapped_column(
        ForeignKey("server_command_tags.id", ondelete="SET NULL"), nullable=True, index=True
    )
    folder_id: Mapped[int | None] = mapped_column(
        ForeignKey("server_command_folders.id", ondelete="SET NULL"), nullable=True, index=True
    )
    tag: Mapped[ServerCommandTag | None] = relationship()
    name: Mapped[str] = mapped_column(String(160))
    description: Mapped[str] = mapped_column(String(2000), default="")
    working_directory: Mapped[str] = mapped_column(String(2000))
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )


class ServerCommand(Base):
    """One explicitly configured shell command in a server command project."""

    __tablename__ = "server_commands"

    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("server_command_projects.id", ondelete="CASCADE"), index=True
    )
    server_id: Mapped[int | None] = mapped_column(
        ForeignKey("monitored_servers.id", ondelete="RESTRICT"), nullable=True, index=True
    )
    working_directory: Mapped[str | None] = mapped_column(String(2000), nullable=True)
    name: Mapped[str] = mapped_column(String(160))
    description: Mapped[str] = mapped_column(String(2000), default="")
    command_text: Mapped[str] = mapped_column(Text)
    timeout_seconds: Mapped[int] = mapped_column(default=1200, server_default="1200")
    order_index: Mapped[int] = mapped_column(default=0)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )


class ServerCommandRun(Base):
    """Durable execution audit with command/result snapshots and bounded output."""

    __tablename__ = "server_command_runs"

    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("server_command_projects.id", ondelete="CASCADE"), index=True
    )
    server_name: Mapped[str] = mapped_column(String(160), default="")
    server_address: Mapped[str] = mapped_column(String(500), default="")
    working_directory: Mapped[str] = mapped_column(String(2000), default="")
    project_type: Mapped[str] = mapped_column(String(3), default="SSC", nullable=False)
    triggered_by_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    scope: Mapped[str] = mapped_column(String(20), default="project")
    status: Mapped[str] = mapped_column(String(30), default="running", index=True)
    command_results: Mapped[list[dict]] = mapped_column(JSON, default=list)
    variables_encrypted: Mapped[str] = mapped_column(Text, default="", nullable=False)
    revision: Mapped[int] = mapped_column(default=0)
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True
    )
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
