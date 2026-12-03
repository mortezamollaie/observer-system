"""Monitored servers, their groups, inventory, checks, probes, audit and installer history."""

from datetime import datetime, timezone

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base


class MonitoredServer(Base):
    """A server registered in the Servers module of Observer."""

    __tablename__ = "monitored_servers"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(160), unique=True, index=True)
    address: Mapped[str] = mapped_column(String(500))
    description: Mapped[str] = mapped_column(String(2000), default="")
    environment: Mapped[str] = mapped_column(String(80), default="")
    owner: Mapped[str] = mapped_column(String(120), default="")
    tags: Mapped[list[str]] = mapped_column(JSON, default=list)
    group_id: Mapped[int | None] = mapped_column(ForeignKey("server_groups.id", ondelete="SET NULL"), nullable=True, index=True)
    server_group: Mapped["ServerGroup | None"] = relationship(back_populates="servers")
    ssh_username: Mapped[str] = mapped_column(String(120), default="root")
    ssh_port: Mapped[int] = mapped_column(default=22)
    project_pool_build_path: Mapped[str] = mapped_column(String(1024), default="", server_default="", nullable=False)
    ssh_private_key_hash: Mapped[str] = mapped_column(String(1024), default="")
    ssh_private_key_encrypted: Mapped[str] = mapped_column(Text, default="")
    ssh_host_key_fingerprint: Mapped[str] = mapped_column(String(200), default="")
    host_key_verification_pending: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false", nullable=False)
    ssh_check_interval_minutes: Mapped[int] = mapped_column(default=1)
    is_setup_pending: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false", nullable=False)
    last_ssh_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_ssh_status: Mapped[str] = mapped_column(String(30), default="pending")
    last_ssh_error: Mapped[str] = mapped_column(String(2000), default="")
    last_ssh_latency_ms: Mapped[int | None] = mapped_column(nullable=True)
    docker_access_status: Mapped[str] = mapped_column(String(24), default="unknown", server_default="unknown", nullable=False)
    ssh_sudo_available: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    docker_access_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    container_sync_status: Mapped[str] = mapped_column(String(24), default="unknown", server_default="unknown", nullable=False)
    container_sync_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    container_sync_last_success_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    container_sync_error: Mapped[str] = mapped_column(String(500), default="", server_default="", nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )


class ServerContainer(Base):
    """Latest Docker container inventory collected for a monitored server."""

    __tablename__ = "server_containers"
    __table_args__ = (
        UniqueConstraint("server_id", "container_id", name="uq_server_containers_server_container"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    server_id: Mapped[int] = mapped_column(ForeignKey("monitored_servers.id", ondelete="CASCADE"), index=True)
    container_id: Mapped[str] = mapped_column(String(128), nullable=False)
    name: Mapped[str] = mapped_column(String(1024), default="", nullable=False)
    image: Mapped[str] = mapped_column(Text, default="", nullable=False)
    command: Mapped[str] = mapped_column(Text, default="", nullable=False)
    created: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    running_for: Mapped[str] = mapped_column(String(120), default="", nullable=False)
    ports: Mapped[str] = mapped_column(Text, default="", nullable=False)
    state: Mapped[str] = mapped_column(String(40), default="", nullable=False)
    status: Mapped[str] = mapped_column(Text, default="", nullable=False)
    size: Mapped[str] = mapped_column(String(200), default="", nullable=False)
    labels: Mapped[str] = mapped_column(Text, default="", nullable=False)
    mounts: Mapped[str] = mapped_column(Text, default="", nullable=False)
    networks: Mapped[str] = mapped_column(Text, default="", nullable=False)
    local_volumes: Mapped[str] = mapped_column(Text, default="", nullable=False)
    docker_ps_info: Mapped[dict[str, str]] = mapped_column(JSON, default=dict, nullable=False)
    first_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)


class ServerCheckHistory(Base):
    """An immutable record of each scheduled or manual SSH health check."""

    __tablename__ = "server_check_history"
    __table_args__ = (
        UniqueConstraint("server_id", "checked_at", name="uq_server_check_history_server_checked_at"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    server_id: Mapped[int] = mapped_column(
        ForeignKey("monitored_servers.id", ondelete="CASCADE"), index=True
    )
    status: Mapped[str] = mapped_column(String(30), index=True)
    error_message: Mapped[str] = mapped_column(String(2000), default="")
    latency_ms: Mapped[int | None] = mapped_column(nullable=True)
    checked_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True
    )


class ServerOutage(Base):
    """An interval from the first failed SSH check until a successful recovery."""

    __tablename__ = "server_outages"

    id: Mapped[int] = mapped_column(primary_key=True)
    server_id: Mapped[int] = mapped_column(ForeignKey("monitored_servers.id", ondelete="CASCADE"), index=True)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    failure_count: Mapped[int] = mapped_column(default=1)


class ServerGroup(Base):
    """A team boundary for server visibility and optional shared SSH credentials."""

    __tablename__ = "server_groups"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(160), unique=True, index=True)
    description: Mapped[str] = mapped_column(String(2000), default="")
    ssh_username: Mapped[str] = mapped_column(String(120), default="")
    ssh_port: Mapped[int | None] = mapped_column(nullable=True)
    ssh_private_key_encrypted: Mapped[str] = mapped_column(Text, default="")
    servers: Mapped[list[MonitoredServer]] = relationship(back_populates="server_group")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class ServerGroupMembership(Base):
    """Role grants for one user within a server group."""

    __tablename__ = "server_group_memberships"
    __table_args__ = (UniqueConstraint("group_id", "user_id", name="uq_server_group_member"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    group_id: Mapped[int] = mapped_column(ForeignKey("server_groups.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(String(30), default="viewer")


class ServerMaintenanceWindow(Base):
    """A one-off UTC maintenance interval that suppresses server notifications."""

    __tablename__ = "server_maintenance_windows"

    id: Mapped[int] = mapped_column(primary_key=True)
    server_id: Mapped[int] = mapped_column(ForeignKey("monitored_servers.id", ondelete="CASCADE"), index=True)
    starts_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    ends_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    description: Mapped[str] = mapped_column(String(500), default="")
    created_by_user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)


class ServerProbe(Base):
    """A configured TCP or HTTP service check on one registered server."""

    __tablename__ = "server_probes"

    id: Mapped[int] = mapped_column(primary_key=True)
    server_id: Mapped[int] = mapped_column(ForeignKey("monitored_servers.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(160))
    kind: Mapped[str] = mapped_column(String(20), default="tcp")
    port: Mapped[int] = mapped_column(default=22)
    path: Mapped[str] = mapped_column(String(500), default="/")
    expected_status: Mapped[int] = mapped_column(default=200)
    interval_minutes: Mapped[int] = mapped_column(default=5)
    is_active: Mapped[bool] = mapped_column(default=True)
    last_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_status: Mapped[str] = mapped_column(String(20), default="pending")


class ServerProbeHistory(Base):
    """Immutable result and response time for one TCP or HTTP probe."""

    __tablename__ = "server_probe_history"

    id: Mapped[int] = mapped_column(primary_key=True)
    probe_id: Mapped[int] = mapped_column(ForeignKey("server_probes.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(20), index=True)
    latency_ms: Mapped[int | None] = mapped_column(nullable=True)
    error_message: Mapped[str] = mapped_column(String(500), default="")
    checked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)


class ServerAuditEvent(Base):
    """Audit log for terminal sessions and allowlisted server operations."""

    __tablename__ = "server_audit_events"

    id: Mapped[int] = mapped_column(primary_key=True)
    server_id: Mapped[int] = mapped_column(ForeignKey("monitored_servers.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    event_type: Mapped[str] = mapped_column(String(40), index=True)
    target: Mapped[str] = mapped_column(String(500), default="")
    status: Mapped[str] = mapped_column(String(20), default="started")
    detail: Mapped[str] = mapped_column(String(2000), default="")
    remote_address: Mapped[str] = mapped_column(String(100), default="")
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class InstallerTask(Base):
    """Durable progress for server setup jobs executed by the command worker."""

    __tablename__ = "installer_tasks"
    __table_args__ = (
        Index("ix_installer_tasks_server_type_created", "server_id", "installer_type", "created_at"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    server_id: Mapped[int] = mapped_column(ForeignKey("monitored_servers.id", ondelete="CASCADE"), index=True)
    triggered_by_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    installer_type: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(24), default="queued", nullable=False, index=True)
    inputs: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    steps: Mapped[list[dict]] = mapped_column(JSON, default=list, nullable=False)
    platform: Mapped[dict] = mapped_column(JSON, default=dict, nullable=False)
    error_message: Mapped[str] = mapped_column(String(2000), default="", nullable=False)
    revision: Mapped[int] = mapped_column(default=0, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True
    )
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ServerLogSnapshot(Base):
    """Metadata for a bounded remote service log query for later audit."""

    __tablename__ = "server_log_snapshots"

    id: Mapped[int] = mapped_column(primary_key=True)
    server_id: Mapped[int] = mapped_column(ForeignKey("monitored_servers.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    service_name: Mapped[str] = mapped_column(String(160))
    lines_requested: Mapped[int] = mapped_column(default=100)
    status: Mapped[str] = mapped_column(String(20), default="success")
    queried_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True)


class ServerMetricsSample(Base):
    """A resource snapshot collected over an authenticated SSH connection."""

    __tablename__ = "server_metrics_samples"
    __table_args__ = (
        UniqueConstraint("server_id", "collected_at", name="uq_server_metrics_server_collected_at"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    server_id: Mapped[int] = mapped_column(
        ForeignKey("monitored_servers.id", ondelete="CASCADE"), index=True
    )
    status: Mapped[str] = mapped_column(String(30), default="failed", index=True)
    source: Mapped[str] = mapped_column(String(20), default="scheduled", index=True)
    error_message: Mapped[str] = mapped_column(String(500), default="")
    cpu_percent: Mapped[float | None] = mapped_column(Float, nullable=True)
    memory_used_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    memory_total_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    memory_percent: Mapped[float | None] = mapped_column(Float, nullable=True)
    disk_used_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    disk_total_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    disk_percent: Mapped[float | None] = mapped_column(Float, nullable=True)
    load_1m: Mapped[float | None] = mapped_column(Float, nullable=True)
    load_5m: Mapped[float | None] = mapped_column(Float, nullable=True)
    load_15m: Mapped[float | None] = mapped_column(Float, nullable=True)
    network_rx_bytes_per_second: Mapped[float | None] = mapped_column(Float, nullable=True)
    network_tx_bytes_per_second: Mapped[float | None] = mapped_column(Float, nullable=True)
    network_rx_total_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    network_tx_total_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    collected_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True
    )
