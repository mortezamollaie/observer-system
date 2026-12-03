"""Interactive shell inside a container."""

import asyncio
import json
import shlex
import threading
from time import monotonic

import paramiko
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from sqlalchemy import select

from app.api.routes.servers.streaming import (
    ACCESS_RECHECK_INTERVAL_SECONDS,
    CONTAINER_TERMINAL_TIMEOUT_SECONDS,
    DOCKER_CONTAINER_ID,
    container_terminal_locks,
    terminal_locks_guard,
    websocket_access_is_current,
    websocket_origin_matches_request,
    websocket_user,
)
from app.core.clock import utc_now
from app.db.models.servers import MonitoredServer, ServerAuditEvent, ServerContainer
from app.db.models.users import User
from app.db.session import SessionLocal
from app.services.access.features import container_permission_key, has_feature_access
from app.services.access.servers import can_access_server
from app.services.servers.remote_shell import connect_pinned_ssh, read_bounded
from app.services.servers.ssh import resolve_server_connection

router = APIRouter(prefix="/api/v1/servers", tags=["server tools"])


def open_container_shell(server_data: dict, container_id: str) -> tuple[paramiko.SSHClient, paramiko.Channel | None, str]:
    """Connect and start `sh` in the container, or return why it cannot open; it blocks, so it runs in a thread."""
    client = connect_pinned_ssh(server_data["address"], server_data["fingerprint"], server_data["connection"])
    try:
        container_ref = shlex.quote(container_id)
        docker_prefix = None
        is_running = False
        docker_format = shlex.quote("{{.State.Running}}")
        for prefix in ("", "sudo -n "):
            inspect_command = (
                f"{prefix}docker inspect --format {docker_format} {container_ref} 2>/dev/null"
            )
            exit_code, output, _, _ = read_bounded(
                client.exec_command(inspect_command, timeout=10, get_pty=False)[1].channel,
                timeout=10,
                cap=1024,
            )
            if exit_code == 0:
                docker_prefix = prefix
                is_running = output.strip().lower() == "true"
                break

        if docker_prefix is None:
            return client, None, "Docker cannot access this container. Check server Docker access and the SSH host key."
        if not is_running:
            return client, None, "This container is not running. Start it before opening a terminal."

        _, stdout, _ = client.exec_command(
            f"{docker_prefix}docker exec -it {container_ref} sh",
            timeout=10,
            get_pty=True,
        )
    except Exception:
        client.close()
        raise
    channel = stdout.channel
    channel.settimeout(1.0)
    return client, channel, ""


@router.websocket("/{server_id}/containers/{container_id}/terminal")
async def container_terminal(websocket: WebSocket, server_id: int, container_id: str) -> None:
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
        # A container grant covers its logs; an interactive shell (often root) also
        # needs the Maintainer role in the server's group.
        if not can_access_server(access_user, server, "maintainer", database):
            await websocket.close(code=4403)
            return
        server_data = {
            "address": server.address,
            "fingerprint": server.ssh_host_key_fingerprint,
            "connection": resolve_server_connection(server),
            "container_name": container.name,
        }

    lock_key = (server_id, container_id)
    with terminal_locks_guard:
        lock = container_terminal_locks.setdefault(lock_key, threading.Lock())
    if not lock.acquire(blocking=False):
        await websocket.close(code=4409)
        return

    client = None
    channel = None
    audit_id = None
    input_reader = None
    terminal_status = "failed"
    try:
        await websocket.accept()
        remote_address = websocket.headers.get("x-forwarded-for", "").split(",", 1)[0].strip() or (
            websocket.client.host if websocket.client else ""
        )
        with SessionLocal() as database:
            audit = ServerAuditEvent(
                server_id=server_id,
                user_id=user.id,
                event_type="container_terminal",
                target=f"{server_data['container_name'] or container_id} ({container_id[:12]})"[:500],
                status="running",
                detail="Interactive Docker container shell; terminal contents are not stored",
                remote_address=remote_address[:100],
            )
            database.add(audit)
            database.commit()
            database.refresh(audit)
            audit_id = audit.id

        client, channel, open_error = await asyncio.to_thread(open_container_shell, server_data, container_id)
        if open_error:
            await websocket.send_json({"type": "error", "message": open_error})
            return
        await websocket.send_json({"type": "ready", "server": server_data["address"]})

        incoming_messages: asyncio.Queue[str | None] = asyncio.Queue(maxsize=128)

        async def read_websocket_input() -> None:
            try:
                while True:
                    await incoming_messages.put(await websocket.receive_text())
            except WebSocketDisconnect:
                await incoming_messages.put(None)
            except Exception:
                await incoming_messages.put(None)

        input_reader = asyncio.create_task(read_websocket_input())
        started = monotonic()
        next_access_check = 0.0
        while monotonic() - started < CONTAINER_TERMINAL_TIMEOUT_SECONDS:
            if monotonic() >= next_access_check:
                if not await websocket_access_is_current(websocket, user.id, server_id, "maintainer", "containers", access_key, require_server_role=True):
                    terminal_status = "access_revoked"
                    await websocket.send_json({"type": "error", "message": "Server access was revoked; the session has been closed."})
                    break
                next_access_check = monotonic() + ACCESS_RECHECK_INTERVAL_SECONDS
            while channel.recv_ready():
                if monotonic() >= next_access_check:
                    if not await websocket_access_is_current(websocket, user.id, server_id, "maintainer", "containers", access_key, require_server_role=True):
                        terminal_status = "access_revoked"
                        break
                    next_access_check = monotonic() + ACCESS_RECHECK_INTERVAL_SECONDS
                await websocket.send_json({
                    "type": "output",
                    "data": channel.recv(8192).decode("utf-8", errors="replace"),
                })
            if terminal_status == "access_revoked":
                await websocket.send_json({"type": "error", "message": "Server access was revoked; the session has been closed."})
                break

            if channel.exit_status_ready():
                exit_code = channel.recv_exit_status()
                terminal_status = "closed" if exit_code == 0 else "failed"
                await websocket.send_json({"type": "ended"})
                break

            try:
                message = await asyncio.wait_for(incoming_messages.get(), timeout=0.05)
            except asyncio.TimeoutError:
                transport = client.get_transport()
                if not transport or not transport.is_active():
                    terminal_status = "disconnected"
                    await websocket.send_json({"type": "error", "message": "The SSH connection was lost."})
                    break
                continue
            if message is None:
                terminal_status = "closed"
                break

            try:
                event = json.loads(message)
            except json.JSONDecodeError:
                continue
            if not isinstance(event, dict):
                continue
            if event.get("type") == "resize":
                try:
                    cols = min(max(int(event.get("cols", 120)), 20), 300)
                    rows = min(max(int(event.get("rows", 36)), 5), 120)
                    channel.resize_pty(width=cols, height=rows)
                except (TypeError, ValueError, paramiko.SSHException):
                    continue
            elif event.get("type") == "input":
                data = event.get("data", "")
                if isinstance(data, str) and len(data) <= 4096:
                    channel.sendall(data.encode("utf-8"))
        else:
            terminal_status = "timed_out"
            await websocket.send_json({"type": "ended", "message": "Terminal session closed after 30 minutes."})
    except WebSocketDisconnect:
        terminal_status = "closed"
    except Exception:
        terminal_status = "failed"
        try:
            await websocket.send_json({
                "type": "error",
                "message": "Could not open the container shell. Check SSH, Docker access, the host key, and whether `sh` is available in this image.",
            })
        except Exception:
            pass
    finally:
        if input_reader and not input_reader.done():
            input_reader.cancel()
        if input_reader:
            try:
                await input_reader
            except asyncio.CancelledError:
                pass
            except Exception:
                pass
        try:
            if channel:
                channel.close()
        except Exception:
            pass
        try:
            if client:
                client.close()
        except Exception:
            pass
        try:
            if audit_id is not None:
                with SessionLocal() as database:
                    audit = database.get(ServerAuditEvent, audit_id)
                    if audit:
                        audit.status = terminal_status
                        audit.finished_at = utc_now()
                        database.commit()
        finally:
            lock.release()
            try:
                await websocket.close()
            except Exception:
                pass
