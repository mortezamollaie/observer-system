"""Backup objects found in buckets: listing, manual sync, download, deletion and summary."""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_db, require_admin
from app.db.models.backups import BackupObject, BackupSyncRun, Project, S3Account, StorageBucket
from app.db.models.users import User
from app.schemas.backups import BackupResponse, SyncResponse
from app.services.backups.bucket_sync import evaluate_backup_health, mark_removed_container_backups, sync_bucket
from app.services.backups.s3 import s3_client

router = APIRouter(prefix="/api/v1/backups", tags=["backups"])


def serialize_backup(backup: BackupObject, project_title: str, bucket_name: str) -> BackupResponse:
    return BackupResponse(
        id=backup.id, project_id=backup.project_id, project_title=project_title,
        bucket_id=backup.bucket_id, bucket_name=bucket_name, object_key=backup.object_key,
        size_bytes=backup.size_bytes, last_modified=backup.last_modified,
        storage_class=backup.storage_class, is_deleted=backup.is_deleted,
    )


@router.get("", response_model=list[BackupResponse])
def list_backups(
    project_id: int | None = None,
    bucket_id: int | None = None,
    _: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> list[BackupResponse]:
    statement = (
        select(BackupObject, Project.title, StorageBucket.name)
        .join(Project, BackupObject.project_id == Project.id)
        .join(StorageBucket, BackupObject.bucket_id == StorageBucket.id)
        .where(BackupObject.is_deleted.is_(False))
    )
    if project_id:
        statement = statement.where(BackupObject.project_id == project_id)
    if bucket_id:
        statement = statement.where(BackupObject.bucket_id == bucket_id)
    rows = database.execute(statement.order_by(BackupObject.last_modified.desc()).limit(500)).all()
    return [serialize_backup(backup, title, bucket) for backup, title, bucket in rows]


@router.post("/sync/{bucket_id}", response_model=SyncResponse)
def manual_sync(
    bucket_id: int,
    _: User = Depends(require_admin),
) -> SyncResponse:
    try:
        run = sync_bucket(bucket_id)
    except ValueError as error:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
    return SyncResponse(
        id=run["id"], status=run["status"], discovered_count=run["discovered_count"], total_count=run["total_count"],
        error_message=run["error_message"], started_at=run["started_at"], finished_at=run["finished_at"],
    )


@router.get("/object/{backup_id}/download")
def download_backup(
    backup_id: int,
    _: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict[str, str]:
    backup = database.get(BackupObject, backup_id)
    if not backup or backup.is_deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Backup not found")
    bucket = database.get(StorageBucket, backup.bucket_id)
    account = database.get(S3Account, bucket.s3_account_id) if bucket else None
    if not bucket or not account:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Storage configuration not found")
    url = s3_client(account, bucket).generate_presigned_url(
        "get_object", Params={"Bucket": bucket.name, "Key": backup.object_key}, ExpiresIn=900
    )
    return {"url": url}


@router.delete("/object/{backup_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_backup(
    backup_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> None:
    backup = database.get(BackupObject, backup_id)
    if not backup or backup.is_deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Backup not found")
    bucket = database.get(StorageBucket, backup.bucket_id)
    account = database.get(S3Account, bucket.s3_account_id) if bucket else None
    if not bucket or not account:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Storage configuration not found")
    s3_client(account, bucket).delete_object(Bucket=bucket.name, Key=backup.object_key)
    backup.is_deleted = True
    backup.deleted_at = datetime.now(timezone.utc)
    mark_removed_container_backups(database, bucket)
    database.commit()


@router.get("/dashboard/summary")
def dashboard_summary(
    _: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict:
    projects = database.scalars(select(Project).order_by(Project.created_at.desc())).all()
    project_items = []
    total_backups = 0
    total_size = 0
    healthy_count = 0
    for project in projects:
        latest = database.scalar(
            select(BackupObject).where(BackupObject.project_id == project.id, BackupObject.is_deleted.is_(False)).order_by(BackupObject.last_modified.desc())
        )
        count = database.scalar(select(func.count()).select_from(BackupObject).where(BackupObject.project_id == project.id, BackupObject.is_deleted.is_(False))) or 0
        size = database.scalar(select(func.coalesce(func.sum(BackupObject.size_bytes), 0)).where(BackupObject.project_id == project.id, BackupObject.is_deleted.is_(False))) or 0
        latest_sync = database.scalar(
            select(BackupSyncRun)
            .where(BackupSyncRun.bucket_id == project.storage_bucket_id)
            .order_by(BackupSyncRun.started_at.desc())
            .limit(1)
        ) if project.storage_bucket_id else None
        health = evaluate_backup_health(latest, project.max_backup_age_hours)
        healthy_count += health == "healthy"
        total_backups += count
        total_size += size
        project_items.append({"id": project.id, "title": project.title, "address": project.address, "bucket_id": project.storage_bucket_id, "backup_count": count, "total_size_bytes": size, "last_backup_at": latest.last_modified if latest else None, "last_backup_key": latest.object_key if latest else None, "last_sync_at": latest_sync.finished_at if latest_sync else None, "last_sync_status": latest_sync.status if latest_sync else None, "health": health})
    return {"projects": project_items, "project_count": len(projects), "healthy_count": healthy_count, "total_backups": total_backups, "total_size_bytes": total_size}
