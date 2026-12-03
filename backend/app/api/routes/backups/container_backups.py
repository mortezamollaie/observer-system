"""Container database backup plans: options, listing and CRUD."""

from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin
from app.api.routes.backups.container_backup_common import (
    active_bucket,
    current_container,
    detect_database_type,
    serialize_job,
    serialize_run,
)
from app.core.clock import utc_now
from app.db.models.backups import ContainerBackupJob, ContainerBackupRun, S3Account, StorageBucket
from app.db.models.servers import MonitoredServer, ServerContainer
from app.db.models.users import User
from app.schemas.container_backups import DATABASE_TYPES, BackupJobPayload
from app.services.servers.ssh import resolve_server_connection

router = APIRouter(prefix="/api/v1/container-backups", tags=["container backups"])


@router.get("/options")
def backup_options(
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    rows = database.execute(
        select(ServerContainer, MonitoredServer)
        .join(MonitoredServer, ServerContainer.server_id == MonitoredServer.id)
        .where(
            MonitoredServer.is_active.is_(True),
            MonitoredServer.is_archived.is_(False),
            MonitoredServer.is_setup_pending.is_(False),
            func.lower(ServerContainer.state) == "running",
        )
        .order_by(MonitoredServer.name, ServerContainer.name)
    ).all()
    containers = []
    for container, server in rows:
        connection = resolve_server_connection(server)
        containers.append({
            "server_id": server.id,
            "server_name": server.name,
            "server_address": server.address,
            "container_id": container.container_id,
            "container_name": container.name,
            "image": container.image,
            "database_type": detect_database_type(container.image),
            "ssh_ready": bool(connection.get("encrypted_key") and server.ssh_host_key_fingerprint),
            "docker_ready": server.docker_access_status in {"direct", "sudo"},
        })

    buckets = database.execute(
        select(StorageBucket, S3Account)
        .join(S3Account, StorageBucket.s3_account_id == S3Account.id)
        .where(S3Account.is_active.is_(True))
        .where(S3Account.access_key_id_encrypted != "", S3Account.secret_access_key_encrypted != "")
        .order_by(S3Account.name, StorageBucket.name)
    ).all()
    return {
        "database_types": list(DATABASE_TYPES),
        "containers": containers,
        "buckets": [
            {"id": bucket.id, "name": bucket.name, "account_name": account.name, "prefix": bucket.prefix}
            for bucket, account in buckets
        ],
    }


@router.get("")
def list_container_backups(
    run_limit: int = Query(default=100, ge=1, le=500),
    run_page: int = Query(default=1, ge=1),
    run_page_size: int | None = Query(default=None, ge=1, le=500),
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    jobs = database.scalars(select(ContainerBackupJob).order_by(ContainerBackupJob.created_at.desc())).all()
    total_runs = database.scalar(
        select(func.count()).select_from(ContainerBackupRun)
        .where(ContainerBackupRun.is_deleted.is_(False))
    ) or 0
    page_size = run_page_size or run_limit
    total_pages = max(1, (total_runs + page_size - 1) // page_size)
    current_page = min(run_page, total_pages)
    runs = database.scalars(
        select(ContainerBackupRun).where(ContainerBackupRun.is_deleted.is_(False))
        .order_by(ContainerBackupRun.created_at.desc(), ContainerBackupRun.id.desc())
        .offset((current_page - 1) * page_size)
        .limit(page_size)
    ).all()
    active_runs = database.scalars(
        select(ContainerBackupRun)
        .where(
            ContainerBackupRun.is_deleted.is_(False),
            ContainerBackupRun.status.in_(["queued", "running"]),
        )
        .order_by(ContainerBackupRun.created_at.desc(), ContainerBackupRun.id.desc())
    ).all()
    latest_runs: dict[int, ContainerBackupRun] = {}
    job_ids = [job.id for job in jobs]
    if job_ids:
        latest_run_ids = (
            select(func.max(ContainerBackupRun.id))
            .where(
                ContainerBackupRun.job_id.in_(job_ids),
                ContainerBackupRun.is_deleted.is_(False),
            )
            .group_by(ContainerBackupRun.job_id)
        )
        for run in database.scalars(
            select(ContainerBackupRun).where(ContainerBackupRun.id.in_(latest_run_ids))
        ):
            if run.job_id is not None:
                latest_runs[run.job_id] = run
    total_backups = database.scalar(
        select(func.count()).select_from(ContainerBackupRun)
        .where(ContainerBackupRun.status == "success", ContainerBackupRun.is_deleted.is_(False))
    ) or 0
    total_size = database.scalar(
        select(func.coalesce(func.sum(ContainerBackupRun.size_bytes), 0))
        .where(ContainerBackupRun.status == "success", ContainerBackupRun.is_deleted.is_(False))
    ) or 0
    return {
        "jobs": [serialize_job(job, latest_runs.get(job.id)) for job in jobs],
        "runs": [serialize_run(run) for run in runs],
        "active_runs": [serialize_run(run) for run in active_runs],
        "run_pagination": {
            "page": current_page,
            "page_size": page_size,
            "total": total_runs,
            "total_pages": total_pages,
        },
        "summary": {
            "active_jobs": sum(job.is_active for job in jobs),
            "total_jobs": len(jobs),
            "active_runs": len(active_runs),
            "total_backups": total_backups,
            "total_size_bytes": total_size,
        },
    }


def next_run_after_edit(job: ContainerBackupJob, is_active: bool, schedule_hours: int):
    """Keep the plan's timer through edits; only a new interval or reactivation moves it."""
    now = utc_now()
    if not is_active:
        return None
    if not job.is_active or job.next_run_at is None:
        return now
    if schedule_hours != job.schedule_hours:
        rescheduled = job.next_run_at + timedelta(hours=schedule_hours - job.schedule_hours)
        return max(rescheduled, now)
    return job.next_run_at


@router.post("", status_code=status.HTTP_201_CREATED)
def create_container_backup(
    payload: BackupJobPayload,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    server, container = current_container(database, payload.server_id, payload.container_id)
    bucket, _account = active_bucket(database, payload.bucket_id)
    job = ContainerBackupJob(
        server_id=server.id,
        server_name=server.name,
        container_id=container.container_id,
        container_name=container.name,
        database_type=payload.database_type,
        backup_name=payload.backup_name,
        bucket_id=bucket.id,
        bucket_name=bucket.name,
        prefix=payload.prefix,
        schedule_hours=payload.schedule_hours,
        is_active=payload.is_active,
        # The first backup runs right away; later ones follow the schedule.
        next_run_at=utc_now() if payload.is_active else None,
    )
    database.add(job)
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A backup plan already exists for this container") from None
    database.refresh(job)
    return serialize_job(job)


@router.put("/{job_id}")
def update_container_backup(
    job_id: int,
    payload: BackupJobPayload,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    job = database.scalar(
        select(ContainerBackupJob).where(ContainerBackupJob.id == job_id).with_for_update()
    )
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Backup plan not found")
    server, container = current_container(
        database,
        payload.server_id,
        payload.container_id,
        allow_stopped=(payload.server_id == job.server_id and payload.container_id == job.container_id),
    )
    bucket, _account = active_bucket(database, payload.bucket_id)
    job.next_run_at = next_run_after_edit(job, payload.is_active, payload.schedule_hours)
    job.server_id = server.id
    job.server_name = server.name
    job.container_id = container.container_id
    job.container_name = container.name
    job.database_type = payload.database_type
    job.backup_name = payload.backup_name
    job.bucket_id = bucket.id
    job.bucket_name = bucket.name
    job.prefix = payload.prefix
    job.schedule_hours = payload.schedule_hours
    job.is_active = payload.is_active
    job.updated_at = utc_now()
    try:
        database.commit()
    except IntegrityError:
        database.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="A backup plan already exists for this container") from None
    database.refresh(job)
    return serialize_job(job)


@router.delete("/{job_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_container_backup(
    job_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> None:
    job = database.scalar(
        select(ContainerBackupJob).where(ContainerBackupJob.id == job_id).with_for_update()
    )
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Backup plan not found")
    running = database.scalar(
        select(ContainerBackupRun.id).where(
            ContainerBackupRun.job_id == job.id,
            ContainerBackupRun.status.in_(["queued", "running"]),
        ).limit(1)
    )
    if running:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Wait for the active backup to finish before deleting this plan")
    for run in database.scalars(select(ContainerBackupRun).where(ContainerBackupRun.job_id == job.id)):
        run.job_id = None
    database.delete(job)
    database.commit()
