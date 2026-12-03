"""Live container log streaming."""

import asyncio
import shlex
from time import monotonic

import paramiko
from fastapi import APIRouter, WebSocket
from sqlalchemy import select

from app.api.routes.servers.streaming import (
    ACCESS_RECHECK_INTERVAL_SECONDS,
    CONTAINER_LOG_TIMEOUT_SECONDS,
    DOCKER_CONTAINER_ID,
    websocket_access_is_current,
    websocket_origin_matches_request,
    websocket_user,
)
from app.core.clock import utc_now
from app.db.models.servers import MonitoredServer, ServerAuditEvent, ServerContainer
from app.db.models.users import User
from app.db.session import SessionLocal
from app.services.access.features import container_permission_key, has_feature_access
from app.services.servers.remote_shell import connect_pinned_ssh, read_bounded
from app.services.servers.ssh import resolve_server_connection

router = APIRouter(prefix="/api/v1/servers", tags=["server tools"])


def open_container_log_stream(server_data: dict, container_id: str) -> tuple[paramiko.SSHClient, paramiko.Channel]:
    """Connect and start following the container's logs; it blocks, so the handler runs it in a thread."""
    client = connect_pinned_ssh(server_data["address"], server_data["fingerprint"], server_data["connection"])
    try:
        container_ref = shlex.quote(container_id)
        docker_prefix = None
        for prefix in ("", "sudo -n "):
            inspect_command = f"{prefix}docker inspect --format '{{{{.Id}}}}' {container_ref} >/dev/null 2>&1"
            exit_code, _, _, _ = read_bounded(
                client.exec_command(inspect_command, timeout=10, get_pty=False)[1].channel,
                timeout=10,
                cap=1024,
            )
            if exit_code == 0:
                docker_prefix = prefix
                break
        if docker_prefix is None:
            raise RuntimeError("The SSH account cannot access this container through Docker or noninteractive sudo")

        _, stdout, _ = client.exec_command(
            f"{docker_prefix}docker logs --follow --tail=200 --timestamps {container_ref}",
            timeout=10,
            get_pty=False,
        )
    except Exception:
        client.close()
        raise
    return client, stdout.channel


@router.websocket("/{server_id}/containers/{container_id}/logs")
async def stream_container_logs(websocket: WebSocket, server_id: int, container_id: str) -> None:
    origin = websocket.headers.get("origin")
    forwarded_scheme = websocket.headers.get("x-forwarded-proto", "").split(",", 1)[0].strip().lower()
    request_scheme = forwarded_scheme or websocket.url.scheme
    if not websocket_origin_matches_request(origin, websocket.headers.get("host"), request_scheme):
        await websocket.close(code=4408)
        return
    access_key = container_permission_key(server_id, container_id)
    user = await websocket_user(websocket, "containers", access_key)
    if not user:
        await websocket.close(code=4401)
        return
    if not DOCKER_CONTAINER_ID.fullmatch(container_id):
        await websocket.close(code=4404)
        return

    with SessionLocal() as database:
        server = database.get(MonitoredServer, server_id)
        access_user = database.get(User, user.id)
        container = database.scalar(
            select(ServerContainer).where(
                ServerContainer.server_id == server_id,
                ServerContainer.container_id == container_id,
            )
        )
        if (
            not server or server.is_archived or server.is_setup_pending or not container
            or not access_user or not access_user.is_active
            or not has_feature_access(access_user, "containers", access_key)
        ):
            await websocket.close(code=4404)
            return
        server_data = {
            "address": server.address,
            "fingerprint": server.ssh_host_key_fingerprint,
            "connection": resolve_server_connection(server),
            "container_name": container.name,
        }

    await websocket.accept()
    remote_address = websocket.headers.get("x-forwarded-for", "").split(",", 1)[0].strip() or (
        websocket.client.host if websocket.client else ""
    )
    with SessionLocal() as database:
        audit = ServerAuditEvent(
            server_id=server_id,
            user_id=user.id,
            event_type="container_logs",
            target=(server_data["container_name"] or container_id)[:500],
            status="running",
            detail="Read-only Docker container log stream",
            remote_address=remote_address[:100],
        )
        database.add(audit)
        database.commit()
        database.refresh(audit)
        audit_id = audit.id

    client = None
    channel = None
    stream_status = "closed"
    error_output = bytearray()
    try:
        client, channel = await asyncio.to_thread(open_container_log_stream, server_data, container_id)
        await websocket.send_json({"type": "ready", "server": server_data["address"], "initial_lines": 200})
        started = monotonic()
        next_access_check = 0.0
        while monotonic() - started < CONTAINER_LOG_TIMEOUT_SECONDS:
            if monotonic() >= next_access_check:
                if not await websocket_access_is_current(websocket, user.id, server_id, "maintainer", "containers", access_key):
                    stream_status = "access_revoked"
                    await websocket.send_json({"type": "error", "message": "Server access was revoked; the log stream has been closed."})
                    break
                next_access_check = monotonic() + ACCESS_RECHECK_INTERVAL_SECONDS
            while channel.recv_ready():
                if monotonic() >= next_access_check:
                    if not await websocket_access_is_current(websocket, user.id, server_id, "maintainer", "containers", access_key):
                        stream_status = "access_revoked"
                        break
                    next_access_check = monotonic() + ACCESS_RECHECK_INTERVAL_SECONDS
                await websocket.send_json({
                    "type": "log",
                    "data": channel.recv(8192).decode("utf-8", errors="replace"),
                })
            if stream_status == "access_revoked":
                await websocket.send_json({"type": "error", "message": "Server access was revoked; the log stream has been closed."})
                break
            while channel.recv_stderr_ready():
                if monotonic() >= next_access_check:
                    if not await websocket_access_is_current(websocket, user.id, server_id, "maintainer", "containers", access_key):
                        stream_status = "access_revoked"
                        break
                    next_access_check = monotonic() + ACCESS_RECHECK_INTERVAL_SECONDS
                chunk = channel.recv_stderr(8192)
                remaining = 4096 - len(error_output)
                error_output.extend(chunk[:max(remaining, 0)])
                await websocket.send_json({"type": "log", "data": chunk.decode("utf-8", errors="replace")})
            if stream_status == "access_revoked":
                await websocket.send_json({"type": "error", "message": "Server access was revoked; the log stream has been closed."})
                break

            if channel.exit_status_ready():
                exit_code = channel.recv_exit_status()
                if exit_code == 0:
                    stream_status = "success"
                    await websocket.send_json({"type": "ended"})
                else:
                    stream_status = "failed"
                    detail = error_output.decode("utf-8", errors="replace").strip()
                    await websocket.send_json({
                        "type": "error",
                        "message": detail[-2000:] or "Docker could not read this container's logs.",
                    })
                break

            try:
                event = await asyncio.wait_for(websocket.receive(), timeout=0.05)
                if event.get("type") == "websocket.disconnect":
                    break
            except asyncio.TimeoutError:
                transport = client.get_transport()
                if not transport or not transport.is_active():
                    stream_status = "disconnected"
                    await websocket.send_json({"type": "error", "message": "The SSH log connection was lost."})
                    break
        else:
            stream_status = "timed_out"
            await websocket.send_json({"type": "ended", "message": "Log stream closed after 30 minutes."})
    except Exception:
        stream_status = "failed"
        try:
            await websocket.send_json({
                "type": "error",
                "message": "Could not open this container's live logs. Check SSH, Docker access, and the server host key.",
            })
        except Exception:
            pass
    finally:
        if channel:
            channel.close()
        if client:
            client.close()
        with SessionLocal() as database:
            audit = database.get(ServerAuditEvent, audit_id)
            if audit:
                audit.status = stream_status
                audit.finished_at = utc_now()
                database.commit()
        try:
            await websocket.close()
        except Exception:
            pass
