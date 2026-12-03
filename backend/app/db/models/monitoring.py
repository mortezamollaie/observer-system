"""Monitoring settings, alert policies, SMS delivery, uptime checks and worker job status."""

from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class MonitoringSettings(Base):
    """Persisted global cadence for scheduled SSH and resource checks."""

    __tablename__ = "monitoring_settings"

    id: Mapped[int] = mapped_column(primary_key=True, default=1)
    server_check_interval_minutes: Mapped[int] = mapped_column(default=1, nullable=False)
    last_server_check_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc)
    )


class WorkerJobStatus(Base):
    """Most recent execution state for each scheduled background job."""

    __tablename__ = "worker_job_status"

    job_id: Mapped[str] = mapped_column(String(80), primary_key=True)
    last_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_status: Mapped[str] = mapped_column(String(20), default="never", nullable=False)
    last_result_count: Mapped[int | None] = mapped_column(nullable=True)


class ServerAlertConfig(Base):
    """Per-server notification channel, failure threshold, and resource limits."""

    __tablename__ = "server_alert_configs"

    id: Mapped[int] = mapped_column(primary_key=True)
    server_id: Mapped[int] = mapped_column(ForeignKey("monitored_servers.id", ondelete="CASCADE"), unique=True, index=True)
    failure_threshold: Mapped[int] = mapped_column(default=3)
    notify_recovery: Mapped[bool] = mapped_column(default=True)
    channel_name: Mapped[str] = mapped_column(String(120), default="Operations")
    webhook_url_encrypted: Mapped[str] = mapped_column(Text, default="")
    quiet_start: Mapped[str] = mapped_column(String(5), default="")
    quiet_end: Mapped[str] = mapped_column(String(5), default="")
    timezone: Mapped[str] = mapped_column(String(80), default="UTC")
    cpu_threshold: Mapped[float | None] = mapped_column(Float, nullable=True)
    memory_threshold: Mapped[float | None] = mapped_column(Float, nullable=True)
    disk_threshold: Mapped[float | None] = mapped_column(Float, nullable=True)
    network_rx_threshold_bytes: Mapped[float | None] = mapped_column(Float, nullable=True)
    network_tx_threshold_bytes: Mapped[float | None] = mapped_column(Float, nullable=True)
    consecutive_metric_samples: Mapped[int] = mapped_column(default=2)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))


class SmsProviderSettings(Base):
    """Global SMS provider credentials and pattern field mapping."""

    __tablename__ = "sms_provider_settings"

    id: Mapped[int] = mapped_column(primary_key=True, default=1)
    provider: Mapped[str] = mapped_column(String(40), default="smsir")
    api_key_encrypted: Mapped[str] = mapped_column(Text, default="")
    api_key_hash: Mapped[str] = mapped_column(String(64), default="")
    template_id: Mapped[int | None] = mapped_column(Integer, nullable=True)
    server_parameter_name: Mapped[str] = mapped_column(String(50), default="server")
    item_parameter_name: Mapped[str] = mapped_column(String(50), default="item")
    value_parameter_name: Mapped[str] = mapped_column(String(50), default="value")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc)
    )


class ServerSmsAlertConfig(Base):
    """Per-server resource thresholds and SMS recipient."""

    __tablename__ = "server_sms_alert_configs"

    id: Mapped[int] = mapped_column(primary_key=True)
    server_id: Mapped[int] = mapped_column(ForeignKey("monitored_servers.id", ondelete="CASCADE"), unique=True, index=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    cpu_threshold: Mapped[float | None] = mapped_column(Float, nullable=True)
    memory_threshold: Mapped[float | None] = mapped_column(Float, nullable=True)
    disk_threshold: Mapped[float | None] = mapped_column(Float, nullable=True)
    recipient_mobile_encrypted: Mapped[str] = mapped_column(Text, default="")
    recipient_mobile_hash: Mapped[str] = mapped_column(String(64), default="")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc)
    )


class SmsDeliveryLog(Base):
    """One row for every SMS alert or pattern test sent to the provider."""

    __tablename__ = "sms_delivery_logs"

    id: Mapped[int] = mapped_column(primary_key=True)
    server_id: Mapped[int | None] = mapped_column(
        ForeignKey("monitored_servers.id", ondelete="SET NULL"), nullable=True, index=True
    )
    server_name: Mapped[str] = mapped_column(String(160), default="")
    provider: Mapped[str] = mapped_column(String(40), default="smsir")
    message_type: Mapped[str] = mapped_column(String(30), default="threshold")
    metric: Mapped[str] = mapped_column(String(30), default="")
    current_value: Mapped[float | None] = mapped_column(Float, nullable=True)
    threshold_value: Mapped[float | None] = mapped_column(Float, nullable=True)
    recipient_last4: Mapped[str] = mapped_column(String(4), default="")
    status: Mapped[str] = mapped_column(String(20), default="failed", index=True)
    detail: Mapped[str] = mapped_column(String(300), default="")
    provider_response: Mapped[str] = mapped_column(Text, default="", server_default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True
    )


class ServerOutageNotificationState(Base):
    """Notification deduplication markers for each server alert type."""

    __tablename__ = "server_outage_notification_states"
    __table_args__ = (UniqueConstraint("server_id", "alert_key", name="uq_server_alert_state"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    server_id: Mapped[int] = mapped_column(ForeignKey("monitored_servers.id", ondelete="CASCADE"), index=True)
    alert_key: Mapped[str] = mapped_column(String(100))
    active: Mapped[bool] = mapped_column(default=False)
    consecutive_count: Mapped[int] = mapped_column(default=0)
    last_notified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class UptimeMonitor(Base):
    """An HTTP endpoint watched by the recurring uptime worker."""

    __tablename__ = "uptime_monitors"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(160), nullable=False)
    url: Mapped[str] = mapped_column(String(2048), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )


class UptimeCheck(Base):
    """One HTTP response sample for a monitored endpoint."""

    __tablename__ = "uptime_checks"
    __table_args__ = (
        Index("ix_uptime_checks_monitor_checked_at", "monitor_id", "checked_at", "id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    monitor_id: Mapped[int] = mapped_column(ForeignKey("uptime_monitors.id", ondelete="CASCADE"), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    status_code: Mapped[int | None] = mapped_column(Integer, nullable=True)
    latency_ms: Mapped[float | None] = mapped_column(Float, nullable=True)
    error_message: Mapped[str] = mapped_column(String(500), default="", nullable=False)
    checked_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )
