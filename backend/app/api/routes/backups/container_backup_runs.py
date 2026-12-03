"""Container backup runs: manual runs, downloads and deleting stored dumps."""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin
from app.api.routes.backups.container_backup_common import serialize_run
from app.db.models.backups import ContainerBackupJob, ContainerBackupRun, S3Account, StorageBucket
from app.db.models.users import User
from app.services.backups.s3 import s3_client

router = APIRouter(prefix="/api/v1/container-backups", tags=["container backups"])


@router.post("/{job_id}/runs", status_code=status.HTTP_202_ACCEPTED)
def queue_manual_backup(
    job_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    job = database.scalar(
        select(ContainerBackupJob).where(ContainerBackupJob.id == job_id).with_for_update()
    )
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Backup plan not found")
    active = database.scalar(
        select(ContainerBackupRun.id).where(
            ContainerBackupRun.job_id == job.id,
            ContainerBackupRun.status.in_(["queued", "running"]),
        ).limit(1)
    )
    if active:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A backup for this container is already queued or running")
    run = ContainerBackupRun(
        job_id=job.id,
        server_id=job.server_id,
        server_name=job.server_name,
        container_name=job.container_name,
        container_id=job.container_id,
        database_type=job.database_type,
        backup_name=job.backup_name,
        bucket_id=job.bucket_id,
        bucket_name=job.bucket_name,
        prefix=job.prefix,
        trigger_type="manual",
        status="queued",
    )
    database.add(run)
    database.commit()
    database.refresh(run)
    return serialize_run(run)


@router.get("/runs/{run_id}/download")
def download_container_backup(
    run_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict[str, str]:
    run = database.get(ContainerBackupRun, run_id)
    if not run or run.status != "success" or run.is_deleted or not run.object_key:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Backup file not found")
    bucket = database.get(StorageBucket, run.bucket_id) if run.bucket_id else None
    account = database.get(S3Account, bucket.s3_account_id) if bucket else None
    if not bucket or not account or not account.is_active:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Storage configuration not found")
    try:
        url = s3_client(account, bucket).generate_presigned_url(
            "get_object",
            Params={
                "Bucket": bucket.name,
                "Key": run.object_key,
                "ResponseContentDisposition": f'attachment; filename="{run.object_key.rsplit("/", 1)[-1]}"',
            },
            ExpiresIn=900,
        )
    except Exception as error:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Could not create a download link for this backup") from error
    return {"url": url}


@router.delete("/runs/{run_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_container_backup_object(
    run_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> None:
    run = database.get(ContainerBackupRun, run_id)
    if not run or run.status not in {"success", "failed"} or run.is_deleted:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Backup file not found")
    if run.object_key:
        bucket = database.get(StorageBucket, run.bucket_id) if run.bucket_id else None
        account = database.get(S3Account, bucket.s3_account_id) if bucket else None
        if not bucket or not account or not account.is_active:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Storage configuration not found")
        try:
            s3_client(account, bucket).delete_object(Bucket=bucket.name, Key=run.object_key)
        except Exception as error:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="The backup could not be deleted from S3") from error
    elif run.status == "success":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Backup file not found")
    run.is_deleted = True
    run.deleted_at = datetime.now(timezone.utc)
    database.commit()
