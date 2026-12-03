"""Project pool repositories, projects, build folders, environments and domains."""

from datetime import datetime, timezone

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.db.models.servers import MonitoredServer


class ProjectPoolRepository(Base):
    """A manually registered repository link in the project pools workspace."""

    __tablename__ = "project_pool_repositories"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    url: Mapped[str] = mapped_column(String(2000), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )


class ProjectPoolProject(Base):
    """A project-pool entry connected to one registered repository."""

    __tablename__ = "project_pool_projects"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    repository_id: Mapped[int] = mapped_column(
        ForeignKey("project_pool_repositories.id", ondelete="RESTRICT"), index=True, nullable=False
    )
    repository: Mapped[ProjectPoolRepository] = relationship()
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )


class ProjectPoolBuildFolder(Base):
    """A server directory created by the Project Pools project setup flow."""

    __tablename__ = "project_pool_build_folders"
    __table_args__ = (
        UniqueConstraint("server_id", "project_name", name="uq_project_pool_build_folder_server_name"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    public_id: Mapped[str] = mapped_column(String(36), unique=True, index=True, nullable=False)
    created_by_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), index=True, nullable=True)
    server_id: Mapped[int] = mapped_column(ForeignKey("monitored_servers.id", ondelete="RESTRICT"), index=True, nullable=False)
    repository_id: Mapped[int] = mapped_column(ForeignKey("project_pool_repositories.id", ondelete="RESTRICT"), index=True, nullable=False)
    project_name: Mapped[str] = mapped_column(String(160), nullable=False)
    build_root: Mapped[str] = mapped_column(String(1024), nullable=False)
    folder_path: Mapped[str] = mapped_column(String(1200), nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="creating", nullable=False, index=True)
    branch_name: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    commit_sha: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    pulled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    pull_status: Mapped[str] = mapped_column(String(16), default="", nullable=False)
    pull_log: Mapped[str] = mapped_column(Text, default="", nullable=False)
    pull_attempted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    detected_ports: Mapped[list[dict[str, str | int]]] = mapped_column(JSON, default=list, nullable=False)
    ports_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    port_scan_warning: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    commands_text: Mapped[str] = mapped_column(Text, default="", nullable=False)
    command_steps: Mapped[list[dict[str, str | int]]] = mapped_column(JSON, default=list, nullable=False)
    commands_last_status: Mapped[str] = mapped_column(String(16), default="", nullable=False)
    commands_last_operation: Mapped[str] = mapped_column(String(16), default="commands", nullable=False)
    commands_last_exit_code: Mapped[int | None] = mapped_column(Integer, nullable=True)
    commands_last_output: Mapped[str] = mapped_column(Text, default="", nullable=False)
    commands_last_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    env_source_file: Mapped[str] = mapped_column(String(255), default="", nullable=False)
    env_confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    repository_access_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    build_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    container_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_cleanup_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    cleaned_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_cleanup_error: Mapped[str] = mapped_column(String(1000), default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True, nullable=False)


class ProjectPoolCommandRun(Base):
    """A durable record of one command execution in a project build folder."""

    __tablename__ = "project_pool_command_runs"
    __table_args__ = (Index("ix_project_pool_command_runs_folder_created", "build_folder_id", "created_at"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    build_folder_id: Mapped[int] = mapped_column(
        ForeignKey("project_pool_build_folders.id", ondelete="CASCADE"), nullable=False
    )
    created_by_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    commands: Mapped[str] = mapped_column(Text, nullable=False)
    operation: Mapped[str] = mapped_column(String(16), default="commands", nullable=False)
    deployment_method: Mapped[str] = mapped_column(String(16), default="", nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="running", nullable=False)
    exit_code: Mapped[int | None] = mapped_column(Integer, nullable=True)
    output: Mapped[str] = mapped_column(Text, default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )


class ProjectPoolProfile(Base):
    """Admin-defined defaults and bounded runtime policy for a dev project."""

    __tablename__ = "project_pool_profiles"

    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("project_pool_projects.id", ondelete="CASCADE"), unique=True, index=True
    )
    dockerfile_path: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    build_context: Mapped[str] = mapped_column(String(500), default=".", nullable=False)
    app_port: Mapped[int] = mapped_column(Integer, default=3000, nullable=False)
    start_command: Mapped[str] = mapped_column(Text, default="", nullable=False)
    healthcheck_path: Mapped[str] = mapped_column(String(500), default="/", nullable=False)
    seed_command: Mapped[str] = mapped_column(Text, default="", nullable=False)
    uses_database: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true", nullable=False)
    database_image: Mapped[str] = mapped_column(String(200), default="postgres:16-alpine", nullable=False)
    database_name: Mapped[str] = mapped_column(String(63), default="observer", nullable=False)
    database_user: Mapped[str] = mapped_column(String(63), default="observer", nullable=False)
    database_password_encrypted: Mapped[str] = mapped_column(Text, default="", nullable=False)
    default_ttl_minutes: Mapped[int] = mapped_column(Integer, default=480, nullable=False)
    max_ttl_minutes: Mapped[int] = mapped_column(Integer, default=1440, nullable=False)
    cpu_limit: Mapped[float] = mapped_column(Float, default=1.0, nullable=False)
    memory_limit_mb: Mapped[int] = mapped_column(Integer, default=1024, nullable=False)
    git_token_encrypted: Mapped[str] = mapped_column(Text, default="", nullable=False)
    allowed_user_ids: Mapped[list[int]] = mapped_column(JSON, default=list, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc), nullable=False,
    )


class ProjectPoolAuditEvent(Base):
    """Audit changes to project profiles without storing secret values."""

    __tablename__ = "project_pool_audit_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("project_pool_projects.id", ondelete="CASCADE"), index=True)
    actor_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    action: Mapped[str] = mapped_column(String(40), nullable=False)
    snapshot: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)


class ProjectPoolEnvironment(Base):
    """A provisioned or queued isolated development environment."""

    __tablename__ = "project_pool_environments"
    __table_args__ = (
        Index("uq_project_pool_environments_active_domain", "domain_id", unique=True,
              postgresql_where=text("domain_id IS NOT NULL AND status NOT IN ('deleted', 'failed')")),
        Index("uq_project_pool_environments_host_port", "host_port", unique=True,
              postgresql_where=text("host_port IS NOT NULL")),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    public_id: Mapped[str] = mapped_column(String(36), unique=True, index=True, nullable=False)
    project_id: Mapped[int] = mapped_column(ForeignKey("project_pool_projects.id", ondelete="RESTRICT"), index=True)
    server_id: Mapped[int] = mapped_column(ForeignKey("monitored_servers.id", ondelete="RESTRICT"), index=True)
    domain_id: Mapped[int | None] = mapped_column(
        ForeignKey("project_pool_domains.id", ondelete="SET NULL"), nullable=True, index=True
    )
    domain_name: Mapped[str] = mapped_column(String(253), nullable=False)
    owner_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    branch: Mapped[str] = mapped_column(String(255), nullable=False)
    ttl_minutes: Mapped[int] = mapped_column(Integer, default=480, nullable=False)
    commit_sha: Mapped[str] = mapped_column(String(64), default="", nullable=False)
    operation: Mapped[str] = mapped_column(String(16), default="provision", nullable=False)
    status: Mapped[str] = mapped_column(String(24), default="queued", nullable=False, index=True)
    idempotency_key: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    workspace_path: Mapped[str] = mapped_column(String(1000), default="", nullable=False)
    app_container_name: Mapped[str] = mapped_column(String(128), default="", nullable=False)
    host_port: Mapped[int | None] = mapped_column(Integer, nullable=True)
    db_service_name: Mapped[str] = mapped_column(String(128), default="", nullable=False)
    network_name: Mapped[str] = mapped_column(String(128), default="", nullable=False)
    database_password_encrypted: Mapped[str] = mapped_column(Text, default="", nullable=False)
    ready_url: Mapped[str] = mapped_column(String(1000), default="", nullable=False)
    health_status: Mapped[str] = mapped_column(String(24), default="pending", nullable=False)
    last_error: Mapped[str] = mapped_column(String(2000), default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ProjectPoolEnvironmentEvent(Base):
    """Redacted lifecycle and audit events for one development environment."""

    __tablename__ = "project_pool_environment_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    environment_id: Mapped[int] = mapped_column(
        ForeignKey("project_pool_environments.id", ondelete="CASCADE"), index=True
    )
    actor_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    event_type: Mapped[str] = mapped_column(String(40), nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False)
    message: Mapped[str] = mapped_column(String(2000), default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)


class ProjectPoolDomain(Base):
    """A tracked domain and its project-pool state."""

    __tablename__ = "project_pool_domains"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    domain: Mapped[str] = mapped_column(String(253), unique=True, index=True, nullable=False)
    server_id: Mapped[int | None] = mapped_column(ForeignKey("monitored_servers.id", ondelete="SET NULL"), index=True, nullable=True)
    server: Mapped[MonitoredServer | None] = relationship()
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true", nullable=False)
    is_consumed: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false", nullable=False)
    binding_status: Mapped[str] = mapped_column(String(32), default="unchecked", server_default="unchecked", nullable=False)
    observed_ips: Mapped[list[str]] = mapped_column(JSON, default=list, server_default="[]", nullable=False)
    binding_error: Mapped[str] = mapped_column(String(500), default="", server_default="", nullable=False)
    binding_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    project_build_folder_id: Mapped[int | None] = mapped_column(
        ForeignKey("project_pool_build_folders.id", ondelete="SET NULL"), index=True, nullable=True
    )
    project_build_folder: Mapped[ProjectPoolBuildFolder | None] = relationship()
    project_port: Mapped[int | None] = mapped_column(Integer, nullable=True)
    nginx_status: Mapped[str] = mapped_column(String(24), default="", server_default="", nullable=False)
    nginx_url: Mapped[str] = mapped_column(String(1000), default="", server_default="", nullable=False)
    nginx_error: Mapped[str] = mapped_column(String(2000), default="", server_default="", nullable=False)
    nginx_log: Mapped[str] = mapped_column(Text, default="", server_default="", nullable=False)
    nginx_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )
