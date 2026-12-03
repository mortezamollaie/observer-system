"""Helpers shared by the container backup routes: serialization and container and bucket lookups."""

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.models.backups import ContainerBackupJob, ContainerBackupRun, S3Account, StorageBucket
from app.db.models.servers import MonitoredServer, ServerContainer
from app.services.backups.s3 import s3_client
from app.services.servers.ssh import resolve_server_connection


def serialize_run(run: ContainerBackupRun) -> dict:
    return {
        "id": run.id,
        "job_id": run.job_id,
        "server_id": run.server_id,
        "server_name": run.server_name,
        "container_name": run.container_name,
        "container_id": run.container_id,
        "database_type": run.database_type,
        "backup_name": run.backup_name,
        "bucket_id": run.bucket_id,
        "bucket_name": run.bucket_name,
        "prefix": run.prefix,
        "object_key": run.object_key,
        "trigger_type": run.trigger_type,
        "status": run.status,
        "size_bytes": run.size_bytes,
        "error_message": run.error_message,
        "is_deleted": run.is_deleted,
        "started_at": run.started_at,
        "finished_at": run.finished_at,
        "created_at": run.created_at,
    }


def serialize_job(job: ContainerBackupJob, last_run: ContainerBackupRun | None = None) -> dict:
    return {
        "id": job.id,
        "server_id": job.server_id,
        "server_name": job.server_name,
        "container_id": job.container_id,
        "container_name": job.container_name,
        "database_type": job.database_type,
        "backup_name": job.backup_name,
        "bucket_id": job.bucket_id,
        "bucket_name": job.bucket_name,
        "prefix": job.prefix,
        "schedule_hours": job.schedule_hours,
        "is_active": job.is_active,
        "next_run_at": job.next_run_at,
        "created_at": job.created_at,
        "updated_at": job.updated_at,
        "last_run": serialize_run(last_run) if last_run else None,
    }


def current_container(
    database: Session,
    server_id: int,
    container_id: str,
    *,
    allow_stopped: bool = False,
) -> tuple[MonitoredServer, ServerContainer]:
    statement = (
        select(MonitoredServer, ServerContainer)
        .join(ServerContainer, ServerContainer.server_id == MonitoredServer.id)
        .where(
            MonitoredServer.id == server_id,
            MonitoredServer.is_active.is_(True),
            MonitoredServer.is_archived.is_(False),
            MonitoredServer.is_setup_pending.is_(False),
            ServerContainer.container_id == container_id,
        )
    )
    if not allow_stopped:
        statement = statement.where(func.lower(ServerContainer.state) == "running")
    row = database.execute(statement).first()
    if not row:
        detail = "Select a current container from the latest server inventory" if allow_stopped else "Select a running container from the latest server inventory"
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail)
    server, container = row
    connection = resolve_server_connection(server)
    if not connection.get("encrypted_key"):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Configure an SSH key for this server before creating a backup")
    if not server.ssh_host_key_fingerprint:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Verify this server's SSH host key before creating a backup")
    if server.docker_access_status not in {"direct", "sudo"}:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Verify Docker access for this server before creating a backup")
    return server, container


def active_bucket(database: Session, bucket_id: int) -> tuple[StorageBucket, S3Account]:
    bucket = database.get(StorageBucket, bucket_id)
    if not bucket:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="S3 bucket not found")
    account = database.get(S3Account, bucket.s3_account_id)
    if not account or not account.is_active:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Activate the S3 account before selecting this bucket")
    try:
        s3_client(account, bucket)
    except RuntimeError as error:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(error)) from error
    return bucket, account


def detect_database_type(image: str) -> str:
    value = (image or "").lower()
    if "postgres" in value or "postgis" in value:
        return "postgresql"
    if "mariadb" in value:
        return "mariadb"
    if "mysql" in value or "percona" in value:
        return "mysql"
    if "mongo" in value:
        return "mongodb"
    if "redis" in value:
        return "redis"
    return ""
