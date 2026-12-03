"""Storage bucket inventory sync, retention policy and backup health alerts."""

import json
import logging
from datetime import timedelta
from typing import TypedDict

from sqlalchemy import func, select, update

from app.core.clock import utc_now
from app.core.config import get_settings
from app.core.webhook import post_webhook
from app.db.models.backups import (
    BackupObject,
    BackupSyncRun,
    ContainerBackupRun,
    Project,
    S3Account,
    StorageBucket,
)
from app.db.session import SessionLocal
from app.services.backups.s3 import s3_client

logger = logging.getLogger(__name__)


# Retention never removes a project's newest backups, even when all of them are
# older than the window, so a stalled backup producer cannot empty the bucket.
MIN_RETAINED_BACKUPS = 3


def listing_prefix(prefix: str) -> str:
    """Scope a bucket prefix to its folder so "db" does not also match "dbtools/"."""
    folder = prefix.strip("/")
    return f"{folder}/" if folder else ""


class SyncResult(TypedDict):
    id: int
    status: str
    discovered_count: int
    total_count: int
    error_message: str
    started_at: object
    finished_at: object | None


def serialize_run(run: BackupSyncRun) -> SyncResult:
    """Return plain values before the SQLAlchemy session is closed."""
    return {
        "id": run.id,
        "status": run.status,
        "discovered_count": run.discovered_count,
        "total_count": run.total_count,
        "error_message": run.error_message,
        "started_at": run.started_at,
        "finished_at": run.finished_at,
    }


def evaluate_backup_health(latest: BackupObject | None, max_backup_age_hours: int) -> str:
    """Classify a project's backup health from its most recent object, if any."""
    if not latest:
        return "missing"
    if utc_now() - latest.last_modified > timedelta(hours=max_backup_age_hours):
        return "stale"
    return "healthy"


def apply_retention_policy(database, bucket: StorageBucket, project: Project, client) -> int:
    """Permanently delete objects older than the retention window, keeping the newest backups."""
    if not project.retention_days:
        return 0
    cutoff = utc_now() - timedelta(days=project.retention_days)
    newest = (
        select(BackupObject.id)
        .where(BackupObject.bucket_id == bucket.id, BackupObject.is_deleted.is_(False))
        .order_by(BackupObject.last_modified.desc(), BackupObject.id.desc())
        .limit(MIN_RETAINED_BACKUPS)
    )
    expired = database.scalars(
        select(BackupObject).where(
            BackupObject.bucket_id == bucket.id,
            BackupObject.is_deleted.is_(False),
            BackupObject.last_modified < cutoff,
            BackupObject.id.not_in(newest),
        )
    ).all()
    deleted_count = 0
    for backup in expired:
        try:
            client.delete_object(Bucket=bucket.name, Key=backup.object_key)
        except Exception:
            logger.exception("Retention delete failed for backup_object_id=%s", backup.id)
            continue
        backup.is_deleted = True
        backup.deleted_at = utc_now()
        deleted_count += 1
    return deleted_count


def mark_removed_container_backups(database, bucket: StorageBucket) -> None:
    """Hide container backup runs whose dump retention or an outside change removed from the bucket."""
    database.flush()
    database.execute(
        update(ContainerBackupRun)
        .where(
            ContainerBackupRun.bucket_id == bucket.id,
            ContainerBackupRun.is_deleted.is_(False),
            ContainerBackupRun.object_key.in_(
                select(BackupObject.object_key).where(
                    BackupObject.bucket_id == bucket.id,
                    BackupObject.is_deleted.is_(True),
                )
            ),
        )
        .values(is_deleted=True, deleted_at=utc_now())
    )


def sync_bucket(bucket_id: int) -> SyncResult:
    """Scan a bucket incrementally through S3 and persist object metadata."""
    with SessionLocal() as database:
        bucket = database.get(StorageBucket, bucket_id)
        if not bucket:
            raise ValueError("Bucket not found")
        account = database.get(S3Account, bucket.s3_account_id)
        project = database.scalar(select(Project).where(Project.storage_bucket_id == bucket.id))
        if not account or not project:
            raise ValueError("Bucket must have both an S3 account and a project")
        if not account.is_active:
            raise ValueError("The S3 account for this bucket is inactive")

        started_at = utc_now()
        run = BackupSyncRun(bucket_id=bucket.id, status="running", started_at=started_at)
        database.add(run)
        database.commit()
        database.refresh(run)

        try:
            client = s3_client(account, bucket)
            paginator = client.get_paginator("list_objects_v2")
            discovered_count = 0
            for page in paginator.paginate(Bucket=bucket.name, Prefix=listing_prefix(bucket.prefix)):
                for item in page.get("Contents", []):
                    object_key = item["Key"]
                    version_id = ""
                    backup = database.scalar(
                        select(BackupObject).where(
                            BackupObject.bucket_id == bucket.id,
                            BackupObject.object_key == object_key,
                            BackupObject.version_id == version_id,
                        )
                    )
                    if not backup:
                        backup = BackupObject(
                            project_id=project.id,
                            bucket_id=bucket.id,
                            object_key=object_key,
                            version_id=version_id,
                            last_modified=item["LastModified"],
                        )
                        database.add(backup)
                    backup.project_id = project.id
                    backup.etag = item.get("ETag", "").strip('"')
                    backup.size_bytes = item.get("Size", 0)
                    backup.last_modified = item["LastModified"]
                    backup.storage_class = item.get("StorageClass", "")
                    backup.is_deleted = False
                    backup.deleted_at = None
                    backup.last_seen_at = utc_now()
                    discovered_count += 1

            database.flush()
            database.execute(
                update(BackupObject)
                .where(BackupObject.bucket_id == bucket.id, BackupObject.last_seen_at < started_at, BackupObject.is_deleted.is_(False))
                .values(is_deleted=True, deleted_at=utc_now())
            )
            apply_retention_policy(database, bucket, project, client)
            mark_removed_container_backups(database, bucket)
            run.status = "success"
            run.discovered_count = discovered_count
            run.total_count = database.scalar(
                select(func.count()).select_from(BackupObject).where(BackupObject.bucket_id == bucket.id, BackupObject.is_deleted.is_(False))
            ) or 0
            run.finished_at = utc_now()
            database.commit()
            database.refresh(run)
            return serialize_run(run)
        except Exception as error:
            logger.exception("Backup sync failed for bucket_id=%s", bucket_id)
            database.rollback()
            run.status = "failed"
            run.error_message = str(error)[:2000]
            run.finished_at = utc_now()
            database.add(run)
            database.commit()
            database.refresh(run)
            return serialize_run(run)


def sync_all_active_buckets() -> int:
    """Sync every bucket assigned to a project on an active account; return successful syncs."""
    with SessionLocal() as database:
        bucket_ids = database.scalars(
            select(StorageBucket.id)
            .join(S3Account)
            .join(Project, Project.storage_bucket_id == StorageBucket.id)
            .where(S3Account.is_active.is_(True))
            .order_by(StorageBucket.id)
        ).all()
    synced_count = 0
    for bucket_id in bucket_ids:
        try:
            if sync_bucket(bucket_id)["status"] == "success":
                synced_count += 1
        except Exception:
            # One bucket's configuration error must not stop the others from syncing.
            logger.exception("Scheduled backup sync could not start for bucket_id=%s", bucket_id)
    return synced_count


def send_alert_webhook(text: str) -> None:
    settings = get_settings()
    if not settings.alert_webhook_url:
        return
    # "text" covers Slack/Mattermost-style webhooks, "content" covers Discord;
    # sending both lets one URL work with either without extra configuration.
    payload = json.dumps({"text": text, "content": text}).encode()
    try:
        post_webhook(settings.alert_webhook_url, payload, timeout=10)
    except (OSError, TimeoutError, ValueError) as error:
        logger.warning("Failed to send backup alert webhook (%s)", type(error).__name__)


def alert_message(project: Project, health: str) -> str:
    if health == "healthy":
        return f'Observer: backups for "{project.title}" are healthy again.'
    if health == "stale":
        return f'Observer: backups for "{project.title}" are stale (no backup within {project.max_backup_age_hours}h).'
    return f'Observer: no backups found yet for "{project.title}".'


def check_project_alerts() -> None:
    """Notify the configured webhook whenever a project's backup health changes."""
    if not get_settings().alert_webhook_url:
        return
    with SessionLocal() as database:
        projects = database.scalars(select(Project)).all()
        for project in projects:
            latest = database.scalar(
                select(BackupObject)
                .where(BackupObject.project_id == project.id, BackupObject.is_deleted.is_(False))
                .order_by(BackupObject.last_modified.desc())
            )
            health = evaluate_backup_health(latest, project.max_backup_age_hours)
            if health != project.last_alert_health:
                # A project seen for the first time has nothing to recover from.
                if project.last_alert_health or health != "healthy":
                    send_alert_webhook(alert_message(project, health))
                project.last_alert_health = health
        database.commit()
