"""Docker container inventory collected over SSH and kept in the database."""

import json
import logging
from datetime import timedelta, timezone
from time import monotonic, sleep

import paramiko
from sqlalchemy import delete, select

from app.core.clock import utc_now
from app.db.models.servers import MonitoredServer, ServerContainer

logger = logging.getLogger(__name__)


CONTAINER_SYNC_INTERVAL_MINUTES = 5


DOCKER_PS_FIELDS = (
    "ID",
    "Names",
    "Image",
    "Command",
    "CreatedAt",
    "RunningFor",
    "Ports",
    "State",
    "Status",
    "Size",
)


MAX_DOCKER_PS_OUTPUT_BYTES = 4_000_000


MAX_DOCKER_CONTAINER_RECORDS = 5_000


def _docker_ps_output(client: paramiko.SSHClient) -> str:
    command = "docker ps --all --no-trunc --format '{{json .}}' 2>/dev/null"
    last_error: Exception | None = None
    for candidate in (command, f"sudo -n {command}"):
        try:
            _, stdout, _ = client.exec_command(candidate, timeout=20)
            channel = stdout.channel
            deadline = monotonic() + 20
            output = bytearray()
            while not channel.exit_status_ready():
                if monotonic() >= deadline:
                    channel.close()
                    raise TimeoutError("Docker output timed out")
                if channel.recv_ready():
                    chunk = channel.recv(min(8192, MAX_DOCKER_PS_OUTPUT_BYTES + 1 - len(output)))
                    output.extend(chunk)
                    if len(output) > MAX_DOCKER_PS_OUTPUT_BYTES:
                        channel.close()
                        raise ValueError("Docker output exceeded the allowed size")
                else:
                    sleep(0.05)
            while channel.recv_ready():
                chunk = channel.recv(min(8192, MAX_DOCKER_PS_OUTPUT_BYTES + 1 - len(output)))
                output.extend(chunk)
                if len(output) > MAX_DOCKER_PS_OUTPUT_BYTES:
                    channel.close()
                    raise ValueError("Docker output exceeded the allowed size")
            if channel.recv_exit_status() == 0:
                return output.decode("utf-8", errors="replace")
            last_error = RuntimeError("Docker command returned a nonzero exit status")
        except ValueError:
            raise
        except Exception as error:
            last_error = error
    raise RuntimeError("Docker is unavailable or the SSH user cannot list containers") from last_error


def _parse_docker_ps_output(output: str) -> list[dict[str, str]]:
    containers: list[dict[str, str]] = []
    for line in output.splitlines():
        if not line.strip():
            continue
        if len(containers) >= MAX_DOCKER_CONTAINER_RECORDS:
            raise ValueError("Docker returned too many container records")
        value = json.loads(line)
        if not isinstance(value, dict):
            raise ValueError("Docker returned an invalid container record")
        container = {
            key: "" if value.get(key) is None else str(value.get(key))
            for key in DOCKER_PS_FIELDS
        }
        if not container.get("ID"):
            raise ValueError("Docker returned a container without an ID")
        containers.append(container)
    return containers


def container_sync_error(server: MonitoredServer, error_message: str) -> None:
    server.container_sync_status = "failed"
    server.container_sync_checked_at = utc_now()
    server.container_sync_error = error_message[:500]


def sync_server_containers(
    database,
    server: MonitoredServer,
    client: paramiko.SSHClient,
) -> None:
    """Replace a server's current container snapshot using the existing SSH session."""
    checked_at = utc_now()
    server.container_sync_checked_at = checked_at
    try:
        containers = _parse_docker_ps_output(_docker_ps_output(client))
    except Exception as error:
        container_sync_error(
            server,
            "Docker is unavailable or the configured SSH user cannot access its containers.",
        )
        logger.warning(
            "Container sync failed for server_id=%s (%s)", server.id, type(error).__name__
        )
        return

    existing = database.scalars(
        select(ServerContainer).where(ServerContainer.server_id == server.id)
    ).all()
    existing_by_id = {container.container_id: container for container in existing}
    seen_ids: set[str] = set()
    for info in containers:
        container_id = info["ID"]
        seen_ids.add(container_id)
        container = existing_by_id.get(container_id)
        if container is None:
            container = ServerContainer(
                server_id=server.id,
                container_id=container_id,
                first_seen_at=checked_at,
                last_seen_at=checked_at,
            )
            database.add(container)
        container.name = info.get("Names", "")
        container.image = info.get("Image", "")
        container.command = info.get("Command", "")
        container.created = info.get("CreatedAt", "")
        container.running_for = info.get("RunningFor", "")
        container.ports = info.get("Ports", "")
        container.state = info.get("State", "")
        container.status = info.get("Status", "")
        container.size = info.get("Size", "")
        container.labels = info.get("Labels", "")
        container.mounts = info.get("Mounts", "")
        container.networks = info.get("Networks", "")
        container.local_volumes = info.get("LocalVolumes", "")
        container.docker_ps_info = info
        container.last_seen_at = checked_at

    for container in existing:
        if container.container_id not in seen_ids:
            database.delete(container)

    server.container_sync_status = "success"
    server.container_sync_checked_at = checked_at
    server.container_sync_last_success_at = checked_at
    server.container_sync_error = ""


def container_sync_is_due(server: MonitoredServer, now) -> bool:
    checked_at = server.container_sync_checked_at
    if not checked_at:
        return True
    if checked_at.tzinfo is None:
        checked_at = checked_at.replace(tzinfo=timezone.utc)
    return now - checked_at >= timedelta(minutes=CONTAINER_SYNC_INTERVAL_MINUTES)


def invalidate_server_container_snapshot(database, server: MonitoredServer) -> None:
    database.execute(delete(ServerContainer).where(ServerContainer.server_id == server.id))
    server.container_sync_status = "unknown"
    server.container_sync_checked_at = None
    server.container_sync_last_success_at = None
    server.container_sync_error = ""
