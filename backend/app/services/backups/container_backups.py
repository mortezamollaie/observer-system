"""Run native, read-only database dumps from live Docker containers over SSH."""

import logging
import re
import shlex
import socket
import time
from datetime import timedelta

import paramiko
from sqlalchemy import case, select

from app.core.clock import utc_now
from app.core.crypto import decrypt_credential
from app.db.models.backups import ContainerBackupJob, ContainerBackupRun, S3Account, StorageBucket
from app.db.models.servers import MonitoredServer, ServerContainer
from app.db.session import SessionLocal
from app.services.backups.s3 import s3_client
from app.services.servers.checks import safe_check_error
from app.services.servers.ssh import PinnedHostKeyPolicy, load_private_key, resolve_server_connection

logger = logging.getLogger(__name__)


PART_SIZE = 8 * 1024 * 1024


MAX_BACKUP_SECONDS = 60 * 60


def _dump_script(database_type: str) -> tuple[str, str]:
    if database_type == "postgresql":
        return (
            "set -eu\n"
            "if [ -n \"${POSTGRES_PASSWORD_FILE:-}\" ] && [ -r \"$POSTGRES_PASSWORD_FILE\" ]; then "
            "PGPASSWORD=$(cat -- \"$POSTGRES_PASSWORD_FILE\"); export PGPASSWORD; "
            "elif [ -n \"${POSTGRES_PASSWORD:-}\" ]; then PGPASSWORD=$POSTGRES_PASSWORD; export PGPASSWORD; fi\n"
            "exec pg_dumpall --no-role-passwords --username=\"${POSTGRES_USER:-postgres}\"",
            ".sql",
        )
    if database_type in {"mysql", "mariadb"}:
        return (
            "set -eu\n"
            "if [ -n \"${MYSQL_ROOT_PASSWORD:-}\" ]; then MYSQL_PWD=$MYSQL_ROOT_PASSWORD; user=root; "
            "elif [ -n \"${MYSQL_ROOT_PASSWORD_FILE:-}\" ] && [ -r \"$MYSQL_ROOT_PASSWORD_FILE\" ]; then "
            "MYSQL_PWD=$(cat -- \"$MYSQL_ROOT_PASSWORD_FILE\"); user=root; "
            "elif [ -n \"${MYSQL_PASSWORD:-}\" ]; then MYSQL_PWD=$MYSQL_PASSWORD; user=${MYSQL_USER:-root}; "
            "elif [ -n \"${MYSQL_PASSWORD_FILE:-}\" ] && [ -r \"$MYSQL_PASSWORD_FILE\" ]; then "
            "MYSQL_PWD=$(cat -- \"$MYSQL_PASSWORD_FILE\"); user=${MYSQL_USER:-root}; "
            "else user=${MYSQL_USER:-root}; fi\n"
            "if [ -n \"${MYSQL_PWD:-}\" ]; then export MYSQL_PWD; fi\n"
            "if command -v mariadb-dump >/dev/null 2>&1; then dump=mariadb-dump; else dump=mysqldump; fi\n"
            "exec \"$dump\" --user=\"$user\" --all-databases --single-transaction --quick "
            "--skip-lock-tables --routines --events --triggers --hex-blob",
            ".sql",
        )
    if database_type == "mongodb":
        return (
            "set -eu\n"
            "if [ -n \"${MONGO_INITDB_ROOT_PASSWORD_FILE:-}\" ] && [ -r \"$MONGO_INITDB_ROOT_PASSWORD_FILE\" ]; then "
            "MONGO_INITDB_ROOT_PASSWORD=$(cat -- \"$MONGO_INITDB_ROOT_PASSWORD_FILE\"); fi\n"
            "if [ -n \"${MONGO_INITDB_ROOT_USERNAME:-}\" ] && [ -n \"${MONGO_INITDB_ROOT_PASSWORD:-}\" ]; then\n"
            "  printf '%s\\n' \"$MONGO_INITDB_ROOT_PASSWORD\" | mongodump --archive --gzip "
            "--host=127.0.0.1 --port=\"${MONGO_PORT:-27017}\" "
            "--username=\"$MONGO_INITDB_ROOT_USERNAME\" --password='' --authenticationDatabase=admin\n"
            "else\n"
            "  exec mongodump --archive --gzip --host=127.0.0.1 --port=\"${MONGO_PORT:-27017}\"\n"
            "fi\n",
            ".archive.gz",
        )
    if database_type == "redis":
        return (
            "set -eu\n"
            "if [ -n \"${REDIS_PASSWORD_FILE:-}\" ] && [ -r \"$REDIS_PASSWORD_FILE\" ]; then "
            "REDISCLI_AUTH=$(cat -- \"$REDIS_PASSWORD_FILE\"); export REDISCLI_AUTH; "
            "elif [ -n \"${REDIS_PASSWORD:-}\" ]; then REDISCLI_AUTH=$REDIS_PASSWORD; export REDISCLI_AUTH; fi\n"
            "exec redis-cli -h 127.0.0.1 -p \"${REDIS_PORT:-6379}\" --rdb -",
            ".rdb",
        )
    raise ValueError("This database type does not have a supported read-only backup adapter")


def _safe_object_segment(value: str) -> str:
    segment = re.sub(r"[^A-Za-z0-9._-]+", "-", value).strip(".-_")
    return segment or "database-backup"


def _object_key(prefix: str, bucket_prefix: str, backup_name: str, job_id: int | None, run_id: int, suffix: str) -> str:
    segments = [segment.strip("/") for segment in (bucket_prefix, prefix) if segment.strip("/")]
    timestamp = utc_now().strftime("%Y%m%dT%H%M%SZ")
    filename = f"{_safe_object_segment(backup_name)}_{timestamp}_job-{job_id or run_id}{suffix}"
    segments.append(filename)
    key = "/".join(segments)
    if len(key.encode("utf-8")) > 1024:
        raise ValueError("The combined S3 prefixes and backup filename exceed the S3 key limit")
    return key


def _stream_stdout_to_s3(client, channel, bucket_name: str, object_key: str, content_type: str) -> int:
    pending = bytearray()
    parts: list[dict[str, str | int]] = []
    upload_id: str | None = None
    total_size = 0
    deadline = time.monotonic() + MAX_BACKUP_SECONDS

    def upload_part(data: bytes) -> None:
        nonlocal upload_id
        if upload_id is None:
            created = client.create_multipart_upload(
                Bucket=bucket_name,
                Key=object_key,
                ContentType=content_type,
            )
            upload_id = created["UploadId"]
        result = client.upload_part(
            Bucket=bucket_name,
            Key=object_key,
            UploadId=upload_id,
            PartNumber=len(parts) + 1,
            Body=data,
        )
        parts.append({"PartNumber": len(parts) + 1, "ETag": result["ETag"]})

    try:
        while not channel.exit_status_ready() or channel.recv_ready() or channel.recv_stderr_ready():
            if time.monotonic() >= deadline:
                channel.close()
                raise TimeoutError("Database export exceeded the one-hour time limit")
            received = False
            while channel.recv_ready():
                chunk = channel.recv(64 * 1024)
                if not chunk:
                    break
                received = True
                total_size += len(chunk)
                pending.extend(chunk)
                while len(pending) >= PART_SIZE:
                    upload_part(bytes(pending[:PART_SIZE]))
                    del pending[:PART_SIZE]
            while channel.recv_stderr_ready():
                error_chunk = channel.recv_stderr(8192)
                if not error_chunk:
                    break
                received = True
            if not received:
                time.sleep(0.04)

        exit_code = channel.recv_exit_status()
        if exit_code != 0:
            raise RuntimeError(f"The native database dump command exited with status {exit_code}")
        if total_size == 0:
            raise RuntimeError("The database dump returned an empty file")

        if upload_id is None:
            client.put_object(
                Bucket=bucket_name,
                Key=object_key,
                Body=bytes(pending),
                ContentType=content_type,
            )
        else:
            if pending:
                upload_part(bytes(pending))
            client.complete_multipart_upload(
                Bucket=bucket_name,
                Key=object_key,
                UploadId=upload_id,
                MultipartUpload={"Parts": parts},
            )
        return total_size
    except Exception:
        channel.close()
        if upload_id:
            try:
                client.abort_multipart_upload(Bucket=bucket_name, Key=object_key, UploadId=upload_id)
            except Exception:
                logger.warning("Could not abort incomplete S3 upload for backup run")
        raise


def _mark_run_failed(run_id: int, message: str) -> None:
    with SessionLocal() as database:
        run = database.get(ContainerBackupRun, run_id)
        if run and run.status != "success":
            run.status = "failed"
            run.error_message = message[:2000]
            run.finished_at = utc_now()
            database.commit()


def _running_plan_container(database, job: ContainerBackupJob, run: ContainerBackupRun) -> ServerContainer | None:
    """Find the plan's running container, following it by name when Docker recreated it with a new ID."""
    running = select(ServerContainer).where(
        ServerContainer.server_id == run.server_id,
        ServerContainer.state.ilike("running"),
    )
    container = database.scalar(running.where(ServerContainer.container_id == run.container_id))
    if container:
        return container
    renamed = database.scalars(running.where(ServerContainer.name == job.container_name)).all()
    if len(renamed) != 1:
        return None
    taken = database.scalar(select(ContainerBackupJob.id).where(
        ContainerBackupJob.server_id == job.server_id,
        ContainerBackupJob.container_id == renamed[0].container_id,
        ContainerBackupJob.id != job.id,
    ))
    return None if taken else renamed[0]


def recover_interrupted_container_backups() -> int:
    """Fail runs a worker restart left in progress so their plans can run and be deleted again."""
    with SessionLocal.begin() as database:
        runs = database.scalars(select(ContainerBackupRun).where(ContainerBackupRun.status == "running")).all()
        for run in runs:
            run.status = "failed"
            run.error_message = "The backup was interrupted by a worker restart."
            run.finished_at = utc_now()
        return len(runs)


def execute_container_backup(run_id: int) -> None:
    """Stream a database-native export over pinned SSH directly into S3."""
    client = None
    try:
        with SessionLocal() as database:
            run = database.get(ContainerBackupRun, run_id)
            if not run or run.status != "running":
                return
            job = database.get(ContainerBackupJob, run.job_id) if run.job_id else None
            server = database.get(MonitoredServer, run.server_id) if run.server_id else None
            bucket = database.get(StorageBucket, run.bucket_id) if run.bucket_id else None
            account = database.get(S3Account, bucket.s3_account_id) if bucket else None
            if not job or not server or not bucket or not account or not account.is_active:
                raise RuntimeError("The backup plan, SSH server, or active S3 bucket is unavailable")
            current_container = _running_plan_container(database, job, run)
            if not current_container or not server.is_active or server.is_archived or server.is_setup_pending:
                raise RuntimeError("The selected container is no longer running on an active server")
            if current_container.container_id != run.container_id:
                job.container_id = run.container_id = current_container.container_id
                database.commit()
            connection = resolve_server_connection(server)
            server_data = {
                "address": server.address,
                "port": int(connection["port"]),
                "username": str(connection["username"]),
                "encrypted_key": str(connection["encrypted_key"]),
                "fingerprint": server.ssh_host_key_fingerprint,
                "docker_access": server.docker_access_status,
            }
            container_id = run.container_id
            database_type = run.database_type
            bucket_name = bucket.name
            bucket_prefix = bucket.prefix
            prefix = run.prefix
            backup_name = run.backup_name
            job_id = run.job_id

        if not server_data["encrypted_key"] or not server_data["fingerprint"]:
            raise RuntimeError("SSH credentials or the verified host key are unavailable")
        if server_data["docker_access"] not in {"direct", "sudo"}:
            raise RuntimeError("Docker access is unavailable for this server")
        if not re.fullmatch(r"[a-fA-F0-9]{12,64}", container_id):
            raise RuntimeError("The stored Docker container identifier is invalid")

        script, suffix = _dump_script(database_type)
        key = _object_key(prefix, bucket_prefix, backup_name, job_id, run_id, suffix)
        ssh = paramiko.SSHClient()
        ssh.set_missing_host_key_policy(PinnedHostKeyPolicy(server_data["fingerprint"], require_initial_pin=True))
        client = ssh
        ssh.connect(
            hostname=server_data["address"],
            port=server_data["port"],
            username=server_data["username"],
            pkey=load_private_key(decrypt_credential(server_data["encrypted_key"])),
            timeout=10,
            auth_timeout=10,
            banner_timeout=10,
            look_for_keys=False,
            allow_agent=False,
        )
        transport = ssh.get_transport()
        if not transport or not transport.is_active():
            raise paramiko.SSHException("SSH transport did not become active")

        docker = "sudo -n docker" if server_data["docker_access"] == "sudo" else "docker"
        remote_command = f"{docker} exec -i {shlex.quote(container_id)} sh -c {shlex.quote(script)}"
        stdin, stdout, _stderr = ssh.exec_command(remote_command, timeout=20)
        stdin.close()
        s3 = s3_client(account, bucket)
        size_bytes = _stream_stdout_to_s3(
            s3,
            stdout.channel,
            bucket_name,
            key,
            "application/octet-stream",
        )

        with SessionLocal() as database:
            run = database.get(ContainerBackupRun, run_id)
            if run:
                run.status = "success"
                run.object_key = key
                run.size_bytes = size_bytes
                run.error_message = ""
                run.finished_at = utc_now()
                database.commit()
    except (paramiko.AuthenticationException, paramiko.BadHostKeyException, paramiko.SSHException, socket.timeout, TimeoutError) as error:
        message = safe_check_error(error) if not isinstance(error, TimeoutError) else "The database export exceeded the one-hour time limit."
        logger.warning("Container backup run %s could not connect or finish (%s)", run_id, type(error).__name__)
        _mark_run_failed(run_id, message)
    except Exception as error:
        message = str(error) if isinstance(error, (RuntimeError, ValueError)) else "The backup failed while streaming data to S3. Check the database tool and S3 connection."
        logger.warning("Container backup run %s failed (%s)", run_id, type(error).__name__)
        _mark_run_failed(run_id, message)
    finally:
        if client:
            client.close()


def _queue_due_backup(database, job: ContainerBackupJob, now) -> bool:
    active = database.scalar(
        select(ContainerBackupRun.id).where(
            ContainerBackupRun.job_id == job.id,
            ContainerBackupRun.status.in_(["queued", "running"]),
        ).limit(1)
    )
    job.next_run_at = now + timedelta(hours=job.schedule_hours)
    if active:
        return False
    database.add(ContainerBackupRun(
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
        trigger_type="scheduled",
        status="queued",
    ))
    return True


def run_one_container_backup_job() -> int:
    """Queue due plans and execute at most one run so the worker stays responsive."""
    run_id = None
    now = utc_now()
    with SessionLocal() as database:
        job = database.scalar(
            select(ContainerBackupJob)
            .where(
                ContainerBackupJob.is_active.is_(True),
                ContainerBackupJob.next_run_at.is_not(None),
                ContainerBackupJob.next_run_at <= now,
            )
            .order_by(ContainerBackupJob.next_run_at)
            .with_for_update(skip_locked=True)
            .limit(1)
        )
        if job:
            _queue_due_backup(database, job, now)
            database.commit()

        queued = database.scalar(
            select(ContainerBackupRun)
            .where(ContainerBackupRun.status == "queued")
            .order_by(case((ContainerBackupRun.trigger_type == "manual", 0), else_=1), ContainerBackupRun.created_at)
            .with_for_update(skip_locked=True)
            .limit(1)
        )
        if queued:
            queued.status = "running"
            queued.started_at = now
            queued.error_message = ""
            database.commit()
            run_id = queued.id

    if run_id is None:
        return 0
    execute_container_backup(run_id)
    return 1
