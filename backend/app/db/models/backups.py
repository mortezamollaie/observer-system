"""S3 accounts, storage buckets, backup inventory and container database backups."""

from datetime import datetime, timezone

from sqlalchemy import BigInteger, Boolean, DateTime, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class S3Account(Base):
    """An S3-compatible storage account with encrypted credentials.

    Endpoint settings are deliberately stored on ``StorageBucket``. One account can
    authenticate against buckets that use different S3 endpoints or regions.
    """

    __tablename__ = "s3_accounts"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(120), unique=True, index=True)
    provider: Mapped[str] = mapped_column(String(50))
    # Legacy columns are retained for a non-destructive migration of existing installs.
    # New code must read connection settings from StorageBucket instead.
    endpoint_url: Mapped[str] = mapped_column(String(500), default="")
    region: Mapped[str] = mapped_column(String(100), default="")
    bucket_name: Mapped[str] = mapped_column(String(255), default="")
    access_key_id_hash: Mapped[str] = mapped_column(String(512))
    secret_access_key_hash: Mapped[str] = mapped_column(String(512))
    access_key_id_encrypted: Mapped[str] = mapped_column(String(1024), default="")
    secret_access_key_encrypted: Mapped[str] = mapped_column(String(1024), default="")
    use_path_style: Mapped[bool] = mapped_column(Boolean, default=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )


class Project(Base):
    """A service or application whose backups will be tracked later."""

    __tablename__ = "projects"

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str] = mapped_column(String(160), unique=True, index=True)
    address: Mapped[str] = mapped_column(String(500))
    description: Mapped[str] = mapped_column(String(2000), default="")
    storage_bucket_id: Mapped[int | None] = mapped_column(ForeignKey("storage_buckets.id"), unique=True, nullable=True)
    max_backup_age_hours: Mapped[int] = mapped_column(default=24)
    retention_days: Mapped[int | None] = mapped_column(nullable=True)
    last_alert_health: Mapped[str] = mapped_column(String(20), default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )


class StorageBucket(Base):
    """A bucket and its own S3 connection settings."""

    __tablename__ = "storage_buckets"
    __table_args__ = (UniqueConstraint("s3_account_id", "name", name="uq_storage_bucket_account_name"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    s3_account_id: Mapped[int] = mapped_column(ForeignKey("s3_accounts.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(255))
    endpoint_url: Mapped[str] = mapped_column(String(500))
    region: Mapped[str] = mapped_column(String(100), default="")
    use_path_style: Mapped[bool] = mapped_column(Boolean, default=False)
    prefix: Mapped[str] = mapped_column(String(1024), default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )


class BackupObject(Base):
    """Metadata for one backup object discovered in a configured bucket."""

    __tablename__ = "backup_objects"
    __table_args__ = (UniqueConstraint("bucket_id", "object_key", "version_id", name="uq_backup_object_version"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    bucket_id: Mapped[int] = mapped_column(ForeignKey("storage_buckets.id", ondelete="CASCADE"), index=True)
    object_key: Mapped[str] = mapped_column(String(2048))
    version_id: Mapped[str] = mapped_column(String(1024), default="")
    etag: Mapped[str] = mapped_column(String(256), default="")
    size_bytes: Mapped[int] = mapped_column(default=0)
    last_modified: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    storage_class: Mapped[str] = mapped_column(String(100), default="")
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    first_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))


class BackupSyncRun(Base):
    """A record of each manual or scheduled bucket scan."""

    __tablename__ = "backup_sync_runs"

    id: Mapped[int] = mapped_column(primary_key=True)
    bucket_id: Mapped[int] = mapped_column(ForeignKey("storage_buckets.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(30), default="running")
    discovered_count: Mapped[int] = mapped_column(default=0)
    total_count: Mapped[int] = mapped_column(default=0)
    error_message: Mapped[str] = mapped_column(String(2000), default="")
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class ContainerBackupJob(Base):
    """A recurring logical backup for one running database container."""

    __tablename__ = "container_backup_jobs"
    __table_args__ = (
        UniqueConstraint("server_id", "container_id", name="uq_container_backup_server_container"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    server_id: Mapped[int] = mapped_column(ForeignKey("monitored_servers.id", ondelete="CASCADE"), index=True)
    container_id: Mapped[str] = mapped_column(String(128), nullable=False)
    container_name: Mapped[str] = mapped_column(String(255), nullable=False)
    server_name: Mapped[str] = mapped_column(String(160), nullable=False)
    database_type: Mapped[str] = mapped_column(String(24), nullable=False)
    backup_name: Mapped[str] = mapped_column(String(120), nullable=False)
    bucket_id: Mapped[int] = mapped_column(ForeignKey("storage_buckets.id", ondelete="RESTRICT"), index=True)
    bucket_name: Mapped[str] = mapped_column(String(255), nullable=False)
    prefix: Mapped[str] = mapped_column(String(1024), default="", nullable=False)
    schedule_hours: Mapped[int] = mapped_column(Integer, nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    next_run_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc), nullable=False
    )


class ContainerBackupRun(Base):
    """A queued, active, completed, or failed database container backup."""

    __tablename__ = "container_backup_runs"

    id: Mapped[int] = mapped_column(primary_key=True)
    job_id: Mapped[int | None] = mapped_column(
        ForeignKey("container_backup_jobs.id", ondelete="SET NULL"), nullable=True, index=True
    )
    server_id: Mapped[int | None] = mapped_column(
        ForeignKey("monitored_servers.id", ondelete="SET NULL"), nullable=True, index=True
    )
    server_name: Mapped[str] = mapped_column(String(160), nullable=False)
    container_name: Mapped[str] = mapped_column(String(255), nullable=False)
    container_id: Mapped[str] = mapped_column(String(128), nullable=False)
    database_type: Mapped[str] = mapped_column(String(24), nullable=False)
    backup_name: Mapped[str] = mapped_column(String(120), nullable=False)
    bucket_id: Mapped[int | None] = mapped_column(
        ForeignKey("storage_buckets.id", ondelete="SET NULL"), nullable=True, index=True
    )
    bucket_name: Mapped[str] = mapped_column(String(255), nullable=False)
    prefix: Mapped[str] = mapped_column(String(1024), default="", nullable=False)
    object_key: Mapped[str] = mapped_column(String(2048), default="", nullable=False)
    trigger_type: Mapped[str] = mapped_column(String(16), nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="queued", nullable=False, index=True)
    size_bytes: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    error_message: Mapped[str] = mapped_column(String(2000), default="", nullable=False)
    is_deleted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True, index=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False
    )
