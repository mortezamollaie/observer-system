"""Interactive SSH terminal for a server."""

import asyncio
import json
import threading
from time import monotonic

import paramiko
from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect

from app.api.routes.servers.streaming import (
    ACCESS_RECHECK_INTERVAL_SECONDS,
    TERMINAL_TIMEOUT_SECONDS,
    terminal_locks,
    terminal_locks_guard,
    websocket_access_is_current,
    websocket_origin_matches_request,
    websocket_user,
)
from app.core.clock import utc_now
from app.db.models.servers import MonitoredServer, ServerAuditEvent
from app.db.session import SessionLocal
from app.services.access.servers import require_server_access
from app.services.servers.remote_shell import connect_pinned_ssh
from app.services.servers.ssh import resolve_server_connection

router = APIRouter(prefix="/api/v1/servers", tags=["server tools"])


def open_server_shell(server_data: dict) -> tuple[paramiko.SSHClient, paramiko.Channel]:
    """Connect and open an interactive shell; it blocks, so the WebSocket handler runs it in a thread."""
    client = connect_pinned_ssh(server_data["address"], server_data["fingerprint"], server_data["connection"])
    try:
        channel = client.invoke_shell(term="xterm-256color", width=120, height=36)
    except Exception:
        client.close()
        raise
    channel.settimeout(0.05)
    return client, channel


@router.websocket("/{server_id}/terminal")
async def server_terminal(websocket: WebSocket, server_id: int) -> None:
    origin = websocket.headers.get("origin")
    forwarded_scheme = websocket.headers.get("x-forwarded-proto", "").split(",", 1)[0].strip().lower()
    request_scheme = forwarded_scheme or websocket.url.scheme
    if not websocket_origin_matches_request(origin, websocket.headers.get("host"), request_scheme):
        await websocket.close(code=4408)
        return
    user = await websocket_user(websocket)
    if not user:
        await websocket.close(code=4401)
        return
    with SessionLocal() as database:
        server = database.get(MonitoredServer, server_id)
        if not server or server.is_archived:
            await websocket.close(code=4404)
            return
        try:
            require_server_access(user, server, "maintainer", database)
        except HTTPException:
            await websocket.close(code=4403)
            return
        server_data = {
            "id": server.id, "address": server.address, "fingerprint": server.ssh_host_key_fingerprint,
            "connection": resolve_server_connection(server),
        }
    with terminal_locks_guard:
        lock = terminal_locks.setdefault(server_id, threading.Lock())
    if not lock.acquire(blocking=False):
        await websocket.close(code=4409)
        return
    client = None
    channel = None
    audit_id = None
    terminal_status = "closed"
    # Everything after acquiring the lock runs inside this try so the finally block always releases it.
    try:
        await websocket.accept()
        with SessionLocal() as database:
            audit = ServerAuditEvent(
                server_id=server_id, user_id=user.id, event_type="terminal",
                target="interactive SSH session", status="running",
                remote_address=(websocket.headers.get("x-forwarded-for", "").split(",")[0].strip() or (websocket.client.host if websocket.client else ""))[:100],
            )
            database.add(audit)
            database.commit()
            database.refresh(audit)
            audit_id = audit.id
        client, channel = await asyncio.to_thread(open_server_shell, server_data)
        await websocket.send_text(json.dumps({"type": "ready", "server": server_data["address"]}))
        started = monotonic()
        next_access_check = 0.0
        while monotonic() - started < TERMINAL_TIMEOUT_SECONDS:
            if monotonic() >= next_access_check:
                if not await websocket_access_is_current(websocket, user.id, server_id, "maintainer"):
                    terminal_status = "access_revoked"
                    await websocket.send_json({"type": "error", "message": "Server access was revoked; the session has been closed."})
                    break
                next_access_check = monotonic() + ACCESS_RECHECK_INTERVAL_SECONDS
            while channel.recv_ready():
                if monotonic() >= next_access_check:
                    if not await websocket_access_is_current(websocket, user.id, server_id, "maintainer"):
                        terminal_status = "access_revoked"
                        break
                    next_access_check = monotonic() + ACCESS_RECHECK_INTERVAL_SECONDS
                await websocket.send_text(channel.recv(8192).decode("utf-8", errors="replace"))
            if terminal_status == "access_revoked":
                await websocket.send_json({"type": "error", "message": "Server access was revoked; the session has been closed."})
                break
            try:
                message = await asyncio.wait_for(websocket.receive_text(), timeout=0.05)
            except asyncio.TimeoutError:
                if not client.get_transport() or not client.get_transport().is_active():
                    terminal_status = "disconnected"
                    break
                continue
            except WebSocketDisconnect:
                break
            try:
                event = json.loads(message)
            except json.JSONDecodeError:
                event = {"type": "input", "data": message}
            if event.get("type") == "resize":
                cols = min(max(int(event.get("cols", 120)), 20), 300)
                rows = min(max(int(event.get("rows", 36)), 5), 120)
                channel.resize_pty(width=cols, height=rows)
            elif event.get("type") == "input":
                data = event.get("data", "")
                if isinstance(data, str) and len(data) <= 4096:
                    channel.send(data)
        else:
            terminal_status = "timed_out"
            await websocket.send_text("\r\n[Observer] Session closed after 30 minutes.\r\n")
    except Exception:
        terminal_status = "failed"
        try:
            await websocket.send_json({
                "type": "error",
                "message": "SSH terminal authentication failed. Check the server address, SSH username, private key, and pinned host key.",
            })
        except Exception:
            pass
    finally:
        try:
            if channel:
                channel.close()
            if client:
                client.close()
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
